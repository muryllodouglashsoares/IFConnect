// Badges e contadores. As Security Rules só aceitam contador +1 por escrita e só concedem
// badge se o requisito objetivo (contador/idade) já estiver gravado no perfil.
import { isPermissionDenied } from '../utils/errors.js';

export const COUNTER_FIELDS = ['postCount', 'msgCount', 'commentCount'];

/** Incrementa um contador do PRÓPRIO perfil (transação; +1 por vez). */
export async function incrementCounter(db, uid, field) {
  if (!COUNTER_FIELDS.includes(field)) throw new Error('Contador inválido: ' + field);
  try { await db.ref(`users/${uid}/${field}`).transaction((v) => (v || 0) + 1); return true; }
  catch (e) { if (isPermissionDenied(e)) return false; throw e; }
}

/** Concede os badges elegíveis (cada gravação é validada pelas regras). Devolve os novos IDs. */
export async function awardEligibleBadges(db, user, defs) {
  const earned = [];
  for (const b of defs) {
    if (!b.check(user) || (user.badges || {})[b.id]) continue;
    try { await db.ref(`users/${user.uid}/badges/${b.id}`).set(true); earned.push(b.id); }
    catch (e) { if (!isPermissionDenied(e)) throw e; /* regra negou: requisito não confere */ }
  }
  return earned;
}
