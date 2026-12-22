// 🔐 Cargos: ninguém altera o próprio cargo; admin só por mecanismo autorizado.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied, baseSeed, NAME, HANDLE } from './harness.mjs';

describe(`Cargos e autorização administrativa [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });

  describe('Escalada de privilégios (negativos)', () => {
    it('aluno NÃO consegue se promover a administrador', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/role', 'admin'));
      assert.equal(await env.raw('users/alunoA/role'), 'aluno');
    });
    it('aluno NÃO consegue se promover a professor sem o código', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/role', 'professor'));
    });
    it('aluno NÃO consegue se promover a professor com código ERRADO', async () => {
      await assertAllowed(env.as(ID.alunoA).set('roleProofs/alunoA', 'chute-errado'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/role', 'professor'));
    });
    it('aluno NÃO consegue virar admin nem mesmo com o código de professor', async () => {
      await assertAllowed(env.as(ID.alunoA).set('roleProofs/alunoA', 'CODIGO-PROF-SECRETO-123'));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/role', 'admin'));
    });
    it('aluno NÃO consegue alterar o cargo de OUTRO usuário', async () => {
      await assertDenied(env.as(ID.alunoA).set('users/alunoB/role', 'admin'));
      await assertDenied(env.as(ID.alunoA).update({ 'users/alunoB/role': 'professor' }));
    });
    it('professor NÃO consegue conceder privilégios administrativos (a si nem a outros)', async () => {
      await assertDenied(env.as(ID.prof).set('users/prof1/role', 'admin'));
      await assertDenied(env.as(ID.prof).set('users/alunoA/role', 'admin'));
      await assertDenied(env.as(ID.prof).set('users/alunoA/role', 'professor'));
    });
    it('administrador DESATIVADO (rebaixado) perde o poder imediatamente', async () => {
      await assertDenied(env.as(ID.adminOff).set('users/alunoA/role', 'professor'));
      await assertDenied(env.as(ID.adminOff).set('config/subjects', []));
      await assertDenied(env.as(ID.adminOff).remove('posts/p1'));
    });
    it('usuário NÃO consegue apagar o próprio campo de cargo', async () => {
      await assertDenied(env.as(ID.alunoA).remove('users/alunoA/role'));
    });
    it('usuário NÃO consegue "recriar" o perfil como admin (apagar + criar)', async () => {
      await assertAllowed(env.as(ID.alunoA).remove('users/alunoA'));
      const u = baseSeed().users.alunoA; u.role = 'admin'; u.created = Date.now();
      await assertDenied(env.as(ID.alunoA).set('users/alunoA', u));
    });
    it('usuário NÃO lê nem escreve os códigos de cargo', async () => {
      await assertDenied(env.as(ID.alunoA).get('roleCodes'));
      await assertDenied(env.as(ID.alunoA).get('roleCodes/professor'));
      await assertDenied(env.as(ID.admin).get('roleCodes/professor'));
      await assertDenied(env.as(ID.admin).set('roleCodes/professor', 'novo'));
      await assertDenied(env.as(ID.alunoA).get('roleProofs/alunoA'));
    });
    it('anônimo e não verificado não alteram cargo algum', async () => {
      await assertDenied(env.as(ID.anon).set('users/alunoA/role', 'admin'));
      await assertDenied(env.as(ID.unverified).set('users/unv1/role', 'professor'));
    });
  });

  describe('Mecanismos autorizados (positivos)', () => {
    it('admin altera o cargo de outro usuário (aluno → professor → admin)', async () => {
      await assertAllowed(env.as(ID.admin).set('users/alunoA/role', 'professor'));
      await assertAllowed(env.as(ID.admin).set('users/alunoA/role', 'admin'));
      assert.equal(await env.raw('users/alunoA/role'), 'admin');
    });
    it('aluno vira professor com o código correto (prova gravada antes, só o servidor compara)', async () => {
      await assertAllowed(env.as(ID.alunoA).set('roleProofs/alunoA', 'CODIGO-PROF-SECRETO-123'));
      await assertAllowed(env.as(ID.alunoA).set('users/alunoA/role', 'professor'));
      assert.equal(await env.raw('users/alunoA/role'), 'professor');
    });
    it('professor pode rebaixar a si mesmo para aluno', async () => {
      await assertAllowed(env.as(ID.prof).set('users/prof1/role', 'aluno'));
    });
    it('sem código configurado em roleCodes, a promoção por código é impossível', async () => {
      const seed = baseSeed(); delete seed.roleCodes;
      await env.seed(seed);
      await assertAllowed(env.as(ID.alunoA).set('roleProofs/alunoA', ''.padEnd(1, 'x')));
      await assertDenied(env.as(ID.alunoA).set('users/alunoA/role', 'professor'));
    });
  });

  describe('Cadastro: criação do próprio perfil', () => {
    const newUser = (role = 'aluno', extra = {}) => ({
      uid: 'novo1', name: 'Novo', handle: 'novo', role, campus: 'Patos', course: '',
      bio: '', photo: '', created: Date.now(), emailVerified: true, memberNumber: Date.now(),
      postCount: 0, msgCount: 0, commentCount: 0, ...extra,
    });
    const NOVO = { uid: 'novo1', email: 'novo@ifpb.edu.br', verified: true };
    const claim = (h = 'novo') => ({ uid: 'novo1', email: 'novo@ifpb.edu.br' });

    it('novo usuário cria perfil de aluno (handle reivindicado antes)', async () => {
      await assertAllowed(env.as(NOVO).set('handles/novo', claim()));
      await assertAllowed(env.as(NOVO).set('users/novo1', newUser()));
    });
    it('novo usuário NÃO cria perfil já como admin', async () => {
      await assertAllowed(env.as(NOVO).set('handles/novo', claim()));
      await assertDenied(env.as(NOVO).set('users/novo1', newUser('admin')));
    });
    it('novo usuário NÃO cria perfil de professor sem prova válida', async () => {
      await assertAllowed(env.as(NOVO).set('handles/novo', claim()));
      await assertDenied(env.as(NOVO).set('users/novo1', newUser('professor')));
    });
    it('novo usuário cria perfil de professor COM a prova válida', async () => {
      await assertAllowed(env.as(NOVO).set('roleProofs/novo1', 'CODIGO-PROF-SECRETO-123'));
      await assertAllowed(env.as(NOVO).set('handles/novo', claim()));
      await assertAllowed(env.as(NOVO).set('users/novo1', newUser('professor')));
    });
    it('NÃO é possível criar perfil já banido/punido nem com badges ou seguidores falsos', async () => {
      await assertAllowed(env.as(NOVO).set('handles/novo', claim()));
      await assertDenied(env.as(NOVO).set('users/novo1', newUser('aluno', { status: { type: 'timeout', until: 1 } })));
      await assertDenied(env.as(NOVO).set('users/novo1', newUser('aluno', { badges: { popular: true } })));
      await assertDenied(env.as(NOVO).set('users/novo1', newUser('aluno', { followers: { alunoA: true } })));
    });
    it('NÃO é possível criar perfil com uid de OUTRA pessoa', async () => {
      await assertDenied(env.as(NOVO).set('users/alunoZ', { ...newUser(), uid: 'alunoZ' }));
      await assertDenied(env.as(NOVO).set('users/novo1', { ...newUser(), uid: 'alunoA' }));
    });
    it('e-mail NÃO verificado não cria perfil', async () => {
      const unv = { uid: 'novo1', email: 'novo@ifpb.edu.br', verified: false };
      await assertDenied(env.as(unv).set('handles/novo', claim()));
      await assertDenied(env.as(unv).set('users/novo1', newUser()));
    });
  });
});
