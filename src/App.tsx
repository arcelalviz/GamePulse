import { useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
    Activity as ActivityIcon,
    ChartNoAxesCombined,
    History,
    Settings2,
    Monitor,
    Minus,
    Square,
    Copy,
    X,
    Play,
    Download,
    RefreshCw,
    ChevronRight,
    PanelTop,
    Radio,
    Search,
    ArrowLeft,
    Trash2,
    FolderOpen,
    Check,
    TriangleAlert
} from 'lucide-react';
import { PerformanceChart } from './Chart';
import { usePulse } from './usePulse';
import { bytes, duration, number, time } from './types';
import type { Activity, Hardware, Metric, Process, Session, Settings, Snapshot } from './types';

type Page = 'Overview' | 'Processes' | 'Sessions' | 'Event inspector' | 'Settings';

const nav = [
    { name: 'Overview', icon: ChartNoAxesCombined },
    { name: 'Processes', icon: Monitor },
    { name: 'Sessions', icon: History },
    { name: 'Event inspector', icon: ActivityIcon },
    { name: 'Settings', icon: Settings2 }
] as const;
const chartOptions = [
    { name: 'Utilization', metrics: ['cpu', 'gpu', 'ram'] as Metric[], unit: '%', max: 100 },
    { name: 'Frames', metrics: ['fps'] as Metric[], unit: ' FPS' },
    { name: 'Frame time', metrics: ['frameMs'] as Metric[], unit: ' ms' },
    { name: 'Latency', metrics: ['ping'] as Metric[], unit: ' ms' }
];

function Button({ children, onClick, disabled = false, primary = false, title, className = '' }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    primary?: boolean;
    title?: string;
    className?: string;
}) {
    return <button
        type="button"
        title={title}
        className={`button ${primary ? 'primary' : ''} ${className}`}
        onClick={onClick}
        disabled={disabled}
    >{children}</button>;
}

function MetricTile({ label, value, unit, detail }: {
    label: string;
    value: string;
    unit?: string;
    detail: string;
}) {
    return (
        <div className="metric">
            <span className="metric-label">{label}</span>
            <div className="metric-value">
                {value}
                {value !== '—' && unit && <small>{unit}</small>}
            </div>
            <span className="muted">{detail}</span>
        </div>
    );
}

function ActivityList({ items, limit = 100 }: {
    items: Activity[];
    limit?: number;
}) {
    return (
        <div className="activity-list">
            {!items.length && <p className="empty">No events recorded.</p>}
            {items.slice(0, limit).map(a => <div className="event-row" key={a.id}>
                <time>{time(a.at)}</time>
                <span className={`event-kind ${a.kind}`}>{a.kind}</span>
                <span className="selectable">{a.message}</span>
            </div>)}
        </div>
    );
}

function Titlebar() {
    const [maximized, setMaximized] = useState(false);
    useEffect(() => window.pulse.onWindow(setMaximized), []);
    return (
        <header className="titlebar">
            <div className="brand">
                <ActivityIcon size={19} />
                <strong>GamePulse</strong>
                <span> / Desktop</span>
            </div>
            <div className="window-controls">
                <button aria-label="Minimize" onClick={() => void window.pulse.window('minimize')}><Minus /></button>
                <button
                    aria-label={maximized ? 'Restore' : 'Maximize'}
                    onClick={() => void window.pulse.window('maximize')}
                >{maximized ? <Copy /> : <Square />}</button>
                <button
                    aria-label="Close"
                    className="close"
                    onClick={() => void window.pulse.window('close')}
                ><X /></button>
            </div>
        </header>
    );
}

