// Build the DSH plugin index for GitHub Pages from this package's manifest.
// This is release tooling, not part of the runtime plugin.

import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const enLocale = JSON.parse(readFileSync(path.join(root, 'locale', 'en.json'), 'utf8'));
const zhLocale = JSON.parse(readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'));
const repositoryUrl = 'https://github.com/stulin/bank-recon-workpaper';
const publishedSortKey = 'published';

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && process.argv[index + 1] !== undefined) return process.argv[index + 1];
  return fallback;
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function timestamp(value, label) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`${label} must be a positive Unix timestamp in seconds`);
  return parsed;
}

const sourceType = argument('source', 'git');
let source;
let publishTimestamp;

if (sourceType === 'git') {
  const commit = argument('commit', git(['rev-parse', 'HEAD']));
  if (!/^[0-9a-f]{40}$/u.test(commit)) throw new Error('--commit must be a full 40-character lowercase Git SHA');
  publishTimestamp = timestamp(argument('publish-timestamp', git(['show', '-s', '--format=%ct', commit])), 'publishTimestamp');
  source = { type: 'git', url: repositoryUrl, commit };
} else if (sourceType === 'npm') {
  publishTimestamp = timestamp(argument('publish-timestamp'), 'publishTimestamp');
  source = { type: 'npm' };
} else {
  throw new Error('--source must be git or npm');
}

if (argument('repository', repositoryUrl) !== repositoryUrl) {
  throw new Error(`This index is pinned to ${repositoryUrl}`);
}

const index = {
  format: 1,
  title: {
    en: 'stulin DSH plugins',
    zh: 'stulin 的 DSH 插件',
  },
  description: {
    en: 'Locally runnable, human-review plugins for DeepSeek Harness.',
    zh: '由 stulin 发布的、可在本地运行并保留人工复核边界的 DeepSeek Harness 插件。',
  },
  metadata: {
    categories: {
      finance: { title: { en: 'Finance', zh: '财务' } },
    },
    labels: {
      'local-first': { title: { en: 'Local-first', zh: '本地优先' } },
      csv: { title: { en: 'CSV', zh: 'CSV' } },
      xlsx: { title: { en: 'XLSX', zh: 'XLSX' } },
      'human-review': { title: { en: 'Human review', zh: '人工复核' } },
    },
    sortKeys: {
      [publishedSortKey]: {
        title: { en: 'Published', zh: '发布时间' },
        order: 'desc',
      },
    },
  },
  plugins: [
    {
      name: packageJson.name,
      title: {
        en: enLocale.meta.title,
        zh: zhLocale.meta.title,
      },
      description: {
        en: 'Compare local bank-statement and general-ledger CSVs by exact signed amount and date window; write a human-review XLSX workpaper and a local JSON snapshot.',
        zh: '按完全一致的带符号金额和日期窗口核对本地银行流水与总账 CSV，生成供人工复核的 XLSX 底稿和 JSON 快照。',
      },
      icon: 'icon.svg',
      author: typeof packageJson.author === 'string' ? packageJson.author : undefined,
      homepage: packageJson.homepage,
      repository: { url: repositoryUrl },
      metadata: {
        category: 'finance',
        labels: ['local-first', 'csv', 'xlsx', 'human-review'],
        sortKeys: { [publishedSortKey]: publishTimestamp },
      },
      versions: [
        {
          version: packageJson.version,
          publishTimestamp,
          source,
          engines: { dsh: packageJson.engines.dsh },
        },
      ],
    },
  ],
};

const docsDir = path.join(root, 'docs');
mkdirSync(docsDir, { recursive: true });
copyFileSync(path.join(root, 'icon.svg'), path.join(docsDir, 'icon.svg'));
writeFileSync(path.join(docsDir, 'index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');

console.log(JSON.stringify({
  index: 'docs/index.json',
  plugin: packageJson.name,
  version: packageJson.version,
  source: sourceType,
  commit: source.type === 'git' ? source.commit : undefined,
  publishTimestamp,
}, null, 2));
