import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, baseSeed } from '../rules/harness.mjs';
import { makeDb } from './fake-db.mjs';
import * as C from '../../src/services/chat.service.js';
import * as M from '../../src/services/moderation.service.js';
import * as N from '../../src/services/notification.service.js';

const me = (id, name, handle, role = 'aluno') => ({ uid: id, name, handle, role, campus: 'Patos', photo: '' });
const A = me('alunoA', 'Aluno A', 'alunoa'), Bm = me('alunoB', 'Aluno B', 'alunob'), PR = me('prof1', 'Professor', 'prof', 'professor'), ADM = me('admin1', 'Admin', 'admin', 'admin');

describe(`chat / moderation / notification services × Security Rules [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });
  const as = (id) => makeDb(env.as(id));

  describe('DM', () => {
    it('sendDm grava a mensagem e o índice dos dois lados (atômico) e conta msgCount', async () => {
      await C.sendDm(as(ID.alunoB), Bm, 'alunoA', ' oi A ');
      const conv = await env.raw('messages/alunoA_alunoB');
      assert.ok(Object.values(conv).some((m) => m.text === 'oi A' && m.from === 'alunoB' && m.read === false));
      assert.ok(await env.raw('userChats/alunoA/alunoB')); assert.ok(await env.raw('userChats/alunoB/alunoA'));
      assert.equal((await env.raw('users/alunoB')).msgCount, 1);
    });
    it('leitura: loadPeers / loadRecent / markConversationRead (só destinatário)', async () => {
      const dbB = as(ID.alunoB);
      assert.deepEqual(Object.keys(await C.loadPeers(dbB, 'alunoB')), ['alunoA']);
      const recent = await C.loadRecent(dbB, 'alunoB', 'alunoA');
      assert.equal(await C.markConversationRead(as(ID.alunoA), A, 'alunoB', recent), 0, 'remetente não marca a própria');
      assert.equal(await C.markConversationRead(dbB, Bm, 'alunoA', recent), 1);
      assert.equal((await env.raw('messages/alunoA_alunoB/m1')).read, true);
    });
    it('terceiro NÃO lê a conversa nem envia nela; mensagem vazia/grande é recusada', async () => {
      await assert.rejects(C.loadRecent(as(ID.prof), 'prof1', 'alunoA').then(() => C.loadRecent(as(ID.prof), 'alunoA', 'alunoB')));
      await assert.rejects(C.sendDm(as(ID.alunoA), A, 'alunoB', '   '), /vazio/);
      await assert.rejects(C.sendDm(as(ID.alunoA), A, 'alunoB', 'x'.repeat(2001)), /excede/);
      await assert.rejects(C.sendDm(as(ID.alunoA), A, 'fantasma', 'oi'));
    });
  });

  describe('Grupos', () => {
    it('criar grupo, listar "meus grupos", mensagem, adicionar e remover membro', async () => {
      const gid = await C.createGroup(as(ID.alunoA), A, { name: 'Estudo', memberUids: ['prof1'] });
      assert.deepEqual((await C.loadMyGroups(as(ID.prof), 'prof1')).map((g) => g.id), [gid]);
      await C.sendGroupMessage(as(ID.prof), PR, gid, 'bom dia');
      assert.equal((await C.lastGroupMessage(as(ID.alunoA), gid)).text, 'bom dia');
      await C.addGroupMember(as(ID.alunoA), gid, 'alunoB');
      assert.equal((await env.raw(`groups/${gid}/members/alunoB`)), true);
      await C.removeGroupMember(as(ID.alunoA), gid, 'alunoB');
      assert.equal((await env.raw(`userGroups/alunoB/${gid}`)), null);
    });
    it('não-membro não lê nem envia; membro comum não adiciona ninguém', async () => {
      await assert.rejects(C.sendGroupMessage(as(ID.prof), PR, 'g1', 'invasão'));
      await assert.rejects(C.addGroupMember(as(ID.alunoB), 'g1', 'prof1'));
    });
  });

  describe('Denúncias e punições', () => {
    it('denunciar post/usuário; a segunda denúncia do mesmo par é DuplicateReportError', async () => {
      await M.reportPost(as(ID.alunoB), Bm, { id: 'p1', uid: 'alunoA' }, 'spam', 'detalhe');
      await assert.rejects(M.reportPost(as(ID.alunoB), Bm, { id: 'p1', uid: 'alunoA' }, 'spam again'), M.DuplicateReportError);
      await M.reportUser(as(ID.alunoB), Bm, { uid: 'alunoA', handle: 'alunoa', name: 'Aluno A' }, 'assédio');
      await assert.rejects(M.reportUser(as(ID.alunoB), Bm, { uid: 'alunoB', name: 'x' }, 'eu mesmo'));
    });
    it('admin resolve denúncia, pune (timeout/ban), avisa por DM e remove a punição', async () => {
      await M.reportUser(as(ID.alunoB), Bm, { uid: 'alunoA', handle: 'alunoa', name: 'Aluno A' }, 'spam');
      const dbA = as(ID.admin);
      await M.resolveReport(dbA, 'users', 'alunoB_alunoA', 'resolved', 'timeout');
      assert.equal((await env.raw('reports/users/alunoB_alunoA')).status, 'resolved');
      await M.applyPunishment(dbA, ADM, 'alunoA', { type: 'timeout', hours: 2, reason: 'spam' });
      assert.equal((await env.raw('users/alunoA/status')).type, 'timeout');
      await M.warnUser(dbA, ADM, 'alunoA', 'comporte-se');
      assert.ok(Object.values(await env.raw('messages/admin1_alunoA')).some((m) => m.text.includes('Aviso do Moderador')));
      await M.clearPunishment(dbA, 'alunoA');
      assert.equal(await env.raw('users/alunoA/status'), null);
    });
    it('aluno NÃO pune nem resolve denúncia', async () => {
      await assert.rejects(M.applyPunishment(as(ID.alunoA), A, 'alunoB', { type: 'banned', reason: 'x' }));
      await assert.rejects(M.resolveReport(as(ID.alunoA), 'users', 'x', 'resolved'));
    });
  });

  describe('Notificações', () => {
    it('envia, lista, marca todas como lidas', async () => {
      assert.equal(await N.sendNotification(as(ID.alunoA), A, 'alunoB', 'follow', 'Aluno A começou a te seguir.'), true);
      assert.equal(await N.sendNotification(as(ID.prof), PR, 'alunoB', 'follow', 'Professor começou a te seguir.'), true);
      assert.equal(await N.markAllRead(as(ID.alunoB), 'alunoB'), 2);
      assert.equal(await N.markAllRead(as(ID.alunoB), 'alunoB'), 0);
    });
    it('aluno NÃO consegue emitir notificação administrativa (retorna false) e admin consegue', async () => {
      assert.equal(await N.sendNotification(as(ID.alunoA), A, 'alunoB', 'ban', 'forjado', { fromAdmin: true }), false);
      assert.equal(await N.sendNotification(as(ID.admin), ADM, 'alunoB', 'admin', 'aviso real', { fromAdmin: true }), true);
    });
    it('notificação de fila de laboratório', async () => {
      assert.equal(await N.sendLabNotification(as(ID.alunoA), 'alunoB', { type: 'lab_fila_vez', labKey: 'Lab_1', labNome: 'Lab 1', msg: 'É sua vez!' }), true);
    });
  });
});
