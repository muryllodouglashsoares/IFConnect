// Geração de identificadores. Formato compatível com as Security Rules: /^[A-Za-z0-9_-]{1,64}$/

export function newId(len = 3) {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 2 + len);
}

/** Chave de conversa privada: UIDs ordenados e unidos por "_". */
export function convKey(a, b) { return [a, b].sort().join('_'); }

/** Chave determinística de denúncia → no máximo UMA denúncia por (denunciante, alvo). */
export function reportKey(reporterUid, targetId) { return `${reporterUid}_${targetId}`; }

/** Normaliza @handle: minúsculas, apenas [a-z0-9_]. */
export function normalizeHandle(raw) {
  return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
}
