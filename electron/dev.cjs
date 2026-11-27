const { spawn } = require('node:child_process');
const { createServer } = require('vite');
(async () => {
    const server = await createServer();
    await server.listen();
    const child = spawn(require('electron'), ['.'], { stdio: 'inherit', env: { ...process.env, GAMEPULSE_DEV: '1' } });
    let closing = false;
    async function close(code) {
        if (closing)
            return;
        closing = true;
        child.kill();
        await server.close();
        process.exit(code || 0);
    }
    child.on('error', e => {
        console.error(e);
        close(1);
    });
    child.on('exit', close);
    process.on('SIGINT', () => close(0));
    process.on('SIGTERM', () => close(0));
})().catch(e => {
    console.error(e);
    process.exit(1);
});
