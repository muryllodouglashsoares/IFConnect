// Validação de entradas (UX). A aplicação REAL dos mesmos limites é feita pelas
// Security Rules (scripts/build-rules.mjs) — estes helpers só dão feedback rápido.
import { LIMITS, HANDLE_RE } from '../shared/limits.js';

export class ValidationError extends Error {
  constructor(message) { super(message); this.name = 'ValidationError'; }
}

const clean = (s) => String(s == null ? '' : s).trim();

export function validateText(raw, { max, min = 1, label = 'Texto' }) {
  const t = clean(raw);
  if (t.length < min) throw new ValidationError(`${label} não pode ficar vazio.`);
  if (t.length > max) throw new ValidationError(`${label} excede ${max} caracteres (atual: ${t.length}).`);
  return t;
}

export const validatePostText    = (t, hasImage = false) =>
  validateText(t, { max: LIMITS.postText, min: hasImage ? 0 : 1, label: 'O post' });
export const validateComment     = (t) => validateText(t, { max: LIMITS.commentText, label: 'O comentário' });
export const validateMessage     = (t) => validateText(t, { max: LIMITS.messageText, label: 'A mensagem' });
export const validateNotice      = (t) => validateText(t, { max: LIMITS.noticeText, label: 'O aviso' });
export const validateResumoText  = (t, hasImage = false) =>
  validateText(t, { max: LIMITS.resumoText, min: hasImage ? 0 : 1, label: 'O resumo' });
export const validateBio         = (t) => validateText(t, { max: LIMITS.bio, min: 0, label: 'A bio' });
export const validateName        = (t) => validateText(t, { max: LIMITS.name, label: 'O nome' });
export const validateGroupName   = (t) => validateText(t, { max: LIMITS.groupName, label: 'O nome do grupo' });

export function validateHandle(h) {
  if (!HANDLE_RE.test(h)) {
    throw new ValidationError(`O @usuário deve ter ${LIMITS.handleMin}–${LIMITS.handleMax} caracteres (a–z, 0–9 e _).`);
  }
  return h;
}

/**
 * Cooldown de UX (NÃO é rate limiting de segurança!). Evita duplo clique / envio
 * repetido acidental no cliente. Um atacante ignora isto trivialmente.
 */
export function createCooldown(ms = 800) {
  let last = 0;
  return () => { const now = Date.now(); if (now - last < ms) return false; last = now; return true; };
}
