import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, baseSeed, assertDenied } from '../rules/harness.mjs';
import { makeDb } from './fake-db.mjs';
import * as U from '../../src/services/user.service.js';

const NOVO = { uid: 'novo1', email: 'Novo@ifpb.edu.br', verified: true };
describe(`user.service × Security Rules [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });
  const reg = (extra = {}) => ({ uid: 'novo1', email: 'Novo@ifpb.edu.br', name: 'Novo', handle: 'novo', campus: 'Patos', ...extra });

  it('cadastro de aluno: perfil sem e-mail público, e-mail em userPrivate, @ reivindicado', async () => {
    const { user, roleDowngraded } = await U.registerProfile(makeDb(env.as(NOVO)), reg());
    assert.equal(roleDowngraded, false);
    assert.equal(user.role, 'aluno');
    assert.equal((await env.raw('users/novo1')).email, undefined);
    assert.equal(await env.raw('userPrivate/novo1/email'), 'novo@ifpb.edu.br');
    assert.equal((await env.raw('handles/novo')).uid, 'novo1');
    assert.equal(await env.raw('roleProofs/novo1'), null);
  });
  it('cadastro como professor com código correto', async () => {
    const { user, roleDowngraded } = await U.registerProfile(makeDb(env.as(NOVO)), reg({ role: 'professor', roleCode: 'CODIGO-PROF-SECRETO-123' }));
    assert.equal(user.role, 'professor'); assert.equal(roleDowngraded, false);
    assert.equal((await env.raw('users/novo1')).role, 'professor');
    assert.equal(await env.raw('roleProofs/novo1'), null, 'prova removida após o uso');
  });
  it('professor com código ERRADO vira aluno (rebaixamento informado) — nunca professor', async () => {
    const { user, roleDowngraded } = await U.registerProfile(makeDb(env.as(NOVO)), reg({ role: 'professor', roleCode: 'errado' }));
    assert.equal(user.role, 'aluno'); assert.equal(roleDowngraded, true);
    assert.equal((await env.raw('users/novo1')).role, 'aluno');
  });
  it('admin não é um cargo de cadastro: pedido de admin vira aluno', async () => {
    const { user } = await U.registerProfile(makeDb(env.as(NOVO)), reg({ role: 'admin' }));
    assert.equal(user.role, 'aluno');
  });
  it('@handle em uso: HandleTakenError e nada é criado', async () => {
    await assert.rejects(U.registerProfile(makeDb(env.as(NOVO)), reg({ handle: 'alunoa' })), U.HandleTakenError);
    assert.equal(await env.raw('users/novo1'), null);
  });
  it('lookupEmailByHandle / isHandleAvailable', async () => {
    const db = makeDb(env.as(ID.anon));
    assert.equal(await U.lookupEmailByHandle(db, 'alunoa'), 'a@ifpb.edu.br');
    assert.equal(await U.lookupEmailByHandle(db, 'naoexiste'), null);
    assert.equal(await U.isHandleAvailable(db, 'livre'), true);
    assert.equal(await U.isHandleAvailable(db, 'alunoa'), false);
  });
  it('updateProfile: troca de @ reivindica o novo e libera o antigo; @ alheio é recusado', async () => {
    const me = { uid: 'alunoA', handle: 'alunoa' };
    const db = makeDb(env.as(ID.alunoA));
    await U.updateProfile(db, me, { name: 'Aluno Alfa', bio: 'oi', handle: 'alfa' });
    assert.equal((await env.raw('users/alunoA')).handle, 'alfa');
    assert.equal(await env.raw('handles/alunoa'), null);
    assert.equal((await env.raw('handles/alfa')).uid, 'alunoA');
    await assert.rejects(U.updateProfile(db, { uid: 'alunoA', handle: 'alfa' }, { handle: 'alunob' }), U.HandleTakenError);
    assert.equal((await env.raw('users/alunoA')).handle, 'alfa');
  });
  it('changeOwnRole: professor com código, código errado, admin proibido', async () => {
    const db = makeDb(env.as(ID.alunoA));
    await assert.rejects(U.changeOwnRole(db, 'alunoA', 'professor', 'errado'), U.RoleCodeError);
    await assert.rejects(U.changeOwnRole(db, 'alunoA', 'admin', 'qualquer'), /administrador/);
    assert.equal((await env.raw('users/alunoA')).role, 'aluno');
    await U.changeOwnRole(db, 'alunoA', 'professor', 'CODIGO-PROF-SECRETO-123');
    assert.equal((await env.raw('users/alunoA')).role, 'professor');
    await U.changeOwnRole(db, 'alunoA', 'aluno');
    assert.equal((await env.raw('users/alunoA')).role, 'aluno');
  });
  it('adminSetRole: admin promove; aluno NÃO', async () => {
    await U.adminSetRole(makeDb(env.as(ID.admin)), 'alunoB', 'professor');
    assert.equal((await env.raw('users/alunoB')).role, 'professor');
    await assert.rejects(U.adminSetRole(makeDb(env.as(ID.alunoA)), 'alunoB', 'admin'), (e) => e.code === 'PERMISSION_DENIED');
  });
  it('ensureSelfIndexes: migra e-mail legado do perfil para userPrivate e cria o handle', async () => {
    const s = baseSeed(); s.users.alunoB.email = 'b@ifpb.edu.br'; delete s.handles.alunob;
    await env.seed(s);
    await U.ensureSelfIndexes(makeDb(env.as(ID.alunoB)), { uid: 'alunoB', handle: 'alunob', email: 'b@ifpb.edu.br' }, 'b@ifpb.edu.br');
    assert.equal((await env.raw('handles/alunob')).uid, 'alunoB');
    assert.equal(await env.raw('userPrivate/alunoB/email'), 'b@ifpb.edu.br');
    assert.equal((await env.raw('users/alunoB')).email, undefined);
  });
  it('deleteAccount (próprio): remove perfil, posts, handle, DMs, índices e grupos', async () => {
    await U.deleteAccount(makeDb(env.as(ID.alunoA)), 'alunoA');
    assert.equal(await env.raw('users/alunoA'), null);
    assert.equal(await env.raw('posts/p1'), null);
    assert.equal(await env.raw('handles/alunoa'), null);
    assert.equal(await env.raw('messages/alunoA_alunoB'), null);
    assert.equal(await env.raw('userChats/alunoA'), null);
    assert.equal(await env.raw('userChats/alunoB/alunoA'), null);
    assert.equal(await env.raw('groups/g1/members/alunoA'), null);
    assert.equal(await env.raw('userGroups/alunoA'), null);
    assert.equal((await env.raw('users/alunoB')).uid, 'alunoB', 'outros perfis intactos');
  });
  it('deleteAccount por ADMIN remove os dados de outro usuário', async () => {
    await U.deleteAccount(makeDb(env.as(ID.admin)), 'alunoA');
    assert.equal(await env.raw('users/alunoA'), null);
    assert.equal(await env.raw('posts/p1'), null);
    assert.equal(await env.raw('messages/alunoA_alunoB'), null);
    assert.equal(await env.raw('userPrivate/alunoA'), null);
    assert.equal(await env.raw('handles/alunoa'), null);
  });
  it('deleteAccount por NÃO-admin sobre outro usuário não remove nada relevante', async () => {
    await assert.rejects(U.deleteAccount(makeDb(env.as(ID.alunoB)), 'alunoA'));
    assert.ok(await env.raw('users/alunoA'));
  });
});
