export interface Settings {
    interval: number;
    cpuLimit: number;
    gpuLimit: number;
    ramLimit: number;
    tempLimit: number;
    host: string;
    presentMon: string;
    pid: number | null;
    processName: string;
}

export type Metric = 'cpu' | 'gpu' | 'ram' | 'vram' | 'cpuTemp' | 'gpuTemp' | 'fps' | 'frameMs' | 'ping' | 'processCpu' | 'processRam';

export type Sample = Record<Metric, number | null> & {
    at: number;
    ramUsed: number;
    ramTotal: number;
    gpuName: string | null;
    captureStatus?: string;
    fpsProvider?: 'RTSS' | 'PresentMon' | null;
};

export interface Activity {
    id: string;
    at: number;
    kind: 'info' | 'alert' | 'error' | 'session';
    message: string;
}

export interface Session {
    id: string;
    name: string;
    started: number;
    ended: number;
    count: number;
    stats: Partial<Record<Metric, {
        avg: number;
        max: number;
    }>>;
    samples: Sample[];
}

export interface Snapshot {
    running: boolean;
    started: number | null;
    last: Sample | null;
    history: Sample[];
    count: number;
    previewCount: number;
    logs: Activity[];
    settings: Settings;
    sessions: Session[];
    events: number;
    overlay?: boolean;
}

export interface Process {
    pid: number;
    name: string;
    cpu: number | null;
    ram: number | null;
}

export interface Hardware {
    cpu: string;
    gpu: string;
    ram: number;
    os: string;
}

type Unsubscribe = () => void;

export interface PulseAPI {
    state(): Promise<Snapshot>;
    start(): Promise<Snapshot>;
    stop(): Promise<Snapshot>;
    saveSettings(s: Partial<Settings>): Promise<Snapshot>;
    processes(): Promise<Process[]>;
    hardware(): Promise<Hardware>;
    chooseCapture(): Promise<Snapshot>;
    retryCapture(): Promise<Snapshot>;
    exportSession(id: string): Promise<boolean>;
    deleteSession(id: string): Promise<Snapshot>;
    toggleOverlay(): Promise<boolean>;
    window(action: 'minimize' | 'maximize' | 'close'): Promise<boolean>;
    onSample(cb: (s: Sample) => void): Unsubscribe;
    onPreview(cb: (s: Sample) => void): Unsubscribe;
    onState(cb: (s: Snapshot) => void): Unsubscribe;
    onActivity(cb: (a: Activity) => void): Unsubscribe;
    onOverlay(cb: (b: boolean) => void): Unsubscribe;
    onWindow(cb: (b: boolean) => void): Unsubscribe;
}

declare global {
    interface Window {
        pulse: PulseAPI;
    }
}
export const number = (v: number | null | undefined, d = 0) => v == null || !Number.isFinite(v) ? '—' : v.toFixed(d);
export const bytes = (v: number | null | undefined) => v == null ? '—' : `${(v / 1073741824).toFixed(1)} GB`;
export const time = (v: number) => new Date(v).toLocaleTimeString('en-GB');
export const duration = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(x => String(x).padStart(2, '0')).join(':');
};
