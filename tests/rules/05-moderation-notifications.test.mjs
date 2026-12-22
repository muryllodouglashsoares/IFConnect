// Moderação, denúncias, notificações, badges/contadores e configuração administrativa.
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied, mkPost, mkNotif, baseSeed } from './harness.mjs';

describe(`Moderação, notificações e administração [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });

  const modItem = (u, id, extra = {}) => ({ ...mkPost(u, id), status: 'pending', reportedAt: Date.now(), ...extra });
  const rep = (by, target, extra = {}) => ({
    id: `${by}_${target}`, targetUid: target, targetHandle: 'x', targetName: 'X', reportedBy: by,
    reporterHandle: 'r', reason: 'spam', detail: 'detalhe', ts: Date.now(), status: 'pending', ...extra,
  });

  const postRep = (by, target, postId) => ({
    id: `${by}_${postId}`, postId, targetUid: target, reportedBy: by, reporterHandle: 'r',
    reason: 'spam', detail: 'd', ts: Date.now(), status: 'pending',
  });

  describe('Fila de moderação', () => {
    it('usuário envia o PRÓPRIO conteúdo para a fila; admin lê, aprova e remove', async () => {
      await assertAllowed(env.as(ID.alunoA).set('moderation/q1', modItem(ID.alunoA, 'q1')));
      await assertAllowed(env.as(ID.admin).get('moderation'));
      const item = await env.as(ID.admin).get('moderation/mod1');
      const { status, reportedAt, ...post } = item;
      await assertAllowed(env.as(ID.admin).update({ 'posts/mod1': { ...post, approved: true }, 'moderation/mod1': null }));
      assert.equal((await env.raw('posts/mod1')).uid, 'alunoB');
    });
    it('NÃO é possível enviar item à fila em nome de OUTRO usuário (difamação via aprovação)', async () => {
      await assertDenied(env.as(ID.alunoA).set('moderation/q1', modItem(ID.alunoB, 'q1')));
    });
    it('aluno/professor NÃO leem a fila nem decidem', async () => {
      await assertDenied(env.as(ID.alunoA).get('moderation'));
      await assertDenied(env.as(ID.prof).get('moderation'));
      await assertDenied(env.as(ID.alunoB).remove('moderation/mod1'));
      await assertDenied(env.as(ID.prof).remove('moderation/mod1'));
      await assertDenied(env.as(ID.alunoB).set('moderation/mod1/status', 'approved'));
    });
    it('NÃO é possível aprovar post sem item correspondente na fila', async () => {
      await assertDenied(env.as(ID.admin).set('posts/semfila', { ...mkPost(ID.alunoA, 'semfila'), approved: true }));
    });
    it('NÃO é possível "aprovar" o próprio post (flag approved é exclusiva do admin)', async () => {
      await assertDenied(env.as(ID.alunoB).set('posts/mod1', { ...mkPost(ID.alunoB, 'mod1'), approved: true }));
      await assertDenied(env.as(ID.alunoA).set('posts/p1/approved', true));
    });
    it('item da fila com status diferente de pending é rejeitado', async () => {
      await assertDenied(env.as(ID.alunoA).set('moderation/q2', modItem(ID.alunoA, 'q2', { status: 'approved' })));
    });
  });

  describe('Denúncias', () => {
    it('usuário denuncia post e usuário (1 por alvo); só admin lê e decide', async () => {
      await assertAllowed(env.as(ID.alunoB).set('reports/users/alunoB_alunoA', rep('alunoB', 'alunoA')));
      await assertAllowed(env.as(ID.alunoB).set('reports/posts/alunoB_p1', postRep('alunoB', 'alunoA', 'p1')));
      await assertAllowed(env.as(ID.admin).get('reports/users'));
      await assertAllowed(env.as(ID.admin).update({ 'reports/users/alunoB_alunoA/status': 'resolved', 'reports/users/alunoB_alunoA/punishment': 'ban' }));
    });
    it('abuso: denúncia DUPLICADA do mesmo par é rejeitada (sem inundar a fila)', async () => {
      await env.as(ID.alunoB).set('reports/users/alunoB_alunoA', rep('alunoB', 'alunoA'));
      await assertDenied(env.as(ID.alunoB).set('reports/users/alunoB_alunoA', rep('alunoB', 'alunoA', { reason: 'de novo' })));
      await assertDenied(env.as(ID.alunoB).set('reports/users/outraChave', rep('alunoB', 'alunoA', { id: 'outraChave' })));
    });
    it('NÃO é possível denunciar em nome de outro, a si mesmo, ou post inexistente/de outro autor', async () => {
      await assertDenied(env.as(ID.alunoB).set('reports/users/alunoA_prof1', rep('alunoA', 'prof1')));
      await assertDenied(env.as(ID.alunoB).set('reports/users/alunoB_alunoB', rep('alunoB', 'alunoB')));
      await assertDenied(env.as(ID.alunoB).set('reports/posts/alunoB_naoexiste', postRep('alunoB', 'alunoA', 'naoexiste')));
      await assertDenied(env.as(ID.alunoB).set('reports/posts/alunoB_p1', postRep('alunoB', 'prof1', 'p1')));
    });
    it('denunciante NÃO lê/edita/apaga denúncias; NÃO se auto-resolve', async () => {
      await env.as(ID.alunoB).set('reports/users/alunoB_alunoA', rep('alunoB', 'alunoA'));
      await assertDenied(env.as(ID.alunoB).get('reports/users/alunoB_alunoA'));
      await assertDenied(env.as(ID.alunoB).set('reports/users/alunoB_alunoA/status', 'ignored'));
      await assertDenied(env.as(ID.alunoB).remove('reports/users/alunoB_alunoA'));
      await assertDenied(env.as(ID.alunoA).remove('reports/users/alunoB_alunoA'));
    });
    it('motivo/detalhe têm limite de tamanho', async () => {
      await assertDenied(env.as(ID.alunoB).set('reports/users/alunoB_alunoA', rep('alunoB', 'alunoA', { reason: 'r'.repeat(101) })));
      await assertDenied(env.as(ID.alunoB).set('reports/users/alunoB_alunoA', rep('alunoB', 'alunoA', { detail: 'd'.repeat(1001) })));
    });
  });

  describe('Notificações', () => {
    it('usuário notifica OUTRO (follow) e o destinatário lê, marca como lida e apaga', async () => {
      await assertAllowed(env.as(ID.alunoA).set('notifications/alunoB/n1', mkNotif('alunoA', 'n1')));
      await assertAllowed(env.as(ID.alunoB).get('notifications/alunoB'));
      await assertAllowed(env.as(ID.alunoB).set('notifications/alunoB/n1/read', true));
      await assertAllowed(env.as(ID.alunoB).remove('notifications/alunoB/n1'));
    });
    it('NÃO é possível ler notificações de outra pessoa', async () => {
      await assertDenied(env.as(ID.alunoA).get('notifications/alunoB'));
      await assertDenied(env.as(ID.admin).get('notifications/alunoB'));
      await assertDenied(env.as(ID.alunoA).get('notifications'));
    });
    it('NÃO é possível falsificar notificação "do admin"/ban/timeout', async () => {
      await assertDenied(env.as(ID.alunoA).set('notifications/alunoB/f1', mkNotif('alunoA', 'f1', { type: 'admin', fromAdmin: true, text: '[Aviso do Moderador]: você foi banido' })));
      await assertDenied(env.as(ID.alunoA).set('notifications/alunoB/f2', mkNotif('alunoA', 'f2', { type: 'ban' })));
      await assertDenied(env.as(ID.alunoA).set('notifications/alunoB/f3', mkNotif('alunoA', 'f3', { type: 'follow', fromAdmin: true })));
      await assertDenied(env.as(ID.prof).set('notifications/alunoB/f4', mkNotif('prof1', 'f4', { type: 'timeout' })));
    });
    it('NÃO é possível forjar o remetente (relatedUid) de uma notificação', async () => {
      await assertDenied(env.as(ID.alunoA).set('notifications/alunoB/f5', mkNotif('prof1', 'f5')));
    });
    it('admin envia notificações administrativas', async () => {
      await assertAllowed(env.as(ID.admin).set('notifications/alunoB/a1', mkNotif('admin1', 'a1', { type: 'ban', fromAdmin: true })));
      await assertAllowed(env.as(ID.admin).set('notifications/alunoB/a2', mkNotif('admin1', 'a2', { type: 'admin', fromAdmin: true })));
    });
    it('destinatário NÃO consegue editar o conteúdo; terceiros NÃO apagam nem marcam lida', async () => {
      await env.as(ID.alunoA).set('notifications/alunoB/n1', mkNotif('alunoA', 'n1'));
      await assertDenied(env.as(ID.alunoB).set('notifications/alunoB/n1/text', 'outro texto'));
      await assertDenied(env.as(ID.alunoB).set('notifications/alunoB/n1/read', false));
      await assertDenied(env.as(ID.alunoA).set('notifications/alunoB/n1/read', true));
      await assertDenied(env.as(ID.alunoA).remove('notifications/alunoB/n1'));
    });
    it('NÃO notifica quem o bloqueou; NÃO sobrescreve notificação existente; limites de tamanho', async () => {
      const s = baseSeed(); s.userPrivate.alunoB = { blocked: { alunoA: true } }; await env.seed(s);
      await assertDenied(env.as(ID.alunoA).set('notifications/alunoB/n1', mkNotif('alunoA', 'n1')));
      await assertAllowed(env.as(ID.prof).set('notifications/alunoB/n2', mkNotif('prof1', 'n2')));
      await assertDenied(env.as(ID.prof).set('notifications/alunoB/n2', mkNotif('prof1', 'n2', { text: 'trocada' })));
      await assertDenied(env.as(ID.prof).set('notifications/alunoB/n3', mkNotif('prof1', 'n3', { text: 't'.repeat(701) })));
    });
    it('notificações de fila de laboratório (msg/labKey) são aceitas', async () => {
      await assertAllowed(env.as(ID.alunoA).set('notifications/alunoB/l1', {
        id: 'l1', type: 'lab_fila_vez', labKey: 'Lab_1', labNome: 'Lab 1', msg: '🔔 É sua vez!', ts: Date.now(), read: false }));
    });
  });

  describe('Badges e contadores', () => {
    it('contador cresce de 1 em 1 (postCount, msgCount, commentCount)', async () => {
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/postCount', 1));
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/msgCount', 1));
    });
    it('NÃO é possível saltar/diminuir contador nem alterar o de outro', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/postCount', 1000));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/postCount', -1));
      await assertDenied(env.as(ID.alunoB).set('users/alunoA/postCount', 1));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/totalLikesRcv', 100));
    });
    it('badge só é concedido se o requisito objetivo existe', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/badges/first_post', true));   // postCount = 0
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/postCount', 1));
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/badges/first_post', true));
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/badges/veteran', true));      // criado há 40 dias
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/badges/popular', true));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/badges/super_msg', true));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/badges/inventado', true));
    });
    it('NÃO é possível dar badge a outro usuário', async () => {
      await assertDenied(env.as(ID.alunoB).set('users/alunoA/badges/veteran', true));
      await assertDenied(env.as(ID.admin).set('users/alunoA/badges/veteran', true));
    });
  });

  describe('Configuração administrativa', () => {
    it('config é pública para leitura (cadastro precisa), mas só admin escreve', async () => {
      await assertAllowed(env.as(ID.anon).get('config/subjects'));
      await assertAllowed(env.as(ID.admin).set('config/blockedWords', ['x']));
      await assertDenied(env.as(ID.alunoA).set('config/blockedWords', ['y']));
      await assertDenied(env.as(ID.prof).set('config/allowedDomains', ['@x.com']));
      await assertDenied(env.as(ID.anon).set('config/subjects', [{ name: 'x' }]));
    });
  });
});
