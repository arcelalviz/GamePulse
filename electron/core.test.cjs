const test = require('node:test');
const assert = require('node:assert/strict');
const { Core, defaults, validateSettings, csv } = require('./core.cjs');
const delay = ms => new Promise(r => setTimeout(r, ms));
test('settings validation rejects invalid input', () => {
    assert.throws(() => validateSettings({ host: 'a; command' }));
    assert.throws(() => validateSettings({ interval: 10 }));
    assert.equal(validateSettings({ cpuLimit: 95 }).cpuLimit, 95);
});
test('threshold events use hysteresis', () => {
    const c = new Core(async () => ({}), async () => { }, defaults);
    const alerts = [];
    c.on('activity:event', a => alerts.push(a));
    [95, 96, 89, 84, 92].forEach(cpu => c.evaluate({ cpu }));
    assert.equal(alerts.filter(a => a.kind === 'alert').length, 2);
    assert.equal(alerts.filter(a => a.kind === 'info').length, 1);
});
test('timer publishes telemetry and stop saves a session', async () => {
    let saved;
    const c = new Core(async () => ({ cpu: 42, ram: 60 }), async (s) => {
        saved = s;
    }, defaults);
    const sample = new Promise(resolve => c.once('telemetry:sample', resolve));
    c.start();
    assert.equal((await sample).cpu, 42);
    await c.stop();
    assert.equal(saved[0].stats.cpu.avg, 42);
    assert.equal(c.running, false);
    assert.equal(c.count, 1);
});
test('stopped sessions ignore in-flight samples', async () => {
    let release;
    const c = new Core(() => new Promise(r => {
        release = r;
    }), async () => { }, defaults);
    c.start();
    while (!release)
        await delay(5);
    await c.stop();
    release({ cpu: 99 });
    await delay(10);
    assert.equal(c.count, 0);
});
test('CSV preserves unavailable readings', () => {
    const result = csv([{ at: 0, cpu: 42, gpu: null }]);
    assert.match(result, /1970-01-01T00:00:00.000Z,42,,/);
});

const { createCpuReader, createProbe, busiestEngine, deadline } = require('./probes.cjs');

test('CPU utilization uses measured time deltas', () => {
    let times = { user: 100, nice: 0, sys: 100, idle: 800, irq: 0 };
    const read = createCpuReader(() => [{ times }]);
    assert.equal(read(), null);
    times = { ...times, user: 150, idle: 850 };
    assert.equal(read(), 50);
});

test('slow probes do not block the telemetry timer or duplicate requests', async () => {
    let resolve;
    let calls = 0;
    let now = 0;
    const probe = createProbe(() => {
        calls++;
        return new Promise(r => { resolve = r; });
    }, 1000, undefined, () => now);
    probe.refresh();
    await delay(0);
    now = 2000;
    probe.refresh();
    assert.equal(probe.read(), null);
    assert.equal(calls, 1);
    resolve(42);
    await delay(0);
    assert.equal(probe.read(), 42);
    now = 20000;
    assert.equal(probe.read(), null);
});

test('GPU counters aggregate processes on the same engine', () => {
    assert.equal(busiestEngine([
        { Name: 'pid_12_luid_0x0_0x1_phys_0_eng_0_engtype_3D', UtilizationPercentage: 25 },
        { Name: 'pid_15_luid_0x0_0x1_phys_0_eng_0_engtype_3D', UtilizationPercentage: 40 },
        { Name: 'pid_15_luid_0x0_0x1_phys_0_eng_1_engtype_Copy', UtilizationPercentage: 15 }
    ]), 65);
    assert.equal(busiestEngine([]), null);
    assert.equal(busiestEngine({ Name: 'pid_12_engine', UtilizationPercentage: 0 }), 0);
});

test('slow UI queries return actionable timeout errors', async () => {
    await assert.rejects(deadline(new Promise(() => {}), 10, 'Hardware query'), /timed out/);
    assert.equal(await deadline(Promise.resolve(5), 100, 'Hardware query'), 5);
});

