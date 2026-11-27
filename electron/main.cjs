const { app, BrowserWindow, ipcMain, dialog, Menu, screen, globalShortcut } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Core, defaults, validateSettings, writeJson, csv } = require('./core.cjs');
const { createTelemetry } = require('./telemetry.cjs');
let win, overlay, core, telemetry, previewTimer, quitting = false, storage = Promise.resolve();
const dev = process.env.GAMEPULSE_DEV === '1' && !app.isPackaged;
const url = dev ? 'http://127.0.0.1:5173' : null;
const read = async (file, fallback) => {
    try {
        return JSON.parse(await fs.readFile(file, 'utf8'));
    }
    catch {
        return fallback;
    }
};
const dataFile = name => path.join(app.getPath('userData'), name + '.json');
const persist = (name, data) => {
    const copy = structuredClone(data);
    const next = storage.catch(() => { }).then(() => writeJson(dataFile(name), copy));
    storage = next;
    return next;
};

function broadcast(channel, data) {
    for (const w of [win, overlay])
        if (w && !w.isDestroyed() && !w.webContents.isDestroyed())
            w.webContents.send(channel, data);
}

function setupWindow(w, mode) {
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', e => e.preventDefault());
    w.webContents.on('will-attach-webview', e => e.preventDefault());
    if (mode === 'overlay')
        return w.loadFile(path.join(__dirname, 'overlay.html'));
    if (dev)
        return w.loadURL(`${url}/#${mode}`);
    else
        return w.loadFile(path.join(__dirname, '../dist/index.html'), { hash: mode });
}

const prefs = {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true
};

function createWindow() {
    win = new BrowserWindow({
        width: 1320,
        height: 850,
        minWidth: 900,
        minHeight: 620,
        backgroundColor: '#141415',
        frame: false,
        show: false,
        webPreferences: prefs
    });
    win.once('ready-to-show', () => win.show());
    win.on('maximize', () => broadcast('window:state', true));
    win.on('unmaximize', () => broadcast('window:state', false));
    win.on('closed', () => {
        win = null;
        if (overlay && !overlay.isDestroyed())
            overlay.close();
        app.quit();
    });
    setupWindow(win, 'main').catch(error => {
        console.error('Main window failed to load:', error);
    });
}

async function toggleOverlay() {
    if (quitting)
        return false;
    if (overlay && !overlay.isDestroyed()) {
        overlay.close();
        return false;
    }
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const w = new BrowserWindow({
        width: 368,
        height: 122,
        x: Math.max(area.x, area.x + area.width - 388),
        y: area.y + 20,
        frame: false,
        resizable: false,
        movable: false,
        show: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        focusable: false,
        backgroundColor: '#141415',
        webPreferences: { ...prefs, backgroundThrottling: false }
    });
    overlay = w;
    w.setIgnoreMouseEvents(true);
    w.setAlwaysOnTop(true, 'screen-saver');
    w.on('show', () => {
        if (!w.isDestroyed())
            w.setAlwaysOnTop(true, 'screen-saver');
    });
    w.on('closed', () => {
        if (overlay === w) {
            overlay = null;
            core.log('info', 'Overlay closed');
            broadcast('overlay:state', false);
        }
    });
    try {
        await setupWindow(w, 'overlay');
        if (w.isDestroyed() || overlay !== w)
            return false;
        w.showInactive();
        w.moveTop();
        core.log('info', 'Overlay visible on selected display');
        broadcast('overlay:state', true);
        return true;
    }
    catch (error) {
        if (!w.isDestroyed())
            w.destroy();
        core.log('error', `Overlay: ${error.message}`);
        throw error;
    }
}

function register(channel, fn, allowOverlay = false) {
    ipcMain.handle(channel, async (event, ...args) => {
        const isMain = win && !win.isDestroyed() && event.sender === win.webContents;
        const isOverlay = overlay && !overlay.isDestroyed() && event.sender === overlay.webContents;
        if (!isMain && !(allowOverlay && isOverlay))
            throw Error('Unauthorized request');
        if (event.senderFrame !== event.sender.mainFrame)
            throw Error('Unauthorized frame');
        return fn(...args);
    });
}

