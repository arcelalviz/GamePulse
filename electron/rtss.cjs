const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const readline = require('node:readline');

const reader = String.raw`
$ErrorActionPreference = 'Stop'
$target = [int]$env:GAMEPULSE_TARGET
$owner = [int]$env:GAMEPULSE_OWNER
while (Get-Process -Id $owner -ErrorAction SilentlyContinue) {
    $map = $null
    $view = $null
    $result = @{ status = 'RTSS waiting for selected process' }
    try {
        $map = [System.IO.MemoryMappedFiles.MemoryMappedFile]::OpenExisting('RTSSSharedMemoryV2', [System.IO.MemoryMappedFiles.MemoryMappedFileRights]::Read)
        $view = $map.CreateViewAccessor(0, 0, [System.IO.MemoryMappedFiles.MemoryMappedFileAccess]::Read)
        if ($view.Capacity -lt 20 -or $view.ReadUInt32(0) -ne 0x52545353 -or ($view.ReadUInt32(4) -shr 16) -ne 2) {
            throw 'Unsupported or uninitialized RTSS mapping'
        }
        $size = [long]$view.ReadUInt32(8)
        $offset = [long]$view.ReadUInt32(12)
        $count = [long]$view.ReadUInt32(16)
        if ($size -lt 284 -or $offset -lt 20 -or $count -gt 4096 -or ($offset + $size * $count) -gt $view.Capacity) {
            throw 'Invalid RTSS application table'
        }
        for ($i = 0; $i -lt $count; $i++) {
            $base = $offset + $i * $size
            if ($view.ReadUInt32($base) -ne $target) { continue }
            $t0 = $view.ReadUInt32($base + 268)
            $t1 = $view.ReadUInt32($base + 272)
            $frames = $view.ReadUInt32($base + 276)
            if ($view.ReadUInt32($base) -ne $target -or $view.ReadUInt32($base + 272) -ne $t1) { continue }
            $now = [long][Environment]::TickCount
            if ($now -lt 0) { $now += 4294967296 }
            $result = @{ pid = $target; t0 = $t0; t1 = $t1; frames = $frames; now = $now; status = 'RTSS entry found' }
            break
        }
    } catch [System.IO.FileNotFoundException] {
        $result = @{ status = 'RTSS is not running or shared memory is unavailable' }
    } catch {
        $result = @{ status = 'RTSS: ' + $_.Exception.Message }
    } finally {
        if ($view) { $view.Dispose() }
        if ($map) { $map.Dispose() }
    }
    [Console]::WriteLine(($result | ConvertTo-Json -Compress))
    Start-Sleep -Milliseconds 1000
}`;

function calculateReading(raw, pid) {
    if (raw?.pid !== pid)
        return null;
    const { t0, t1, frames, now } = raw;
    if (![t0, t1, frames, now].every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff) || !t0 || !frames)
        return null;
    const duration = (t1 - t0) >>> 0;
    const age = (now - t1) >>> 0;
    if (!duration || duration > 10000 || age > 3500)
        return null;
    const fps = 1000 * frames / duration;
    if (!Number.isFinite(fps) || fps <= 0 || fps > 10000)
        return null;
    return { fps, frameMs: duration / frames, captureStatus: 'RTSS · receiving frames', fpsProvider: 'RTSS' };
}

class RtssCapture extends EventEmitter {
    constructor(log, launch = spawn, clock = Date.now, platform = process.platform) {
        super();
        Object.assign(this, { log, launch, clock, platform });
        this.pid = null;
        this.child = null;
        this.latest = null;
        this.status = 'RTSS waiting for game';
        this.retryAt = 0;
        this.at = 0;
    }

    stop() {
        const child = this.child;
        this.child = null;
        this.pid = null;
        this.latest = null;
        this.retryAt = 0;
        this.status = 'RTSS waiting for game';
        if (child)
            child.kill();
    }

