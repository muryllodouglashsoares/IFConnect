#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════
// Gera `database.rules.json` a partir de condições nomeadas.
//
// Por quê um gerador? As Security Rules do Realtime Database não têm
// funções/variáveis reutilizáveis. Repetir "o usuário é admin?" em ~60
// lugares à mão é a receita para uma regra errada. Aqui cada condição é
// definida UMA vez e interpolada.
//
//   node scripts/build-rules.mjs          → (re)escreve database.rules.json
//   node scripts/build-rules.mjs --check  → falha se o arquivo estiver
//                                            desatualizado (usado no CI/npm test)
//
// Princípios:
//   • NEGAR POR PADRÃO: a raiz tem .read/.write = false; nada é liberado
//     por um caminho ancestral além do estritamente necessário.
//   • Lembrete: .read/.write CASCATEIAM para baixo. Por isso as permissões
//     de escrita ficam nas folhas/nós mais específicos possíveis.
//   • .validate NÃO cascateia, mas RODA no nó E EM SEUS ANCESTRAIS quando um
//     descendente muda. Logo, o .validate de um nó só pode conter INVARIANTES
//     (verdadeiras em qualquer estado válido). Checagens "só na criação"
//     (timestamp, autor, read=false...) ficam na cláusula de CRIAÇÃO do .write.
//     Cada nó tem `$other: false` para barrar campos inesperados.
// ══════════════════════════════════════════════════════════════
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  LIMITS, BADGE_IDS, HANDLE_RE_SOURCE,
  NOTIFICATION_TYPES_USER, NOTIFICATION_TYPES_ADMIN,
} from '../src/shared/limits.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT  = resolve(ROOT, 'database.rules.json');

// ───────────────────────── Condições nomeadas ─────────────────────────
/** Sessão autenticada COM e-mail verificado (claim vem do token, não do cliente). */
const AUTHED = "auth != null && auth.token.email_verified === true";

const MY_ROLE  = "root.child('users').child(auth.uid).child('role').val()";
const ADMIN    = `(${AUTHED} && ${MY_ROLE} === 'admin')`;
const STAFF    = `(${AUTHED} && (${MY_ROLE} === 'professor' || ${MY_ROLE} === 'admin'))`;
const HAS_PROFILE = "root.child('users').child(auth.uid).exists()";

const ST = "root.child('users').child(auth.uid).child('status')";
/** Não está banido nem em timeout vigente. */
const NOT_RESTRICTED =
  `!(${ST}.child('type').val() === 'banned' || (${ST}.child('type').val() === 'timeout' && ${ST}.child('until').val() > now))`;

const own = (v) => `${AUTHED} && auth.uid === ${v}`;

const SKEW = LIMITS.clockSkewMs;
/** ts do cliente próximo da hora do servidor (impede forjar ordem/idade). */
const TS_NOW = (v = 'newData.val()') => `${v} > now - ${SKEW} && ${v} < now + ${SKEW}`;

const STR = (max, min = 0) =>
  `newData.isString() && newData.val().length >= ${min} && newData.val().length <= ${max}`;
const NUM = 'newData.isNumber()';
const BOOL = 'newData.isBoolean()';

/** Chave segura: bloqueia aspas/HTML em IDs que o cliente injeta em onclick="...". */
const KEY_OK = (v) => `${v}.matches(/^[A-Za-z0-9_-]{1,64}$/)`;
/** URL https ou data:image, sem caracteres que quebram atributos HTML. */
// ⚠ O dialeto de regex das Security Rules é RESTRITO: o Emulator real rejeitou `\s`
// ("Illegal regular expression, 'whitespacechar' not found"). Para URLs usamos MÉTODOS DE STRING
// (beginsWith/contains), que são garantidamente suportados — nada de regex aqui.
const URL_SAFE = (v = 'newData.val()') =>
  `(${v}.beginsWith('https://') || ${v}.beginsWith('data:image/'))` +
  ` && !${v}.contains('"') && !${v}.contains("'") && !${v}.contains('<') && !${v}.contains('>') && !${v}.contains(' ')`;
const URL_OR_EMPTY = (max) =>
  `newData.isString() && newData.val().length <= ${max} && (newData.val() === '' || (${URL_SAFE()}))`;

const OTHER_DENY = { '$other': { '.validate': false } };

// ───────────────────────── Prova de código de professor ─────────────────────────
// O código NUNCA é lido pelo cliente. O cliente grava o código digitado em
// roleProofs/$uid (write-only) e as regras comparam com roleCodes/professor
// (somente Console/Admin SDK).
const CODE = "root.child('roleCodes').child('professor')";
const PROOF_OK =
  `(${CODE}.isString() && root.child('roleProofs').child(auth.uid).val() === ${CODE}.val())`;

// ───────────────────────── Papéis ─────────────────────────
const ROLE_VALIDATE =
  `newData.isString() && (newData.val() === 'aluno'` +
  ` || (newData.val() === 'professor' && (${ADMIN} || ${PROOF_OK}))` +
  ` || (newData.val() === 'admin' && ${ADMIN}))`;

