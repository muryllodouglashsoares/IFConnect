// Denúncias e punições. Denúncias têm chave determinística {denunciante}_{alvo}:
// no máximo UMA por par (as regras rejeitam duplicatas e chaves aleatórias).
import { reportKey } from '../utils/ids.js';
import { LIMITS } from '../shared/limits.js';
import { sendDm } from './chat.service.js';
import { sendNotification } from './notification.service.js';
import { isPermissionDenied } from '../utils/errors.js';

export class DuplicateReportError extends Error {
  constructor() { super('Você já denunciou este item.'); this.name = 'DuplicateReportError'; }
}

async function writeReport(db, path, data) {
  try { await db.ref(path).set(data); }
  catch (e) { if (isPermissionDenied(e)) throw new DuplicateReportError(); throw e; }
}

export function reportUser(db, me, target, reason, detail = '') {
  const id = reportKey(me.uid, target.uid);
  return writeReport(db, 'reports/users/' + id, {
    id, targetUid: target.uid, targetHandle: target.handle || '', targetName: target.name || '',
    reportedBy: me.uid, reporterHandle: me.handle || '', reason: String(reason).slice(0, LIMITS.reason),
    detail: String(detail).slice(0, LIMITS.detail), ts: Date.now(), status: 'pending',
  });
}

export function reportPost(db, me, post, reason, detail = '') {
  const id = reportKey(me.uid, post.id);
  return writeReport(db, 'reports/posts/' + id, {
    id, postId: post.id, targetUid: post.uid, reportedBy: me.uid, reporterHandle: me.handle || '',
    reason: String(reason).slice(0, LIMITS.reason), detail: String(detail).slice(0, LIMITS.detail),
    ts: Date.now(), status: 'pending',
  });
}

export const resolveReport = (db, kind, id, status, punishment = '') =>
  db.ref(`reports/${kind}/${id}`).update({ status, punishment: String(punishment).slice(0, 20) });

/** Admin aplica ban/timeout. */
export async function applyPunishment(db, admin, targetUid, { type, hours = 0, reason = '' }) {
  const r = String(reason).slice(0, LIMITS.statusReason);
  const status = type === 'banned'
    ? { type: 'banned', reason: r, bannedAt: Date.now(), bannedBy: admin.uid }
    : { type: 'timeout', until: Date.now() + hours * 3600000, hours, reason: r };
  await db.ref('users/' + targetUid + '/status').set(status);
  return status;
}
export const clearPunishment = (db, targetUid) => db.ref('users/' + targetUid + '/status').remove();

/** Aviso do moderador: DM do admin ao usuário (limite de tamanho respeitado). */
export function warnUser(db, admin, targetUid, text) {
  const body = ('⚠️ [Aviso do Moderador] ' + text).slice(0, LIMITS.messageText);
  return sendDm(db, admin, targetUid, body, { countsForBadge: false });
}
export { sendNotification };