test('live preview publishes data without recording or saving a session', async () => {
    let saved = false;
    const c = new Core(async () => ({ cpu: 31 }), async () => { saved = true; }, defaults);
    const event = new Promise(resolve => c.once('telemetry:preview', resolve));
    await c.preview();
    assert.equal((await event).cpu, 31);
    assert.equal(c.snapshot().previewCount, 1);
    assert.equal(c.snapshot().history.length, 1);
    assert.equal(c.count, 0);
    assert.equal(c.running, false);
    assert.equal(saved, false);
});

test('starting a recording ignores late preview results', async () => {
    let release;
    let calls = 0;
    const c = new Core(() => ++calls === 1 ? new Promise(r => { release = r; }) : Promise.resolve({ cpu: 44 }), async () => {}, defaults);
    const preview = c.preview();
    const recorded = new Promise(resolve => c.once('telemetry:sample', resolve));
    c.start();
    release({ cpu: 99 });
    await preview;
    assert.equal((await recorded).cpu, 44);
    await c.stop();
    assert.equal(c.previewCount, 0);
    assert.equal(c.count, 1);
});

const { FrameCapture } = require('./frames.cjs');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

test('frame stream produces measured FPS and expires stale samples', () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.stdout.end();
    let now = 100;
    const frames = new FrameCapture(() => {}, () => child, () => now);
    frames.sync({ presentMon: 'PresentMon.exe', pid: 1 });
    child.stdout.write('SwapChainAddress,MsBetweenPresents\nA,10\nA,10\nB,100\nA,\n');
    assert.equal(frames.read().fps, 100);
    assert.equal(frames.read().frameMs, 10);
    now = 5000;
    assert.equal(frames.read().fps, null);
    frames.stop();
});

test('standalone overlay receives snapshot and live IPC events', async () => {
    const vm = require('node:vm');
    const fs = require('node:fs');
    const path = require('node:path');
    const nodes = Object.fromEntries(['fps', 'cpu', 'gpu', 'ram', 'status', 'target'].map(k => [k, { textContent: '' }]));
    const callbacks = {};
    const sub = name => callback => { callbacks[name] = callback; return () => {}; };
    const at = Date.now();
    const pulse = {
        state: async () => ({ running: false, settings: { processName: 'Game' }, last: { at, cpu: 32, gpu: null } }),
        onState: sub('state'), onSample: sub('sample'), onPreview: sub('preview')
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'overlay.js'), 'utf8'), {
        document: { getElementById: id => nodes[id] }, window: { pulse, addEventListener: () => {} },
        setInterval: () => 1, clearInterval: () => {}, Date
    });
    await delay(0);
    assert.equal(nodes.cpu.textContent, '32%');
    assert.equal(nodes.gpu.textContent, '—');
    callbacks.preview({ at: at + 1, fps: 120, gpu: 78, cpu: 52 });
    assert.equal(nodes.fps.textContent, '120');
    assert.equal(nodes.gpu.textContent, '78%');
    assert.equal(nodes.target.textContent, 'Game');
});

function fakeCapture() {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => child.stdout.end();
    return child;
}

test('capture uses a dedicated trace name and scoped stale-session recovery', () => {
    const child = fakeCapture();
    let args;
    const capture = new FrameCapture(() => {}, (file, options) => {
        args = options;
        return child;
    });
    capture.sync({ presentMon: 'PresentMon.exe', pid: 42 });
    assert.equal(args[args.indexOf('--session_name') + 1], 'GamePulseFrameCapture');
    assert.ok(args.includes('--stop_existing_session'));
    assert.ok(args.includes('--terminate_on_proc_exit'));
    capture.stop();
});

test('failed capture exposes diagnostic and retries with backoff', () => {
    let now = 0;
    const children = [];
    const capture = new FrameCapture(() => {}, () => {
        const child = fakeCapture();
        children.push(child);
        return child;
    }, () => now);
    const settings = { presentMon: 'PresentMon.exe', pid: 42 };
    capture.sync(settings);
    children[0].stderr.write('Trace session already running');
    children[0].emit('close', 1);
    assert.match(capture.read().captureStatus, /Trace session already running/);
    now = 5000;
    capture.sync(settings);
    assert.equal(children.length, 1);
    now = 15000;
    capture.sync(settings);
    assert.equal(children.length, 2);
    capture.stop();
});

