const { contextBridge, ipcRenderer } = require('electron');
const invoke = channel => (...args) => ipcRenderer.invoke(channel, ...args);
const subscribe = channel => callback => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
};
contextBridge.exposeInMainWorld('pulse', {
    state: invoke('state:get'),
    start: invoke('session:start'),
    stop: invoke('session:stop'),
    saveSettings: invoke('settings:save'),
    processes: invoke('process:list'),
    hardware: invoke('hardware:get'),
    chooseCapture: invoke('capture:choose'),
    retryCapture: invoke('capture:retry'),
    exportSession: invoke('sessions:export'),
    deleteSession: invoke('sessions:delete'),
    toggleOverlay: invoke('overlay:toggle'),
    window: invoke('window:action'),
    onSample: subscribe('telemetry:sample'),
    onPreview: subscribe('telemetry:preview'),
    onState: subscribe('session:state'),
    onActivity: subscribe('activity:event'),
    onOverlay: subscribe('overlay:state'),
    onWindow: subscribe('window:state')
});
