# Changelog

## 1.0.0 — Endurecimento de segurança e autorização
### Segurança
- **Novo:** `database.rules.json` (negação por padrão) gerado por `scripts/build-rules.mjs`. O repositório não tinha regras.
- Cargos protegidos no banco: ninguém altera o próprio cargo para admin; professor exige código verificado **no servidor** (`roleProofs`/`roleCodes`).
- Removido: `rolesAuth` (hashes legíveis pelo cliente) e cadastro de admin por código.
- DMs, grupos, notificações, moderação, denúncias, perfis e config com regras por participante/dono/admin; validação estrutural (`.validate`) e limites.
- Anti‑XSS armazenado (regras + `escH` completo + `escJs` + `safeUrl`).
- E‑mail e bloqueios movidos para `userPrivate`; fim do login anônimo; login por @ via `handles/{@}`.
### Arquitetura
- `app.js` virou ES Module; novas pastas `config/`, `shared/`, `utils/`, `services/`.
### Qualidade
- Testes: regras (Emulator/simulador), serviços × regras, unit/smoke. CI. Lint (ESLint).
### Compatibilidade / migração
- `scripts/migrate.mjs` (aditivo, reversível) e migração preguiçosa no login. Ver README.
- **Mudança de comportamento:** o cadastro de professor com código errado cria conta de **aluno** (antes o formulário bloqueava).
  O cadastro como **administrador** foi removido do formulário.
- **Mudança de uso:** servir `src/` por HTTP (`npm run serve`); `file://` não funciona com ES Modules.
