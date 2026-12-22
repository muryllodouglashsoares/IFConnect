import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { escH, escJs, safeUrl } from '../../src/utils/html.js';
import { newId, convKey, reportKey, normalizeHandle } from '../../src/utils/ids.js';
import * as V from '../../src/utils/validation.js';
import { friendlyError, isPermissionDenied } from '../../src/utils/errors.js';
import { LIMITS, HANDLE_RE } from '../../src/shared/limits.js';
import { computeMigration } from '../../scripts/migrate.mjs';

const decodeEntities = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

describe('utils/html', () => {
  it('escH escapa os 5 caracteres perigosos', () => {
    assert.equal(escH(`<a href="x" onclick='y'>&`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;');
    assert.equal(escH(null), '');
  });
  it('escJs: valor com aspas/backslash NÃO escapa do literal JS dentro de onclick="..."', () => {
    const evil = [`x');alert(1);//`, `\\');alert(1)//`, `"><img src=x onerror=alert(1)>`, "O'Brien", 'a\nb'];
    for (const v of evil) {
      const attr = `fn(${escJs(v)})`;                 // como aparece no HTML
      assert.ok(!attr.includes('"') && !attr.includes('<'), 'sem aspas/< cruas no atributo');
      const js = decodeEntities(attr);                 // o que o navegador executa após decodificar
      let got; const fn = (x) => { got = x; };
      new Function('fn', js)(fn);
      assert.equal(got, v, 'o valor chega intacto, sem executar código extra');
    }
  });
  it('safeUrl só aceita https e data:image sem caracteres que quebram atributos', () => {
    assert.equal(safeUrl('https://res.cloudinary.com/a/b.jpg'), 'https://res.cloudinary.com/a/b.jpg');
    assert.equal(safeUrl('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
    for (const bad of ['javascript:alert(1)', 'http://x.com/a.png', 'https://x.com/a" onerror="x', "https://x.com/a'b", 'https://x.com/<b>', 'https://x.com/a b', '']) {
      assert.equal(safeUrl(bad), '', bad);
    }
  });
});

describe('utils/ids', () => {
  it('newId segue o padrão aceito pelas regras', () => { for (let i = 0; i < 50; i++) assert.match(newId(), /^[A-Za-z0-9_-]{1,64}$/); });
  it('convKey é simétrica; reportKey determinística; normalizeHandle', () => {
    assert.equal(convKey('b', 'a'), convKey('a', 'b'));
    assert.equal(reportKey('u1', 'p9'), 'u1_p9');
    assert.equal(normalizeHandle(' @Ana-Maria! '), 'anamaria');
    assert.ok(HANDLE_RE.test(normalizeHandle('Ótimo_Nome1')) || normalizeHandle('Ótimo_Nome1').length < 3);
  });
});

describe('utils/validation', () => {
  it('limites e vazio', () => {
    assert.throws(() => V.validatePostText('   '), V.ValidationError);
    assert.equal(V.validatePostText('   ', true), '');
    assert.throws(() => V.validatePostText('x'.repeat(LIMITS.postText + 1)), /excede/);
    assert.equal(V.validateComment(' ok ').length, 2);
    assert.throws(() => V.validateMessage(''), V.ValidationError);
    assert.throws(() => V.validateHandle('A!'), V.ValidationError);
    assert.equal(V.validateHandle('ana_1'), 'ana_1');
  });
  it('cooldown de UX bloqueia chamadas muito próximas', async () => {
    const c = V.createCooldown(50);
    assert.equal(c(), true); assert.equal(c(), false);
    await new Promise((r) => setTimeout(r, 60)); assert.equal(c(), true);
  });
});

describe('utils/errors', () => {
  it('traduz erros do Firebase', () => {
    const denied = Object.assign(new Error('PERMISSION_DENIED: x'), { code: 'PERMISSION_DENIED' });
    assert.equal(isPermissionDenied(denied), true);
    assert.match(friendlyError(denied), /permissão negada/i);
    assert.match(friendlyError({ code: 'auth/too-many-requests' }), /Muitas tentativas/);
    assert.equal(friendlyError(new V.ValidationError('texto inválido')), 'texto inválido');
  });
});

describe('scripts/migrate.mjs — computeMigration (função pura)', () => {
  const db = {
    users: {
      u1: { uid: 'u1', handle: 'Ana', email: 'ana@x.com', created: 1, blocked: { u2: true } },
      u2: { uid: 'u2', handle: 'bia', created: 2 },
      u3: { uid: 'u3', handle: 'ana', created: 3, email: 'ana2@x.com' },     // conflito de @
    },
    messages: { u1_u2: { m1: { ts: 5 }, m2: { ts: 9 } }, 'x_y_z': { a: { ts: 1 } } },
    groups: { g1: { members: { u1: true, u2: true } } },
    rolesAuth: { p: 'hash', a: 'hash' },
  };
  const { updates, cleanup, report } = computeMigration(db, { u2: 'bia@x.com' });
  it('cria handles (minúsculos), e-mail privado, bloqueios, userChats e userGroups', () => {
    assert.deepEqual(updates['handles/ana'], { uid: 'u1', email: 'ana@x.com' });
    assert.deepEqual(updates['handles/bia'], { uid: 'u2', email: 'bia@x.com' });
    assert.equal(updates['userPrivate/u2/email'], 'bia@x.com');
    assert.equal(updates['userPrivate/u1/blocked/u2'], true);
    assert.equal(updates['userChats/u1/u2'], 9);
    assert.equal(updates['userChats/u2/u1'], 9);
    assert.equal(updates['userGroups/u1/g1'], true);
  });
  it('relata conflitos e chaves de conversa inválidas, sem sobrescrever', () => {
    assert.deepEqual(report.handleConflicts, [{ handle: 'ana', keptBy: 'u1', skippedUid: 'u3' }]);
    assert.deepEqual(report.skippedConvKeys, ['x_y_z']);
  });
  it('cleanup só remove legado sensível (e-mail público, blocked, rolesAuth)', () => {
    assert.equal(cleanup['users/u1/email'], null); assert.equal(cleanup['users/u1/blocked'], null);
    assert.equal(cleanup['rolesAuth'], null);
    assert.ok(Object.keys(cleanup).every((k) => /^(users\/\w+\/(email|blocked)|rolesAuth)$/.test(k)));
  });
  it('é idempotente: rodar de novo sobre o resultado não gera novas gravações de handles/e-mail', () => {
    const applied = JSON.parse(JSON.stringify(db));
    applied.handles = { ana: { uid: 'u1', email: 'ana@x.com' }, bia: { uid: 'u2', email: 'bia@x.com' } };
    applied.userPrivate = { u1: { email: 'ana@x.com' }, u2: { email: 'bia@x.com' }, u3: { email: 'ana2@x.com' } };
    const again = computeMigration(applied, { u2: 'bia@x.com' }).updates;
    assert.ok(!Object.keys(again).some((k) => k.startsWith('handles/') || /^userPrivate\/\w+\/email$/.test(k)));
  });
});

describe('Artefatos gerados em sincronia', () => {
  it('database.rules.json corresponde a scripts/build-rules.mjs', () => {
    const r = spawnSync(process.execPath, ['scripts/build-rules.mjs', '--check'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });
  it('bloco window-exports de app.js está atualizado', () => {
    const r = spawnSync(process.execPath, ['scripts/window-exports.mjs', '--check'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });
});
