const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const proxy = spawn(process.execPath, ['proxy.js'], { cwd: root, stdio: 'inherit' });
const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const expo = spawn(command, ['expo', 'start', '--web'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

const stop = () => {
  proxy.kill();
  expo.kill();
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
expo.on('exit', (code) => {
  proxy.kill();
  process.exit(code ?? 0);
});