// ───────────────────────── Badges / contadores ─────────────────────────
const U = (f) => `root.child('users').child($uid).child('${f}').val()`;
const BADGE_COND = {
  first_post:   `${U('postCount')} >= 1`,
  writer:       `${U('postCount')} >= 10`,
  popular:      `${U('totalLikesRcv')} >= 100`,
  messenger:    `${U('msgCount')} >= 50`,
  super_msg:    `${U('msgCount')} >= 1000`,
  veteran:      `${U('created')} < now - 2592000000`,
  collaborator: `${U('commentCount')} >= 20`,
  early_bird:   `${U('memberNumber')} <= 10`,
};
if (Object.keys(BADGE_COND).sort().join() !== [...BADGE_IDS].sort().join()) {
  throw new Error('BADGE_IDS e BADGE_COND divergem — atualize ambos.');
}
const BADGE_VALIDATE =
  `newData.val() === true && (${BADGE_IDS.map((id) => `($b === '${id}' && ${BADGE_COND[id]})`).join(' || ')})`;

/** Contador só cresce de 1 em 1 (ou nasce 0 / 1). Não impede inflar por repetição — ver docs/SECURITY.md. */
const COUNTER =
  `newData.isNumber() && (newData.val() === (data.exists() ? data.val() : 0) + 1 || (!data.exists() && newData.val() === 0))`;

// ───────────────────────── Autoria denormalizada ─────────────────────────
// O autor exibido precisa corresponder ao perfil real do uid do conteúdo.
const P_UID = "newData.child('uid').val()";
const PROFILE = (f) => `root.child('users').child(${P_UID}).child('${f}').val()`;
const AUTHOR_OK =
  `newData.child('author').val() === ${PROFILE('name')}` +
  ` && newData.child('handle').val() === ${PROFILE('handle')}` +
  ` && newData.child('authorRole').val() === ${PROFILE('role')}`;

// ───────────────────────── Estruturas reutilizáveis ─────────────────────────
const authorFields = {
  uid:        { '.validate': STR(128, 1) },
  author:     { '.validate': STR(LIMITS.name, 1) },
  handle:     { '.validate': STR(LIMITS.handleMax, 1) },
  authorRole: { '.validate': "newData.val() === 'aluno' || newData.val() === 'professor' || newData.val() === 'admin'" },
  authorPhoto:{ '.validate': URL_OR_EMPTY(LIMITS.imageData) },
  campus:     { '.validate': STR(LIMITS.shortText) },
};

const likeNode = (parentPath) => ({
  '$u': {
    '.write': `${own('$u')}`,
    '.validate': `newData.val() === true && ${parentPath}.exists()`,
  },
});

