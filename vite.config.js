import { spawn } from 'node:child_process';
import { defineConfig } from 'vite';

const HELPER_PORT = 8765;
const helper = `http://127.0.0.1:${HELPER_PORT}`;

// `npm run dev` also starts server.py, which looks after the imported folder
const startHelper = {
  name: 'taryl-helper',
  apply: 'serve',
  configureServer(server) {
    const child = spawn('python3', ['server.py', '--port', HELPER_PORT, '--imported', 'imported', '--idle', '0'],
      { cwd: server.config.root, stdio: 'inherit' });
    const stop = () => child.kill();
    server.httpServer?.once('close', stop);
    process.once('exit', stop);
  },
};

export default defineConfig({
  base: './',
  plugins: [startHelper],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/imported/**', '**/Taryl.app/**'] },
    // changeOrigin rewrites the Host header: the helper refuses any host but its own
    proxy: Object.fromEntries(['/api', '/imported', '/thumb'].map(p => [p, { target: helper, changeOrigin: true }])),
  },
});
