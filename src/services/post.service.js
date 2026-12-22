// Feed: publicações, comentários, reações e fila de moderação.
import { newId } from '../utils/ids.js';
import { LIMITS } from '../shared/limits.js';
import { validatePostText, validateComment } from '../utils/validation.js';
import { incrementCounter } from './badge.service.js';

const authorFields = (me) => ({
  uid: me.uid, author: me.name, handle: me.handle, authorRole: me.role || 'aluno',
  campus: me.campus || '', authorPhoto: me.photo || '',
});

function cleanOg(og) {
  if (!og) return null;
  return {
    url: String(og.url || '').slice(0, LIMITS.url), title: String(og.title || '').slice(0, 300),
    desc: String(og.desc || '').slice(0, 600), img: String(og.img || '').slice(0, LIMITS.url),
  };
}

export function buildPost(me, { text, images = [], ogPreview = null }) {
  const imgs = images.slice(0, LIMITS.maxPostImages);
  const t = validatePostText(text, imgs.length > 0);
  const post = {
    id: newId(), ...authorFields(me), text: t, ts: Date.now(),
    image: imgs[0] || '',
  };
  if (imgs.length) post.images = imgs;
  const og = cleanOg(ogPreview);
  if (og) post.ogPreview = og;
  return post;
}

/**
 * Publica. Se `needsModeration`, vai para a fila (autor = você; só admin decide).
 * Devolve { post, moderated }.
 */
export async function createPost(db, me, input, { needsModeration = false } = {}) {
  const post = buildPost(me, input);
  if (needsModeration) {
    await db.ref('moderation/' + post.id).set({ ...post, status: 'pending', reportedAt: Date.now() });
    return { post, moderated: true };
  }
  await db.ref('posts/' + post.id).set(post);
  await incrementCounter(db, me.uid, 'postCount');
  return { post, moderated: false };
}

export const editPost = (db, pid, text) =>
  db.ref('posts/' + pid).update({ text: validatePostText(text), edited: true });

export async function deletePost(db, me, pid) {
  await db.ref('posts/' + pid).remove();
  if (me.role === 'admin') await db.ref('moderation/' + pid).remove().catch(() => {});
}

/** kind: 'likes' | 'upvotes' | 'bookmarks' — grava/remove APENAS a própria entrada. */
export async function setReaction(db, uid, pid, kind, on) {
  if (!['likes', 'upvotes', 'bookmarks'].includes(kind)) throw new Error('Reação inválida');
  const ref = db.ref(`posts/${pid}/${kind}/${uid}`);
  return on ? ref.set(true) : ref.remove();
}

export async function addComment(db, me, pid, text) {
  const t = validateComment(text);
  const cid = newId(2);
  const c = { id: cid, ...authorFields(me), text: t, ts: Date.now() };
  delete c.campus;
  await db.ref(`posts/${pid}/comments/${cid}`).set(c);
  await incrementCounter(db, me.uid, 'commentCount');
  return c;
}
export const editComment = (db, pid, cid, text) =>
  db.ref(`posts/${pid}/comments/${cid}`).update({ text: validateComment(text), edited: true });
export const deleteComment = (db, pid, cid) => db.ref(`posts/${pid}/comments/${cid}`).remove();

// ───────────── Moderação de conteúdo ─────────────
/** Admin aprova: cria o post (mesmo autor) e remove da fila, de forma ATÔMICA. */
export async function approveModerated(db, pid) {
  const snap = await db.ref('moderation/' + pid).once('value');
  if (!snap.exists()) throw new Error('Item não encontrado na fila.');
  const { status, reportedAt, ...post } = snap.val();
  await db.ref().update({ ['posts/' + pid]: { ...post, approved: true }, ['moderation/' + pid]: null });
  return post;
}
export const rejectModerated = (db, pid) => db.ref('moderation/' + pid).remove();
