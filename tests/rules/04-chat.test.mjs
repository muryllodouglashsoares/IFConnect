// Chat privado (DM) e em grupo.
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied, mkMsg, convKey, baseSeed } from './harness.mjs';

describe(`Chat [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });
  const AB = 'alunoA_alunoB';
  const gmsg = (u, name, extra = {}) => ({ from: u.uid, senderName: name, text: 'oi grupo', ts: Date.now(), ...extra });

  describe('Mensagens diretas', () => {
    it('participante LÊ a conversa da qual faz parte', async () => {
      await assertAllowed(env.as(ID.alunoA).get(`messages/${AB}`));
      await assertAllowed(env.as(ID.alunoB).get(`messages/${AB}`));
    });
    it('NÃO-participantes (aluno, professor, admin, anônimo) NÃO leem conversa privada', async () => {
      await assertDenied(env.as(ID.prof).get(`messages/${AB}`));
      await assertDenied(env.as(ID.admin).get(`messages/${AB}`));
      await assertDenied(env.as(ID.adminOff).get(`messages/${AB}`));
      await assertDenied(env.as(ID.anon).get(`messages/${AB}`));
    });
    it('NINGUÉM baixa todas as conversas (a raiz `messages` não é legível)', async () => {
      await assertDenied(env.as(ID.alunoA).get('messages'));
      await assertDenied(env.as(ID.admin).get('messages'));
    });
    it('participante envia mensagem; o índice da conversa é atualizado de forma atômica', async () => {
      const ts = Date.now();
      await assertAllowed(env.as(ID.alunoB).update({
        [`messages/${AB}/m2`]: mkMsg('alunoB', 'm2', 'resposta', { ts }),
        'userChats/alunoB/alunoA': ts, 'userChats/alunoA/alunoB': ts,
      }));
    });
    it('NÃO é possível enviar em conversa da qual NÃO participa', async () => {
      await assertDenied(env.as(ID.prof).set(`messages/${AB}/x1`, mkMsg('prof1', 'x1')));
      await assertDenied(env.as(ID.admin).set(`messages/${AB}/x1`, mkMsg('admin1', 'x1')));
    });
    it('NÃO é possível forjar o remetente', async () => {
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/x1`, mkMsg('alunoA', 'x1', 'sou o A')));
    });
    it('NÃO é possível criar conversa com chave de terceiros nem consigo mesmo', async () => {
      await assertDenied(env.as(ID.prof).set(`messages/${convKey('alunoA', 'alunoB')}/y1`, mkMsg('prof1', 'y1')));
      await assertDenied(env.as(ID.alunoA).set(`messages/alunoA_alunoA/y1`, mkMsg('alunoA', 'y1')));
      await assertDenied(env.as(ID.alunoA).set(`messages/alunoA_/y1`, mkMsg('alunoA', 'y1')));
      await assertDenied(env.as(ID.alunoA).set(`messages/alunoA_alunoAalunoB/y1`, mkMsg('alunoA', 'y1')));
      await assertDenied(env.as(ID.alunoA).set(`messages/${convKey('alunoA', 'fantasma')}/y1`, mkMsg('alunoA', 'y1')));
    });
    it('NÃO é possível editar o texto de mensagem (própria ou de terceiros)', async () => {
      await assertDenied(env.as(ID.alunoA).set(`messages/${AB}/m1/text`, 'editada'));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/m1/text`, 'editada pelo B'));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/m1`, mkMsg('alunoA', 'm1', 'reescrita')));
    });
    it('NÃO é possível apagar mensagens individuais', async () => {
      await assertDenied(env.as(ID.alunoA).remove(`messages/${AB}/m1`));
      await assertDenied(env.as(ID.alunoB).remove(`messages/${AB}/m1`));
      await assertDenied(env.as(ID.prof).remove(`messages/${AB}/m1`));
    });
    it('destinatário marca como lida; remetente NÃO; não-participante NÃO; não volta para não-lida', async () => {
      await assertDenied(env.as(ID.alunoA).set(`messages/${AB}/m1/read`, true));
      await assertDenied(env.as(ID.prof).set(`messages/${AB}/m1/read`, true));
      await assertAllowed(env.as(ID.alunoB).set(`messages/${AB}/m1/read`, true));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/m1/read`, false));
    });
    it('validação: vazia, grande demais, campos extras, ts forjado, read já true', async () => {
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/z1`, mkMsg('alunoB', 'z1', '')));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/z2`, mkMsg('alunoB', 'z2', 'x'.repeat(2001))));
      await assertAllowed(env.as(ID.alunoB).set(`messages/${AB}/z3`, mkMsg('alunoB', 'z3', 'x'.repeat(2000))));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/z4`, mkMsg('alunoB', 'z4', 'oi', { admin: true })));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/z5`, mkMsg('alunoB', 'z5', 'oi', { ts: 5 })));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/z6`, mkMsg('alunoB', 'z6', 'oi', { read: true })));
      await assertDenied(env.as(ID.alunoB).set(`messages/${AB}/z7`, mkMsg('alunoB', 'outro-id')));
    });
    it('usuário bloqueado NÃO consegue escrever para quem o bloqueou (admin continua podendo avisar)', async () => {
      const s = baseSeed(); s.userPrivate.alunoB = { blocked: { alunoA: true } };
      await env.seed(s);
      await assertDenied(env.as(ID.alunoA).set(`messages/${AB}/b1`, mkMsg('alunoA', 'b1')));
      await assertDenied(env.as(ID.alunoA).set('userChats/alunoB/alunoA', Date.now()));
      await assertAllowed(env.as(ID.alunoB).set(`messages/${AB}/b2`, mkMsg('alunoB', 'b2')));
    });
    it('usuário banido NÃO envia mensagens', async () => {
      const s = baseSeed(); s.users.alunoA.status = { type: 'banned' };
      await env.seed(s);
      await assertDenied(env.as(ID.alunoA).set(`messages/${AB}/b1`, mkMsg('alunoA', 'b1')));
    });
    it('admin envia aviso de moderação a qualquer usuário', async () => {
      const key = convKey('admin1', 'alunoA');
      await assertAllowed(env.as(ID.admin).set(`messages/${key}/w1`, mkMsg('admin1', 'w1', '⚠️ [Aviso do Moderador]')));
    });
    it('faxina: só admin apaga todas as mensagens; aluno NÃO', async () => {
      await assertDenied(env.as(ID.alunoA).update({ messages: null }));
      await assertDenied(env.as(ID.alunoA).remove('messages'));
      await assertAllowed(env.as(ID.admin).update({ messages: null, groupMessages: null }));
    });
    it('admin NÃO consegue ESCREVER em massa nem editar mensagens', async () => {
      await assertDenied(env.as(ID.admin).set(`messages/${AB}/m1/text`, 'x'));
      await assertDenied(env.as(ID.admin).set('messages', { x: { y: mkMsg('admin1', 'y') } }));
    });
    it('exclusão de conta: apaga as conversas SÓ depois de remover o próprio perfil', async () => {
      await assertDenied(env.as(ID.alunoA).remove(`messages/${AB}`));
      await assertAllowed(env.as(ID.alunoA).remove('users/alunoA'));
      await assertAllowed(env.as(ID.alunoA).remove(`messages/${AB}`));
      await assertAllowed(env.as(ID.alunoA).update({ 'userChats/alunoA': null, 'userChats/alunoB/alunoA': null }));
    });
    it('admin lê apenas os METADADOS do índice (com quem/quando) — nunca o conteúdo — para limpeza de conta', async () => {
      await assertAllowed(env.as(ID.admin).get('userChats/alunoA'));
      await assertDenied(env.as(ID.admin).get('messages/alunoA_alunoB'));
      await assertDenied(env.as(ID.prof).get('userChats/alunoA'));
    });
    it('índice userChats: privado do dono; ninguém lê/escreve a lista alheia', async () => {
      await assertAllowed(env.as(ID.alunoA).get('userChats/alunoA'));
      await assertDenied(env.as(ID.alunoB).get('userChats/alunoA'));
      await assertDenied(env.as(ID.prof).set('userChats/alunoA/alunoB', Date.now()));
      await assertDenied(env.as(ID.alunoA).get('userChats'));
    });
  });

  describe('Chat em grupo', () => {
    it('membro lê e envia mensagem; senderName precisa ser o nome real', async () => {
      await assertAllowed(env.as(ID.alunoB).set('groupMessages/g1/n1', gmsg(ID.alunoB, 'Aluno B')));
      await assertAllowed(env.as(ID.alunoA).get('groupMessages/g1'));
      await assertDenied(env.as(ID.alunoB).set('groupMessages/g1/n2', gmsg(ID.alunoB, 'Diretor')));
    });
    it('NÃO-membro NÃO lê nem escreve (professor e admin incluídos)', async () => {
      await assertDenied(env.as(ID.prof).get('groupMessages/g1'));
      await assertDenied(env.as(ID.prof).set('groupMessages/g1/n1', gmsg(ID.prof, 'Professor')));
      await assertDenied(env.as(ID.admin).set('groupMessages/g1/n1', gmsg(ID.admin, 'Admin')));
    });
    it('NÃO é possível forjar remetente, editar ou apagar mensagem de grupo', async () => {
      await env.as(ID.alunoB).set('groupMessages/g1/n1', gmsg(ID.alunoB, 'Aluno B'));
      await assertDenied(env.as(ID.alunoA).set('groupMessages/g1/n2', gmsg(ID.alunoB, 'Aluno B')));
      await assertDenied(env.as(ID.alunoA).set('groupMessages/g1/n1/text', 'editada'));
      await assertDenied(env.as(ID.alunoB).remove('groupMessages/g1/n1'));
    });
    it('criar grupo: criador é membro; NÃO é possível criar em nome de outro', async () => {
      const g = (by, members) => ({ id: 'g2', name: 'Novo', emoji: '👥', createdBy: by, createdAt: Date.now(), members });
      await assertAllowed(env.as(ID.alunoA).set('groups/g2', g('alunoA', { alunoA: true, prof1: true })));
      await assertDenied(env.as(ID.alunoA).set('groups/g3', { ...g('alunoB', { alunoB: true }), id: 'g3' }));
      await assertDenied(env.as(ID.alunoA).set('groups/g4', { ...g('alunoA', { prof1: true }), id: 'g4' }));
      await assertDenied(env.as(ID.alunoA).set('groups/g5', { ...g('alunoA', { alunoA: true, fantasma: true }), id: 'g5' }));
    });
    it('grupos são privados: não-membro não lê; ninguém lista todos', async () => {
      await assertAllowed(env.as(ID.alunoA).get('groups/g1'));
      await assertDenied(env.as(ID.prof).get('groups/g1'));
      await assertDenied(env.as(ID.alunoA).get('groups'));
    });
    it('gerência: criador/admin adicionam e removem; membro comum NÃO; membro pode SAIR', async () => {
      await assertDenied(env.as(ID.alunoB).set('groups/g1/members/prof1', true));
      await assertAllowed(env.as(ID.alunoA).set('groups/g1/members/prof1', true));
      await assertAllowed(env.as(ID.alunoA).set('userGroups/prof1/g1', true));
      await assertDenied(env.as(ID.alunoB).remove('groups/g1/members/prof1'));
      await assertAllowed(env.as(ID.alunoB).remove('groups/g1/members/alunoB'));
      await assertAllowed(env.as(ID.alunoB).remove('userGroups/alunoB/g1'));
    });
    it('NÃO é possível se auto-adicionar a um grupo nem forjar o índice de grupos', async () => {
      await assertDenied(env.as(ID.prof).set('groups/g1/members/prof1', true));
      await assertDenied(env.as(ID.prof).set('userGroups/prof1/g1', true));
    });
    it('edição do grupo: criador/admin SIM; membro comum NÃO', async () => {
      await assertAllowed(env.as(ID.alunoA).set('groups/g1/name', 'Renomeado'));
      await assertAllowed(env.as(ID.admin).set('groups/g1/name', 'Admin renomeou'));
      await assertDenied(env.as(ID.alunoB).set('groups/g1/name', 'Golpe'));
      await assertDenied(env.as(ID.alunoB).set('groups/g1/createdBy', 'alunoB'));
    });
  });
});
