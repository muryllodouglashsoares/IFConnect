#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════
// MIGRAÇÃO DE DADOS — modelo antigo → modelo protegido por Security Rules
//
// Roda NO SEU COMPUTADOR com o Firebase Admin SDK (que ignora as regras).
// É ADITIVA por padrão (só cria índices novos) e REVERSÍVEL (gera backup JSON).
//
//   node scripts/migrate.mjs                 → DRY-RUN: mostra o que faria, não grava nada
//   node scripts/migrate.mjs --apply         → grava os índices novos + backup
//   node scripts/migrate.mjs --apply --cleanup
//                                            → ALÉM disso remove dados legados sensíveis
//                                              (users/*/email, users/*/blocked, rolesAuth)
//   node scripts/migrate.mjs --restore migration-backup-XXXX.json
//                                            → desfaz o --cleanup (restaura o que foi removido)
//
// Variáveis de ambiente:
//   GOOGLE_APPLICATION_CREDENTIALS = caminho do JSON da conta de serviço (NÃO versionar!)
//   FIREBASE_DATABASE_URL          = https://SEU_PROJETO-default-rtdb.firebaseio.com
//   (para testar no Emulator: FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000, sem credenciais)
//
// O que cria:
//   handles/{handle}          = { uid, email }        (unicidade do @ + login por @)
//   userPrivate/{uid}/email   = e-mail (do Auth, ou do perfil legado)
//   userPrivate/{uid}/blocked = bloqueios (movidos de users/{uid}/blocked)
//   userChats/{uid}/{peer}    = ts da última mensagem (índice "minhas conversas")
//   userGroups/{uid}/{gid}    = true                  (índice "meus grupos")
// ══════════════════════════════════════════════════════════════
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Função PURA (testável): calcula as atualizações a partir de um retrato do banco.
 * @param {{users?:object,messages?:object,groups?:object,handles?:object,userPrivate?:object,userChats?:object,userGroups?:object}} db
 * @param {Record<string,string>} authEmails uid → e-mail do Firebase Auth (fonte preferida)
 */
export function computeMigration(db, authEmails = {}) {
  const updates = {};      // gravações aditivas
  const cleanup = {};      // remoções (somente com --cleanup)
  const report = { handleConflicts: [], skippedConvKeys: [], missingEmail: [], counts: {} };
  const users = db.users || {};
  const handles = db.handles || {};

  // 1) handles + e-mail privado + bloqueios
  const claimed = { ...Object.fromEntries(Object.entries(handles).map(([h, v]) => [h, v.uid])) };
  const byCreated = Object.values(users).sort((a, b) => (a.created || 0) - (b.created || 0));
  for (const u of byCreated) {
    if (!u || !u.uid) continue;
    const email = String(authEmails[u.uid] || u.email || '').toLowerCase();
    const h = String(u.handle || '').toLowerCase();
    if (email && !(db.userPrivate?.[u.uid]?.email)) updates[`userPrivate/${u.uid}/email`] = email;
    if (!email) report.missingEmail.push(u.uid);
    if (h) {
      if (claimed[h] && claimed[h] !== u.uid) report.handleConflicts.push({ handle: h, keptBy: claimed[h], skippedUid: u.uid });
      else if (!claimed[h] && email) { updates[`handles/${h}`] = { uid: u.uid, email }; claimed[h] = u.uid; }
    }
    if (u.blocked && typeof u.blocked === 'object') {
      for (const t of Object.keys(u.blocked)) updates[`userPrivate/${u.uid}/blocked/${t}`] = true;
      cleanup[`users/${u.uid}/blocked`] = null;
    }
    if (u.email !== undefined) cleanup[`users/${u.uid}/email`] = null;
  }

  // 2) userChats a partir das chaves messages/{uidA_uidB}
  for (const [key, conv] of Object.entries(db.messages || {})) {
    const parts = key.split('_');
    if (parts.length !== 2 || !parts[0] || !parts[1]) { report.skippedConvKeys.push(key); continue; }
    const last = Math.max(0, ...Object.values(conv || {}).map((m) => (m && m.ts) || 0)) || Date.now();
    const [a, b] = parts;
    if (users[a]) updates[`userChats/${a}/${b}`] = last;
    if (users[b]) updates[`userChats/${b}/${a}`] = last;
  }

  // 3) userGroups a partir de groups/{gid}/members
  for (const [gid, g] of Object.entries(db.groups || {})) {
    for (const uid of Object.keys((g && g.members) || {})) updates[`userGroups/${uid}/${gid}`] = true;
  }

  // 4) legado que não deve mais existir
  if (db.rolesAuth !== undefined) cleanup['rolesAuth'] = null;

  report.counts = { updates: Object.keys(updates).length, cleanup: Object.keys(cleanup).length };
  return { updates, cleanup, report };
}

