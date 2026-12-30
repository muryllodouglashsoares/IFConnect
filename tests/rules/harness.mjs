// ══════════════════════════════════════════════════════════════
// Harness dos testes de Security Rules.
//
// Uma ÚNICA suíte de cenários, dois motores:
//   RULES_ENGINE=emulator   → Firebase Emulator Suite + @firebase/rules-unit-testing
//                             (motor OFICIAL; é o que vale como evidência de segurança)
//   RULES_ENGINE=simulator  → `targaryen`, simulador offline em Node.
//                             Serve para iterar sem Java/Emulator (ex.: CI sem Java 21+).
//                             NÃO substitui o Emulator: é outra implementação das regras.
//   (sem variável)          → usa o Emulator se FIREBASE_DATABASE_EMULATOR_HOST
//                             estiver definido (npm run test:rules:emulator), senão o simulador.
//
// Nunca toca em produção: o Emulator usa o projeto fictício "demo-ifconnect".
// ══════════════════════════════════════════════════════════════
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';

const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT  = resolve(__dir, '../..');
const require = createRequire(import.meta.url);

export const ENGINE =
  process.env.RULES_ENGINE ||
  (process.env.FIREBASE_DATABASE_EMULATOR_HOST ? 'emulator' : 'simulator');

export const RULES = {
  hardened: JSON.parse(readFileSync(resolve(ROOT, 'database.rules.json'), 'utf8')),
  legacy:   JSON.parse(readFileSync(resolve(__dir, 'legacy.rules.json'), 'utf8')),
};

// ───────────── Identidades de teste ─────────────
const mk = (uid, email, extra = {}) => ({ uid, email, verified: true, ...extra });
export const ID = {
  anon:     null,
  alunoA:   mk('alunoA',   'a@ifpb.edu.br'),
  alunoB:   mk('alunoB',   'b@ifpb.edu.br'),
  prof:     mk('prof1',    'prof@ifpb.edu.br'),
  admin:    mk('admin1',   'admin@ifpb.edu.br'),
  adminOff: mk('adminOff', 'off@ifpb.edu.br'),   // admin REBAIXADO/DESATIVADO: token válido, perfil sem cargo admin
  unverified: mk('unv1',   'unv@ifpb.edu.br', { verified: false }),
  /** Sessão anônima do Firebase Auth (o app antigo usava signInAnonymously). */
  anonSession: { uid: 'anonSess', email: null, verified: false },
};

/** Seed mínimo e coerente: 5 perfis, um post, uma conversa, um grupo. */
export function baseSeed(now = Date.now()) {
  const user = (uid, name, handle, role) => ({
    uid, name, handle, role, campus: 'Patos', course: '', bio: '',
    photo: '', created: now - 40 * 864e5, memberNumber: 1,
    postCount: 0, msgCount: 0, commentCount: 0, emailVerified: true,
  });
  return {
    users: {
      alunoA:   user('alunoA',   'Aluno A',   'alunoa',  'aluno'),
      alunoB:   user('alunoB',   'Aluno B',   'alunob',  'aluno'),
      prof1:    user('prof1',    'Professor', 'prof',    'professor'),
      admin1:   user('admin1',   'Admin',     'admin',   'admin'),
      adminOff: user('adminOff', 'Ex Admin',  'exadm',   'aluno'),
    },
    handles: {
      alunoa: { uid: 'alunoA', email: 'a@ifpb.edu.br' },
      alunob: { uid: 'alunoB', email: 'b@ifpb.edu.br' },
      prof:   { uid: 'prof1',  email: 'prof@ifpb.edu.br' },
      admin:  { uid: 'admin1', email: 'admin@ifpb.edu.br' },
      exadm:  { uid: 'adminOff', email: 'off@ifpb.edu.br' },
    },
    userPrivate: { alunoA: { email: 'a@ifpb.edu.br' } },
    roleCodes: { professor: 'CODIGO-PROF-SECRETO-123' },
    posts: {
      p1: {
        id: 'p1', uid: 'alunoA', author: 'Aluno A', handle: 'alunoa', authorRole: 'aluno',
        campus: 'Patos', authorPhoto: '', text: 'olá mundo', ts: now - 1000,
      },
    },
    messages: {
      alunoA_alunoB: {
        m1: { id: 'm1', from: 'alunoA', text: 'oi B', ts: now - 5000, read: false },
      },
    },
    userChats: { alunoA: { alunoB: now - 5000 }, alunoB: { alunoA: now - 5000 } },
    groups: {
      g1: {
        id: 'g1', name: 'Grupo 1', emoji: '👥', createdBy: 'alunoA', createdAt: now - 9000,
        members: { alunoA: true, alunoB: true },
      },
    },
    userGroups: { alunoA: { g1: true }, alunoB: { g1: true } },
    moderation: {
      mod1: {
        id: 'mod1', uid: 'alunoB', author: 'Aluno B', handle: 'alunob', authorRole: 'aluno',
        campus: 'Patos', authorPhoto: '', text: 'conteúdo pendente', ts: now - 3000,
        status: 'pending', reportedAt: now - 3000,
      },
    },
    config: { subjects: [{ name: 'Matemática', icon: '📐' }] },
  };
}

