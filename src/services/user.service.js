// ══════════════════════════════════════════════════════════════
// user.service — perfis, @handles, cargos e exclusão de conta.
//
// Todas as funções recebem `db` (firebase.database() compat) para serem testáveis
// com o Emulator. A AUTORIZAÇÃO real é das Security Rules; aqui só orquestramos
// os passos na ordem que as regras exigem (ex.: reivindicar @handle ANTES do perfil).
// ══════════════════════════════════════════════════════════════
import { LIMITS, SELF_SERVICE_ROLES } from '../shared/limits.js';
import { isPermissionDenied } from '../utils/errors.js';
import { validateHandle, validateName, validateBio } from '../utils/validation.js';

export class HandleTakenError extends Error {
  constructor(h) { super(`@${h} já está em uso.`); this.name = 'HandleTakenError'; }
}
export class RoleCodeError extends Error {
  constructor() { super('Código de autorização incorreto.'); this.name = 'RoleCodeError'; }
}

export const colorFromRole = (role) =>
  role === 'admin' ? '#C8102E' : role === 'professor' ? '#F59E0B' : '#00A859';

// ───────────── @handle ─────────────
export async function isHandleAvailable(db, handle) {
  const s = await db.ref('handles/' + handle).once('value');
  return !s.exists();
}

/** Login por @usuário: devolve o e-mail associado (leitura pontual, sem listagem). */
export async function lookupEmailByHandle(db, handle) {
  const s = await db.ref('handles/' + handle).once('value');
  return s.exists() ? (s.val().email || null) : null;
}

async function claimHandle(db, handle, uid, email) {
  try { await db.ref('handles/' + handle).set({ uid, email }); }
  catch (e) {
    if (isPermissionDenied(e)) throw new HandleTakenError(handle);
    throw e;
  }
}
const releaseHandle = (db, handle) => db.ref('handles/' + handle).remove().catch(() => {});

// ───────────── Cargos ─────────────
/** Grava a "prova" (código digitado). Só as REGRAS a comparam com roleCodes/professor. */
async function putRoleProof(db, uid, code) {
  await db.ref('roleProofs/' + uid).set(String(code).slice(0, LIMITS.maxRoleProof));
}
const dropRoleProof = (db, uid) => db.ref('roleProofs/' + uid).remove().catch(() => {});

/**
 * O próprio usuário muda de cargo. Admin NUNCA é auto-atribuível.
 * professor → exige código (validado no servidor); aluno → livre.
 */
export async function changeOwnRole(db, uid, newRole, code) {
  if (!SELF_SERVICE_ROLES.includes(newRole)) {
    throw new Error('Este cargo só pode ser concedido por um administrador.');
  }
  if (newRole === 'professor') {
    if (!code) throw new RoleCodeError();
    await putRoleProof(db, uid, code);
  }
  try { await db.ref('users/' + uid + '/role').set(newRole); }
  catch (e) { if (isPermissionDenied(e)) throw new RoleCodeError(); throw e; }
  finally { if (newRole === 'professor') await dropRoleProof(db, uid); }
}

/** Administrador altera o cargo de OUTRO usuário (autorizado pelas regras via cargo atual). */
export async function adminSetRole(db, targetUid, newRole) {
  await db.ref('users/' + targetUid + '/role').set(newRole);
}

// ───────────── Cadastro ─────────────
/**
 * Cria o perfil (após e-mail verificado). Ordem exigida pelas regras:
 *   [roleProofs] → handles/{h} → users/{uid} → userPrivate/{uid}/email
 * Se o cargo "professor" for pedido e o código não conferir, o perfil é criado como ALUNO
 * e `roleDowngraded` indica o ocorrido (a UI avisa o usuário).
 */
export async function registerProfile(db, { uid, email, name, handle, campus, course = '', role = 'aluno', roleCode = '', photo = '' }) {
  validateName(name); validateHandle(handle);
  if (!SELF_SERVICE_ROLES.includes(role)) role = 'aluno';
  const lcEmail = String(email || '').toLowerCase();

  await claimHandle(db, handle, uid, lcEmail);

  const build = (r) => ({
    uid, name, handle, campus, course, role: r, bio: '', photo, profileBg: '',
    bannerColor: colorFromRole(r), created: Date.now(), emailVerified: true,
    memberNumber: Date.now(), postCount: 0, msgCount: 0, commentCount: 0,
  });

  let roleDowngraded = false;
  let user = build(role);
  try {
    if (role === 'professor') await putRoleProof(db, uid, roleCode || 'x');
    try { await db.ref('users/' + uid).set(user); }
    catch (e) {
      if (role === 'professor' && isPermissionDenied(e)) {
        user = build('aluno'); roleDowngraded = true;
        await db.ref('users/' + uid).set(user);
      } else throw e;
    }
    await db.ref('userPrivate/' + uid + '/email').set(lcEmail);
  } catch (e) {
    await releaseHandle(db, handle);
    throw e;
  } finally {
    if (role === 'professor') await dropRoleProof(db, uid);
  }
  return { user, roleDowngraded };
}

