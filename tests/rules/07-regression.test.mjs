// ══════════════════════════════════════════════════════════════
// TESTES DE REGRESSÃO — um por vulnerabilidade da auditoria (docs/AUDIT.md).
//
// Cada caso demonstra:
//   1. COMPORTAMENTO VULNERÁVEL ANTERIOR: a operação indevida FUNCIONA contra a linha de base
//      "legada" (tests/rules/legacy.rules.json = `auth != null` em tudo, que é o que o código
//      do app antigo exige para funcionar: leitura de `users`/`messages`/`rolesAuth` inteiros,
//      cargo gravado pelo cliente etc.).
//      ⚠ O repositório original NÃO continha arquivo de regras; a linha de base é INFERIDA
//      do comportamento do código. Se suas regras reais eram ainda mais abertas, o resultado é o mesmo.
//   2. A OPERAÇÃO INDEVIDA que estava sendo tentada.
//   3. A REJEIÇÃO após a correção (regras endurecidas).
// ══════════════════════════════════════════════════════════════
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied, baseSeed, mkMsg, mkNotif, mkPost } from './harness.mjs';

// Sessão logada ("auth != null") de um aluno comum com o e-mail verificado.
const VULNS = [
  { id: 'V01', title: 'Aluno se promove a ADMIN gravando users/{uid}/role',
    attack: (e) => e.as(ID.alunoA).set('users/alunoA/role', 'admin') },
  { id: 'V02', title: 'Códigos de cargo (rolesAuth) legíveis/regraváveis pelo cliente → qualquer um vira professor/admin',
    attack: (e) => e.as(ID.alunoA).set('rolesAuth/a', 'hash-da-minha-senha') },
  { id: 'V03', title: 'Qualquer usuário baixa TODAS as conversas privadas (messages inteiro)',
    attack: (e) => e.as(ID.prof).get('messages') , read: true },
  { id: 'V04', title: 'Terceiro lê a conversa privada alunoA_alunoB',
    attack: (e) => e.as(ID.prof).get('messages/alunoA_alunoB'), read: true },
  { id: 'V05', title: 'Editar o texto de mensagem de outra pessoa',
    attack: (e) => e.as(ID.prof).set('messages/alunoA_alunoB/m1/text', 'adulterada') },
  { id: 'V06', title: 'Enviar mensagem FORJANDO o remetente',
    attack: (e) => e.as(ID.prof).set('messages/alunoA_alunoB/x1', mkMsg('alunoA', 'x1', 'eu sou o A')) },
  { id: 'V07', title: 'Editar o texto de publicação de terceiros',
    attack: (e) => e.as(ID.alunoB).set('posts/p1/text', 'sequestrado') },
  { id: 'V08', title: 'Excluir publicação de terceiros',
    attack: (e) => e.as(ID.alunoB).remove('posts/p1') },
  { id: 'V09', title: 'Publicar falsificando autoria e cargo (uid/authorRole de outro)',
    attack: (e) => e.as(ID.alunoB).set('posts/fake', mkPost(ID.admin, 'fake')) },
  { id: 'V10', title: 'Alterar o perfil de outro usuário',
    attack: (e) => e.as(ID.alunoB).set('users/alunoA/bio', 'perfil adulterado') },
  { id: 'V11', title: 'XSS armazenado: foto de perfil com payload HTML',
    attack: (e) => e.as(ID.alunoA).set('users/alunoA/photo', 'x" onerror="alert(document.cookie)') },
  { id: 'V12', title: 'Sessão anônima enumera perfis (e e-mails) de todos os usuários',
    attack: (e) => e.as(ID.anonSession).get('users'), read: true },
  { id: 'V13', title: 'Forjar notificação "do moderador" para outro usuário',
    attack: (e) => e.as(ID.alunoA).set('notifications/alunoB/f1', mkNotif('alunoA', 'f1', { type: 'admin', fromAdmin: true, text: '[Aviso do Moderador]: você foi banido' })) },
  { id: 'V14', title: 'Ler as notificações de outro usuário',
    attack: (e) => e.as(ID.alunoA).get('notifications/alunoB'), read: true },
  { id: 'V15', title: 'Auto-conceder badge sem requisito',
    attack: (e) => e.as(ID.alunoA).set('users/alunoA/badges/popular', true) },
  { id: 'V16', title: 'Inflar contador (postCount) diretamente',
    attack: (e) => e.as(ID.alunoA).set('users/alunoA/postCount', 100000) },
  { id: 'V17', title: 'Banido remove o PRÓPRIO status de ban',
    seed: (s) => { s.users.alunoA.status = { type: 'banned', reason: 'x' }; },
    attack: (e) => e.as(ID.alunoA).remove('users/alunoA/status') },
  { id: 'V18', title: 'Aluno decide na fila de moderação (aprova/remove item de outro)',
    attack: (e) => e.as(ID.alunoA).remove('moderation/mod1') },
  { id: 'V19', title: 'Ler a fila de moderação e as denúncias (aluno)',
    attack: (e) => e.as(ID.alunoA).get('moderation'), read: true },
  { id: 'V20', title: 'Enfileirar conteúdo em nome de OUTRO usuário (difamação via aprovação do admin)',
    attack: (e) => e.as(ID.alunoA).set('moderation/q1', { ...mkPost(ID.alunoB, 'q1'), status: 'pending', reportedAt: Date.now() }) },
  { id: 'V21', title: 'Inundar denúncias: mesma denúncia repetida com chaves aleatórias',
    attack: async (e) => {
      const r = (k) => ({ id: k, targetUid: 'alunoA', targetHandle: 'a', targetName: 'A', reportedBy: 'alunoB', reporterHandle: 'b', reason: 'spam', detail: '', ts: Date.now(), status: 'pending' });
      await e.as(ID.alunoB).set('reports/users/rand1', r('rand1'));
      await e.as(ID.alunoB).set('reports/users/rand2', r('rand2'));
    } },
  { id: 'V22', title: 'Aluno altera configurações globais (lista de palavras bloqueadas)',
    attack: (e) => e.as(ID.alunoA).set('config/blockedWords', ['nada']) },
  { id: 'V23', title: 'Sequestrar @handle de outro usuário',
    attack: (e) => e.as(ID.alunoB).set('handles/alunoa', { uid: 'alunoB', email: 'b@ifpb.edu.br' }) },
  { id: 'V24', title: 'Ler mensagens de um grupo do qual não participa',
    attack: (e) => e.as(ID.prof).get('groups/g1'), read: true },
  { id: 'V25', title: 'Auto-adicionar-se a grupo alheio',
    attack: (e) => e.as(ID.prof).set('groups/g1/members/prof1', true) },
  { id: 'V26', title: 'Forjar seguidores (inflar o grafo social de terceiros)',
    attack: (e) => e.as(ID.alunoB).set('users/prof1/followers/alunoA', true) },
  { id: 'V27', title: 'Curtir post inexistente cria "post-fantasma" no banco',
    attack: (e) => e.as(ID.alunoB).set('posts/fantasma/likes/alunoB', true) },
  { id: 'V28', title: 'Aluno apaga TODAS as mensagens do sistema',
    attack: (e) => e.as(ID.alunoA).update({ messages: null, groupMessages: null }) },
  { id: 'V29', title: 'Aluno publica aviso institucional (professor/admin apenas)',
    attack: (e) => e.as(ID.alunoA).set('notices/n1', { id: 'n1', uid: 'alunoA', author: 'Aluno A', handle: 'alunoa', authorRole: 'professor', campus: 'Patos', text: 'AVISO: aula cancelada', ts: Date.now() }) },
  { id: 'V30', title: 'Aluno cria/edita laboratório e horários (admin apenas)',
    attack: (e) => e.as(ID.alunoA).set('labs/Hack', { nome: 'Hack', by: 'alunoA', updatedAt: Date.now() }) },
];

describe(`Regressão de vulnerabilidades [${ENGINE}]`, () => {
  for (const v of VULNS) {
    describe(`${v.id} — ${v.title}`, () => {
      it('ANTES (linha de base legada): a operação indevida FUNCIONA', async () => {
        const seed = baseSeed(); v.seed?.(seed);
        const legacy = await createEnv('legacy', seed);
        try { await assertAllowed(Promise.resolve(v.attack(legacy)), `${v.id} contra regras legadas`); }
        finally { await legacy.cleanup(); }
      });
      it('DEPOIS (regras endurecidas): a mesma operação é REJEITADA', async () => {
        const seed = baseSeed(); v.seed?.(seed);
        const hard = await createEnv('hardened', seed);
        try { await assertDenied(Promise.resolve(v.attack(hard)), `${v.id} contra regras endurecidas`); }
        finally { await hard.cleanup(); }
      });
    });
  }
  it(`cobertura: ${VULNS.length} vulnerabilidades documentadas`, () => assert.ok(VULNS.length >= 30));
});
