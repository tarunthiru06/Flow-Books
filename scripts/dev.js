/**
 * Single-command full-stack launcher for Folio Books.
 * Starts both Backend (Express on :5000) and Frontend (Vite on :5173) together,
 * forwarding logs cleanly and shutting both down on Ctrl+C.
 */
const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const procs = [
  { name: 'backend', cwd: path.join(root, 'backend'), args: ['run', 'dev'] },
  { name: 'frontend', cwd: path.join(root, 'frontend'), args: ['run', 'dev'] },
].map((svc) => {
  const child = spawn(npmCmd, svc.args, {
    cwd: svc.cwd,
    stdio: 'inherit',
    shell: isWin,
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${svc.name}] exited with code ${code}`);
    }
  });
  return child;
});

function shutdown() {
  for (const p of procs) {
    try {
      if (isWin && p.pid) {
        spawn('taskkill', ['/pid', String(p.pid), '/f', '/t'], { stdio: 'ignore' });
      } else {
        p.kill('SIGTERM');
      }
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