function Overview({ s, now }: {
    s: Snapshot;
    now: number;
}) {
    const [chart, setChart] = useState(0);
    const a = s.last;
    const option = chartOptions[chart];
    const lag = a ? now - a.at : 0;
    return (
        <>
            <section className="metric-strip">
                <MetricTile
                    label="Frame rate"
                    value={number(a?.fps, 1)}
                    unit="FPS"
                    detail={!s.settings.pid ? 'Select a game process' : a?.fps == null ? (a?.captureStatus ?? 'Waiting for frame data') : `${a.fpsProvider ?? 'Frame capture'} · selected process`}
                />
                <MetricTile
                    label="CPU utilization"
                    value={number(a?.cpu)}
                    unit="%"
                    detail={`Temperature ${number(a?.cpuTemp)}°C`}
                />
                <MetricTile
                    label="GPU utilization"
                    value={number(a?.gpu)}
                    unit="%"
                    detail={a?.gpuName ?? 'Waiting for GPU telemetry'}
                />
                <MetricTile
                    label="Memory load"
                    value={number(a?.ram)}
                    unit="%"
                    detail={`${bytes(a?.ramUsed)} / ${bytes(a?.ramTotal)}`}
                />
            </section>
            <section className="workspace">
                <div className="chart-pane">
                    <div className="section-header">
                        <div>
                            <h2>Performance history</h2>
                            <p>Last 180 samples · actual readings</p>
                        </div>
                        <select
                            aria-label="Chart metric"
                            value={chart}
                            onChange={e => setChart(Number(e.target.value))}
                        >{chartOptions.map((c, i) => <option
                            key={c.name}
                            value={i}
                        >{c.name}</option>)}</select>
                    </div>
                    <div className="legend">
                        {option.metrics.map((k, i) => <span key={k}>
                            <i className={`line-key line-${i}`} />
                            {k === 'ram' ? 'Memory' : k.toUpperCase()}
                        </span>)}
                    </div>
                    {s.history.length ? <PerformanceChart
                        samples={s.history}
                        metrics={option.metrics}
                        unit={option.unit}
                        max={option.max}
                    /> : <div className="chart empty-chart">
                        <Radio size={24} />
                        <strong>Waiting for telemetry</strong>
                        <span>Collecting live data. Start a session to save readings.</span>
                    </div>}
                    <div className="secondary-metrics">
                        <MetricTile
                            label="Frame time"
                            value={number(a?.frameMs, 1)}
                            unit="ms"
                            detail="Present interval · selected process"
                        />
                        <MetricTile
                            label="Network latency"
                            value={number(a?.ping)}
                            unit="ms"
                            detail={s.settings.host}
                        />
                        <MetricTile
                            label="VRAM load"
                            value={number(a?.vram)}
                            unit="%"
                            detail={`GPU temp ${number(a?.gpuTemp)}°C`}
                        />
                    </div>
                </div>
                <aside className="activity-pane">
                    <div className="section-header">
                        <div>
                            <h2>Session activity</h2>
                            <p>Live event stream</p>
                        </div>
                        <span className="mono muted">{s.events}</span>
                    </div>
                    <ActivityList items={s.logs} limit={12} />
                </aside>
            </section>
            <section className="process-summary">
                <div>
                    <h2>Capture target</h2>
                    <p className="selectable">
                        {s.settings.processName}
                        {s.settings.pid ? ` · PID ${s.settings.pid}` : ''}
                    </p>
                </div>
                <MetricTile
                    label="Process CPU"
                    value={number(a?.processCpu, 1)}
                    unit="%"
                    detail="Selected process"
                />
                <MetricTile label="Process memory" value={bytes(a?.processRam)} detail="Resident memory" />
            </section>
            <div className="footnote">{s.running && lag > 6000 ? 'Waiting for slow hardware or network query. ' : ''}A dash means the sensor or capture source is unavailable or still initializing. CPU and RAM are system-wide. GPU and temperature depend on driver support. Latency measures the configured host, not the game server.</div>
        </>
    );
}

