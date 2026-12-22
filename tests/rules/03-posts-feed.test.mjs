// Feed: publicações, comentários, curtidas, upvotes, favoritos.
import { describe, it, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, ENGINE, ID, assertAllowed, assertDenied, mkPost, baseSeed } from './harness.mjs';

describe(`Feed [${ENGINE}]`, () => {
  let env;
  beforeEach(async () => { env = await createEnv('hardened'); });
  after(async () => { if (env) await env.cleanup(); });
  const comment = (u, id, extra = {}) => ({
    id, uid: u.uid, author: { alunoA: 'Aluno A', alunoB: 'Aluno B', prof1: 'Professor', admin1: 'Admin' }[u.uid],
    handle: { alunoA: 'alunoa', alunoB: 'alunob', prof1: 'prof', admin1: 'admin' }[u.uid],
    authorRole: { alunoA: 'aluno', alunoB: 'aluno', prof1: 'professor', admin1: 'admin' }[u.uid],
    authorPhoto: '', text: 'ótimo post', ts: Date.now(), ...extra,
  });

  describe('Publicações', () => {
    it('aluno, professor e admin criam publicação própria', async () => {
      await assertAllowed(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1')));
      await assertAllowed(env.as(ID.prof).set('posts/n2', mkPost(ID.prof, 'n2')));
      await assertAllowed(env.as(ID.admin).set('posts/n3', mkPost(ID.admin, 'n3')));
    });
    it('anônimo e e-mail não verificado NÃO publicam', async () => {
      await assertDenied(env.as(ID.anon).set('posts/n1', mkPost(ID.alunoA, 'n1')));
      await assertDenied(env.as(ID.unverified).set('posts/n1', mkPost(ID.alunoA, 'n1')));
    });
    it('NÃO é possível falsificar a autoria (uid de outro)', async () => {
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoB, 'n1')));
    });
    it('NÃO é possível falsificar nome, @ ou cargo exibidos', async () => {
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { authorRole: 'admin' })));
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { author: 'Diretor Geral' })));
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { handle: 'admin' })));
    });
    it('validação: vazio, grande demais, campos extras, id inconsistente, chave maliciosa', async () => {
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { text: '' })));
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { text: 'x'.repeat(2001) })));
      await assertAllowed(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { text: 'x'.repeat(2000) })));
      await assertDenied(env.as(ID.alunoA).set('posts/n2', mkPost(ID.alunoA, 'n2', { likes: { alunoB: true, prof1: true } })));
      await assertDenied(env.as(ID.alunoA).set('posts/n2', mkPost(ID.alunoA, 'n2', { pinned: true })));
      await assertDenied(env.as(ID.alunoA).set('posts/n3', mkPost(ID.alunoA, 'outro-id')));
      const evil = "x');alert(1);//";
      await assertDenied(env.as(ID.alunoA).set(`posts/${evil}`, mkPost(ID.alunoA, evil)));
    });
    it('post só com imagem é válido; URLs de imagem são restritas', async () => {
      await assertAllowed(env.as(ID.alunoA).set('posts/i1', mkPost(ID.alunoA, 'i1', {
        text: '', images: ['https://res.cloudinary.com/a.jpg'], image: 'https://res.cloudinary.com/a.jpg' })));
      await assertDenied(env.as(ID.alunoA).set('posts/i2', mkPost(ID.alunoA, 'i2', {
        images: ['javascript:alert(1)'] })));
      await assertDenied(env.as(ID.alunoA).set('posts/i3', mkPost(ID.alunoA, 'i3', {
        images: ['a','b','c','d','e'].map((_, i) => `https://x.com/${i}.jpg`) })));
    });
    it('timestamp forjado (muito antigo/futuro) é rejeitado', async () => {
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { ts: 1000 })));
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1', { ts: Date.now() + 10 * 864e5 })));
    });
    it('autor edita o PRÓPRIO texto; terceiros (incl. professor/admin) NÃO', async () => {
      await assertAllowed(env.as(ID.alunoA).update({ 'posts/p1/text': 'editado', 'posts/p1/edited': true }));
      await assertDenied(env.as(ID.alunoB).set('posts/p1/text', 'sequestrado'));
      await assertDenied(env.as(ID.prof).set('posts/p1/text', 'sequestrado'));
      await assertDenied(env.as(ID.admin).set('posts/p1/text', 'sequestrado'));
      await assertDenied(env.as(ID.alunoA).set('posts/p1/text', ''));
    });
    it('NÃO é possível trocar a autoria/uid de uma publicação existente', async () => {
      await assertDenied(env.as(ID.alunoA).set('posts/p1/uid', 'alunoB'));
      await assertDenied(env.as(ID.alunoB).set('posts/p1/uid', 'alunoB'));
      await assertDenied(env.as(ID.alunoA).set('posts/p1/authorRole', 'admin'));
    });
    it('NÃO é possível sobrescrever (set) a publicação inteira de terceiros', async () => {
      await assertDenied(env.as(ID.alunoB).set('posts/p1', mkPost(ID.alunoB, 'p1')));
      await assertDenied(env.as(ID.alunoA).set('posts/p1', mkPost(ID.alunoA, 'p1', { text: 'overwrite' })));
    });
    it('exclusão: autor e admin SIM; aluno e professor de terceiros NÃO', async () => {
      await assertDenied(env.as(ID.alunoB).remove('posts/p1'));
      await assertDenied(env.as(ID.prof).remove('posts/p1'));
      await assertAllowed(env.as(ID.admin).remove('posts/p1'));
      await env.seed(baseSeed());
      await assertAllowed(env.as(ID.alunoA).remove('posts/p1'));
    });
    it('usuário banido / em timeout NÃO publica', async () => {
      const s = baseSeed(); s.users.alunoA.status = { type: 'banned' };
      s.users.alunoB.status = { type: 'timeout', until: Date.now() + 99999, hours: 1 };
      await env.seed(s);
      await assertDenied(env.as(ID.alunoA).set('posts/n1', mkPost(ID.alunoA, 'n1')));
      await assertDenied(env.as(ID.alunoB).set('posts/n2', mkPost(ID.alunoB, 'n2')));
    });
    it('timeout EXPIRADO volta a permitir publicar', async () => {
      const s = baseSeed(); s.users.alunoB.status = { type: 'timeout', until: Date.now() - 1000, hours: 1 };
      await env.seed(s);
      await assertAllowed(env.as(ID.alunoB).set('posts/n2', mkPost(ID.alunoB, 'n2')));
    });
  });

  describe('Comentários', () => {
    it('usuário comenta; edita e apaga o PRÓPRIO comentário', async () => {
      await assertAllowed(env.as(ID.alunoB).set('posts/p1/comments/c1', comment(ID.alunoB, 'c1')));
      await assertAllowed(env.as(ID.alunoB).update({ 'posts/p1/comments/c1/text': 'editado', 'posts/p1/comments/c1/edited': true }));
      await assertAllowed(env.as(ID.alunoB).remove('posts/p1/comments/c1'));
    });
    it('NÃO é possível comentar como outra pessoa / com cargo falso / texto gigante / vazio', async () => {
      await assertDenied(env.as(ID.alunoB).set('posts/p1/comments/c1', comment(ID.alunoA, 'c1')));
      await assertDenied(env.as(ID.alunoB).set('posts/p1/comments/c1', comment(ID.alunoB, 'c1', { authorRole: 'admin' })));
      await assertDenied(env.as(ID.alunoB).set('posts/p1/comments/c1', comment(ID.alunoB, 'c1', { text: 'x'.repeat(501) })));
      await assertDenied(env.as(ID.alunoB).set('posts/p1/comments/c1', comment(ID.alunoB, 'c1', { text: '' })));
    });
    it('NÃO é possível comentar em post inexistente (post-fantasma)', async () => {
      await assertDenied(env.as(ID.alunoB).set('posts/naoexiste/comments/c1', comment(ID.alunoB, 'c1')));
    });
    it('NÃO é possível editar/apagar comentário de terceiros; admin APAGA (moderação) mas não edita', async () => {
      await env.as(ID.alunoB).set('posts/p1/comments/c1', comment(ID.alunoB, 'c1'));
      await assertDenied(env.as(ID.alunoA).set('posts/p1/comments/c1/text', 'adulterado'));
      await assertDenied(env.as(ID.alunoA).remove('posts/p1/comments/c1'));
      await assertDenied(env.as(ID.prof).remove('posts/p1/comments/c1'));
      await assertDenied(env.as(ID.admin).set('posts/p1/comments/c1/text', 'adulterado'));
      await assertAllowed(env.as(ID.admin).remove('posts/p1/comments/c1'));
    });
    it('contadores diretos no post (commentCount) não são mais graváveis', async () => {
      await assertDenied(env.as(ID.alunoB).set('posts/p1/commentCount', 9999));
    });
  });

  describe('Curtidas, upvotes e favoritos', () => {
    for (const node of ['likes', 'upvotes', 'bookmarks']) {
      it(`${node}: usuário curte/descurte com o PRÓPRIO uid`, async () => {
        await assertAllowed(env.as(ID.alunoB).set(`posts/p1/${node}/alunoB`, true));
        await assertAllowed(env.as(ID.alunoB).remove(`posts/p1/${node}/alunoB`));
      });
      it(`${node}: NÃO é possível votar em nome de outro nem duplicar via valor`, async () => {
        await assertDenied(env.as(ID.alunoB).set(`posts/p1/${node}/prof1`, true));
        await assertDenied(env.as(ID.alunoB).set(`posts/p1/${node}/alunoB`, 5));
        await assertDenied(env.as(ID.alunoB).set(`posts/p1/${node}`, { alunoB: true, prof1: true, admin1: true }));
      });
      it(`${node}: NÃO é possível remover o voto de outra pessoa`, async () => {
        await env.as(ID.prof).set(`posts/p1/${node}/prof1`, true);
        await assertDenied(env.as(ID.alunoB).remove(`posts/p1/${node}/prof1`));
      });
      it(`${node}: NÃO cria post-fantasma em id inexistente`, async () => {
        await assertDenied(env.as(ID.alunoB).set(`posts/fantasma/${node}/alunoB`, true));
      });
    }
    it('anônimo não curte', async () => {
      await assertDenied(env.as(ID.anon).set('posts/p1/likes/anonSess', true));
      await assertDenied(env.as(ID.anonSession).set('posts/p1/likes/anonSess', true));
    });
  });
});
