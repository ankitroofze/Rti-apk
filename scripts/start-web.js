const { spawn } = require('child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const expo = spawn(command, ['expo', 'start', '--web'], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

const stop = () => {
  expo.kill();
};

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
expo.on('exit', (code) => {
  process.exit(code ?? 0);
});
