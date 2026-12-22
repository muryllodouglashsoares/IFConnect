// DOM mínimo (Proxy "aceita-tudo") + Firebase falso, só para um SMOKE TEST: carregar o app.js real
// (ES Module) e verificar que inicializa sem exceções e expõe os handlers inline em `window`.
// NÃO substitui teste em navegador real (ver docs/TESTING.md → verificação manual).
export function installShim({ user = null } = {}) {
  const store = new Map();
  const make = (id) => {
    const base = { id, style: {}, dataset: {}, value: '', checked: false, innerHTML: '', textContent: '', children: [], files: [], scrollTop: 0, scrollHeight: 0 };
    const target = function () {};
    return new Proxy(target, {
      get(_, p) {
        if (p in base) return base[p];
        if (p === Symbol.toPrimitive) return () => '';
        if (p === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
        if (p === 'then') return undefined;
        return (...a) => (p === 'getContext' ? make('ctx') : p === 'querySelectorAll' ? [] : make('child'));
      },
      set(_, p, v) { base[p] = v; return true; },
      apply: () => make('ret'),
    });
  };
  const el = (id) => { if (!store.has(id)) store.set(id, make(id)); return store.get(id); };

  const head = { appendChild(s) { setTimeout(() => s.onload && s.onload(), 0); return s; } };
  const documentShim = {
    getElementById: (id) => el(id),
    querySelector: () => el('q'), querySelectorAll: () => [],
    createElement: () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} }),
    documentElement: { setAttribute() {}, getAttribute: () => 'light' },
    head, body: { appendChild() {}, classList: { add() {}, remove() {} } },
    addEventListener() {}, removeEventListener() {},
  };
  const mem = () => { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; };

  const snap = (v = null) => ({ val: () => v, exists: () => v != null, forEach() {}, child: () => snap(null), key: 'k' });
  const ref = () => {
    const r = {
      once: async () => snap(null), on() {}, off() {}, set: async () => {}, update: async () => {}, remove: async () => {},
      push: () => ({ key: 'pushed' }), transaction: async () => ({}), onDisconnect: () => ({ set() {}, remove() {} }),
    };
    ['orderByChild', 'equalTo', 'limitToLast', 'child'].forEach((m) => { r[m] = () => r; });
    return r;
  };
  const authObj = {
    currentUser: user, languageCode: '',
    onAuthStateChanged(cb) { setTimeout(() => cb(user), 0); return () => {}; },
    signOut: async () => {},
  };
  const firebaseShim = {
    initializeApp() {},
    database: Object.assign(() => ({ ref }), { ServerValue: { TIMESTAMP: { '.sv': 'timestamp' } } }),
    auth: Object.assign(() => authObj, { EmailAuthProvider: { credential: () => ({}) }, GoogleAuthProvider: class {} }),
  };

  Object.assign(globalThis, {
    window: globalThis, document: documentShim, firebase: firebaseShim,
    localStorage: mem(), sessionStorage: mem(), location: { reload() {}, hash: '', href: 'http://localhost/' },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (f) => setTimeout(f, 0), alert() {}, confirm: () => true, prompt: () => '',
    addEventListener() {}, removeEventListener() {},
  });
  try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', clipboard: {} }, configurable: true }); } catch (_) { /* node >= 21 já define */ }
  return { el, store };
}