// ───────────────────────── CLI ─────────────────────────
async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply'), doCleanup = args.includes('--cleanup');
  const restoreIdx = args.indexOf('--restore');

  const admin = (await import('firebase-admin')).default;
  const emulator = !!process.env.FIREBASE_DATABASE_EMULATOR_HOST;
  if (!emulator && (!process.env.FIREBASE_DATABASE_URL || !process.env.GOOGLE_APPLICATION_CREDENTIALS) && restoreIdx === -1 || (!emulator && restoreIdx !== -1 && !process.env.FIREBASE_DATABASE_URL)) {
    console.error(`✗ Faltam variáveis de ambiente. Nada foi lido nem gravado.

  FIREBASE_DATABASE_URL            = https://SEU_PROJETO-default-rtdb.firebaseio.com
  GOOGLE_APPLICATION_CREDENTIALS   = caminho do JSON da conta de serviço (NÃO versionar)

Windows (cmd):         set FIREBASE_DATABASE_URL=https://...  &  set GOOGLE_APPLICATION_CREDENTIALS=C:\\caminho\\chave.json
Windows (PowerShell):  $env:FIREBASE_DATABASE_URL="https://..." ; $env:GOOGLE_APPLICATION_CREDENTIALS="C:\\caminho\\chave.json"
Linux/macOS:           export FIREBASE_DATABASE_URL=https://... GOOGLE_APPLICATION_CREDENTIALS=/caminho/chave.json`);
    process.exit(2);
  }
  admin.initializeApp(emulator
    ? { projectId: 'demo-ifconnect', databaseURL: `http://${process.env.FIREBASE_DATABASE_EMULATOR_HOST}?ns=demo-ifconnect` }
    : { credential: admin.credential.applicationDefault(), databaseURL: process.env.FIREBASE_DATABASE_URL });
  const db = admin.database();

  if (restoreIdx !== -1) {
    const file = args[restoreIdx + 1];
    const backup = JSON.parse(readFileSync(file, 'utf8'));
    await db.ref().update(backup.removed);
    console.log(`✓ Restaurado: ${Object.keys(backup.removed).length} caminhos de ${file}`);
    process.exit(0);
  }

  const val = async (p) => (await db.ref(p).once('value')).val();
  const snapshot = {
    users: await val('users'), messages: await val('messages'), groups: await val('groups'),
    handles: await val('handles'), userPrivate: await val('userPrivate'), rolesAuth: await val('rolesAuth'),
  };
  const authEmails = {};
  if (!emulator) {
    let token;
    do {
      const page = await admin.auth().listUsers(1000, token);
      page.users.forEach((u) => { if (u.email) authEmails[u.uid] = u.email; });
      token = page.pageToken;
    } while (token);
  }

  const { updates, cleanup, report } = computeMigration(snapshot, authEmails);
  console.log('— RELATÓRIO —');
  console.log(JSON.stringify(report, null, 2));
  console.log(`Gravações aditivas: ${Object.keys(updates).length} | Remoções (--cleanup): ${Object.keys(cleanup).length}`);
  if (!apply) { console.log('\nDRY-RUN: nada foi gravado. Use --apply para executar.'); process.exit(0); }

  await db.ref().update(updates);
  console.log('✓ Índices novos gravados.');

  if (doCleanup) {
    const removed = {};
    for (const p of Object.keys(cleanup)) removed[p] = await val(p);   // guarda o valor antigo
    const file = `migration-backup-${Date.now()}.json`;
    writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), removed }, null, 2));
    console.log(`✓ Backup do que será removido: ${file} (contém e-mails — guarde com cuidado, NÃO versione)`);
    await db.ref().update(cleanup);
    console.log('✓ Dados legados removidos.');
  } else {
    console.log('ℹ Dados legados (users/*/email, rolesAuth...) NÃO foram removidos. Rode com --cleanup após validar o app.');
  }
  process.exit(0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