// ───────────── Erros ─────────────
export class Denied extends Error { constructor(m) { super(m); this.code = 'PERMISSION_DENIED'; } }
const isDenied = (e) =>
  e && (e.code === 'PERMISSION_DENIED' || /permission[_ ]denied/i.test(String(e.message)));

// ───────────── Motor: simulador (targaryen) ─────────────
async function simulatorEnv(rulesObj, seed) {
  const targaryen = require('targaryen');
  // ATENÇÃO: targaryen.Database#as(null) NÃO limpa a identidade anterior (usa `auth == null ? this.auth`).
  // Por isso reconstruímos o banco a partir de dados puros a cada operação: sem vazamento de identidade.
  let data = JSON.parse(JSON.stringify(seed));
  const fresh = (id) => {
    const db = targaryen.database(rulesObj, data, Date.now());
    return id ? db.as({ uid: id.uid, token: { email: id.email, email_verified: id.verified !== false } }) : db;
  };
  const commit = (res) => {
    if (!res.allowed) throw new Denied(res.info || 'denied');
    data = res.newDatabase.snapshot('/').val();
    return true;
  };
  const wrap = (id) => ({
    async get(path) {
      const db = fresh(id);
      const r = db.read('/' + path);
      if (!r.allowed) throw new Denied(r.info || 'denied');
      return db.snapshot('/' + path).val();
    },
    async set(path, value) { return commit(fresh(id).write('/' + path, value)); },
    async update(map) { return commit(fresh(id).update('/', map)); },
    async remove(path) { return commit(fresh(id).write('/' + path, null)); },
  });
  return {
    engine: 'simulator',
    as: (id) => wrap(id),
    seed: async (d) => { data = JSON.parse(JSON.stringify(d)); },
    raw: async (path) => fresh(null).snapshot('/' + path).val(),
    cleanup: async () => {},
  };
}

// ───────────── Motor: Emulator ─────────────
// Um só ambiente vivo por processo: cada um mantém conexões abertas que impedem o Node de encerrar.
let activeTestEnv;

