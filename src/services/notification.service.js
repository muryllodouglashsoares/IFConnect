import { newId } from '../utils/ids.js';
import { LIMITS } from '../shared/limits.js';

/**
 * Notifica OUTRO usuário. `relatedUid` é SEMPRE o remetente real (as regras exigem).
 * Tipos administrativos (admin/ban/timeout) só passam se o remetente for admin.
 * Melhor esforço: devolve false em caso de falha (não deve quebrar o fluxo principal).
 */
export async function sendNotification(db, me, targetUid, type, text, extra = {}) {
  if (!targetUid || targetUid === me.uid) return false;
  const nid = newId(2);
  try {
    await db.ref(`notifications/${targetUid}/${nid}`).set({
      id: nid, type, text: String(text).slice(0, LIMITS.notifText), ts: Date.now(), read: false,
      relatedUid: me.uid, relatedPostId: String(extra.relatedPostId || '').slice(0, 64),
      fromAdmin: !!extra.fromAdmin,
    });
    return true;
  } catch (_) { return false; }
}

/** Notificações do sistema de laboratórios (fila): campo `msg`, sem relatedUid. */
export async function sendLabNotification(db, targetUid, { type, labKey, labNome, msg }) {
  const nid = newId(2);
  try {
    await db.ref(`notifications/${targetUid}/${nid}`).set({
      id: nid, type, labKey: String(labKey).slice(0, LIMITS.shortText), labNome: String(labNome).slice(0, LIMITS.shortText),
      msg: String(msg).slice(0, LIMITS.notifText), ts: Date.now(), read: false,
    });
    return true;
  } catch (_) { return false; }
}

export const markRead = (db, uid, nid) => db.ref(`notifications/${uid}/${nid}/read`).set(true);

export async function markAllRead(db, uid) {
  const snap = await db.ref('notifications/' + uid).once('value');
  const upd = {};
  snap.forEach((c) => { if (!c.val().read) upd[`notifications/${uid}/${c.key}/read`] = true; });
  if (Object.keys(upd).length) await db.ref().update(upd);
  return Object.keys(upd).length;
}
