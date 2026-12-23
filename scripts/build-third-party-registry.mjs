#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PLUGINS_DIR = path.join(ROOT, 'plugins');
const REGISTRY_PATH = path.join(ROOT, 'melune-registry.json');

// 第三方独立扩展源默认配置（可通过环境变量覆盖）
const REPO_OWNER = process.env.MELUNE_REPO_OWNER || 'huoom';
const REPO_NAME = process.env.MELUNE_REPO_NAME || 'melune-bodian';
const REPO_BRANCH = process.env.MELUNE_REPO_BRANCH || 'main';
const REGISTRY_NAME = process.env.MELUNE_REGISTRY_NAME || '波点音乐 · MELUNE 第三方社区源';
const MAINTAINER = process.env.MELUNE_MAINTAINER || `@${REPO_OWNER}`;
const HOMEPAGE = process.env.MELUNE_HOMEPAGE || 'https://huoom.github.io/melune-bodian/';

const RAW_BASE = `https://raw.githubusercontent.com/${REPO_OWNER}/${REPO_NAME}/${REPO_BRANCH}`;
const checkOnly = process.argv.includes('--check');

function sha256Utf8(content) {
  return crypto.createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex').toLowerCase();
}

function checkLegacyWebViewSyntax(pluginId, code) {
  new Function(code);
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
  if (/\?\.(?!\d)/.test(stripped)) {
    throw new Error(`[ES2019 Guard] ${pluginId} uses optional chaining (?.)`);
  }
  if (/\?\?/.test(stripped)) {
    throw new Error(`[ES2019 Guard] ${pluginId} uses nullish coalescing (??)`);
  }
  if (/\\p\{[^}]+\}/i.test(code)) {
    throw new Error(`[ES2019 Guard] ${pluginId} uses Unicode property regex`);
  }
}

const dirs = fs.existsSync(PLUGINS_DIR)
  ? fs
      .readdirSync(PLUGINS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
  : [];

const plugins = [];
let hasMismatch = false;

for (const dir of dirs) {
  const pluginDir = path.join(PLUGINS_DIR, dir);
  const manifestPath = path.join(pluginDir, 'melune-plugin.json');
  if (!fs.existsSync(manifestPath)) continue;

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const entry = manifest.entry || 'index.js';
  const entryPath = path.join(pluginDir, entry);
  const code = fs.readFileSync(entryPath, 'utf8').replace(/\r\n/g, '\n');

  checkLegacyWebViewSyntax(manifest.id || dir, code);
  const digest = sha256Utf8(code);

  if (manifest.sha256 !== digest) {
    if (checkOnly) {
      console.error(`[SHA MISMATCH] ${manifest.id}: manifest=${manifest.sha256} actual=${digest}`);
      hasMismatch = true;
    } else {
      manifest.sha256 = digest;
      fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    }
  }

  plugins.push({
    ...manifest,
    sha256: digest,
    downloadUrl: `${RAW_BASE}/plugins/${dir}/${entry}`,
  });
}

const registry = {
  protocol: 'melune-registry/v1',
  id: `${REPO_OWNER.toLowerCase()}-${REPO_NAME.toLowerCase()}`,
  name: REGISTRY_NAME,
  maintainer: MAINTAINER,
  description: `由 ${MAINTAINER} 独立维护的弥音第三方社区扩展源（melune-ext/v1），与弥音（MELUNE）及官方作者无关。支持 App 内检查更新与 SHA-256 校验。`,
  homepage: HOMEPAGE,
  updatedAt: new Date().toISOString().slice(0, 10),
  plugins,
};

if (checkOnly) {
  const existing = fs.existsSync(REGISTRY_PATH) ? JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8')) : null;
  if (hasMismatch || !existing || JSON.stringify(existing.plugins) !== JSON.stringify(registry.plugins)) {
    console.error('melune-registry.json is out of sync. Run node scripts/build-third-party-registry.mjs');
    process.exit(1);
  }
  console.log(`Verified ${plugins.length} plugin(s) cleanly.`);
} else {
  fs.writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
  console.log(`Built melune-registry.json with ${plugins.length} plugin(s).`);
  console.log(`Short subscribe: ${REPO_OWNER}/${REPO_NAME}`);
  console.log(`Deep link: melune://ext/registry?url=${REPO_OWNER}/${REPO_NAME}`);
}