    sync(pid) {
        if (this.pid !== pid)
            this.stop();
        this.pid = pid;
        if (!pid || this.platform !== 'win32' || this.child || this.clock() < this.retryAt)
            return;
        let child;
        try {
            child = this.launch('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', reader], {
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: { ...process.env, GAMEPULSE_TARGET: String(pid), GAMEPULSE_OWNER: String(process.pid) }
            });
        } catch (error) {
            this.status = `RTSS reader: ${error.message}`;
            this.retryAt = this.clock() + 10000;
            return;
        }
        this.child = child;
        this.status = 'RTSS connecting';
        const lines = readline.createInterface({ input: child.stdout });
        lines.on('line', line => {
            if (this.child !== child)
                return;
            try {
                const raw = JSON.parse(line);
                const reading = calculateReading(raw, pid);
                this.latest = reading;
                this.at = this.clock();
                this.status = reading?.captureStatus ?? (raw.pid === pid ? 'RTSS waiting for fresh frames' : String(raw.status ?? 'RTSS waiting'));
                if (reading)
                    this.emit('fps:update', reading);
            } catch {
                this.latest = null;
                this.status = 'RTSS reader returned invalid data';
            }
        });
        let errors = '';
        child.stderr.on('data', chunk => { errors = (errors + chunk.toString()).slice(-500); });
        const fail = message => {
            if (this.child !== child)
                return;
            this.child = null;
            this.latest = null;
            this.status = message;
            this.retryAt = this.clock() + 10000;
            this.log('error', message);
        };
        child.on('error', error => fail(`RTSS reader: ${error.message}`));
        child.on('close', code => {
            lines.close();
            fail(`RTSS reader stopped (${code ?? 'closed'})${errors ? ': ' + errors.trim() : ''}`);
        });
    }

    read() {
        if (this.latest && this.clock() - this.at <= 3500)
            return this.latest;
        return { fps: null, frameMs: null, fpsProvider: null, captureStatus: this.latest ? 'RTSS waiting for fresh frames' : this.status };
    }
}

class AdaptiveCapture extends EventEmitter {
    constructor(rtss, presentMon, log, clock = Date.now) {
        super();
        Object.assign(this, { rtss, presentMon, log, clock });
        this.key = '';
        this.since = 0;
        this.provider = null;
        this.current = { fps: null, frameMs: null, fpsProvider: null, captureStatus: 'Select a game process' };
    }

    stop() {
        this.rtss.stop();
        this.presentMon.stop();
        this.key = '';
        this.provider = null;
        this.current = { fps: null, frameMs: null, fpsProvider: null, captureStatus: 'Capture stopped' };
    }

    sync(settings) {
        const key = settings.pid ? `${settings.pid}|${settings.presentMon || ''}` : '';
        if (key !== this.key) {
            this.stop();
            this.key = key;
            this.since = this.clock();
        }
        if (!settings.pid) {
            this.current.captureStatus = 'Select a game process';
            return;
        }
        this.rtss.sync(settings.pid);
        const rtss = this.rtss.read();
        if (rtss.fps !== null) {
            if (this.presentMon.key)
                this.presentMon.stop();
            this.current = rtss;
        } else if (settings.presentMon && this.clock() - this.since >= 6000) {
            this.presentMon.sync(settings);
            const pm = this.presentMon.read();
            this.current = { ...pm, fpsProvider: pm.fps === null ? null : 'PresentMon', captureStatus: pm.fps === null ? `${rtss.captureStatus} · PresentMon: ${pm.captureStatus}` : 'PresentMon · receiving frames' };
        } else {
            this.current = rtss;
        }
        if (this.current.fpsProvider !== this.provider) {
            const before = this.provider;
            this.provider = this.current.fpsProvider;
            const message = this.provider ? `FPS provider connected: ${this.provider}` : `FPS provider unavailable: ${before}`;
            this.log('info', message);
            this.emit('provider:changed', this.provider);
        }
        if (this.current.fps !== null)
            this.emit('fps:update', this.current);
    }

    read() {
        return this.current;
    }
}

module.exports = { RtssCapture, AdaptiveCapture, calculateReading };