const rules = {
  '.read': false,
  '.write': false,

  // ───────────── Configuração pública (assuntos, campi, cursos, palavras bloqueadas...) ─────────────
  config: {
    '.read': true,           // necessário ANTES do login (cadastro mostra campi/cursos/domínios)
    '.write': ADMIN,
  },

  // ───────────── Códigos de cargo: invisíveis ao cliente ─────────────
  // roleCodes/professor → definido manualmente no Console. Sem .read/.write = negado.
  roleProofs: {
    '$uid': {
      '.read': false,
      '.write': own('$uid'),
      '.validate': STR(LIMITS.maxRoleProof, 1),
    },
  },

  // ───────────── Índice de @handles (unicidade + login por @usuário) ─────────────
  handles: {
    '$handle': {
      '.read': true,         // leitura PONTUAL (sem listagem): necessário para login por @usuário
      '.write':
        `${AUTHED} && (` +
          `(!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid` +
            ` && newData.child('email').val().toLowerCase() === auth.token.email.toLowerCase())` +
          ` || (data.exists() && !newData.exists() && (data.child('uid').val() === auth.uid || ${ADMIN}))` +
        `)`,
      '.validate': `$handle.matches(/${HANDLE_RE_SOURCE}/) && newData.hasChildren(['uid', 'email'])`,
      uid:   { '.validate': STR(128, 1) },
      email: { '.validate': STR(254, 3) },
      ...OTHER_DENY,
    },
  },

  // ───────────── Dados privados do usuário (somente dono / admin leem) ─────────────
  userPrivate: {
    '$uid': {
      '.read': `${AUTHED} && (auth.uid === $uid || ${ADMIN})`,
      '.write': `${AUTHED} && !newData.exists() && (auth.uid === $uid || ${ADMIN})`,   // exclusão de conta
      email: {
        '.write': own('$uid'),
        '.validate': `newData.isString() && newData.val().toLowerCase() === auth.token.email.toLowerCase()`,
      },
      blocked: {
        '$t': {
          '.write': own('$uid'),
          '.validate': `newData.val() === true && $t !== $uid`,
        },
      },
      ...OTHER_DENY,
    },
  },

  // ───────────── Perfis públicos ─────────────
  users: {
    '.read': AUTHED,
    '.indexOn': ['handle', 'role', 'campus'],
    '$uid': {
      // Criação do PRÓPRIO perfil (uma única vez) ou remoção (dono/admin).
      // Atualizações são tratadas campo a campo abaixo — NÃO há .write amplo aqui,
      // porque ele cascatearia para `role`, `status`, etc.
      '.write':
        `${AUTHED} && (` +
          `(!data.exists() && newData.exists() && auth.uid === $uid)` +
          ` || (data.exists() && !newData.exists() && (auth.uid === $uid || ${ADMIN}))` +
        `)`,
      '.validate': "newData.hasChildren(['uid', 'name', 'handle', 'role', 'campus', 'created'])",

      uid:  { '.validate': 'newData.val() === $uid' },
      name: { '.write': `${own('$uid')} && newData.exists()`, '.validate': STR(LIMITS.name, 1) },
      handle: {
        '.write': `${own('$uid')} && newData.exists()`,
        // o @ precisa ter sido reivindicado (handles/$h) pelo próprio usuário ANTES
        '.validate': `newData.isString() && newData.val().matches(/${HANDLE_RE_SOURCE}/)` +
                     ` && root.child('handles').child(newData.val()).child('uid').val() === auth.uid`,
      },
      // E-mail saiu do perfil público (userPrivate). Aqui só permitimos REMOVER o legado.
      email: { '.write': `${own('$uid')} && !newData.exists()`, '.validate': false },

      // 🔐 CARGO — o ponto central. Ver docs/SECURITY.md §3.
      role: {
        '.write': `${AUTHED} && newData.exists() && (auth.uid === $uid || ${ADMIN})`,
        '.validate': ROLE_VALIDATE,
      },
      // 🔨 Punições: só admin grava; o usuário só pode limpar um timeout JÁ EXPIRADO.
      status: {
        '.write':
          `${ADMIN} || (${own('$uid')} && !newData.exists() && data.child('type').val() === 'timeout' && data.child('until').val() < now)`,
        '.validate':
          `${ADMIN} && newData.hasChild('type') && (newData.child('type').val() === 'banned' || (newData.child('type').val() === 'timeout' && newData.child('until').isNumber()))`,
        type:   { '.validate': "newData.val() === 'banned' || newData.val() === 'timeout'" },
        until:  { '.validate': NUM },
        hours:  { '.validate': NUM },
        reason: { '.validate': STR(LIMITS.statusReason) },
        bannedAt: { '.validate': NUM },
        bannedBy: { '.validate': 'newData.val() === auth.uid' },
        ...OTHER_DENY,
      },

      campus: { '.write': `${own('$uid')} && newData.exists()`, '.validate': STR(LIMITS.shortText, 1) },
      course: { '.write': own('$uid'), '.validate': STR(LIMITS.shortText) },
      bio:    { '.write': own('$uid'), '.validate': STR(LIMITS.bio) },
      photo:  { '.write': own('$uid'), '.validate': URL_OR_EMPTY(LIMITS.imageData) },
      profileBg:     { '.write': own('$uid'), '.validate': URL_OR_EMPTY(LIMITS.imageData) },
      profileBanner: { '.write': own('$uid'), '.validate': URL_OR_EMPTY(LIMITS.imageData) },
      bannerColor:   { '.write': own('$uid'), '.validate': "newData.isString() && newData.val().matches(/^#[0-9a-fA-F]{3,8}$/)" },
      bannerFitMode: { '.write': own('$uid'), '.validate': STR(20) },

      created:      { '.validate': `${NUM} && ${TS_NOW()}` },
      memberNumber: { '.validate': NUM },
      emailVerified:{ '.write': `${own('$uid')} && auth.token.email_verified === true`, '.validate': 'newData.val() === true' },

      online:   { '.write': own('$uid'), '.validate': BOOL },
      lastSeen: { '.write': own('$uid'), '.validate': NUM },
      typing:   { '$p': { '.write': own('$uid'), '.validate': 'newData.val() === true' } },
      settings: {
        '$k': {
          '.write': own('$uid'),
          '.validate': `($k === 'lastSeen' || $k === 'readReceipts' || $k === 'publicBookmarks') && ${BOOL}`,
        },
      },

      // Grafo social: cada lado só escreve a PRÓPRIA aresta.
      following: {
        '$t': {
          '.write': own('$uid'),
          '.validate': "newData.val() === true && $t !== $uid && root.child('users').child($t).exists()",
        },
      },
      followers: {
        '$f': {
          '.write': own('$f'),
          '.validate': "newData.val() === true && $f === auth.uid && $f !== $uid && root.child('users').child($f).exists()",
        },
      },
      savedPosts: { '$p': { '.write': own('$uid'), '.validate': 'newData.val() === true' } },

      // Gamificação: contadores monotônicos (+1) e badges condicionados a eles.
      postCount:    { '.write': own('$uid'), '.validate': COUNTER },
      msgCount:     { '.write': own('$uid'), '.validate': COUNTER },
      commentCount: { '.write': own('$uid'), '.validate': COUNTER },
      badges: { '$b': { '.write': own('$uid'), '.validate': BADGE_VALIDATE } },
      // totalLikesRcv: sem regra de escrita → só Admin SDK/Console.

      ...OTHER_DENY,
    },
  },

  // ───────────── Posts ─────────────
  posts: {
    '.read': AUTHED,
    '.indexOn': ['ts', 'uid'],
    '$pid': {
      '.write':
        `${AUTHED} && (` +
          // criação pelo próprio autor
          `(!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid && ${NOT_RESTRICTED}` +
            ` && ${AUTHOR_OK} && ${TS_NOW("newData.child('ts').val()")}` +
            ` && (newData.child('text').val().length > 0 || newData.child('images').exists()))` +
          // criação pelo admin APENAS para aprovar item que está na fila de moderação (mesmo autor)
          ` || (!data.exists() && newData.exists() && ${ADMIN} && newData.child('approved').val() === true` +
            ` && root.child('moderation').child($pid).child('uid').val() === newData.child('uid').val())` +
          // exclusão: autor ou admin
          ` || (data.exists() && !newData.exists() && (data.child('uid').val() === auth.uid || ${ADMIN}))` +
        `)`,
      '.validate':
        `${KEY_OK('$pid')} && newData.hasChildren(['id', 'uid', 'author', 'handle', 'authorRole', 'text', 'ts'])` +
        ` && newData.child('id').val() === $pid`,
      id: { '.validate': 'newData.val() === $pid' },
      ...authorFields,
      // `text` e `edited` aceitam escrita de campo (edição) SOMENTE pelo autor.
      text: {
        '.write': `${AUTHED} && auth.uid === data.parent().child('uid').val() && newData.exists()` +
                  ` && (newData.val().length > 0 || data.parent().child('images').exists())`,
        '.validate': STR(LIMITS.postText),
      },
      image: { '.validate': URL_OR_EMPTY(LIMITS.url) },
      images: {
        '$i': { '.validate': `$i.matches(/^[0-${LIMITS.maxPostImages - 1}]$/) && ${URL_OR_EMPTY(LIMITS.url)}` },
        '.validate': 'newData.hasChildren()',
      },
      ogPreview: {
        url:   { '.validate': URL_OR_EMPTY(LIMITS.url) },
        title: { '.validate': STR(300) },
        desc:  { '.validate': STR(600) },
        img:   { '.validate': URL_OR_EMPTY(LIMITS.url) },
        ...OTHER_DENY,
      },
      ts:       { '.validate': NUM },
      approved: { '.validate': `newData.val() === true && ${ADMIN}` },
      edited:   { '.write': `${AUTHED} && auth.uid === data.parent().child('uid').val()`, '.validate': 'newData.val() === true' },
      likes:     likeNode("root.child('posts').child($pid).child('uid')"),
      upvotes:   likeNode("root.child('posts').child($pid).child('uid')"),
      bookmarks: likeNode("root.child('posts').child($pid).child('uid')"),
      comments: {
        '$cid': {
          '.write':
            `${AUTHED} && (` +
              `(!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid && ${NOT_RESTRICTED}` +
                ` && root.child('posts').child($pid).child('uid').exists() && ${AUTHOR_OK}` +
                ` && newData.child('text').val().length > 0 && ${TS_NOW("newData.child('ts').val()")})` +
              ` || (data.exists() && !newData.exists() && (data.child('uid').val() === auth.uid || ${ADMIN}))` +
            `)`,
          '.validate':
            `${KEY_OK('$cid')} && newData.hasChildren(['id', 'uid', 'author', 'handle', 'authorRole', 'text', 'ts'])` +
            ` && newData.child('id').val() === $cid`,
          id: { '.validate': 'newData.val() === $cid' },
          ...authorFields,
          text:   { '.write': `${AUTHED} && auth.uid === data.parent().child('uid').val() && newData.exists()`, '.validate': STR(LIMITS.commentText, 1) },
          ts:     { '.validate': NUM },
          edited: { '.write': `${AUTHED} && auth.uid === data.parent().child('uid').val()`, '.validate': 'newData.val() === true' },
          ...OTHER_DENY,
        },
      },
      ...OTHER_DENY,
    },
  },

  // ───────────── Avisos (professor/admin publicam; admin remove) ─────────────
  notices: {
    '.read': AUTHED,
    '.indexOn': ['ts'],
    '$nid': {
      '.write':
        `(!data.exists() && newData.exists() && ${STAFF} && ${NOT_RESTRICTED} && newData.child('uid').val() === auth.uid` +
          ` && ${AUTHOR_OK} && ${TS_NOW("newData.child('ts').val()")})` +
        ` || (data.exists() && !newData.exists() && ${ADMIN})`,
      '.validate':
        `${KEY_OK('$nid')} && newData.hasChildren(['id', 'uid', 'author', 'handle', 'authorRole', 'text', 'ts'])` +
        ` && newData.child('id').val() === $nid`,
      id: { '.validate': 'newData.val() === $nid' },
      ...authorFields,
      text: { '.validate': STR(LIMITS.noticeText, 1) },
      ts:   { '.validate': NUM },
      ...OTHER_DENY,
    },
  },

  // ───────────── Resumos ─────────────
  resumos: {
    '.read': AUTHED,
    '.indexOn': ['subject', 'ts', 'uid'],
    '$rid': {
      '.write':
        `${AUTHED} && (` +
          `(!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid && ${NOT_RESTRICTED}` +
            ` && ${AUTHOR_OK} && ${TS_NOW("newData.child('ts').val()")}` +
            ` && (newData.child('text').val().length > 0 || newData.child('image').val().length > 0))` +
          ` || (data.exists() && !newData.exists() && (data.child('uid').val() === auth.uid || ${ADMIN}))` +
        `)`,
      '.validate':
        `${KEY_OK('$rid')} && newData.hasChildren(['id', 'uid', 'author', 'handle', 'authorRole', 'subject', 'ts'])` +
        ` && newData.child('id').val() === $rid`,
      id: { '.validate': 'newData.val() === $rid' },
      ...authorFields,
      subject: { '.validate': STR(LIMITS.shortText, 1) },
      text:    { '.validate': STR(LIMITS.resumoText) },
      image:   { '.validate': URL_OR_EMPTY(LIMITS.imageData) },
      ts:      { '.validate': NUM },
      likes:   likeNode("root.child('resumos').child($rid).child('uid')"),
      ...OTHER_DENY,
    },
  },

  // ───────────── Moderação (fila): autor cria o PRÓPRIO item; só admin lê/decide ─────────────
  moderation: {
    '.read': ADMIN,
    '.indexOn': ['status'],
    '$id': {
      '.write':
        `${AUTHED} && (` +
          `(!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid && ${NOT_RESTRICTED} && ${AUTHOR_OK})` +
          ` || ${ADMIN}` +
        `)`,
      '.validate':
        `${KEY_OK('$id')} && newData.hasChildren(['id', 'uid', 'author', 'handle', 'authorRole', 'text', 'ts', 'status'])` +
        ` && newData.child('id').val() === $id && newData.child('status').val() === 'pending'`,
      id: { '.validate': 'newData.val() === $id' },
      ...authorFields,
      text:  { '.validate': STR(LIMITS.postText) },
      image: { '.validate': URL_OR_EMPTY(LIMITS.url) },
      images: { '$i': { '.validate': `$i.matches(/^[0-${LIMITS.maxPostImages - 1}]$/) && ${URL_OR_EMPTY(LIMITS.url)}` } },
      ogPreview: {
        url:   { '.validate': URL_OR_EMPTY(LIMITS.url) },
        title: { '.validate': STR(300) },
        desc:  { '.validate': STR(600) },
        img:   { '.validate': URL_OR_EMPTY(LIMITS.url) },
        ...OTHER_DENY,
      },
      ts:         { '.validate': NUM },
      reportedAt: { '.validate': NUM },
      status:     { '.validate': "newData.val() === 'pending'" },
      ...OTHER_DENY,
    },
  },

  // ───────────── Denúncias: 1 por (denunciante, alvo); só admin lê/decide ─────────────
  reports: {
    users: {
      '.read': ADMIN,
      '.indexOn': ['status'],
      '$rid': {
        '.write':
          `${AUTHED} && (` +
            `(!data.exists() && newData.exists() && newData.child('reportedBy').val() === auth.uid` +
              ` && newData.child('targetUid').val() !== auth.uid && newData.child('status').val() === 'pending'` +
              ` && root.child('users').child(newData.child('targetUid').val()).exists() && ${TS_NOW("newData.child('ts').val()")})` +
            ` || ${ADMIN}` +
          `)`,
        '.validate':
          `newData.hasChildren(['id', 'targetUid', 'reportedBy', 'reason', 'ts', 'status'])` +
          ` && $rid === newData.child('reportedBy').val() + '_' + newData.child('targetUid').val()`,
        id:           { '.validate': 'newData.val() === $rid' },
        targetUid:    { '.validate': STR(128, 1) },
        targetHandle: { '.validate': STR(LIMITS.handleMax) },
        targetName:   { '.validate': STR(LIMITS.name) },
        reportedBy:   { '.validate': STR(128, 1) },
        reporterHandle: { '.validate': STR(LIMITS.handleMax) },
        reason: { '.validate': STR(LIMITS.reason, 1) },
        detail: { '.validate': STR(LIMITS.detail) },
        ts:     { '.validate': NUM },
        status: { '.validate': "newData.val() === 'pending' || newData.val() === 'resolved' || newData.val() === 'ignored'" },
        punishment: { '.validate': STR(20) },
        ...OTHER_DENY,
      },
    },
    posts: {
      '.read': ADMIN,
      '.indexOn': ['status'],
      '$rid': {
        '.write':
          `${AUTHED} && (` +
            `(!data.exists() && newData.exists() && newData.child('reportedBy').val() === auth.uid` +
              ` && newData.child('targetUid').val() !== auth.uid && newData.child('status').val() === 'pending'` +
              ` && root.child('posts').child(newData.child('postId').val()).child('uid').val() === newData.child('targetUid').val()` +
              ` && ${TS_NOW("newData.child('ts').val()")})` +
            ` || ${ADMIN}` +
          `)`,
        '.validate':
          `newData.hasChildren(['id', 'postId', 'targetUid', 'reportedBy', 'reason', 'ts', 'status'])` +
          ` && $rid === newData.child('reportedBy').val() + '_' + newData.child('postId').val()`,
        id:        { '.validate': 'newData.val() === $rid' },
        postId:    { '.validate': STR(64, 1) },
        targetUid: { '.validate': STR(128, 1) },
        reportedBy:{ '.validate': STR(128, 1) },
        reporterHandle: { '.validate': STR(LIMITS.handleMax) },
        reason: { '.validate': STR(LIMITS.reason, 1) },
        detail: { '.validate': STR(LIMITS.detail) },
        ts:     { '.validate': NUM },
        status: { '.validate': "newData.val() === 'pending' || newData.val() === 'resolved' || newData.val() === 'ignored'" },
        punishment: { '.validate': STR(20) },
        ...OTHER_DENY,
      },
    },
  },

  // ───────────── Notificações: só o dono lê; terceiros só CRIAM, com forma validada ─────────────
  notifications: {
    '$uid': {
      '.read': own('$uid'),
      '.indexOn': ['ts'],
      '$nid': {
        '.write':
          `${AUTHED} && (` +
            `(!data.exists() && newData.exists() && auth.uid !== $uid && ${NOT_RESTRICTED}` +
              ` && !root.child('userPrivate').child($uid).child('blocked').child(auth.uid).exists()` +
              ` && newData.child('read').val() === false && ${TS_NOW("newData.child('ts').val()")}` +
              ` && (newData.hasChild('text') || newData.hasChild('msg')))` +
            ` || (!newData.exists() && auth.uid === $uid)` +
          `)`,
        '.validate':
          `${KEY_OK('$nid')} && newData.hasChildren(['id', 'type', 'ts', 'read'])` +
          ` && newData.child('id').val() === $nid`,
        id:   { '.validate': 'newData.val() === $nid' },
        type: {
          '.validate':
            `(${NOTIFICATION_TYPES_USER.map((t) => `newData.val() === '${t}'`).join(' || ')})` +
            ` || ((${NOTIFICATION_TYPES_ADMIN.map((t) => `newData.val() === '${t}'`).join(' || ')}) && ${ADMIN})`,
        },
        text: { '.validate': STR(LIMITS.notifText, 1) },
        msg:  { '.validate': STR(LIMITS.notifText, 1) },
        ts:   { '.validate': NUM },
        // Dono pode marcar como lida (false → true), nada além.
        read: {
          '.write': `${own('$uid')} && newData.val() === true`,
          '.validate': BOOL,
        },
        relatedUid:    { '.validate': 'newData.val() === auth.uid' },       // sempre o REMETENTE real
        relatedPostId: { '.validate': STR(64) },
        fromAdmin:     { '.validate': `newData.val() === false || (newData.val() === true && ${ADMIN})` },
        labKey:  { '.validate': STR(LIMITS.shortText) },
        labNome: { '.validate': STR(LIMITS.shortText) },
        ...OTHER_DENY,
      },
    },
  },

  // ───────────── Mensagens diretas (chave = uidA_uidB ordenados) ─────────────
  messages: {
    '.write': `${ADMIN} && !newData.exists()`,   // faxina administrativa (só apaga)
    '$conv': {
      '.read': `${AUTHED} && ($conv.beginsWith(auth.uid + '_') || $conv.endsWith('_' + auth.uid))`,
      '.indexOn': ['ts'],
      // apagar a conversa toda: admin, ou participante SEM perfil (fluxo de exclusão de conta)
      '.write':
        `${AUTHED} && !newData.exists() && (${ADMIN} ||` +
          ` (!${HAS_PROFILE} && ($conv.beginsWith(auth.uid + '_') || $conv.endsWith('_' + auth.uid))))`,
      '$mid': {
        '.write':
          `${AUTHED} && !data.exists() && newData.exists()` +
          // a chave tem de ser exatamente uid_outro ou outro_uid, com "outro" não vazio. No Firebase,
          // replace() troca TODAS as ocorrências e child('') aponta para o próprio nó (sempre existe).
          ` && $conv.replace(auth.uid, '').replace('_', '').length > 0` +
          ` && ($conv === auth.uid + '_' + $conv.replace(auth.uid, '').replace('_', '') || $conv === $conv.replace(auth.uid, '').replace('_', '') + '_' + auth.uid)` +
          ` && (${ADMIN} || ${NOT_RESTRICTED})` +
          ` && root.child('users').child($conv.replace(auth.uid, '').replace('_', '')).exists()` +
          ` && (${ADMIN} || !root.child('userPrivate').child($conv.replace(auth.uid, '').replace('_', '')).child('blocked').child(auth.uid).exists())` +
          ` && newData.child('from').val() === auth.uid && newData.child('read').val() === false` +
          ` && ${TS_NOW("newData.child('ts').val()")}`,
        '.validate':
          `${KEY_OK('$mid')} && newData.hasChildren(['id', 'from', 'text', 'ts', 'read'])` +
          ` && newData.child('id').val() === $mid`,
        id:   { '.validate': 'newData.val() === $mid' },
        from: { '.validate': 'newData.val() === auth.uid' },
        text: { '.validate': STR(LIMITS.messageText, 1) },
        ts:   { '.validate': NUM },
        // só o DESTINATÁRIO marca como lida (false → true); o remetente não altera nada.
        read: {
          '.write':
            `${AUTHED} && ($conv.beginsWith(auth.uid + '_') || $conv.endsWith('_' + auth.uid))` +
            ` && data.parent().child('from').val() !== auth.uid && data.val() === false && newData.val() === true`,
          '.validate': BOOL,
        },
        ...OTHER_DENY,
      },
    },
  },

  // Índice "minhas conversas": evita baixar TODAS as conversas do banco.
  userChats: {
    '.write': `${ADMIN} && !newData.exists()`,   // faxina administrativa (só apaga)
    '$uid': {
      '.read': `${own('$uid')} || ${ADMIN}`,       // admin vê só METADADOS (com quem, quando) p/ limpeza de conta
      '.write': `(${own('$uid')} || ${ADMIN}) && !newData.exists()`,   // exclusão de conta
      '$peer': {
        '.write':
          `${AUTHED} && (auth.uid === $uid || (auth.uid === $peer && !root.child('userPrivate').child($uid).child('blocked').child(auth.uid).exists())` +
          ` || (${ADMIN} && !newData.exists()))`,
        '.validate': `${NUM} && $peer !== $uid && root.child('users').child($peer).exists()`,
      },
    },
  },

  // ───────────── Grupos ─────────────
  groups: {
    '$gid': {
      '.read': `${AUTHED} && (data.child('members').child(auth.uid).exists() || ${ADMIN})`,
      '.write':
        `${AUTHED} && (` +
          `(!data.exists() && newData.exists() && newData.child('createdBy').val() === auth.uid` +
            ` && newData.child('members').child(auth.uid).val() === true && ${NOT_RESTRICTED}` +
            ` && ${TS_NOW("newData.child('createdAt').val()")})` +
          ` || (data.exists() && !newData.exists() && (data.child('createdBy').val() === auth.uid || ${ADMIN}))` +
        `)`,
      '.validate':
        `${KEY_OK('$gid')} && newData.hasChildren(['id', 'name', 'createdBy', 'members', 'createdAt'])` +
        ` && newData.child('id').val() === $gid`,
      id:        { '.validate': 'newData.val() === $gid' },
      createdBy: { '.validate': 'newData.val() === auth.uid' },
      createdAt: { '.validate': NUM },
      name:  { '.write': `${AUTHED} && (data.parent().child('createdBy').val() === auth.uid || ${ADMIN}) && newData.exists()`, '.validate': STR(LIMITS.groupName, 1) },
      description: { '.write': `${AUTHED} && (data.parent().child('createdBy').val() === auth.uid || ${ADMIN})`, '.validate': STR(LIMITS.groupDescription) },
      emoji: { '.write': `${AUTHED} && (data.parent().child('createdBy').val() === auth.uid || ${ADMIN})`, '.validate': STR(16) },
      photo: { '.write': `${AUTHED} && (data.parent().child('createdBy').val() === auth.uid || ${ADMIN})`, '.validate': URL_OR_EMPTY(LIMITS.imageData) },
      members: {
        '$m': {
          // gerente adiciona/remove; qualquer membro pode SAIR (remover a si mesmo)
          '.write':
            `${AUTHED} && (data.parent().parent().child('createdBy').val() === auth.uid || ${ADMIN}` +
              ` || ($m === auth.uid && !newData.exists()))`,
          '.validate': "newData.val() === true && root.child('users').child($m).exists()",
        },
      },
      ...OTHER_DENY,
    },
  },
  // Índice "meus grupos"
  userGroups: {
    '$uid': {
      '.read': `${own('$uid')} || ${ADMIN}`,
      '$gid': {
        '.write':
          `${AUTHED} && (auth.uid === $uid || root.child('groups').child($gid).child('createdBy').val() === auth.uid || ${ADMIN})`,
        '.validate': "newData.val() === true && root.child('groups').child($gid).child('members').child($uid).exists()",
      },
    },
  },
  groupMessages: {
    '.write': `${ADMIN} && !newData.exists()`,
    '$gid': {
      '.read': `${AUTHED} && root.child('groups').child($gid).child('members').child(auth.uid).exists()`,
      '.indexOn': ['ts'],
      '$mid': {
        '.write':
          `${AUTHED} && !data.exists() && newData.exists() && ${NOT_RESTRICTED}` +
          ` && root.child('groups').child($gid).child('members').child(auth.uid).exists()` +
          ` && newData.child('from').val() === auth.uid` +
          ` && newData.child('senderName').val() === root.child('users').child(auth.uid).child('name').val()` +
          ` && ${TS_NOW("newData.child('ts').val()")}`,
        '.validate': `newData.hasChildren(['from', 'senderName', 'text', 'ts'])`,
        from:       { '.validate': 'newData.val() === auth.uid' },
        senderName: { '.validate': STR(LIMITS.name, 1) },
        text:       { '.validate': STR(LIMITS.messageText, 1) },
        ts:         { '.validate': NUM },
        ...OTHER_DENY,
      },
    },
  },

  // ───────────── Laboratórios e horários ─────────────
  labs: {
    '.read': AUTHED,
    '$key': {
      '.write': ADMIN,
      '.validate': `${KEY_OK('$key')} && newData.hasChild('nome')`,
      nome:       { '.validate': STR(LIMITS.shortText, 1) },
      local:      { '.validate': STR(LIMITS.shortText) },
      capacidade: { '.validate': 'newData.isNumber() || newData.val() === ""' },
      desc:       { '.validate': STR(LIMITS.detail) },
      imageUrl:   { '.validate': URL_OR_EMPTY(LIMITS.url) },
      updatedAt:  { '.validate': NUM },
      by:         { '.validate': 'newData.val() === auth.uid' },
      ...OTHER_DENY,
    },
  },
  lab_usos: {
    '.read': AUTHED,
    '$lab': {
      '$uso': {
        '.write': `${AUTHED} && ((!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid) || (data.exists() && !newData.exists() && ${ADMIN}))`,
        '.validate': `${KEY_OK('$uso')} && newData.hasChildren(['uid', 'ts'])`,
        uid:       { '.validate': 'newData.val() === auth.uid' },
        userName:  { '.validate': STR(LIMITS.name) },
        userPhoto: { '.validate': URL_OR_EMPTY(LIMITS.imageData) },
        userHandle:{ '.validate': STR(LIMITS.handleMax) },
        turma:     { '.validate': STR(LIMITS.shortText) },
        descricao: { '.validate': STR(LIMITS.detail) },
        duracao:   { '.validate': NUM },
        ts:        { '.validate': NUM },
        ...OTHER_DENY,
      },
    },
  },
  lab_sessoes: {
    '.read': AUTHED,
    '$lab': {
      '$s': {
        // cria: o próprio usuário; remove: o próprio usuário (sair/expirar) ou admin
        '.write': `${AUTHED} && ((!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid) || (data.exists() && !newData.exists() && (data.child('uid').val() === auth.uid || ${ADMIN})))`,
        '.validate': `${KEY_OK('$s')} && newData.hasChildren(['uid', 'inicio', 'fim'])`,
        uid:       { '.validate': 'newData.val() === auth.uid' },
        userName:  { '.validate': STR(LIMITS.name) },
        userPhoto: { '.validate': URL_OR_EMPTY(LIMITS.imageData) },
        userHandle:{ '.validate': STR(LIMITS.handleMax) },
        turma:     { '.validate': STR(LIMITS.shortText) },
        descricao: { '.validate': STR(LIMITS.detail) },
        duracao:   { '.validate': NUM },
        inicio:    { '.validate': NUM },
        fim:       { '.validate': NUM },
        usoKey:    { '.validate': STR(64) },
        nome:      { '.validate': STR(LIMITS.shortText) },
        ...OTHER_DENY,
      },
    },
  },
  lab_fila: {
    '.read': AUTHED,
    '$lab': {
      '$f': {
        // entra: o próprio usuário. sai: o próprio, admin, ou qualquer um QUANDO o lab está livre
        // (quem libera o lab "chama o próximo" da fila — comportamento original preservado).
        '.write':
          `${AUTHED} && ((!data.exists() && newData.exists() && newData.child('uid').val() === auth.uid)` +
          ` || (data.exists() && !newData.exists() && (data.child('uid').val() === auth.uid || ${ADMIN} || !root.child('lab_sessoes').child($lab).exists())))`,
        '.validate': `${KEY_OK('$f')} && newData.hasChildren(['uid', 'ts'])`,
        uid:       { '.validate': 'newData.val() === auth.uid' },
        userName:  { '.validate': STR(LIMITS.name) },
        userPhoto: { '.validate': URL_OR_EMPTY(LIMITS.imageData) },
        userHandle:{ '.validate': STR(LIMITS.handleMax) },
        turma:     { '.validate': STR(LIMITS.shortText) },
        ts:        { '.validate': NUM },
        ...OTHER_DENY,
      },
    },
  },
  schedules: {
    '.read': AUTHED,
    '$key': {
      '.write': ADMIN,
      '.validate': `${KEY_OK('$key')} && newData.hasChildren(['turmaId', 'updatedAt'])`,
      turmaId:   { '.validate': STR(LIMITS.shortText, 1) },
      text:      { '.validate': STR(LIMITS.resumoText) },
      imageUrl:  { '.validate': URL_OR_EMPTY(LIMITS.url) },
      updatedAt: { '.validate': NUM },
      by:        { '.validate': 'newData.val() === auth.uid' },
      ...OTHER_DENY,
    },
  },
};

// ───────────────────────── Saída ─────────────────────────
const json = JSON.stringify({ rules }, null, 2) + '\n';

if (process.argv.includes('--check')) {
  // Normaliza CRLF→LF: no Windows o Git (autocrlf) pode converter o arquivo sem mudar o conteúdo.
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
  if (current !== json) {
    console.error('✗ database.rules.json está desatualizado. Rode: npm run rules:build');
    process.exit(1);
  }
  console.log('✓ database.rules.json está em sincronia com scripts/build-rules.mjs');
} else {
  writeFileSync(OUT, json);
  console.log(`✓ ${OUT} gerado (${json.length} bytes)`);
}

export { rules };
