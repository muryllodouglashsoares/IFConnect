#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════
// app.js é um ES Module: funções declaradas nele NÃO viram globais.
// Porém o HTML (index.html e templates em app.js) usa handlers inline
// (onclick="doLike(...)"), que só enxergam `window`.
//
// Este script (re)gera o bloco `// <window-exports>` no fim de app.js com TODAS as funções
// de nível superior, e valida que cada função chamada em handlers inline existe.
//
//   node scripts/window-exports.mjs          → atualiza o bloco
//   node scripts/window-exports.mjs --check  → falha se estiver desatualizado/incompleto
// ══════════════════════════════════════════════════════════════
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = resolve(ROOT, 'src/app.js');
const HTML = resolve(ROOT, 'src/index.html');
const START = '// <window-exports>';
const END = '// </window-exports>';

const JS_KEYWORDS = new Set(['escJs','escH','safeUrl','if','else','for','while','return','function','typeof','new','this','event','document','window',
  'true','false','null','undefined','var','let','const','await','async','void','delete','in','of','try','catch','alert','confirm',
  'Math','Date','JSON','Object','Array','String','Number','Boolean','parseInt','parseFloat','history','location','navigator','console','setTimeout',
  'clearTimeout','stopPropagation','preventDefault','querySelector','querySelectorAll','getElementById','classList','style','value','checked',
  'files','target','key','focus','blur','click','remove','add','toggle','contains','closest','parentElement','nextElementSibling','innerHTML',
  'textContent','dataset','src','href','display','scrollTop','scrollIntoView','select','reset','stopImmediatePropagation','trim','toLowerCase','length',
  'slice','map','filter','join','includes','replace','split','indexOf','toFixed','forEach','push','pop','then','catch','finally']);

export function stripExportBlock(src) {
  const a = src.indexOf(START);
  return a === -1 ? src : src.slice(0, a).trimEnd() + '\n';
}

export function topLevelFunctions(src) {
  const names = new Set();
  for (const m of stripExportBlock(src).matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) names.add(m[1]);
  return [...names].sort();
}

/** Nomes chamados em atributos on*="..." de index.html e de templates de app.js. */
export function handlerCalls(html, appSrc) {
  const calls = new Set();
  const attr = /\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  for (const src of [html, stripExportBlock(appSrc)]) {
    for (const m of src.matchAll(attr)) {
      const body = (m[1] ?? m[2] ?? '').replace(/\$\{[^}]*\}/g, '');
      for (const c of body.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g)) if (!JS_KEYWORDS.has(c[1])) calls.add(c[1]);
    }
  }
  return calls;
}

const toLF = (t) => t.replace(/\r\n/g, '\n');

function build() {
  const raw = readFileSync(APP, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';   // preserva o fim de linha do arquivo (Windows/autocrlf)
  const app = toLF(raw);
  const html = readFileSync(HTML, 'utf8');
  const fns = topLevelFunctions(app);
  const missing = [...handlerCalls(html, app)].filter((n) => !fns.includes(n));
  const block = `${START}\n// GERADO por scripts/window-exports.mjs — não edite à mão.\n` +
    `// Expõe as funções usadas por handlers inline (onclick="...") do HTML, já que app.js é ES Module.\n` +
    `Object.assign(window, {\n${fns.map((n) => `  ${n},`).join('\n')}\n});\n${END}\n`;
  const out = stripExportBlock(app) + '\n' + block;
  return { app, fns, missing, out, outRaw: eol === '\n' ? out : out.replace(/\n/g, eol) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { app, out, outRaw, missing, fns } = build();
  if (missing.length) {
    console.error('✗ Handlers inline chamam funções inexistentes em app.js:', missing.join(', '));
    process.exit(1);
  }
  if (process.argv.includes('--check')) {
    if (out !== app) { console.error('✗ Bloco window-exports desatualizado. Rode: node scripts/window-exports.mjs'); process.exit(1); }
    console.log(`✓ window-exports em sincronia (${fns.length} funções)`);
  } else {
    writeFileSync(APP, outRaw);
    console.log(`✓ window-exports gerado (${fns.length} funções)`);
  }
}