app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    let settings = defaults;
    try {
        settings = validateSettings(await read(dataFile('settings'), defaults), defaults);
    }
    catch { }
    telemetry = createTelemetry((kind, msg) => core.log(kind, msg));
    core = new Core(telemetry.collect, s => persist('sessions', s), settings);
    const sessions = await read(dataFile('sessions'), []);
    core.sessions = Array.isArray(sessions) ? sessions.slice(0, 30) : [];
    for (const [event, channel] of [
        ['telemetry:sample', 'telemetry:sample'],
        ['telemetry:preview', 'telemetry:preview'],
        ['session:state', 'session:state'],
        ['activity:event', 'activity:event']
    ])
        core.on(event, v => broadcast(channel, v));
    core.log('info', 'Event bus ready');
    register('state:get', () => ({ ...core.snapshot(), overlay: !!overlay }), true);
    register('session:start', () => {
        core.start();
        return core.snapshot();
    });
    register('session:stop', async () => {
        await core.stop();
        return core.snapshot();
    });
    register('settings:save', async (input) => {
        if (!input || typeof input !== 'object')
            throw Error('Invalid settings');
        const next = validateSettings(input, core.settings);
        if (core.running && (next.pid !== core.settings.pid || next.presentMon !== core.settings.presentMon))
            throw Error('Stop the session before changing capture source.');
        if (next.presentMon !== core.settings.presentMon && next.presentMon)
            throw Error('Use the executable picker.');
        await persist('settings', next);
        if (next.pid !== core.settings.pid || next.presentMon !== core.settings.presentMon)
            telemetry.stop();
        core.settings = next;
        core.log('info', 'Settings updated');
        core.state();
        return core.snapshot();
    });
    register('process:list', () => telemetry.processes());
    register('hardware:get', () => telemetry.hardware());
    register('capture:choose', async () => {
        if (core.running)
            throw Error('Stop the session first.');
        const result = await dialog.showOpenDialog(win, {
            title: 'Select PresentMon console executable',
            properties: ['openFile'],
            filters: [{ name: 'PresentMon executable', extensions: ['exe'] }]
        });
        if (result.canceled)
            return core.snapshot();
        const file = result.filePaths[0];
        if (!/^presentmon.*\.exe$/i.test(path.basename(file)))
            throw Error('Choose the PresentMon console executable.');
        core.settings = { ...core.settings, presentMon: file };
        await persist('settings', core.settings);
        core.log('info', 'Frame capture source connected');
        core.state();
        return core.snapshot();
    });
    register('capture:retry', () => {
        telemetry.stop();
        core.log('info', 'Frame capture restart requested');
        return core.snapshot();
    });
    register('sessions:export', async (id) => {
        const s = core.sessions.find(x => x.id === id);
        const samples = id === 'current' ? core.samples : s?.samples;
        if (!samples?.length)
            throw Error('No readings to export.');
        const result = await dialog.showSaveDialog(win, {
            defaultPath: 'GamePulse-' + new Date().toISOString().slice(0, 10) + '.csv',
            filters: [{ name: 'CSV', extensions: ['csv'] }]
        });
        if (result.canceled)
            return false;
        await fs.writeFile(result.filePath, csv(samples), 'utf8');
        core.log('info', 'Session CSV exported');
        return true;
    });
    register('sessions:delete', async (id) => {
        core.sessions = core.sessions.filter(s => s.id !== id);
        await persist('sessions', core.sessions);
        core.log('info', 'Session removed');
        core.state();
        return core.snapshot();
    });
    register('overlay:toggle', toggleOverlay);
    register('window:action', action => {
        if (action === 'minimize')
            win.minimize();
        else if (action === 'maximize')
            win.isMaximized() ? win.unmaximize() : win.maximize();
        else if (action === 'close')
            win.close();
        return win && !win.isDestroyed() ? win.isMaximized() : false;
    });
    createWindow();
    const preview = async () => {
        if (quitting)
            return;
        await core.preview();
        if (!quitting)
            previewTimer = setTimeout(preview, core.settings.interval);
    };
    void preview();
    if (!globalShortcut.register('CommandOrControl+Shift+O', () => {
        toggleOverlay().catch(error => core.log('error', error.message));
    }))
        core.log('info', 'Overlay shortcut unavailable; use the sidebar button');
    app.on('activate', () => {
        if (!win)
            createWindow();
    });
}).catch(e => {
    console.error(e);
    app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', e => {
    if (quitting)
        return;
    e.preventDefault();
    quitting = true;
    clearTimeout(previewTimer);
    globalShortcut.unregisterAll();
    telemetry?.stop();
    Promise.resolve(core?.stop()).catch(console.error).then(() => storage.catch(console.error)).finally(() => app.quit());
});
