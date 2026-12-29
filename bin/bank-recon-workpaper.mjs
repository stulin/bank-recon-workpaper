#!/usr/bin/env node

import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { startLocalUiServer } from '../src/local-ui-server.js';

const HELP = [
  'bank-recon-workpaper local demo',
  '',
  'Usage:',
  '  bank-recon-workpaper [--port 3217] [--output <directory>] [--open]',
  '',
  'Options:',
  '  --port <number>     Loopback port (default: 3217; use 0 for an ephemeral port)',
  '  --output <dir>      Directory for generated XLSX/JSON files',
  '                      (default: ~/bank-recon-workpaper-output)',
  '  --open              Open the local URL in the default browser',
  '  --help              Show this help',
  '',
  'The server binds to 127.0.0.1 only, serves local files, and makes no external',
  'network calls. Press Ctrl+C to stop it.',
].join('\n');

let values;
try {
  ({ values } = parseArgs({
    options: {
      port: { type: 'string', default: '3217' },
      output: { type: 'string' },
      open: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  }));
} catch (error) {
  console.error(`Argument error: ${error.message}\n\n${HELP}`);
  process.exit(2);
}

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error('--port must be an integer from 0 to 65535');
  process.exit(2);
}

const outputDir = values.output === undefined
  ? path.join(os.homedir(), 'bank-recon-workpaper-output')
  : path.resolve(values.output);

let started;
try {
  started = await startLocalUiServer({ port, host: '127.0.0.1', outputDir });
} catch (error) {
  console.error(`Could not start local demo server: ${error.message}`);
  process.exit(1);
}

console.log('bank-recon-workpaper local demo');
console.log(`Open:   ${started.url}`);
console.log(`Output: ${started.outputDir}`);
console.log('Local only: no telemetry, no external network requests, no model calls.');
console.log('Press Ctrl+C to stop.');

if (values.open) {
  const command = process.platform === 'win32'
    ? { file: 'cmd', args: ['/c', 'start', '', started.url] }
    : process.platform === 'darwin'
      ? { file: 'open', args: [started.url] }
      : { file: 'xdg-open', args: [started.url] };
  try {
    const child = spawn(command.file, command.args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Opening the browser is best effort; the URL is printed above.
  }
}

let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  await new Promise(resolve => started.server.close(() => resolve()));
  process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
started.server.on('close', () => {
  if (!closing) process.exit(0);
});
