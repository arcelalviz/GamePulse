const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { mean } = require('./core.cjs');

const SESSION = 'GamePulseFrameCapture';
const RETRY_MS = 15000;

function csvFields(line) {
    const fields = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
        const char = line[i];
        if (char === '"') {
            if (quoted && line[i + 1] === '"') {
                field += '"';
                i++;
            }
            else {
                quoted = !quoted;
            }
        }
        else if (char === ',' && !quoted) {
            fields.push(field.trim());
            field = '';
        }
        else {
            field += char;
        }
    }
    fields.push(field.trim());
    return fields;
}

class FrameCapture {
    constructor(log, launch = spawn, clock = Date.now) {
        this.launch = launch;
        this.clock = clock;
        this.log = log;
        this.frames = new Map();
        this.child = null;
        this.key = '';
        this.retryAt = null;
        this.started = 0;
        this.status = 'Capture not configured';
    }

    stop() {
        const child = this.child;
        this.child = null;
        this.key = '';
        this.retryAt = null;
        this.frames.clear();
        this.status = 'Capture stopped';
        if (child)
            child.kill();
    }

    fail(message, retry = true) {
        this.child = null;
        this.frames.clear();
        this.retryAt = retry ? this.clock() + RETRY_MS : null;
        this.status = message;
        this.log('error', `Frame capture: ${message}`);
    }

    sync(settings) {
        const key = settings.presentMon && settings.pid ? `${settings.presentMon}|${settings.pid}` : '';
        if (!key) {
            if (this.child || this.key)
                this.stop();
            this.status = settings.presentMon ? 'Select a game process' : 'Connect PresentMon';
            return;
        }
        if (key === this.key && (this.child || this.retryAt === null || this.clock() < this.retryAt))
            return;
        this.stop();
        this.key = key;
        this.started = this.clock();
        this.status = 'Starting PresentMon';
        const args = [
            '--session_name', SESSION,
            '--stop_existing_session',
            '--process_id', String(settings.pid),
            '--output_stdout',
            '--no_console_stats',
            '--v1_metrics',
            '--terminate_on_proc_exit'
        ];
        let child;
        try {
            child = this.launch(settings.presentMon, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        }
        catch (error) {
            this.fail(error.message);
            return;
        }
        this.child = child;
        let headers = null;
        let error = '';
        let received = false;
        const rl = readline.createInterface({ input: child.stdout });
        rl.on('line', line => {
            if (this.child !== child)
                return;
            const cols = csvFields(line.replace(/^\uFEFF/, ''));
            if (cols.includes('MsBetweenPresents')) {
                headers = cols;
                this.status = 'Waiting for game frames';
                return;
            }
            if (!headers)
                return;
            const pidIndex = headers.indexOf('ProcessID');
            if (pidIndex >= 0 && Number(cols[pidIndex]) !== settings.pid)
                return;
            const raw = cols[headers.indexOf('MsBetweenPresents')];
            const ms = raw ? Number(raw) : NaN;
            if (!Number.isFinite(ms) || ms <= 0 || ms > 10000)
                return;
            const address = cols[headers.indexOf('SwapChainAddress')] || 'default';
            const now = this.clock();
            const stream = this.frames.get(address) ?? [];
            stream.push({ ms, at: now });
            if (stream.length > 10000)
                stream.shift();
            this.frames.set(address, stream);
            this.status = 'Receiving frames';
            if (!received) {
                received = true;
                this.log('info', `Frame capture receiving data for PID ${settings.pid}`);
            }
        });
        child.stderr.on('data', data => {
            error = (error + data.toString()).slice(-1000);
        });
        child.on('error', e => {
            if (this.child === child)
                this.fail(e.message);
        });
        child.on('close', code => {
            rl.close();
            if (this.child !== child)
                return;
            const detail = error.trim().replace(/\s+/g, ' ');
            if (code === 0 && !detail) {
                this.child = null;
                this.frames.clear();
                this.status = 'Capture ended; select running game or restart';
                this.log('info', this.status);
            }
            else {
                this.fail(detail || `PresentMon exited (${code ?? 'closed'})`);
            }
        });
        this.log('info', `Frame capture requested for PID ${settings.pid} (${SESSION})`);
    }

    read() {
        const now = this.clock();
        let best = [];
        for (const [address, frames] of this.frames) {
            const recent = frames.filter(f => now - f.at <= 2000);
            if (!recent.length) {
                this.frames.delete(address);
                continue;
            }
            this.frames.set(address, recent);
            if (recent.length > best.length)
                best = recent;
        }
        if (!best.length) {
            let status = this.status;
            if (status === 'Receiving frames')
                status = 'No recent frames';
            else if (this.child && now - this.started > 10000)
                status = 'No frame data; check selected game and capture permissions';
            return { fps: null, frameMs: null, captureStatus: status };
        }
        const frameMs = mean(best.map(f => f.ms));
        return { fps: 1000 / frameMs, frameMs, captureStatus: this.status };
    }
}

module.exports = { FrameCapture, csvFields, SESSION };
