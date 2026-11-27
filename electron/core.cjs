const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const finite = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
const mean = values => {
    const a = values.filter(v => finite(v) !== null);
    return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
};
const max = values => {
    const a = values.filter(v => finite(v) !== null);
    return a.length ? Math.max(...a) : null;
};
const fields = ['cpu', 'gpu', 'ram', 'vram', 'cpuTemp', 'gpuTemp', 'fps', 'frameMs', 'ping', 'processCpu', 'processRam'];
const defaults = {
    interval: 1000,
    cpuLimit: 90,
    gpuLimit: 98,
    ramLimit: 90,
    tempLimit: 85,
    host: '1.1.1.1',
    presentMon: '',
    pid: null,
    processName: 'System-wide'
};

function validateSettings(input, old = defaults) {
    const out = { ...old };
    for (const [k, min, max] of [['interval', 1000, 5000], ['cpuLimit', 50, 100], ['gpuLimit', 50, 100], ['ramLimit', 50, 100], ['tempLimit', 60, 100]])
        if (input[k] !== undefined) {
            if (!Number.isInteger(input[k]) || input[k] < min || input[k] > max)
                throw Error('Invalid ' + k);
            out[k] = input[k];
        }
    if (input.host !== undefined) {
        if (typeof input.host !== 'string' || !/^(?=.{1,253}$)[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(input.host))
            throw Error('Enter a valid hostname or IPv4 address.');
        out.host = input.host;
    }
    if (input.pid !== undefined) {
        if (input.pid !== null && (!Number.isInteger(input.pid) || input.pid < 1))
            throw Error('Invalid process');
        out.pid = input.pid;
    }
    for (const k of ['presentMon', 'processName'])
        if (typeof input[k] === 'string')
            out[k] = input[k].slice(0, 2048);
    return out;
}

class Core extends EventEmitter {
    constructor(collect, save, settings = defaults) {
        super();
        this.collect = collect;
        this.save = save;
        this.settings = settings;
        this.running = false;
        this.generation = 0;
        this.samples = [];
        this.sessions = [];
        this.logs = [];
        this.active = new Set();
        this.started = null;
        this.count = 0;
        this.last = null;
        this.pending = null;
        this.stats = {};
        this.events = 0;
        this.previewCount = 0;
        this.previewHistory = [];
        this.previewPending = false;
        this.on('telemetry:sample', s => this.evaluate(s));
    }

    log(kind, message) {
        const item = { id: randomUUID(), at: Date.now(), kind, message };
        this.logs = [item, ...this.logs].slice(0, 150);
        this.events++;
        this.emit('activity:event', item);
        return item;
    }

    snapshot() {
        return {
            running: this.running,
            started: this.started,
            last: this.last,
            history: this.running ? this.samples.slice(-180) : this.previewHistory.slice(-180),
            previewCount: this.previewCount,
            count: this.count,
            logs: this.logs,
            settings: this.settings,
            sessions: this.sessions,
            events: this.events
        };
    }

    state() {
        this.emit('session:state', this.snapshot());
    }

    async preview() {
        if (this.running || this.pending || this.previewPending)
            return;
        this.previewPending = true;
        const gen = this.generation;
        try {
            const raw = await this.collect({ ...this.settings });
            if (this.running || gen !== this.generation)
                return;
            const sample = { at: Date.now(), ...raw };
            this.last = sample;
            this.previewCount++;
            this.previewHistory = [...this.previewHistory, sample].slice(-180);
            this.emit('telemetry:preview', sample);
        }
        catch (error) {
            this.log('error', `Preview: ${error.message}`);
        }
        finally {
            this.previewPending = false;
        }
    }

    start() {
        if (this.running)
            return;
        this.running = true;
        this.generation++;
        this.started = Date.now();
        this.samples = [];
        this.count = 0;
        this.last = null;
        this.active.clear();
        this.stats = {};
        this.log('session', 'Session started');
        this.state();
        this.schedule(0, this.generation);
    }

    schedule(delay, gen) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.tick(gen), delay);
    }

    async tick(gen) {
        if (!this.running || gen !== this.generation)
            return;
        if (this.pending || this.previewPending) {
            this.schedule(250, gen);
            return;
        }
        const begin = Date.now();
        try {
            this.pending = Promise.resolve().then(() => this.collect({ ...this.settings }));
            const raw = await this.pending;
            if (!this.running || gen !== this.generation)
                return;
            const s = { at: Date.now(), ...raw };
            this.last = s;
            this.count++;
            this.samples.push(s);
            if (this.samples.length > 7200)
                this.samples.shift();
            for (const k of fields) {
                const v = finite(s[k]);
                if (v === null)
                    continue;
                const a = this.stats[k] ??= { n: 0, sum: 0, max: -Infinity };
                a.n++;
                a.sum += v;
                a.max = Math.max(a.max, v);
            }
            this.emit('telemetry:sample', s);
        }
        catch (e) {
            if (this.running && gen === this.generation)
                this.log('error', 'Telemetry: ' + e.message);
        }
        finally {
            this.pending = null;
            if (this.running && gen === this.generation)
                this.schedule(Math.max(0, this.settings.interval - (Date.now() - begin)), gen);
        }
    }

    evaluate(s) {
        for (const [key, limit, label] of [
            ['cpu', this.settings.cpuLimit, 'CPU load'],
            ['gpu', this.settings.gpuLimit, 'GPU load'],
            ['ram', this.settings.ramLimit, 'Memory load'],
            ['cpuTemp', this.settings.tempLimit, 'CPU temperature'],
            ['gpuTemp', this.settings.tempLimit, 'GPU temperature']
        ]) {
            const v = finite(s[key]);
            if (v === null)
                continue;
            if (v >= limit && !this.active.has(key)) {
                this.active.add(key);
                this.log('alert', `${label} reached ${v.toFixed(0)}${key.endsWith('Temp') ? '°C' : '%'}`);
            }
            else if (v < limit - 5 && this.active.delete(key))
                this.log('info', `${label} returned below threshold`);
        }
    }

    async stop() {
        if (!this.running)
            return;
        this.running = false;
        this.generation++;
        this.previewHistory = this.samples.slice(-180);
        clearTimeout(this.timer);
        const ended = Date.now();
        const stats = Object.fromEntries(Object.entries(this.stats).map(([k, v]) => [k, { avg: v.sum / v.n, max: v.max }]));
        const session = {
            id: randomUUID(),
            name: this.settings.processName,
            started: this.started,
            ended,
            count: this.count,
            stats,
            samples: [...this.samples]
        };
        this.sessions = [session, ...this.sessions].slice(0, 30);
        this.log('session', 'Session stopped');
        this.state();
        await this.save(this.sessions);
        return session;
    }
}

async function writeJson(file, data) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temp = file + '.tmp';
    await fs.writeFile(temp, JSON.stringify(data));
    await fs.rename(temp, file);
}

function csv(samples) {
    return [
        'timestamp,' + fields.join(','),
        ...samples.map(s => [new Date(s.at).toISOString(), ...fields.map(k => finite(s[k]) ?? '')].join(','))
    ].join('\r\n');
}

module.exports = {
    Core,
    defaults,
    validateSettings,
    writeJson,
    csv,
    finite,
    mean,
    max
};