async function emulatorEnv(rulesObj, seed) {
  const { initializeTestEnvironment } = await import('@firebase/rules-unit-testing');
  const hostPort = (process.env.FIREBASE_DATABASE_EMULATOR_HOST || '127.0.0.1:9000').split(':');
  const projectId = 'demo-ifconnect';
  await activeTestEnv?.cleanup();
  const testEnv = activeTestEnv = await initializeTestEnvironment({
    projectId,
    database: {
      host: hostPort[0], port: Number(hostPort[1]),
      rules: JSON.stringify(rulesObj),
    },
  });
  await testEnv.clearDatabase();
  await testEnv.withSecurityRulesDisabled(async (ctx) => { await ctx.database().ref().set(seed); });

  const ctxOf = (id) => id
    ? testEnv.authenticatedContext(id.uid, { email: id.email, email_verified: id.verified !== false })
    : testEnv.unauthenticatedContext();

  const rethrow = (e) => { if (isDenied(e)) throw new Denied(e.message); throw e; };

  const wrap = (id) => {
    const db = ctxOf(id).database();
    return {
      async get(path) { try { return (await db.ref(path || undefined).once('value')).val(); } catch (e) { rethrow(e); } },
      async set(path, value) { try { await db.ref(path).set(value); return true; } catch (e) { rethrow(e); } },
      async update(map) { try { await db.ref().update(map); return true; } catch (e) { rethrow(e); } },
      async remove(path) { try { await db.ref(path).remove(); return true; } catch (e) { rethrow(e); } },
    };
  };

  return {
    engine: 'emulator',
    as: (id) => wrap(id),
    seed: async (data) => {
      await testEnv.clearDatabase();
      await testEnv.withSecurityRulesDisabled(async (ctx) => { await ctx.database().ref().set(data); });
    },
    raw: async (path) => {
      let v = null;
      await testEnv.withSecurityRulesDisabled(async (ctx) => {
        v = (await ctx.database().ref(path).once('value')).val();
      });
      return v;
    },
    cleanup: async () => { await testEnv.cleanup(); },
  };
}

export async function createEnv(which = 'hardened', seed = baseSeed()) {
  // RULES_UNDER_TEST=legacy → "teste de mutação": roda a suíte contra regras permissivas e
  // PRECISA falhar em massa (prova que os testes realmente discriminam).
  const target = which === 'hardened' && process.env.RULES_UNDER_TEST ? process.env.RULES_UNDER_TEST : which;
  const rulesObj = RULES[target];
  return ENGINE === 'emulator' ? emulatorEnv(rulesObj, seed) : simulatorEnv(rulesObj, seed);
}

// ───────────── Asserts ─────────────
import assert from 'node:assert/strict';

export async function assertAllowed(promise, msg) {
  try { await promise; }
  catch (e) { assert.fail(`${msg || 'operação'} deveria ser PERMITIDA, mas foi negada: ${String(e.message).slice(0, 300)}`); }
}
export async function assertDenied(promise, msg) {
  try { await promise; }
  catch (e) {
    if (e instanceof Denied || isDenied(e)) return;
    throw e;
  }
  assert.fail(`${msg || 'operação'} deveria ser NEGADA, mas foi permitida`);
}

// ───────────── Fábricas de dados válidos ─────────────
export const mkPost = (u, id, extra = {}) => ({
  id, uid: u.uid, author: NAME[u.uid], handle: HANDLE[u.uid], authorRole: ROLE[u.uid],
  campus: 'Patos', authorPhoto: '', text: 'meu post', ts: Date.now(), ...extra,
});
export const NAME   = { alunoA: 'Aluno A', alunoB: 'Aluno B', prof1: 'Professor', admin1: 'Admin', adminOff: 'Ex Admin' };
export const HANDLE = { alunoA: 'alunoa', alunoB: 'alunob', prof1: 'prof', admin1: 'admin', adminOff: 'exadm' };
export const ROLE   = { alunoA: 'aluno', alunoB: 'aluno', prof1: 'professor', admin1: 'admin', adminOff: 'aluno' };
export const mkMsg = (from, id, text = 'olá', extra = {}) => ({ id, from, text, ts: Date.now(), read: false, ...extra });
export const convKey = (a, b) => [a, b].sort().join('_');
export const mkNotif = (sender, id, extra = {}) => ({
  id, type: 'follow', text: 'Alguém começou a te seguir.', ts: Date.now(), read: false,
  relatedUid: sender, relatedPostId: '', fromAdmin: false, ...extra,
});
