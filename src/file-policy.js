// Session filesystem-policy guard for DSH output writes. See LICENSE.

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fail } from './errors.js';

const SANDBOX_MODES = new Set(['read-only', 'workspace-write', 'danger-full-access']);

function folded(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

function isInside(root, target) {
  const relative = path.relative(folded(root), folded(target));
  return relative === ''
    || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

async function canonicalRoot(value) {
  try {
    return await fs.realpath(value);
  } catch {
    return path.resolve(value);
  }
}

async function additionalRoot(value, label) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    fail('INVALID_SANDBOX_POLICY', `DSH sandbox policy contains an invalid additional writable root for ${label}.`);
  }
  try {
    const physical = await fs.realpath(value);
    const info = await fs.stat(physical);
    if (!info.isDirectory() || path.relative(value, physical) !== '') throw new Error('not a physical directory');
    return physical;
  } catch {
    fail('FS_SANDBOX_DENIED',
      `[sandbox: file access denied under workspace-write mode] Could not verify an additional writable root for ${label}.`);
  }
}

async function canonicalWriteTarget(target, label) {
  const absolute = path.resolve(target);
  const missing = [];
  let current = absolute;
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...missing);
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') {
        fail('FS_SANDBOX_DENIED',
          `[sandbox: file access denied under workspace-write mode] Could not verify the output location for ${label}.`);
      }
      const parent = path.dirname(current);
      if (parent === current) return absolute;
      missing.unshift(path.basename(current));
      current = parent;
    }
  }
}

async function writableRoots(policy, label) {
  const roots = [
    await canonicalRoot(policy.workspaceRoot),
    await canonicalRoot('/tmp'),
    await canonicalRoot(os.tmpdir()),
  ];
  for (const extra of policy.additionalWritableRoots ?? []) {
    roots.push(await additionalRoot(extra, label));
  }
  return [...new Set(roots)];
}

function denied(mode, target, label) {
  fail('FS_SANDBOX_DENIED',
    `[sandbox: file access denied under ${mode} mode] Cannot create ${label}: ${path.basename(target)}.`);
}

/**
 * Enforce the DSH session's per-call filesystem policy before a caller creates
 * any directory or output file. `danger-full-access` remains unrestricted.
 * The caller must still hand the resolved policy to the DSH filesystem backend
 * so that canonical containment is rechecked at the actual write.
 */
export async function assertWriteAllowed(policy, target, label) {
  if (policy === undefined || policy === null) return;
  if (typeof policy !== 'object' || !SANDBOX_MODES.has(policy.mode)) {
    fail('INVALID_SANDBOX_POLICY', `Unsupported DSH sandbox policy for ${label}.`);
  }
  if (policy.mode === 'danger-full-access') return;
  if (policy.mode === 'read-only') denied('read-only', target, label);
  if (typeof policy.workspaceRoot !== 'string' || !path.isAbsolute(policy.workspaceRoot)) {
    fail('INVALID_SANDBOX_POLICY', `DSH sandbox policy is missing an absolute workspace root for ${label}.`);
  }
  if (policy.additionalWritableRoots !== undefined && !Array.isArray(policy.additionalWritableRoots)) {
    fail('INVALID_SANDBOX_POLICY', `DSH sandbox policy contains invalid additional writable roots for ${label}.`);
  }
  const canonical = await canonicalWriteTarget(target, label);
  const roots = await writableRoots(policy, label);
  if (!roots.some(root => isInside(root, canonical))) denied('workspace-write', target, label);
}
