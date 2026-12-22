// Avisos, resumos, laboratórios, horários e negação por padrão.
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied, baseSeed } from './harness.mjs';

describe(`Avisos, resumos, laboratórios e default-deny [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });

  const notice = (u, id, name, handle, role, extra = {}) => ({
    id, uid: u.uid, author: name, handle, authorRole: role, campus: 'Patos', text: 'Aviso importante', ts: Date.now(), ...extra });
  const resumo = (u, id, name, handle, role, extra = {}) => ({
    id, uid: u.uid, author: name, handle, authorRole: role, authorPhoto: '', subject: 'Matemática', text: 'resumo', image: '', ts: Date.now(), ...extra });

  describe('Avisos (notices)', () => {
    it('professor e admin publicam; admin remove', async () => {
      await assertAllowed(env.as(ID.prof).set('notices/n1', notice(ID.prof, 'n1', 'Professor', 'prof', 'professor')));
      await assertAllowed(env.as(ID.admin).set('notices/n2', notice(ID.admin, 'n2', 'Admin', 'admin', 'admin')));
      await assertAllowed(env.as(ID.admin).remove('notices/n1'));
    });
    it('ALUNO NÃO publica aviso (nem fingindo cargo de professor)', async () => {
      await assertDenied(env.as(ID.alunoA).set('notices/n1', notice(ID.alunoA, 'n1', 'Aluno A', 'alunoa', 'aluno')));
      await assertDenied(env.as(ID.alunoA).set('notices/n1', notice(ID.alunoA, 'n1', 'Aluno A', 'alunoa', 'professor')));
    });
    it('professor NÃO apaga aviso alheio; aluno NÃO apaga', async () => {
      await env.as(ID.admin).set('notices/n2', notice(ID.admin, 'n2', 'Admin', 'admin', 'admin'));
      await assertDenied(env.as(ID.prof).remove('notices/n2'));
      await assertDenied(env.as(ID.alunoA).remove('notices/n2'));
    });
    it('todos os verificados leem; anônimo não', async () => {
      await assertAllowed(env.as(ID.alunoA).get('notices'));
      await assertDenied(env.as(ID.anon).get('notices'));
    });
  });

  describe('Resumos', () => {
    it('usuário publica, curte e apaga o PRÓPRIO resumo', async () => {
      await assertAllowed(env.as(ID.alunoA).set('resumos/r1', resumo(ID.alunoA, 'r1', 'Aluno A', 'alunoa', 'aluno')));
      await assertAllowed(env.as(ID.alunoB).set('resumos/r1/likes/alunoB', true));
      await assertAllowed(env.as(ID.alunoA).remove('resumos/r1'));
    });
    it('NÃO é possível publicar em nome de outro, apagar o de outro, nem inflar curtidas', async () => {
      await assertDenied(env.as(ID.alunoB).set('resumos/r1', resumo(ID.alunoA, 'r1', 'Aluno A', 'alunoa', 'aluno')));
      await env.as(ID.alunoA).set('resumos/r1', resumo(ID.alunoA, 'r1', 'Aluno A', 'alunoa', 'aluno'));
      await assertDenied(env.as(ID.alunoB).remove('resumos/r1'));
      await assertDenied(env.as(ID.alunoB).set('resumos/r1/likes/prof1', true));
      await assertAllowed(env.as(ID.admin).remove('resumos/r1'));
    });
    it('imagem do resumo: data:image limitada; protocolo perigoso negado', async () => {
      await assertAllowed(env.as(ID.alunoA).set('resumos/r2', resumo(ID.alunoA, 'r2', 'Aluno A', 'alunoa', 'aluno', { image: 'data:image/jpeg;base64,AAAA' })));
      await assertDenied(env.as(ID.alunoA).set('resumos/r3', resumo(ID.alunoA, 'r3', 'Aluno A', 'alunoa', 'aluno', { image: 'javascript:alert(1)' })));
      await assertDenied(env.as(ID.alunoA).set('resumos/r4', resumo(ID.alunoA, 'r4', 'Aluno A', 'alunoa', 'aluno', { text: 'x'.repeat(5001) })));
    });
  });

  describe('Laboratórios e horários', () => {
    const lab = { nome: 'Lab 1', local: 'Bloco A', capacidade: 20, desc: '', imageUrl: '', updatedAt: Date.now(), by: 'admin1' };
    it('só admin cria/remove lab e horário', async () => {
      await assertAllowed(env.as(ID.admin).set('labs/Lab_1', lab));
      await assertDenied(env.as(ID.prof).set('labs/Lab_2', { ...lab, by: 'prof1' }));
      await assertDenied(env.as(ID.alunoA).remove('labs/Lab_1'));
      await assertAllowed(env.as(ID.admin).set('schedules/Turma_A', { turmaId: 'Turma A', text: 'seg 8h', imageUrl: '', updatedAt: Date.now(), by: 'admin1' }));
      await assertDenied(env.as(ID.alunoA).set('schedules/Turma_A', { turmaId: 'x', updatedAt: 1, by: 'alunoA' }));
    });
    it('usuário registra uso, sessão e fila com o PRÓPRIO uid', async () => {
      const now = Date.now();
      await assertAllowed(env.as(ID.alunoA).set('lab_usos/Lab_1/u1', { uid: 'alunoA', userName: 'Aluno A', turma: 'x', descricao: 'aula', duracao: 60, ts: now }));
      await assertAllowed(env.as(ID.alunoA).set('lab_sessoes/Lab_1/s1', { uid: 'alunoA', inicio: now, fim: now + 3600000, duracao: 60, nome: 'Lab 1' }));
      await assertAllowed(env.as(ID.alunoB).set('lab_fila/Lab_1/f1', { uid: 'alunoB', userName: 'Aluno B', ts: now }));
    });
    it('NÃO é possível registrar sessão/fila/uso em nome de outro', async () => {
      const now = Date.now();
      await assertDenied(env.as(ID.alunoA).set('lab_sessoes/Lab_1/s1', { uid: 'alunoB', inicio: now, fim: now + 1 }));
      await assertDenied(env.as(ID.alunoA).set('lab_fila/Lab_1/f1', { uid: 'alunoB', ts: now }));
      await assertDenied(env.as(ID.alunoA).set('lab_usos/Lab_1/u1', { uid: 'alunoB', ts: now }));
    });
    it('sessão: só o dono ou admin encerram; fila: dono/admin, ou qualquer um com o lab LIVRE', async () => {
      const now = Date.now();
      await env.as(ID.alunoA).set('lab_sessoes/Lab_1/s1', { uid: 'alunoA', inicio: now, fim: now + 3600000 });
      await env.as(ID.alunoB).set('lab_fila/Lab_1/f1', { uid: 'alunoB', ts: now });
      await assertDenied(env.as(ID.prof).remove('lab_sessoes/Lab_1/s1'));
      await assertDenied(env.as(ID.alunoA).remove('lab_fila/Lab_1/f1'));  // lab ocupado → não pode tirar o outro
      await assertAllowed(env.as(ID.alunoA).remove('lab_sessoes/Lab_1/s1'));
      await assertAllowed(env.as(ID.alunoA).remove('lab_fila/Lab_1/f1')); // lab livre → "chama o próximo"
    });
    it('histórico de uso: só admin apaga', async () => {
      await env.as(ID.alunoA).set('lab_usos/Lab_1/u1', { uid: 'alunoA', ts: Date.now() });
      await assertDenied(env.as(ID.alunoA).remove('lab_usos/Lab_1/u1'));
      await assertAllowed(env.as(ID.admin).remove('lab_usos/Lab_1/u1'));
    });
  });

  describe('Negação por padrão', () => {
    it('caminhos não declarados são negados a TODOS (inclusive admin)', async () => {
      await assertDenied(env.as(ID.admin).set('segredo/x', 1));
      await assertDenied(env.as(ID.alunoA).set('qualquer/coisa', 1));
      await assertDenied(env.as(ID.admin).get('qualquer'));
      await assertDenied(env.as(ID.admin).set('rolesAuth/a', 'hash'));
    });
    it('a raiz do banco não é legível nem gravável', async () => {
      await assertDenied(env.as(ID.admin).get(''));
      await assertDenied(env.as(ID.admin).update({ users: null }));
      await assertDenied(env.as(ID.alunoA).set('users', {}));
    });
    it('sessão anônima do Firebase Auth (sem e-mail verificado) não acessa NADA protegido', async () => {
      for (const p of ['users', 'posts', 'notices', 'resumos', 'labs', 'schedules', 'groups/g1', 'messages/alunoA_alunoB', 'userPrivate/alunoA']) {
        await assertDenied(env.as(ID.anonSession).get(p), `leitura anônima de ${p}`);
      }
    });
  });
});