// ───────────── Perfil ─────────────
/** Atualiza o perfil. Troca de @handle: reivindica o novo → atualiza → libera o antigo. */
export async function updateProfile(db, me, updates) {
  const u = { ...updates };
  if (u.name != null) u.name = validateName(u.name);
  if (u.bio != null) u.bio = validateBio(u.bio);
  const changingHandle = u.handle && u.handle !== me.handle;
  if (changingHandle) {
    validateHandle(u.handle);
    const email = (await db.ref('userPrivate/' + me.uid + '/email').once('value')).val() || '';
    await claimHandle(db, u.handle, me.uid, email.toLowerCase());
    try { await db.ref('users/' + me.uid).update(u); }
    catch (e) { await releaseHandle(db, u.handle); throw e; }
    await releaseHandle(db, me.handle);
  } else {
    delete u.handle;
    await db.ref('users/' + me.uid).update(u);
  }
  return u;
}

/**
 * "Auto-cura" de contas criadas antes das novas regras (migração preguiçosa, 1x por login):
 *   • garante handles/{handle} e userPrivate/{uid}/email;
 *   • remove o e-mail legado do perfil público.
 * Falhas são silenciosas (o script scripts/migrate.mjs cobre o restante).
 */
export async function ensureSelfIndexes(db, user, authEmail) {
  const email = String(authEmail || user.email || '').toLowerCase();
  try {
    if (email) {
      const h = await db.ref('handles/' + user.handle).once('value');
      if (!h.exists()) await db.ref('handles/' + user.handle).set({ uid: user.uid, email });
      const pe = await db.ref('userPrivate/' + user.uid + '/email').once('value');
      if (!pe.exists()) await db.ref('userPrivate/' + user.uid + '/email').set(email);
    }
    if (user.email) await db.ref('users/' + user.uid + '/email').remove();
  } catch (_) { /* migração oportunista: ignora */ }
}

// ───────────── Bloqueio (privado) ─────────────
export const blockUser   = (db, uid, target) => db.ref(`userPrivate/${uid}/blocked/${target}`).set(true);
export const unblockUser = (db, uid, target) => db.ref(`userPrivate/${uid}/blocked/${target}`).remove();
export async function loadBlocked(db, uid) {
  try { return (await db.ref(`userPrivate/${uid}/blocked`).once('value')).val() || {}; }
  catch (_) { return {}; }
}

// ───────────── Exclusão de conta ─────────────
/**
 * Remove os dados de um usuário, na ordem que as regras permitem.
 * O próprio usuário (ou um admin) chama; para o dono, o perfil é removido ANTES das
 * conversas (regra: participante sem perfil pode apagar a conversa).
 */
export async function deleteAccount(db, uid) {
  const val = async (p) => (await db.ref(p).once('value')).val();
  const [profile, peers, groups, notifs] = await Promise.all([
    val('users/' + uid), val('userChats/' + uid), val('userGroups/' + uid), val('notifications/' + uid).catch(() => null),
  ]);

  // conteúdo autoral
  const del = {};
  for (const node of ['posts', 'resumos']) {
    const snap = await db.ref(node).orderByChild('uid').equalTo(uid).once('value');
    snap.forEach((c) => { del[`${node}/${c.key}`] = null; });
  }
  if (Object.keys(del).length) await db.ref().update(del);

  // perfil + índices
  await db.ref('users/' + uid).remove();
  if (profile && profile.handle) await releaseHandle(db, profile.handle);
  await db.ref('userPrivate/' + uid).remove().catch(() => {});

  // conversas diretas
  for (const peer of Object.keys(peers || {})) {
    const key = [uid, peer].sort().join('_');
    await db.ref('messages/' + key).remove().catch(() => {});
    await db.ref(`userChats/${peer}/${uid}`).remove().catch(() => {});
  }
  await db.ref('userChats/' + uid).remove().catch(() => {});

  // grupos: sai de todos
  for (const gid of Object.keys(groups || {})) {
    await db.ref(`groups/${gid}/members/${uid}`).remove().catch(() => {});
    await db.ref(`userGroups/${uid}/${gid}`).remove().catch(() => {});
  }

  // notificações
  const nd = {};
  Object.keys(notifs || {}).forEach((k) => { nd[`notifications/${uid}/${k}`] = null; });
  if (Object.keys(nd).length) await db.ref().update(nd).catch(() => {});
  await db.ref('roleProofs/' + uid).remove().catch(() => {});
}
