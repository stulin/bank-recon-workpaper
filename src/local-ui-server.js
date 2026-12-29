// Local-only web demo server. Binds to loopback, uses no external services, and
// exposes only uploaded/sample inputs plus artifacts created by this process.

import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_NAME, ENGINE_VERSION, MAX_INPUT_BYTES } from './constants.js';
import { explainUnmatchedFromArgs, runReconciliation } from './service.js';
import { inspectTableFile } from './import.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_JSON_BYTES = 1_048_576;
const MAX_ARTIFACT_RUNS = 50;
const TEMPLATE_FILES = Object.freeze({
  bank: { csv: 'bank-statement.csv', xlsx: 'bank-statement.xlsx' },
  ledger: { csv: 'general-ledger.csv', xlsx: 'general-ledger.xlsx' },
});

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, status, contentType, text) {
  const body = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function authorized(req, token) {
  const supplied = req.headers['x-bank-recon-token'];
  if (typeof supplied !== 'string') return false;
  const left = Buffer.from(supplied, 'utf8');
  const right = Buffer.from(token, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    const failOnce = error => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        failOnce(new HttpError(413, 'REQUEST_TOO_LARGE', `Request exceeds the ${limit} byte limit`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', error => failOnce(error));
    req.on('aborted', () => failOnce(new HttpError(400, 'REQUEST_ABORTED', 'Request was aborted')));
  });
}

async function readJson(req) {
  const raw = await readBody(req, MAX_JSON_BYTES);
  let parsed;
  try {
    parsed = JSON.parse(raw.toString('utf8'));
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object');
  }
  return parsed;
}

function safeBaseName(value) {
  const cleaned = String(value ?? '').replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').trim();
  return cleaned.length > 0 ? cleaned : 'input';
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
}

async function pathExists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

function contentTypeFor(file) {
  switch (path.extname(file).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'text/javascript; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.xlsx': return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.json': return 'application/json; charset=utf-8';
    default: return 'application/octet-stream';
  }
}

async function sendArtifact(res, filePath, downloadName) {
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    throw new HttpError(404, 'ARTIFACT_MISSING', 'The generated artifact is no longer available');
  }
  if (!stat.isFile()) throw new HttpError(404, 'ARTIFACT_MISSING', 'The generated artifact is not a file');
  res.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Content-Length': stat.size,
    'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  await new Promise((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('error', reject);
    res.on('finish', resolve);
    res.on('error', reject);
    stream.pipe(res);
  });
}

/**
 * Create the local-only HTTP server without listening. The caller decides
 * host/port (tests use an ephemeral loopback port).
 */