function Processes({ s, onSelect, onError }: {
    s: Snapshot;
    onSelect: (p: Process | null) => void;
    onError: (e: string) => void;
}) {
    const [list, setList] = useState<Process[]>([]);
    const [loading, setLoading] = useState(true);
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<'cpu' | 'name' | 'ram'>('cpu');
    const refresh = () => {
        setLoading(true);
        window.pulse.processes().then(setList).catch(e => onError(e.message)).finally(() => setLoading(false));
    };
    useEffect(() => {
        refresh();
    }, []);
    const filtered = useMemo(() => list.filter(p => `${p.name} ${p.pid}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : (b[sort] ?? 0) - (a[sort] ?? 0)), [list, query, sort]);
    return (
        <>
            <div className="section-header">
                <div className="search">
                    <Search size={16} />
                    <input
                        placeholder="Search process name or PID"
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                    />
                </div>
                <div className="actions">
                    <Button disabled={s.running} onClick={() => onSelect(null)}>System-wide</Button>
                    <Button onClick={refresh} disabled={loading}><RefreshCw size={15} /> {loading ? 'Refreshing' : 'Refresh'}</Button>
                </div>
            </div>
            <p className="muted">
                {s.running ? 'Stop monitoring to change the capture target.' : 'Select a running game or application to track its resource usage.'}
            </p>
            <div className="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>
                                <button onClick={() => setSort('name')}>Process name</button>
                            </th>
                            <th>PID</th>
                            <th>
                                <button onClick={() => setSort('cpu')}>CPU</button>
                            </th>
                            <th>
                                <button onClick={() => setSort('ram')}>Memory</button>
                            </th>
                            <th>Target</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filtered.slice(0, 500).map(p => <tr
                            key={p.pid}
                            className={s.settings.pid === p.pid ? 'selected' : ''}
                        >
                            <td className="selectable">{p.name}</td>
                            <td className="mono">{p.pid}</td>
                            <td>{number(p.cpu, 1)}{p.cpu == null ? '' : '%'}</td>
                            <td>{bytes(p.ram)}</td>
                            <td>
                                <Button
                                    disabled={s.running || s.settings.pid === p.pid}
                                    onClick={() => onSelect(p)}
                                >
                                    {s.settings.pid === p.pid ? <><Check size={14} /> Selected</> : <>Select <ChevronRight size={14} /></>}
                                </Button>
                            </td>
                        </tr>)}
                    </tbody>
                </table>
                {loading && !list.length && <div className="loading">Reading running processes…</div>}
                {!loading && !filtered.length && <div className="empty">No matching processes.</div>}
            </div>
        </>
    );
}

function Sessions({ s, task, action }: {
    s: Snapshot;
    task: (fn: () => Promise<unknown>) => Promise<void>;
    action: (fn: () => Promise<Snapshot>) => Promise<void>;
}) {
    const [selected, setSelected] = useState<string | null>(null);
    const [confirm, setConfirm] = useState(false);
    const session = s.sessions.find(x => x.id === selected);
    if (session)
        return <SessionDetail session={session} back={() => {
            setSelected(null);
            setConfirm(false);
        }} exportCsv={() => void task(() => window.pulse.exportSession(session.id))} confirm={confirm} remove={() => {
            if (!confirm) {
                setConfirm(true);
                return;
            }
            void action(() => window.pulse.deleteSession(session.id));
            setSelected(null);
            setConfirm(false);
        }} />;
    return (
        <>
            <div className="section-header">
                <div>
                    <h2>Recorded sessions</h2>
                    <p>Saved locally · latest 30 sessions · 7,200 retained readings each</p>
                </div>
                <span className="mono muted">{s.sessions.length} sessions</span>
            </div>
            {!s.sessions.length ? <div className="empty-state">
                <History size={28} />
                <h2>No recorded sessions</h2>
                <p>Start and stop a monitoring session to save its performance history.</p>
            </div> : <table>
                <thead>
                    <tr>
                        <th>Capture target</th>
                        <th>Started</th>
                        <th>Duration</th>
                        <th>Avg FPS</th>
                        <th>Readings</th>
                        <th />
                    </tr>
                </thead>
                <tbody>
                    {s.sessions.map(r => <tr key={r.id}>
                        <td>{r.name}</td>
                        <td className="mono">{new Date(r.started).toLocaleString()}</td>
                        <td className="mono">{duration(r.ended - r.started)}</td>
                        <td>{number(r.stats.fps?.avg, 1)}</td>
                        <td>{r.count}</td>
                        <td>
                            <Button onClick={() => setSelected(r.id)}>Inspect <ChevronRight size={14} /></Button>
                        </td>
                    </tr>)}
                </tbody>
            </table>}
        </>
    );
}

function SessionDetail({ session, back, exportCsv, confirm, remove }: {
    session: Session;
    back: () => void;
    exportCsv: () => void;
    confirm: boolean;
    remove: () => void;
}) {
    return (
        <>
            <div className="section-header">
                <Button onClick={back}><ArrowLeft size={15} /> Sessions</Button>
                <div className="actions">
                    <Button onClick={exportCsv} disabled={!session.count}><Download size={15} /> Export CSV</Button>
                    <Button onClick={remove}>
                        <Trash2 size={15} />
                        {confirm ? 'Confirm removal' : 'Remove'}
                    </Button>
                </div>
            </div>
            <h2>{session.name}</h2>
            <p className="muted mono">{new Date(session.started).toLocaleString()} · {duration(session.ended - session.started)}</p>
            <div className="metric-strip">
                <MetricTile
                    label="Average FPS"
                    value={number(session.stats.fps?.avg, 1)}
                    detail="Sample average"
                />
                <MetricTile
                    label="Peak CPU"
                    value={number(session.stats.cpu?.max)}
                    unit="%"
                    detail="Recorded maximum"
                />
                <MetricTile
                    label="Peak GPU"
                    value={number(session.stats.gpu?.max)}
                    unit="%"
                    detail="Recorded maximum"
                />
                <MetricTile
                    label="Peak RAM"
                    value={number(session.stats.ram?.max)}
                    unit="%"
                    detail="Recorded maximum"
                />
            </div>
            <PerformanceChart
                samples={session.samples.slice(-1800)}
                metrics={['cpu', 'gpu', 'ram']}
                unit="%"
                max={100}
            />
            <p className="muted">Chart shows up to 1,800 recent readings; export includes up to 7,200 retained readings.</p>
        </>
    );
}

function SettingsPage({ s, action }: {
    s: Snapshot;
    action: (fn: () => Promise<Snapshot>) => Promise<void>;
}) {
    const [draft, setDraft] = useState<Settings>(s.settings);
    useEffect(() => setDraft(s.settings), [s.settings.interval, s.settings.host, s.settings.cpuLimit, s.settings.gpuLimit, s.settings.ramLimit, s.settings.tempLimit, s.settings.presentMon, s.settings.pid, s.settings.processName]);
    const set = (k: keyof Settings, v: string | number) => setDraft(old => ({ ...old, [k]: v }));
    const save = (e: FormEvent) => {
        e.preventDefault();
        const { interval, cpuLimit, gpuLimit, ramLimit, tempLimit, host } = draft;
        void action(() => window.pulse.saveSettings({ interval, cpuLimit, gpuLimit, ramLimit, tempLimit, host }));
    };
    return (
        <form className="settings-form" onSubmit={save}>
            <section>
                <h2>Sampling & network</h2>
                <p>Control collection frequency and latency target.</p>
                <label>Sampling interval<select
                    value={draft.interval}
                    onChange={e => set('interval', Number(e.target.value))}
                >
                    {[1000, 2000, 3000, 5000].map(n => <option key={n} value={n}>{n / 1000} second{n > 1000 ? 's' : ''}</option>)}
                </select></label>
                <label>Ping host<input
                    required
                    pattern="[a-zA-Z0-9][a-zA-Z0-9.\-]*"
                    maxLength={253}
                    value={draft.host}
                    onChange={e => set('host', e.target.value)}
                /></label>
            </section>
            <section>
                <h2>Performance thresholds</h2>
                <p>Alerts fire when a reading crosses its threshold and reset with hysteresis.</p>
                {([
                    ['cpuLimit', 'CPU utilization (%)', 50, 100],
                    ['gpuLimit', 'GPU utilization (%)', 50, 100],
                    ['ramLimit', 'Memory utilization (%)', 50, 100],
                    ['tempLimit', 'Temperature (°C)', 60, 100]
                ] as const).map(([k, label, min, max]) => <label key={k}>
                    {label}
                    <input
                        type="number"
                        min={min}
                        max={max}
                        required
                        value={draft[k]}
                        onChange={e => set(k, Number(e.target.value))}
                    />
                </label>)}
            </section>
            <section>
                <h2>Frame capture</h2>
                <p>RTSS is preferred automatically when it supplies fresh frame data. Keep RTSS running and select your game process. PresentMon is an optional fallback.</p>
                <div className="capture-path selectable">{s.settings.presentMon || 'No optional PresentMon executable selected'}</div>
                <p className="selectable" role="status">{s.last?.captureStatus ?? 'Waiting for telemetry'}</p>
                <div className="actions">
                    <Button
                        disabled={s.running}
                        onClick={() => void action(() => window.pulse.chooseCapture())}
                    ><FolderOpen size={15} /> Choose executable</Button>
                    <Button
                        disabled={s.running || !s.settings.presentMon}
                        onClick={() => void action(() => window.pulse.saveSettings({ presentMon: '' }))}
                    >Disconnect</Button>
                    <Button
                        disabled={!s.settings.pid}
                        onClick={() => void action(() => window.pulse.retryCapture())}
                    ><RefreshCw size={15} /> Restart capture</Button>
                </div>
            </section>
            <button type="submit" className="button primary">Save settings</button>
        </form>
    );
}

function Inspector({ s }: {
    s: Snapshot;
}) {
    const [filter, setFilter] = useState('all');
    return (
        <>
            <div className="section-header">
                <div>
                    <h2>Event-driven runtime</h2>
                    <p>Inspect actual event dispatches and subscribers. Preview samples are not saved until recording starts.</p>
                </div>
                <select aria-label="Event filter" value={filter} onChange={e => setFilter(e.target.value)}>{['all', 'session', 'alert', 'info', 'error'].map(v => <option key={v}>{v}</option>)}</select>
            </div>
            <div className="event-flow">
                <div>
                    <span>01 / Publisher</span>
                    <strong>Timer & user input</strong>
                    <code>setTimeout · onClick</code>
                </div>
                <ChevronRight />
                <div>
                    <span>02 / Event bus</span>
                    <strong>Node EventEmitter</strong>
                    <code>emit · on</code>
                </div>
                <ChevronRight />
                <div>
                    <span>03 / Subscriber</span>
                    <strong>React renderer</strong>
                    <code>IPC · useEffect</code>
                </div>
            </div>
            <div className="metric-strip three">
                <MetricTile label="Telemetry events" value={String(s.count + s.previewCount)} detail="telemetry:sample / preview" />
                <MetricTile label="Activity events" value={String(s.events)} detail="activity:event" />
                <MetricTile
                    label="Session state"
                    value={s.running ? 'Live' : 'Idle'}
                    detail="session:state"
                />
            </div>
            <ActivityList items={s.logs.filter(a => filter === 'all' || a.kind === filter)} />
        </>
    );
}

const pages: Record<Page, string> = {
    Overview: 'Live system telemetry and gaming session activity.',
    Processes: 'Choose which running application to monitor.',
    Sessions: 'Review and export locally recorded telemetry.',
    'Event inspector': 'Observe JavaScript events as they occur.',
    Settings: 'Configure sampling, alerts and capture sources.'
};

export function App() {
    const p = usePulse();
    const [page, setPage] = useState<Page>('Overview');
    const [hardware, setHardware] = useState<Hardware | null>(null);
    const s = p.state;
    const startStop = () => {
        if (!s || p.pending)
            return;
        void p.action(s.running ? window.pulse.stop : window.pulse.start);
    };
    useEffect(() => {
        window.pulse.hardware().then(setHardware).catch(() => { });
    }, []);
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                startStop();
            }
            if ((e.ctrlKey || e.metaKey) && /^[1-5]$/.test(e.key)) {
                e.preventDefault();
                setPage(nav[Number(e.key) - 1].name);
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [s?.running, p.pending, s !== null]);
    return (
        <div className="shell">
            <Titlebar />
            <div className="body">
                <nav className="sidebar">
                    <div className="nav-label">WORKSPACE</div>
                    {nav.map(({ name, icon: Icon }, i) => <button
                        key={name}
                        className={page === name ? 'nav active' : 'nav'}
                        aria-current={page === name ? 'page' : undefined}
                        onClick={() => setPage(name)}
                    >
                        <Icon size={17} />
                        <span>{name}</span>
                        <kbd>{i + 1}</kbd>
                    </button>)}
                    <div className="sidebar-bottom">
                        <div className="nav-label">THIS DEVICE</div>
                        <strong className="selectable">{hardware?.cpu ?? 'Reading hardware…'}</strong>
                        <span className="selectable muted">{hardware?.gpu ?? 'Graphics adapter'}</span>
                        <span className="muted">{hardware ? bytes(hardware.ram) : '—'} memory</span>
                        <div className="divider" />
                        <Button
                            className="overlay-button"
                            title="Ctrl + Shift + O · show on the display containing your cursor"
                            onClick={() => void p.toggleOverlay()}
                            disabled={p.overlayPending}
                        >
                            <PanelTop size={16} />
                            {p.overlay ? 'Hide overlay' : 'Show overlay'}
                        </Button>
                        <span className="muted version">GAMEPULSE / 5.0</span>
                    </div>
                </nav>
                <main>
                    <div className="page-header">
                        <div>
                            <div className="breadcrumb">Workspace <ChevronRight size={12} /> {page}</div>
                            <h1>{page === 'Overview' ? 'Performance overview' : page}</h1>
                            <p>{pages[page]}</p>
                        </div>
                        <div className="actions">
                            <Button
                                onClick={() => void p.task(() => window.pulse.exportSession('current'))}
                                disabled={!s?.count}
                            ><Download size={16} /> CSV</Button>
                            <Button primary={!s?.running} onClick={startStop} disabled={!s || p.pending}>{s?.running ? <Square size={16} /> : <Play size={16} />} {p.pending ? 'Working…' : s?.running ? 'Stop session' : 'Start session'}</Button>
                        </div>
                    </div>
                    {p.error && <div className="error-banner" role="alert">
                        <TriangleAlert size={17} />
                        <span className="selectable">{p.error}</span>
                        <Button onClick={() => p.setError('')}><X size={14} /></Button>
                    </div>}
                    {!s ? <div className="empty-state">
                        <Radio size={24} />
                        <h2>Connecting to local service</h2>
                        <Button onClick={() => void p.load()}>Retry connection</Button>
                    </div> : <div className="page-content">
                        {page === 'Overview' ? <Overview s={s} now={p.now} /> : page === 'Processes' ? <Processes
                            s={s}
                            onError={p.setError}
                            onSelect={proc => void p.action(() => window.pulse.saveSettings({ pid: proc?.pid ?? null, processName: proc?.name ?? 'System-wide' }))}
                        /> : page === 'Sessions' ? <Sessions
                            s={s}
                            task={p.task}
                            action={p.action}
                        /> : page === 'Event inspector' ? <Inspector s={s} /> : <SettingsPage
                            s={s}
                            action={p.action}
                        />}
                    </div>}
                </main>
            </div>
            <footer>
                <span className={s?.running ? 'status running' : 'status'}>
                    <i />
                    {s?.running ? 'Recording' : 'Live preview'}
                </span>
                <span className="mono">
                    {duration(s?.started ? s.running ? p.now - s.started : (s.sessions[0]?.ended ?? s.started) - s.started : 0)}
                </span>
                <span>{s?.count ?? 0} readings</span>
                <span className="footer-right">Local telemetry <span className="muted">·</span> <kbd>Ctrl ↵</kbd> Start / stop</span>
            </footer>
        </div>
    );
}

