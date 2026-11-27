const si = require('systeminformation');
const { FrameCapture } = require('./frames.cjs');
const { RtssCapture, AdaptiveCapture } = require('./rtss.cjs');
const os = require('node:os');
const { finite } = require('./core.cjs');
const { createCpuReader, createProbe, windowsGpu, deadline } = require('./probes.cjs');
const safe = async (f) => {
    try {
        return await f();
    }
    catch {
        return null;
    }
};
const value = v => finite(v) !== null && v >= 0 ? v : null;

function createTelemetry(log) {
    const frames = new AdaptiveCapture(new RtssCapture(log), new FrameCapture(log), log);
    const readCpu = createCpuReader();
    readCpu();
    const failure = label => error => log('error', `${label}: ${error.message}`);
    const graphics = createProbe(() => si.graphics(), 3000, failure('Graphics query'));
    const temperature = createProbe(() => si.cpuTemperature(), 5000, failure('Temperature query'));
    const memory = createProbe(() => si.mem(), 2000, failure('Memory query'));
    const gpuFallback = createProbe(windowsGpu, 4000, failure('Windows GPU counters'));
    const processProbe = createProbe(() => si.processes(), 3000, failure('Process query'));
    let pingProbe = null;
    let pingHost = '';

    async function collect(s) {
        frames.sync(s);
        graphics.refresh();
        temperature.refresh();
        memory.refresh();
        if (s.host !== pingHost || !pingProbe) {
            pingHost = s.host;
            const host = s.host;
            pingProbe = createProbe(() => si.inetLatency(host), 3000, failure('Network latency'));
        }
        pingProbe.refresh();
        if (s.pid)
            processProbe.refresh();
        const adapters = graphics.read()?.controllers ?? [];
        const g = adapters.slice().sort((a, b) => (value(b.utilizationGpu) ?? -1) - (value(a.utilizationGpu) ?? -1) || (b.vram ?? 0) - (a.vram ?? 0))[0];
        const driverGpu = value(g?.utilizationGpu);
        if (driverGpu === null)
            gpuFallback.refresh();
        const fallbackGpu = driverGpu === null ? gpuFallback.read() : null;
        const p = s.pid ? processProbe.read()?.list?.find(item => item.pid === s.pid) : null;
        const mem = memory.read();
        const temp = temperature.read();
        const total = mem?.total ?? os.totalmem();
        const free = Math.min(total, Math.max(0, mem?.available ?? os.freemem()));
        return {
            cpu: readCpu(),
            ram: total > 0 ? 100 * (total - free) / total : null,
            ramUsed: total - free,
            ramTotal: total,
            gpu: driverGpu ?? fallbackGpu,
            gpuName: fallbackGpu !== null ? 'Windows · busiest GPU engine' : g?.model ?? null,
            vram: value(g?.memoryUsed) !== null && value(g?.memoryTotal) > 0 ? Math.min(100, 100 * g.memoryUsed / g.memoryTotal) : null,
            cpuTemp: value(temp?.main) > 0 ? temp.main : null,
            gpuTemp: value(g?.temperatureGpu) > 0 ? g.temperatureGpu : null,
            ping: value(pingProbe.read()),
            processCpu: value(p?.cpu),
            processRam: p ? value(p.memRss * 1024) : null,
            ...frames.read()
        };
    }

    return {
        collect,
        stop: () => frames.stop(),
        processes: async () => {
            const p = await deadline(si.processes(), 12000, 'Process query');
            return p.list.filter(x => x.pid > 0).map(x => ({ pid: x.pid, name: x.name, cpu: value(x.cpu), ram: value(x.memRss * 1024) })).sort((a, b) => (b.cpu ?? 0) - (a.cpu ?? 0) || a.name.localeCompare(b.name));
        },
        hardware: async () => {
            const [cpu, graphics, mem] = await Promise.all([safe(() => deadline(si.cpu(), 10000, 'CPU query')), safe(() => deadline(si.graphics(), 10000, 'Graphics query')), safe(() => deadline(si.mem(), 10000, 'Memory query'))]);
            return {
                cpu: cpu ? [cpu.manufacturer, cpu.brand].filter(Boolean).join(' ') : os.cpus()[0]?.model ?? 'Unknown',
                gpu: graphics?.controllers?.map(g => g.model).join(' / ') || 'Unavailable',
                ram: mem?.total ?? os.totalmem(),
                os: `${os.type()} ${os.release()}`
            };
        }
    };
}

module.exports = { createTelemetry };
