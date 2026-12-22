// ══════════════════════════════════════════════════════════════
// LIMITES E CONSTANTES COMPARTILHADAS
// Fonte única de verdade usada por:
//   • o cliente (validação de formulários — apenas UX);
//   • o gerador das Security Rules (scripts/build-rules.mjs) — aplicação real.
// Alterou um limite aqui? Rode `npm run rules:build` e publique as regras.
// ══════════════════════════════════════════════════════════════
export const LIMITS = {
  postText:     2000,
  commentText:  500,
  messageText:  2000,
  noticeText:   2000,
  resumoText:   5000,
  bio:          300,
  name:         60,
  handleMin:    3,
  handleMax:    20,
  groupName:    60,
  groupDescription: 300,
  reason:       100,
  detail:       1000,
  statusReason: 500,
  notifText:    700,
  shortText:    120,   // campos curtos denormalizados (autor, campus, turma...)
  url:          2048,  // URLs (Cloudinary, fotos)
  imageData:    1000000, // data-URL de imagem (resumos/banner), ≈ 750 KB
  maxPostImages: 4,
  clockSkewMs:  3600000, // tolerância entre relógio do cliente e do servidor (1 h)
  maxRoleProof: 64,
};

export const ROLES = ['aluno', 'professor', 'admin'];
/** Cargos que podem ser obtidos por conta própria (admin nunca é auto-atribuível). */
export const SELF_SERVICE_ROLES = ['aluno', 'professor'];

export const BADGE_IDS = [
  'first_post', 'writer', 'popular', 'messenger',
  'super_msg', 'veteran', 'collaborator', 'early_bird',
];

export const HANDLE_RE_SOURCE = '^[a-z0-9_]{3,20}$';
export const HANDLE_RE = new RegExp(HANDLE_RE_SOURCE);

export const NOTIFICATION_TYPES_USER  = ['follow', 'like', 'comment', 'mention', 'lab_fila', 'lab_fila_vez'];
export const NOTIFICATION_TYPES_ADMIN = ['admin', 'ban', 'timeout'];

export const REPORT_REASON_MAX = LIMITS.reason;
