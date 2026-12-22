#!/usr/bin/env node
// Verifica a sintaxe de todo JS do projeto (src, scripts, tests) como ES Module.
import { readdirSync, statSync, copyFileSync, mkdtempSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const walk = (d) => readdirSync(d).flatMap((f) => {
  if (f === 'node_modules' || f.startsWith('.')) return [];
  const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p];
});
const tmp = mkdtempSync(join(tmpdir(), 'chk-'));
let bad = 0, n = 0;
for (const dir of ['src', 'scripts', 'tests']) {
  for (const f of walk(dir).filter((x) => ['.js', '.mjs'].includes(extname(x)))) {
    const t = join(tmp, `${n++}-${basename(f).replace(/\.js$/, '.mjs')}`);
    copyFileSync(f, t);
    const r = spawnSync(process.execPath, ['--check', t], { encoding: 'utf8' });
    if (r.status !== 0) { bad++; console.error(`✗ ${f}\n${r.stderr}`); }
  }
}
if (bad) process.exit(1);
console.log(`✓ Sintaxe OK em ${n} arquivos JS`);
