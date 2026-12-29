// Original local-path and file handling for bank-recon-workpaper. See LICENSE.

import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fail, InputError } from './errors.js';
import { MAX_SNAPSHOT_BYTES } from './constants.js';
import { validateSnapshot } from './workpaper.js';
import { assertWriteAllowed } from './file-policy.js';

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

function localAbsolutePath(value, label) {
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
  return path.resolve(value);
}

/** Accept only absolute local paths with the exact expected extension. */
export function localPath(value, label, extension) {
  const resolved = localAbsolutePath(value, label);
  if (path.extname(value).toLowerCase() !== extension) {
    fail('UNSUPPORTED_EXTENSION', `${label} must use the ${extension} extension`);
  }
  return resolved;
}

/** Accept a local input table in CSV or OOXML XLSX form. */
export function localInputPath(value, label) {
  const resolved = localAbsolutePath(value, label);
  if (!['.csv', '.xlsx'].includes(path.extname(value).toLowerCase())) {
    fail('UNSUPPORTED_EXTENSION', `${label} must use the .csv or .xlsx extension`);
  }
  return resolved;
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

function outputExistsError(target, label) {
  return new InputError('OUTPUT_EXISTS',
    `${label} already exists: ${path.basename(target)}. Existing files are never overwritten; choose a new file name.`);
}

function isOutputExistsError(error) {
  return error?.code === 'EEXIST' || error?.code === 'FS_NOT_OBSERVED' || error?.code === 'FS_STALE_VERSION';
}

/**
 * Write a new file without overwriting an existing path. When a DSH write
 * context is supplied, its session policy is checked before any directory or
 * file mutation and the DSH filesystem backend performs the write.
 */
export async function writeNewFile(target, data, label, signal, writeContext) {
  abortIfNeeded(signal);
  const policy = writeContext?.policy;
  await assertWriteAllowed(policy, target, label);
  const fileSystem = writeContext?.fileSystem;
  if (fileSystem !== undefined) {
    const fsTarget = await fileSystem.resolve(target, signal === undefined ? {} : { signal });
    try {
      await fileSystem.writeBytes(fsTarget, data, { kind: 'createIfAbsent' }, signal, policy);
    } catch (error) {
      if (isOutputExistsError(error)) throw outputExistsError(target, label);
      if (error?.name === 'AbortError' || error?.code === 'FS_ABORTED') throw error;
      if (typeof error?.code === 'string' && error.code.startsWith('FS_')) throw error;
      fail('OUTPUT_WRITE_FAILED', `Could not write ${label}: ${path.basename(target)}`);
    }
    return;
  }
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
      throw outputExistsError(target, label);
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

export async function removeQuietly(target, writeContext) {
  try {
    if (writeContext?.fileSystem !== undefined) {
      const fsTarget = await writeContext.fileSystem.resolve(target);
      await writeContext.fileSystem.deleteFile(fsTarget, undefined, undefined, writeContext.policy);
    } else {
      await fs.unlink(target);
    }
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
