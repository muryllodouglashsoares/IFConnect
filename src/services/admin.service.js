// Operações administrativas. TODAS dependem do cargo 'admin' verificado pelas Security Rules
// (cargo gravado no banco e imutável pelo cliente) — esconder o painel na UI não protege nada.
import { deleteAccount } from './user.service.js';

export const saveConfigSection = (db, section, value) => db.ref('config/' + section).set(value);

export const deleteAllMessages = (db) => db.ref().update({ messages: null, groupMessages: null, userChats: null });

/** Remove todos os usuários não-admin (e seus dados). Devolve a quantidade. */
export async function deleteNonAdminUsers(db, usersCache) {
  const targets = Object.values(usersCache).filter((u) => u.role !== 'admin');
  for (const u of targets) await deleteAccount(db, u.uid);
  return targets.length;
}
