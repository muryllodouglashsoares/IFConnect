// Chat privado (DM) e em grupo.
//   messages/{uidA_uidB}/{mid}   conversa (só participantes leem/escrevem)
//   userChats/{uid}/{peerUid}    índice "minhas conversas" (valor = último ts)
//   groups/{gid}, userGroups/{uid}/{gid}, groupMessages/{gid}/{mid}
// Não existe mais leitura de `messages` inteiro: cada conversa é lida pela chave.
import { newId, convKey } from '../utils/ids.js';
import { LIMITS } from '../shared/limits.js';
import { validateMessage, validateGroupName } from '../utils/validation.js';
import { incrementCounter } from './badge.service.js';

export { convKey };

/** Envia DM: mensagem + índice dos DOIS lados numa única atualização atômica. */
export async function sendDm(db, me, peerUid, text, { countsForBadge = true } = {}) {
  const t = validateMessage(text);
  const mid = newId(2);
  const ts = Date.now();
  const key = convKey(me.uid, peerUid);
  await db.ref().update({
    [`messages/${key}/${mid}`]: { id: mid, from: me.uid, text: t, ts, read: false },
    [`userChats/${me.uid}/${peerUid}`]: ts,
    [`userChats/${peerUid}/${me.uid}`]: ts,
  });
  if (countsForBadge) incrementCounter(db, me.uid, 'msgCount').catch(() => {});
  return { id: mid, ts };
}

/** Marca como lidas as mensagens do OUTRO (read: false → true). Devolve quantas. */
export async function markConversationRead(db, me, peerUid, msgs) {
  const key = convKey(me.uid, peerUid);
  const upd = {};
  Object.values(msgs || {}).forEach((m) => { if (m.from !== me.uid && !m.read) upd[`messages/${key}/${m.id}/read`] = true; });
  const n = Object.keys(upd).length;
  if (n) await db.ref().update(upd);
  return n;
}

export async function loadPeers(db, uid) {
  return (await db.ref('userChats/' + uid).once('value')).val() || {};
}

/** Últimas N mensagens de uma conversa. */
export async function loadRecent(db, uid, peerUid, n = 50) {
  const snap = await db.ref('messages/' + convKey(uid, peerUid)).orderByChild('ts').limitToLast(n).once('value');
  return snap.val() || {};
}

/**
 * Observa o total de não lidas: 1 listener por conversa (as do índice userChats).
 * Devolve função `stop()`.
 */
export function watchUnread(db, uid, onTotal) {
  const per = {};
  const subs = {};
  const emit = () => onTotal(Object.values(per).reduce((a, b) => a + b, 0));
  const idxRef = db.ref('userChats/' + uid);
  const attach = (peer) => {
    if (subs[peer]) return;
    const q = db.ref('messages/' + convKey(uid, peer)).orderByChild('ts').limitToLast(50);
    const cb = (s) => {
      per[peer] = Object.values(s.val() || {}).filter((m) => m.from !== uid && !m.read).length;
      emit();
    };
    q.on('value', cb, () => {});
    subs[peer] = () => q.off('value', cb);
  };
  const onAdd = (s) => attach(s.key);
  idxRef.on('child_added', onAdd, () => {});
  return () => { idxRef.off('child_added', onAdd); Object.values(subs).forEach((f) => f()); };
}

// ───────────── Grupos ─────────────
export async function createGroup(db, me, { name, emoji = '👥', memberUids = [], photo = '' }) {
  const n = validateGroupName(name);
  const gid = newId(2);
  const members = { [me.uid]: true };
  memberUids.forEach((u) => { members[u] = true; });
  const g = { id: gid, name: n, emoji, createdBy: me.uid, createdAt: Date.now(), members };
  if (photo) g.photo = photo;
  await db.ref('groups/' + gid).set(g);
  for (const uid of Object.keys(members)) await db.ref(`userGroups/${uid}/${gid}`).set(true);
  return gid;
}

export async function addGroupMember(db, gid, uid) {
  await db.ref(`groups/${gid}/members/${uid}`).set(true);
  await db.ref(`userGroups/${uid}/${gid}`).set(true);
}
export async function removeGroupMember(db, gid, uid) {
  await db.ref(`groups/${gid}/members/${uid}`).remove();
  await db.ref(`userGroups/${uid}/${gid}`).remove();
}

export async function loadMyGroups(db, uid) {
  const ids = Object.keys((await db.ref('userGroups/' + uid).once('value')).val() || {});
  const out = [];
  for (const gid of ids) {
    const s = await db.ref('groups/' + gid).once('value').catch(() => null);
    if (s && s.exists()) out.push(s.val());
  }
  return out;
}

export async function sendGroupMessage(db, me, gid, text) {
  const t = validateMessage(text);
  const mid = newId(2);
  await db.ref(`groupMessages/${gid}/${mid}`).set({ from: me.uid, senderName: me.name, text: t, ts: Date.now() });
  incrementCounter(db, me.uid, 'msgCount').catch(() => {});
  return mid;
}

export const lastGroupMessage = async (db, gid) => {
  const s = await db.ref('groupMessages/' + gid).orderByChild('ts').limitToLast(1).once('value');
  const v = s.val() || {};
  return Object.values(v)[0] || null;
};

export const LIMIT_MESSAGE = LIMITS.messageText;
