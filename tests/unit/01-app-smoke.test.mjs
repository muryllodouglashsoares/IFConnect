import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installShim } from './dom-shim.mjs';
import { handlerCalls, topLevelFunctions } from '../../scripts/window-exports.mjs';

describe('app.js (ES Module) — smoke test com DOM simulado', () => {
  it('carrega sem exceções, expõe handlers inline em window e mostra a tela de login (sem sessão)', async () => {
    const { el } = installShim({ user: null });
    const errors = [];
    process.on('unhandledRejection', (e) => errors.push(e));
    await import('../../src/app.js?smoke=1');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(errors.map(String), [], 'sem rejeições não tratadas na inicialização');

    const html = readFileSync(new URL('../../src/index.html', import.meta.url), 'utf8');
    const app = readFileSync(new URL('../../src/app.js', import.meta.url), 'utf8');
    const missing = [...handlerCalls(html, app)].filter((n) => typeof globalThis[n] !== 'function');
    assert.deepEqual(missing, [], 'todo handler inline (onclick=...) precisa existir em window');
    assert.ok(topLevelFunctions(app).length > 250);
    assert.equal(el('auth').style.display, 'block', 'sem sessão → tela de login visível');
    assert.equal(el('splash').style.display, 'none', 'splash escondido');
  });
});
