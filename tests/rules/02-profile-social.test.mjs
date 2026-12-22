// Perfis, @handles, dados privados e grafo social.
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied } from './harness.mjs';

describe(`Perfil, handles e grafo social [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });

  describe('Perfil', () => {
    it('usuário atualiza campos PERMITIDOS do próprio perfil', async () => {
      await assertAllowed(env.as(ID.alunoA).update({
        'users/alunoA/name': 'Novo Nome', 'users/alunoA/bio': 'minha bio',
        'users/alunoA/campus': 'Sousa', 'users/alunoA/bannerColor': '#00A859',
        'users/alunoA/photo': 'https://res.cloudinary.com/x/y.jpg',
      }));
    });
    it('usuário NÃO altera o perfil de OUTRO', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoB/bio', 'hackeado'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoB/name', 'Fulano'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoB/photo', 'https://x.com/a.png'));
    });
    it('usuário NÃO altera o próprio uid, created nem memberNumber', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/uid', 'alunoB'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/created', Date.now()));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/memberNumber', 1));
    });
    it('usuário NÃO grava campos inesperados no perfil', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/isAdmin', true));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/totalLikesRcv', 999));
    });
    it('foto/banner só aceitam https ou data:image sem caracteres perigosos (anti-XSS armazenado)', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/photo', 'x" onerror="alert(1)'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/photo', 'javascript:alert(1)'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/profileBanner', 'http://inseguro.com/a.png'));
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/photo', 'data:image/jpeg;base64,/9j/4AAQ=='));
    });
    it('limites de tamanho: bio e nome', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/bio', 'x'.repeat(301)));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/name', ''));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/name', 'n'.repeat(61)));
    });
    it('perfis são legíveis por usuários verificados, NÃO por anônimos/não verificados', async () => {
      await assertAllowed(env.as(ID.alunoB).get('users'));
      await assertDenied(env.as(ID.anon).get('users'));
      await assertDenied(env.as(ID.anonSession).get('users'));
      await assertDenied(env.as(ID.unverified).get('users/alunoA'));
    });
    it('o perfil público NÃO contém e-mail; e-mail legado pode ser removido pelo dono', async () => {
      const seed = (await import('./harness.mjs')).baseSeed();
      seed.users.alunoA.email = 'a@ifpb.edu.br';
      await env.seed(seed);
      await assertDenied(env.as(ID.alunoB).remove('users/alunoA/email'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/email', 'novo@x.com'));
      await assertAllowed(env.as(ID.alunoA).remove('users/alunoA/email'));
    });
    it('usuário exclui a PRÓPRIA conta; aluno não exclui a de outro; admin sim', async () => {
      await assertDenied(env.as(ID.alunoB).remove('users/alunoA'));
      await assertDenied(env.as(ID.prof).remove('users/alunoA'));
      await assertAllowed(env.as(ID.admin).remove('users/alunoA'));
      await assertAllowed(env.as(ID.alunoB).remove('users/alunoB'));
    });
  });

  describe('@handle (unicidade e login por @)', () => {
    const NOVO = { uid: 'novo1', email: 'novo@ifpb.edu.br', verified: true };
    it('handle é lido pontualmente por qualquer um (login por @), mas NÃO listável', async () => {
      await assertAllowed(env.as(ID.anon).get('handles/alunoa'));
      await assertDenied(env.as(ID.anon).get('handles'));
      await assertDenied(env.as(ID.alunoA).get('handles'));
    });
    it('handle já usado NÃO pode ser reivindicado nem sobrescrito', async () => {
      await assertDenied(env.as(NOVO).set('handles/alunoa', { uid: 'novo1', email: NOVO.email }));
      await assertDenied(env.as(ID.alunoB).set('handles/alunoa', { uid: 'alunoB', email: 'b@ifpb.edu.br' }));
    });
    it('NÃO é possível reivindicar handle em nome de outro uid / com e-mail alheio', async () => {
      await assertDenied(env.as(NOVO).set('handles/livre', { uid: 'alunoA', email: NOVO.email }));
      await assertDenied(env.as(NOVO).set('handles/livre', { uid: 'novo1', email: 'vitima@ifpb.edu.br' }));
    });
    it('formato do handle é validado', async () => {
      await assertDenied(env.as(NOVO).set('handles/AB', { uid: 'novo1', email: NOVO.email }));
      await assertDenied(env.as(NOVO).set('handles/com espaco', { uid: 'novo1', email: NOVO.email }));
      await assertAllowed(env.as(NOVO).set('handles/bom_handle', { uid: 'novo1', email: NOVO.email }));
    });
    it('troca de handle: reivindica o novo, atualiza o perfil, libera o antigo', async () => {
      await assertAllowed(env.as(ID.alunoA).set('handles/novoa', { uid: 'alunoA', email: 'a@ifpb.edu.br' }));
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/handle', 'novoa'));
      await assertAllowed(env.as(ID.alunoA).remove('handles/alunoa'));
    });
    it('NÃO é possível apontar o perfil para um handle que não reivindicou', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/handle', 'alunob'));     // de outro
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/handle', 'inexistente')); // sem claim
    });
    it('NÃO é possível liberar o handle de outra pessoa', async () => {
      await assertDenied(env.as(ID.alunoA).remove('handles/alunob'));
    });
  });

  describe('Dados privados', () => {
    it('dono lê o próprio userPrivate; outros (e professor) NÃO', async () => {
      await assertAllowed(env.as(ID.alunoA).get('userPrivate/alunoA'));
      await assertDenied(env.as(ID.alunoB).get('userPrivate/alunoA'));
      await assertDenied(env.as(ID.prof).get('userPrivate/alunoA'));
      await assertAllowed(env.as(ID.admin).get('userPrivate/alunoA'));
    });
    it('e-mail privado precisa coincidir com o e-mail do token', async () => {
      await assertDenied(env.as(ID.alunoB).set('userPrivate/alunoB/email', 'outro@x.com'));
      await assertAllowed(env.as(ID.alunoB).set('userPrivate/alunoB/email', 'b@ifpb.edu.br'));
      await assertDenied(env.as(ID.alunoB).set('userPrivate/alunoA/email', 'b@ifpb.edu.br'));
    });
    it('bloqueios: só o dono escreve e lê', async () => {
      await assertAllowed(env.as(ID.alunoA).set('userPrivate/alunoA/blocked/alunoB', true));
      await assertDenied(env.as(ID.alunoB).get('userPrivate/alunoA/blocked'));
      await assertDenied(env.as(ID.alunoB).set('userPrivate/alunoA/blocked/alunoB', null));
    });
  });

  describe('Seguidores', () => {
    it('seguir: cada lado escreve apenas a PRÓPRIA aresta', async () => {
      await assertAllowed(env.as(ID.alunoA).update({
        'users/alunoA/following/alunoB': true, 'users/alunoB/followers/alunoA': true,
      }));
    });
    it('NÃO é possível forçar OUTRO usuário a seguir alguém', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoB/following/prof1', true));
    });
    it('NÃO é possível forjar seguidores de outra pessoa', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/prof1/followers/alunoB', true));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/followers/alunoB', true));
    });
    it('NÃO é possível seguir a si mesmo nem usuário inexistente', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/following/alunoA', true));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/following/fantasma', true));
    });
    it('deixar de seguir remove apenas a própria aresta', async () => {
      await env.as(ID.alunoA).update({ 'users/alunoA/following/alunoB': true, 'users/alunoB/followers/alunoA': true });
      await assertAllowed(env.as(ID.alunoA).update({ 'users/alunoA/following/alunoB': null, 'users/alunoB/followers/alunoA': null }));
      await env.as(ID.alunoA).update({ 'users/alunoA/following/alunoB': true, 'users/alunoB/followers/alunoA': true });
      await assertDenied(env.as(ID.alunoB).remove('users/alunoA/following/alunoB'));
    });
  });

  describe('Punições (status)', () => {
    it('só admin aplica ban/timeout; aluno/professor NÃO', async () => {
      const until = Date.now() + 3600000;
      await assertAllowed(env.as(ID.admin).set('users/alunoA/status', { type: 'timeout', until, hours: 1, reason: 'spam' }));
      await assertAllowed(env.as(ID.admin).set('users/alunoB/status', { type: 'banned', reason: 'abuso' }));
      await assertDenied(env.as(ID.prof).set('users/alunoA/status', { type: 'banned' }));
      await assertDenied(env.as(ID.alunoA).set('users/alunoB/status', { type: 'banned' }));
    });
    it('banido NÃO consegue remover o próprio ban; timeout só após EXPIRAR', async () => {
      const seed = (await import('./harness.mjs')).baseSeed();
      seed.users.alunoA.status = { type: 'banned', reason: 'x' };
      seed.users.alunoB.status = { type: 'timeout', until: Date.now() + 3600000, hours: 1, reason: 'x' };
      seed.users.prof1.status = { type: 'timeout', until: Date.now() - 1000, hours: 1, reason: 'x' };
      await env.seed(seed);
      await assertDenied(env.as(ID.alunoA).remove('users/alunoA/status'));
      await assertDenied(env.as(ID.alunoB).remove('users/alunoB/status'));
      await assertAllowed(env.as(ID.prof).remove('users/prof1/status'));
    });
  });
});