test('parser handles BOM and quoted fields, excludes other processes, chooses active swap chain', () => {
    const child = fakeCapture();
    const capture = new FrameCapture(() => {}, () => child, () => 100);
    capture.sync({ presentMon: 'PresentMon.exe', pid: 42 });
    child.stdout.write('\uFEFF"Application",ProcessID,SwapChainAddress,MsBetweenPresents\n"Game, Inc.exe",42,A,100\nGame.exe,99,B,1\nGame.exe,42,B,20\nGame.exe,42,B,20\nGame.exe,42,B,NA\n');
    assert.equal(capture.read().fps, 50);
    assert.equal(capture.read().frameMs, 20);
    capture.stop();
});

test('normal capture exit does not keep relaunching against stale PID', () => {
    const child = fakeCapture();
    let starts = 0;
    const capture = new FrameCapture(() => {}, () => { starts++; return child; }, () => 100);
    const settings = { presentMon: 'PresentMon.exe', pid: 42 };
    capture.sync(settings);
    child.emit('close', 0);
    capture.sync(settings);
    assert.equal(starts, 1);
    assert.match(capture.read().captureStatus, /Capture ended/);
    capture.stop();
});

const { RtssCapture, AdaptiveCapture, calculateReading } = require('./rtss.cjs');

test('RTSS reads measured frame count and time, rejects stale and foreign entries', () => {
    const raw = { pid: 42, t0: 1000, t1: 2000, frames: 60, now: 2200 };
    assert.equal(calculateReading(raw, 42).fps, 60);
    assert.equal(calculateReading(raw, 42).frameMs, 1000 / 60);
    assert.equal(calculateReading(raw, 43), null);
    assert.equal(calculateReading({ ...raw, now: 6000 }, 42), null);
    assert.equal(calculateReading({ ...raw, frames: 0 }, 42), null);
    assert.equal(calculateReading({ pid: 42, t0: 4294966796, t1: 500, frames: 60, now: 600 }, 42).fps, 60);
});

test('RTSS reader emits real measurement events and expires disconnected stream', () => {
    const child = fakeCapture();
    let now = 0;
    const rtss = new RtssCapture(() => {}, () => child, () => now, 'win32');
    let received = null;
    rtss.on('fps:update', sample => { received = sample; });
    rtss.sync(42);
    child.stdout.write('{"pid":42,"t0":1000,"t1":2000,"frames":80,"now":2200}\n');
    assert.equal(received.fps, 80);
    assert.equal(rtss.read().fpsProvider, 'RTSS');
    now = 4000;
    assert.equal(rtss.read().fps, null);
    rtss.stop();
});

test('adaptive capture prioritizes RTSS, falls back after grace period, switches back', () => {
    let now = 0;
    let reading = { fps: null, frameMs: null, fpsProvider: null, captureStatus: 'RTSS waiting' };
    let starts = 0;
    const rtss = { sync() {}, stop() {}, read: () => reading };
    const pm = { key: '', stop() { this.key = ''; }, sync() { this.key = 'active'; starts++; }, read: () => ({ fps: 50, frameMs: 20 }) };
    const capture = new AdaptiveCapture(rtss, pm, () => {}, () => now);
    const changed = [];
    capture.on('provider:changed', value => changed.push(value));
    const settings = { pid: 42, presentMon: 'PresentMon.exe' };
    capture.sync(settings);
    assert.equal(starts, 0);
    now = 7000;
    capture.sync(settings);
    assert.equal(capture.read().fpsProvider, 'PresentMon');
    reading = { fps: 100, frameMs: 10, fpsProvider: 'RTSS', captureStatus: 'Receiving frames' };
    capture.sync(settings);
    assert.equal(pm.key, '');
    assert.equal(capture.read().fps, 100);
    assert.deepEqual(changed, ['PresentMon', 'RTSS']);
    capture.stop();
});
