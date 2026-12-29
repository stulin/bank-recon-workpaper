// Original local-path and file handling for bank-recon-workpaper. See LICENSE.

import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fail, InputError } from './errors.js';
import { MAX_SNAPSHOT_BYTES } from './constants.js';
import { validateSnapshot } from './workpaper.js';

function abortIfNeeded(signal) {
  if (signal?.aborted) {
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    throw error;
  }
}

function normalizedPath(target) {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

export function samePath(a, b) {
  return normalizedPath(a) === normalizedPath(b);
}

/** Accept only absolute local paths with the exact expected extension. */
export function localPath(value, label, extension) {
  if (typeof value !== 'string' || value.trim() === '') {
    fail('INVALID_ARGS', `${label} must be a non-empty absolute path`);
  }
  if (value.includes('\0')) fail('INVALID_ARGS', `${label} contains an invalid character`);
  if (!path.isAbsolute(value)) {
    fail('INVALID_ARGS', `${label} must be an absolute path; relative paths are not resolved by this tool`);
  }
  if (/^(?:\\\\|\/\/)/u.test(value)) {
    fail('REMOTE_PATH_NOT_SUPPORTED',
      `${label} must be on a local filesystem path; UNC and double-slash network paths are not accepted`);
  }
  if (path.extname(value).toLowerCase() !== extension) {
    fail('UNSUPPORTED_EXTENSION', `${label} must use the ${extension} extension`);
  }
  return path.resolve(value);
}

export async function assertNewTarget(target, label) {
  try {
    await fs.lstat(target);
    fail('OUTPUT_EXISTS',
      `${label} already exists: ${path.basename(target)}. Existing files are never overwritten; choose a new file name.`);
  } catch (error) {
    if (error instanceof InputError) throw error;
    if (error?.code !== 'ENOENT') {
      fail('OUTPUT_CHECK_FAILED', `Could not check whether ${label} exists: ${path.basename(target)}`);
    }
  }
}

/** Write a new file without overwriting an existing path. A partial file from a failed write is removed. */
export async function writeNewFile(target, data, label, signal) {
  abortIfNeeded(signal);
  try {
    await fs.mkdir(path.dirname(target), { recursive: true });
  } catch {
    fail('OUTPUT_DIRECTORY_FAILED', `Could not create the directory for ${label}: ${path.dirname(target)}`);
  }
  let handle;
  let created = false;
  try {
    handle = await fs.open(target, 'wx');
    created = true;
    await handle.writeFile(data, { signal });
    await handle.sync();
  } catch (error) {
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch {
        // Closing is best effort during failure cleanup.
      }
      handle = undefined;
    }
    if (created) {
      try {
        await fs.unlink(target);
      } catch {
        // Leave a diagnostic-worthy partial file only if cleanup itself fails.
      }
    }
    if (error?.code === 'EEXIST') {
      fail('OUTPUT_EXISTS',
        `${label} already exists: ${path.basename(target)}. Existing files are never overwritten; choose a new file name.`);
    }
    if (error?.name === 'AbortError') throw error;
    fail('OUTPUT_WRITE_FAILED', `Could not write ${label}: ${path.basename(target)}`);
  } finally {
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch {
        // A close error after a successful sync is surfaced as a failed write by the caller only if it throws.
      }
    }
  }
}

export async function removeQuietly(target) {
  try {
    await fs.unlink(target);
  } catch {
    // Cleanup is best effort.
  }
}

export async function loadSnapshotFile(filePath, signal) {
  abortIfNeeded(signal);
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    fail('SNAPSHOT_NOT_FOUND', `Workpaper snapshot does not exist or cannot be read: ${path.basename(filePath)}`);
  }
  if (!stat.isFile()) fail('SNAPSHOT_NOT_FILE', `Snapshot input must be a regular file: ${path.basename(filePath)}`);
  if (stat.size === 0) fail('INVALID_SNAPSHOT', 'Workpaper snapshot is empty');
  if (stat.size > MAX_SNAPSHOT_BYTES) fail('INVALID_SNAPSHOT', `Workpaper snapshot exceeds ${MAX_SNAPSHOT_BYTES} bytes`);
  let buffer;
  try {
    buffer = await fs.readFile(filePath, { signal });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    fail('SNAPSHOT_READ_FAILED', `Could not read workpaper snapshot: ${path.basename(filePath)}`);
  }
  let parsed;
  try {
    const text = buffer.toString('utf8').replace(/^\ufeff/u, '');
    parsed = JSON.parse(text);
  } catch {
    fail('INVALID_SNAPSHOT', 'Workpaper snapshot is not valid UTF-8 JSON');
  }
  return validateSnapshot(parsed);
}

export function makeRunId(createdAt) {
  const compact = createdAt.replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
  return `BR-${compact}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

export function snapshotPathFor(workpaperFile) {
  const parsed = path.parse(workpaperFile);
  return path.join(parsed.dir, `${parsed.name}.workpaper.json`);
}

export function defaultWorkpaperPath(bankFile, createdAt, runId) {
  const compact = createdAt.replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
  const parsed = path.parse(bankFile);
  return path.join(parsed.dir, `${parsed.name}.reconciliation.${compact}-${runId.slice(-8)}.xlsx`);
}

export function abortCheck(signal) {
  abortIfNeeded(signal);
}
