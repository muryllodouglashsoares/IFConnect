// Adaptador mínimo da API "compat" do Firebase (ref/once/set/update/remove/transaction/orderByChild...)
// sobre o harness de regras. Permite exercitar os SERVIÇOS REAIS (src/services/*) contra as
// Security Rules reais — no Emulator (RULES_ENGINE=emulator) ou no simulador.
export function makeDb(ctx) {
  const snap = (key, val) => ({
    key, val: () => (val === undefined ? null : val), exists: () => val != null,
    forEach(cb) {
      if (val && typeof val === 'object') {
        for (const k of (this._order || Object.keys(val))) { if (cb(snap(k, val[k])) === true) return true; }
      }
      return false;
    },
  });
  const mkQuery = (path, q = {}) => ({
    orderByChild: (c) => mkQuery(path, { ...q, order: c }),
    equalTo: (v) => mkQuery(path, { ...q, eq: v }),
    limitToLast: (n) => mkQuery(path, { ...q, last: n }),
    async once() {
      let v = await ctx.get(path);
      if (v && typeof v === 'object' && (q.order || q.last)) {
        let entries = Object.entries(v);
        if (q.eq !== undefined) entries = entries.filter(([, x]) => x && x[q.order] === q.eq);
        if (q.order) entries.sort((a, b) => (a[1]?.[q.order] ?? 0) - (b[1]?.[q.order] ?? 0));
        if (q.last) entries = entries.slice(-q.last);
        const obj = Object.fromEntries(entries);
        const s = snap(path.split('/').pop(), obj); s._order = entries.map(([k]) => k);
        return s;
      }
      return snap(path.split('/').pop(), v);
    },
    on() {}, off() {},
  });
  const ref = (path = '') => {
    path = path.replace(/^\/|\/$/g, '');
    return {
      key: path.split('/').pop() || null,
      ...mkQuery(path),
      set: (v) => ctx.set(path, v),
      remove: () => ctx.remove(path),
      update: (m) => path ? ctx.update(Object.fromEntries(Object.entries(m).map(([k, v]) => [path + '/' + k, v]))) : ctx.update(m),
      once: async (_ev) => mkQuery(path).once(),
      async transaction(fn) { const cur = await ctx.get(path); await ctx.set(path, fn(cur)); return { committed: true }; },
      push: () => ({ key: Math.random().toString(36).slice(2) }),
    };
  };
  return { ref };
}
