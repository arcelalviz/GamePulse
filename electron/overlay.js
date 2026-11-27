const get = id => document.getElementById(id);
let lastAt = 0;
let running = false;
let connected = false;

function render(sample) {
    if (!sample || sample.at < lastAt)
        return;
    lastAt = sample.at;
    for (const key of ['fps', 'cpu', 'gpu', 'ram']) {
        const value = sample[key];
        get(key).textContent = Number.isFinite(value) ? `${Math.round(value)}${key === 'fps' ? '' : '%'}` : '—';
    }
}

function status() {
    get('status').textContent = !connected ? 'Connecting' : !lastAt || Date.now() - lastAt > 12000 ? 'Waiting for data' : running ? 'Recording' : 'Live preview';
}

function state(snapshot) {
    connected = true;
    running = snapshot.running;
    get('target').textContent = snapshot.settings.processName;
    render(snapshot.last);
    status();
}

const subscriptions = [
    window.pulse.onState(state),
    window.pulse.onSample(sample => { render(sample); status(); }),
    window.pulse.onPreview(sample => { render(sample); status(); })
];

window.pulse.state().then(state).catch(() => { get('status').textContent = 'Connection failed'; });
const timer = setInterval(status, 1000);
window.addEventListener('beforeunload', () => {
    clearInterval(timer);
    subscriptions.forEach(unsubscribe => unsubscribe());
}, { once: true });