export async function createLocalUiServer({
  rootDir = ROOT,
  outputDir,
  publicDir = path.join(ROOT, 'public'),
} = {}) {
  const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-recon-ui-uploads-'));
  const resolvedOutputDir = path.resolve(outputDir ?? path.join(os.homedir(), 'bank-recon-workpaper-output'));
  const token = randomBytes(24).toString('hex');
  const uploads = new Map();
  const runs = new Map();

  async function registerUpload(buffer, side, originalName, prefix = 'upload') {
    const fileName = path.basename(String(originalName ?? ''));
    const extension = path.extname(fileName).toLowerCase();
    if (!['.csv', '.xlsx'].includes(extension)) {
      throw new HttpError(400, 'UNSUPPORTED_EXTENSION', 'Only .csv and .xlsx files are accepted');
    }
    const displayName = fileName.replace(/[\u0000-\u001f]/gu, '').trim() || `${prefix}${extension}`;
    const uploadId = randomUUID();
    const storedPath = path.join(uploadDir, `${uploadId}${extension}`);
    await fs.writeFile(storedPath, buffer, { flag: 'wx' });
    uploads.set(uploadId, { side, path: storedPath, fileName: displayName, format: extension.slice(1) });
    try {
      const inspection = await inspectTableFile(storedPath, { side, displayName });
      return {
        upload_id: uploadId,
        file_name: displayName,
        format: inspection.format,
        bytes: inspection.bytes,
        side,
        inspection,
      };
    } catch (error) {
      uploads.delete(uploadId);
      await fs.rm(storedPath, { force: true }).catch(() => {});
      throw error;
    }
  }

  function lookupUpload(value, expectedSide, label) {
    if (typeof value !== 'string' || value.length === 0) {
      throw new HttpError(400, 'MISSING_UPLOAD', `${label} upload is required`);
    }
    const upload = uploads.get(value);
    if (upload === undefined) throw new HttpError(404, 'UPLOAD_NOT_FOUND', `${label} upload was not found; choose the file again`);
    if (upload.side !== expectedSide) throw new HttpError(400, 'UPLOAD_SIDE_MISMATCH', `${label} upload belongs to the other side`);
    return upload;
  }

  function uploadImportOptions(body, side) {
    const source = body?.[side];
    if (source === undefined || source === null) return {};
    if (typeof source !== 'object' || Array.isArray(source)) {
      throw new HttpError(400, 'INVALID_ARGS', `${side} import options must be an object`);
    }
    const options = {};
    if (source.sheet_name !== undefined) options.sheetName = source.sheet_name;
    if (source.header_row !== undefined) options.headerRow = source.header_row;
    if (source.mapping !== undefined) options.mapping = source.mapping;
    return options;
  }

  function contextualRunOptions(body) {
    const options = {};
    for (const key of [
      'account_label', 'period_start', 'period_end', 'currency',
      'bank_opening_balance', 'ledger_opening_balance',
    ]) {
      const value = body[key];
      if (value === undefined || value === null) continue;
      if (typeof value === 'string' && value.trim() === '') continue;
      options[key] = value;
    }
    return options;
  }

  async function handleSample(req, res) {
    const body = await readJson(req);
    if (body.side !== 'bank' && body.side !== 'ledger') {
      throw new HttpError(400, 'INVALID_ARGS', 'side must be bank or ledger');
    }
    const sample = body.side === 'bank' ? 'bank-statement.xlsx' : 'general-ledger.xlsx';
    const samplePath = path.join(rootDir, 'examples', sample);
    let buffer;
    try {
      buffer = await fs.readFile(samplePath);
    } catch {
      throw new HttpError(500, 'SAMPLE_MISSING', `Sample input is missing: ${sample}`);
    }
    const uploaded = await registerUpload(buffer, body.side, sample, 'sample');
    sendJson(res, 200, uploaded);
  }

  async function handleUpload(req, res, url) {
    const side = url.searchParams.get('side');
    const name = url.searchParams.get('name') ?? '';
    if (side !== 'bank' && side !== 'ledger') {
      throw new HttpError(400, 'INVALID_ARGS', 'side must be bank or ledger');
    }
    if (Number(req.headers['content-length'] ?? '0') > MAX_INPUT_BYTES) {
      throw new HttpError(413, 'INPUT_TOO_LARGE', `Input exceeds the ${MAX_INPUT_BYTES} byte limit`);
    }
    const buffer = await readBody(req, MAX_INPUT_BYTES);
    const uploaded = await registerUpload(buffer, side, name, side);
    sendJson(res, 200, uploaded);
  }

  async function handleRun(req, res) {
    const body = await readJson(req);
    const bankUpload = lookupUpload(body.bank_upload_id, 'bank', 'Bank statement');
    const ledgerUpload = lookupUpload(body.ledger_upload_id, 'ledger', 'General ledger');
    if (bankUpload.path === ledgerUpload.path) {
      throw new HttpError(400, 'SAME_INPUT_FILE', 'Bank and ledger inputs must be different files');
    }
    await fs.mkdir(resolvedOutputDir, { recursive: true });
    const base = safeBaseName(path.basename(bankUpload.fileName, path.extname(bankUpload.fileName))).slice(0, 48);
    const stamp = timestampForFile();
    let outputFile;
    do {
      outputFile = path.join(resolvedOutputDir, `${base}-reconciliation-${stamp}-${randomBytes(3).toString('hex')}.xlsx`);
    } while (await pathExists(outputFile));
    const dateWindowDays = body.date_window_days ?? 3;
    const decimalPlaces = body.decimal_places ?? 2;
    const importOptions = {
      bank: { ...uploadImportOptions(body, 'bank'), displayName: bankUpload.fileName },
      ledger: { ...uploadImportOptions(body, 'ledger'), displayName: ledgerUpload.fileName },
    };
    const result = await runReconciliation({
      bank_file: bankUpload.path,
      ledger_file: ledgerUpload.path,
      output_file: outputFile,
      date_window_days: dateWindowDays,
      decimal_places: decimalPlaces,
      ...contextualRunOptions(body),
    }, undefined, undefined, importOptions);
    const snapshot = JSON.parse(await fs.readFile(result.snapshot_file, 'utf8'));
    runs.set(result.run_id, {
      workpaper: result.workpaper_file,
      snapshot: result.snapshot_file,
      workpaperName: path.basename(result.workpaper_file),
      snapshotName: path.basename(result.snapshot_file),
    });
    if (runs.size > MAX_ARTIFACT_RUNS) {
      const oldest = runs.keys().next().value;
      runs.delete(oldest);
    }
    const unmatchedLimit = 300;
    sendJson(res, 200, {
      ...result,
      downloads: {
        workpaper: `/api/download?run_id=${encodeURIComponent(result.run_id)}&kind=workpaper`,
        snapshot: `/api/download?run_id=${encodeURIComponent(result.run_id)}&kind=snapshot`,
      },
      unmatched: snapshot.unmatched.slice(0, unmatchedLimit),
      unmatched_truncated: snapshot.unmatched.length > unmatchedLimit,
      quality_issues: snapshot.quality.issues,
      output_directory: resolvedOutputDir,
    });
  }

  async function handleExplain(req, res) {
    const body = await readJson(req);
    if (typeof body.run_id !== 'string' || runs.get(body.run_id) === undefined) {
      throw new HttpError(404, 'RUN_NOT_FOUND', 'Run was not found; run the reconciliation again');
    }
    const explanation = await explainUnmatchedFromArgs({
      snapshot_file: runs.get(body.run_id).snapshot,
      item_id: body.item_id,
      context: typeof body.context === 'string' ? body.context : undefined,
    });
    sendJson(res, 200, explanation);
  }

  async function handleDownload(req, res, url) {
    const run = runs.get(url.searchParams.get('run_id'));
    if (run === undefined) throw new HttpError(404, 'RUN_NOT_FOUND', 'Run was not found');
    const kind = url.searchParams.get('kind');
    if (kind === 'workpaper') {
      await sendArtifact(res, run.workpaper, run.workpaperName);
      return;
    }
    if (kind === 'snapshot') {
      await sendArtifact(res, run.snapshot, run.snapshotName);
      return;
    }
    throw new HttpError(400, 'INVALID_ARGS', 'kind must be workpaper or snapshot');
  }

  async function handleTemplateDownload(req, res, url) {
    const side = url.searchParams.get('side');
    const format = url.searchParams.get('format');
    if (!['bank', 'ledger'].includes(side) || !['csv', 'xlsx'].includes(format)) {
      throw new HttpError(400, 'INVALID_ARGS', 'side must be bank or ledger and format must be csv or xlsx');
    }
    const fileName = TEMPLATE_FILES[side][format];
    await sendArtifact(res, path.join(rootDir, 'examples', fileName), fileName);
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
    }
    if (url.pathname === '/') {
      if (req.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      const html = (await fs.readFile(path.join(publicDir, 'index.html'), 'utf8')).replace('__BANK_RECON_TOKEN__', token);
      const headers = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'",
      };
      const body = Buffer.from(html, 'utf8');
      res.writeHead(200, { ...headers, 'Content-Length': body.length });
      res.end(body);
      return;
    }
    if (url.pathname === '/app.js' || url.pathname === '/styles.css') {
      if (req.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
      const file = path.join(publicDir, url.pathname.slice(1));
      const text = await fs.readFile(file, 'utf8');
      sendText(res, 200, contentTypeFor(file), text);
      return;
    }
    if (!url.pathname.startsWith('/api/')) throw new HttpError(404, 'NOT_FOUND', 'Not found');
    if (!authorized(req, token)) throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid local session token');

    if (req.method === 'POST' && url.pathname === '/api/sample') return handleSample(req, res);
    if (req.method === 'POST' && url.pathname === '/api/upload') return handleUpload(req, res, url);
    if (req.method === 'POST' && url.pathname === '/api/run') return handleRun(req, res);
    if (req.method === 'POST' && url.pathname === '/api/explain') return handleExplain(req, res);
    if (req.method === 'GET' && url.pathname === '/api/download') return handleDownload(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/template') return handleTemplateDownload(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, name: PACKAGE_NAME, version: ENGINE_VERSION, local_only: true });
      return;
    }
    throw new HttpError(404, 'NOT_FOUND', 'Not found');
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch(error => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const inputError = error?.name === 'BankReconInputError';
      const status = error instanceof HttpError ? error.status : inputError ? 400 : 500;
      const code = error instanceof HttpError || inputError ? error.code : 'INTERNAL_ERROR';
      const message = status === 500 ? 'Unexpected local server error' : String(error?.message ?? 'Request failed');
      if (status === 500) console.error(error);
      sendJson(res, status, { error: { code, message } });
    });
  });
  server.on('close', () => {
    fs.rm(uploadDir, { recursive: true, force: true }).catch(() => {});
  });
  server.localUi = {
    token,
    uploadDir,
    outputDir: resolvedOutputDir,
    uploads,
    runs,
  };
  return server;
}

/**
 * Listen on a loopback interface. Host strings other than 127.0.0.1 / ::1 /
 * localhost are rejected so the demo cannot accidentally expose data on a LAN.
 */
export async function startLocalUiServer({
  port = 3217,
  host = '127.0.0.1',
  outputDir,
  rootDir = ROOT,
  publicDir = path.join(ROOT, 'public'),
} = {}) {
  if (!['127.0.0.1', '::1', 'localhost'].includes(host)) {
    throw new Error('The local demo server binds only to loopback hosts (127.0.0.1, ::1, localhost)');
  }
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('Port must be an integer from 0 to 65535');
  const server = await createLocalUiServer({ rootDir, outputDir, publicDir });
  await new Promise((resolve, reject) => {
    const onError = error => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  const displayHost = host === '::1' ? '[::1]' : host;
  return {
    server,
    url: `http://${displayHost}:${actualPort}/`,
    outputDir: server.localUi.outputDir,
    uploadDir: server.localUi.uploadDir,
  };
}
