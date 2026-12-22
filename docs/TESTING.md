# Testes — IFConnect

## O que existe
| Camada | Pasta | O que prova | Motor |
|---|---|---|---|
| **Security Rules** | `tests/rules/` | Matriz de permissões: positivos, negativos, escalada de privilégio, validação, abuso, **regressão por vulnerabilidade (V01–V30)** | Emulator (oficial) **ou** simulador |
| **Serviços × Regras** | `tests/services/` | Os serviços reais (`src/services`) funcionam sob as regras reais (cadastro, cargos, feed, moderação, chat, grupos, denúncias, notificações, exclusão de conta) | Emulator ou simulador |
| **Unitários / smoke** | `tests/unit/` | `escH/escJs/safeUrl`, validação, ids, migração (função pura), regras e exports em sincronia, **carga do `app.js` real** com DOM simulado | Node |

Uma única suíte de regras roda em **dois motores** (`tests/rules/harness.mjs`):
- `RULES_ENGINE=emulator` — Firebase Emulator Suite + `@firebase/rules-unit-testing`. **É o motor que vale como evidência.**
- `RULES_ENGINE=simulator` — `targaryen`, simulador offline em Node (outra implementação das regras). Útil sem Java; **não substitui** o Emulator.
  Exemplo real da diferença: o simulador aceitava um regex com `\s`, mas o Emulator oficial o rejeitou (`Illegal regular expression, 'whitespacechar' not found`) — corrigido; por isso o CI roda no Emulator e as URLs agora são validadas com `beginsWith/contains`, sem regex.

## Pré‑requisitos
Node ≥ 20 e `npm ci`. Para o Emulator: **Java ≥ 21** (firebase-tools 14). O emulador baixa seu `.jar` na primeira execução (precisa de internet).

## Comandos
```bash
npm ci
npm test                      # sem Java: lint, sintaxe, artefatos gerados, unit/smoke, regras+serviços no SIMULADOR
npm run test:all:emulator     # motor OFICIAL: sobe o Realtime Database Emulator e roda regras + serviços
npm run test:rules:emulator   # só regras no Emulator
npm run test:services:emulator
npm run rules:build           # regenera database.rules.json (depois de editar limites/regras)
npm run rules:check           # falha se database.rules.json estiver desatualizado
```
`firebase emulators:exec` sobe e derruba o emulador sozinho (projeto fictício `demo-ifconnect`; **nunca** toca produção).
Para depurar manualmente: `npx firebase emulators:start --only database --project demo-ifconnect` e, em outro terminal,
`FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000 RULES_ENGINE=emulator node --test tests/rules/*.test.mjs`.

## Perfis de teste
`anon` (sem login), `anonSession` (sessão anônima do Auth, sem e‑mail), `unverified`, `alunoA`, `alunoB`, `prof`, `admin`, `adminOff` (ex‑admin rebaixado) — ver `tests/rules/harness.mjs` (`baseSeed` define o estado inicial).

> **Windows:** os scripts `npm run ...` funcionam em cmd/PowerShell. Os comandos soltos com `VAR=valor node ...` desta página são para Linux/macOS;
> no PowerShell use `$env:VAR="valor"; node ...` (no cmd, `set VAR=valor && node ...`). O motor é escolhido sozinho: dentro de `firebase emulators:exec` usa o Emulator; fora, o simulador.
> Se `rules:check`/`exports:check` acusarem "desatualizado" logo após clonar, é fim de linha (CRLF) — já tratado; `.gitattributes` fixa LF.

## Cenários cobertos (resumo)
- `01-roles`: aluno→admin/professor negados (inclusive código errado, código de professor ≠ admin, recriar perfil como admin, apagar o campo `role`); admin promove; professor com código; admin desativado perde o poder; códigos ilegíveis.
- `02-profile-social`: campos permitidos × proibidos, XSS em `photo`, @ único/atômico, `userPrivate`, seguidores falsos, punições.
- `03-posts-feed`: autoria/cargo forjados, limites, id malicioso, imagens, edição/exclusão por dono/admin, ban/timeout, comentários, curtidas/upvotes/favoritos (duplicar, forjar, post‑fantasma).
- `04-chat`: DM (participantes, forja, edição, exclusão, `read`, bloqueio, banido, faxina, exclusão de conta), grupos (membro/gerência/leitura).
- `05-moderation-notifications`: fila (autor, aprovação atômica), denúncias (duplicata, alheia, post inexistente), notificações (forjar admin/remetente, ler alheias, bloqueio), badges/contadores, `config`.
- `06-content-labs`: avisos, resumos, labs/horários/fila, **negação por padrão**, sessão anônima.
- `07-regression`: 30 vulnerabilidades — **ANTES** (linha de base permissiva: o ataque funciona) × **DEPOIS** (regras endurecidas: rejeitado).

## Como reproduzir uma falha / verificar o "antes"
```bash
RULES_ENGINE=simulator node --test tests/rules/07-regression.test.mjs
# "teste de mutação": roda a suíte contra regras permissivas; deve FALHAR em massa (prova que os testes discriminam)
RULES_UNDER_TEST=legacy RULES_ENGINE=simulator node --test tests/rules/0[1-6]*.test.mjs
```
Para um caso isolado edite `VULNS` em `07-regression.test.mjs` ou rode um arquivo específico com `node --test <arquivo>`.
A linha de base `tests/rules/legacy.rules.json` é **inferida** do comportamento do app (o repositório não trazia regras).

## Verificação manual recomendada (não automatizada)
Cadastro com e‑mail real + verificação; login por @; login Google; promover/rebaixar cargo no painel; postar com palavra bloqueada → fila → aprovar/rejeitar;
DM entre dois navegadores (não lidas); grupo (criar/adicionar/sair); denunciar/banir/desbanir; exclusão de conta; modo escuro; mobile.
O smoke test garante que o `app.js` carrega e que todo `onclick` do HTML existe, mas **não** substitui navegar o app.

## Integração contínua
`.github/workflows/test.yml` executa lint, artefatos, unit/smoke e regras+serviços **no Emulator** a cada push.
