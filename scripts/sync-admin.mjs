#!/usr/bin/env node
/**
 * Copy artifacts/admin → public/admin and attach the injected Supabase browser files.
 * build:store (inject-supabase-env) must run first so supabase-env.js and the UMD exist.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'artifacts/admin');
const dest = path.join(root, 'public/admin');

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const sourcePath = path.join(from, entry.name);
    const destPath = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(sourcePath, destPath);
    else fs.copyFileSync(sourcePath, destPath);
  }
}

if (!fs.existsSync(src)) {
  console.error('sync-admin: missing artifacts/admin');
  process.exit(1);
}

fs.rmSync(dest, { recursive: true, force: true });
copyDir(src, dest);

const jsDest = path.join(dest, 'js');
fs.mkdirSync(jsDest, { recursive: true });
for (const name of ['supabase-env.js', 'supabase.umd.js']) {
  const from = path.join(root, 'artifacts/js', name);
  if (!fs.existsSync(from)) {
    console.error(`sync-admin: missing ${from} — run npm run inject:supabase or build:store first`);
    process.exit(1);
  }
  fs.copyFileSync(from, path.join(jsDest, name));
}

const dataHub = path.join(dest, 'data-hub');
fs.mkdirSync(dataHub, { recursive: true });
fs.copyFileSync(path.join(dest, 'index.html'), path.join(dataHub, 'index.html'));

console.log('sync-admin: public/admin ready');
