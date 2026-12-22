import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, baseSeed } from '../rules/harness.mjs';
import { makeDb } from './fake-db.mjs';
import * as P from '../../src/services/post.service.js';
import * as B from '../../src/services/badge.service.js';
import { ValidationError } from '../../src/utils/validation.js';

const me = (id, name, handle, role = 'aluno') => ({ uid: id, name, handle, role, campus: 'Patos', photo: '' });
const A = me('alunoA', 'Aluno A', 'alunoa'), Bm = me('alunoB', 'Aluno B', 'alunob'), ADM = me('admin1', 'Admin', 'admin', 'admin');

describe(`post.service / badge.service × Security Rules [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });
  const as = (id) => makeDb(env.as(id));

  it('createPost grava o post e incrementa postCount em 1', async () => {
    const { post, moderated } = await P.createPost(as(ID.alunoA), A, { text: ' olá feed ', images: ['https://res.cloudinary.com/x.jpg'] });
    assert.equal(moderated, false);
    const saved = await env.raw('posts/' + post.id);
    assert.equal(saved.text, 'olá feed'); assert.equal(saved.uid, 'alunoA'); assert.deepEqual(Object.values(saved.images), ['https://res.cloudinary.com/x.jpg']);
    assert.equal((await env.raw('users/alunoA')).postCount, 1);
  });
  it('validação do cliente: vazio e acima do limite', async () => {
    await assert.rejects(P.createPost(as(ID.alunoA), A, { text: '   ' }), ValidationError);
    await assert.rejects(P.createPost(as(ID.alunoA), A, { text: 'x'.repeat(2001) }), ValidationError);
  });
  it('fila de moderação: autor envia → admin aprova (post com MESMO autor) / rejeita', async () => {
    const { post, moderated } = await P.createPost(as(ID.alunoB), Bm, { text: 'texto suspeito' }, { needsModeration: true });
    assert.equal(moderated, true);
    assert.equal(await env.raw('posts/' + post.id), null);
    await P.approveModerated(as(ID.admin), post.id);
    const p = await env.raw('posts/' + post.id);
    assert.equal(p.uid, 'alunoB'); assert.equal(p.approved, true);
    assert.equal(await env.raw('moderation/' + post.id), null);
    const r = await P.createPost(as(ID.alunoB), Bm, { text: 'outro suspeito' }, { needsModeration: true });
    await P.rejectModerated(as(ID.admin), r.post.id);
    assert.equal(await env.raw('moderation/' + r.post.id), null);
    assert.equal(await env.raw('posts/' + r.post.id), null);
  });
  it('aluno NÃO aprova item da fila', async () => {
    await assert.rejects(P.approveModerated(as(ID.alunoA), 'mod1'));
    assert.equal(await env.raw('posts/mod1'), null);
  });
  it('editar/excluir: autor sim; terceiro não; admin exclui', async () => {
    await P.editPost(as(ID.alunoA), 'p1', 'novo texto');
    assert.equal((await env.raw('posts/p1')).text, 'novo texto');
    await assert.rejects(P.editPost(as(ID.alunoB), 'p1', 'invasão'));
    await assert.rejects(P.deletePost(as(ID.alunoB), Bm, 'p1'));
    await P.deletePost(as(ID.admin), ADM, 'p1');
    assert.equal(await env.raw('posts/p1'), null);
  });
  it('curtir / descurtir / upvote / favoritar apenas com o próprio uid; sem duplicar', async () => {
    const db = as(ID.alunoB);
    await P.setReaction(db, 'alunoB', 'p1', 'likes', true);
    await P.setReaction(db, 'alunoB', 'p1', 'likes', true);
    await P.setReaction(db, 'alunoB', 'p1', 'upvotes', true);
    assert.deepEqual(Object.keys((await env.raw('posts/p1')).likes), ['alunoB']);
    await P.setReaction(db, 'alunoB', 'p1', 'likes', false);
    assert.equal((await env.raw('posts/p1')).likes, undefined);
    await assert.rejects(P.setReaction(db, 'prof1', 'p1', 'likes', true));
  });
  it('comentários: criar, editar, apagar; commentCount do perfil +1', async () => {
    const db = as(ID.alunoB);
    const c = await P.addComment(db, Bm, 'p1', ' bom! ');
    assert.equal((await env.raw(`posts/p1/comments/${c.id}`)).text, 'bom!');
    await P.editComment(db, 'p1', c.id, 'muito bom');
    assert.equal((await env.raw(`posts/p1/comments/${c.id}`)).edited, true);
    assert.equal((await env.raw('users/alunoB')).commentCount, 1);
    await assert.rejects(P.editComment(as(ID.alunoA), 'p1', c.id, 'forjado'));
    await P.deleteComment(db, 'p1', c.id);
    assert.equal(await env.raw(`posts/p1/comments/${c.id}`), null);
  });
  it('badges: só são concedidos com requisito objetivo', async () => {
    const defs = [
      { id: 'first_post', check: (u) => (u.postCount || 0) >= 1 },
      { id: 'veteran', check: (u) => Date.now() - u.created > 30 * 864e5 },
      { id: 'popular', check: () => true },            // "mentiroso": a regra deve barrar
    ];
    const db = as(ID.alunoA);
    let u = await env.raw('users/alunoA');
    assert.deepEqual(await B.awardEligibleBadges(db, u, defs), ['veteran']);   // popular barrado, first_post sem post
    await P.createPost(db, A, { text: 'primeiro' });
    u = await env.raw('users/alunoA');
    assert.deepEqual(await B.awardEligibleBadges(db, u, defs), ['first_post']);
  });
  it('contador inválido é recusado no cliente', async () => {
    await assert.rejects(B.incrementCounter(as(ID.alunoA), 'alunoA', 'totalLikesRcv'));
  });
});
