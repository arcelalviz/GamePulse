const os = require('node:os');
const { execFile } = require('node:child_process');

function createCpuReader(read = os.cpus) {
    let previous = null;
    return () => {
        const totals = read().reduce((acc, cpu) => {
            acc.idle += cpu.times.idle;
            acc.total += Object.values(cpu.times).reduce((sum, n) => sum + n, 0);
            return acc;
        }, { idle: 0, total: 0 });
        const prior = previous;
        previous = totals;
        if (!prior || totals.total <= prior.total)
            return null;
        return Math.max(0, Math.min(100, 100 * (1 - (totals.idle - prior.idle) / (totals.total - prior.total))));
    };
}

function createProbe(query, interval, onFailure = () => {}, clock = Date.now) {
    let pending = false;
    let lastAttempt = -Infinity;
    let lastSuccess = -Infinity;
    let result = null;
    let failed = false;
    return {
        refresh() {
            if (pending || clock() - lastAttempt < interval)
                return;
            pending = true;
            lastAttempt = clock();
            Promise.resolve().then(query).then(value => {
                result = value;
                lastSuccess = clock();
                failed = false;
            }).catch(error => {
                result = null;
                if (!failed)
                    onFailure(error);
                failed = true;
            }).finally(() => {
                pending = false;
            });
        },
        read() {
            return clock() - lastSuccess <= Math.max(15000, interval * 3) ? result : null;
        }
    };
}

function busiestEngine(rows) {
    const engines = new Map();
    for (const row of Array.isArray(rows) ? rows : [rows]) {
        const name = row?.Name;
        const usage = Number(row?.UtilizationPercentage);
        if (typeof name !== 'string' || !/^pid_\d+_/i.test(name) || row.UtilizationPercentage == null || !Number.isFinite(usage) || usage < 0)
            continue;
        const key = name.replace(/^pid_\d+_/i, '').toLowerCase();
        engines.set(key, (engines.get(key) ?? 0) + usage);
    }
    return engines.size ? Math.min(100, Math.max(...engines.values())) : null;
}

function windowsGpu() {
    if (process.platform !== 'win32')
        return Promise.resolve(null);
    const script = "$ErrorActionPreference='Stop'; Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine | Select-Object Name,UtilizationPercentage | ConvertTo-Json -Compress";
    return new Promise((resolve, reject) => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
            if (error)
                return reject(error);
            try {
                resolve(stdout.trim() ? busiestEngine(JSON.parse(stdout)) : null);
            }
            catch (error) {
                reject(error);
            }
        });
    });
}

function deadline(promise, ms, label) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(`${label} timed out. Try refreshing.`)), ms);
    })]).finally(() => clearTimeout(timer));
}

module.exports = { createCpuReader, createProbe, busiestEngine, windowsGpu, deadline };
