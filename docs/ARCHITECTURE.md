# Arquitetura — IFConnect

SPA em JavaScript puro (ES Modules nativos, **sem bundler/framework**) + Firebase Authentication + Firebase Realtime Database. Sem backend próprio.

## Organização
```
src/
├── index.html            telas e modais (script type="module")
├── style.css
├── app.js                ponto de entrada: UI/estado/render (ainda grande — ver "Dívida")
├── config/firebase.js    FIREBASE_CONFIG (público), App Check opcional
├── shared/limits.js      limites/constantes — FONTE ÚNICA p/ cliente e Security Rules
├── utils/
│   ├── html.js           escH, escJs, safeUrl (anti‑XSS)
│   ├── ids.js            newId, convKey, reportKey, normalizeHandle
│   ├── validation.js     validações de UX + cooldown (não é rate limit)
│   └── errors.js         PERMISSION_DENIED → mensagens amigáveis
└── services/             TODO acesso a dados que passa pelas regras (recebem `db`, testáveis)
    ├── user.service.js         cadastro, @handle, cargos, perfil, bloqueio, exclusão de conta
    ├── post.service.js         posts, comentários, reações, fila de moderação (aprovação atômica)
    ├── chat.service.js         DM (índice userChats), não lidas, grupos (índice userGroups)
    ├── notification.service.js notificações
    ├── moderation.service.js   denúncias (1/alvo), punições, aviso do moderador
    ├── badge.service.js        contadores (+1) e badges
    └── admin.service.js        faxina e exclusão em massa
scripts/
├── build-rules.mjs       gera database.rules.json (condições nomeadas)
├── window-exports.mjs    expõe funções de app.js em `window` para handlers inline (gerado/verificado)
├── migrate.mjs           migração de dados (Admin SDK; dry‑run, backup, restore)
└── check-syntax.mjs
database.rules.json       GERADO — não edite à mão
tests/{rules,services,unit}
docs/
```
**Responsabilidades:** `app.js` renderiza e coordena; `services/*` falam com o banco na ordem exigida pelas regras; **a autorização é das regras**, nunca dos serviços ou da UI.

## Por que ES Modules e `window-exports`
Handlers inline (`onclick="doLike(...)"`) só enxergam `window`. Como `app.js` agora é módulo, `scripts/window-exports.mjs` gera um bloco que expõe as funções de nível superior;
um teste (smoke com DOM simulado) garante que todo handler do HTML existe. **Consequência:** abrir `index.html` por `file://` não funciona mais (módulos exigem HTTP) — use `npm run serve`.

## Fluxos principais
- **Cadastro:** `createUser` → e‑mail de verificação → após verificar, `getIdToken(true)` → `registerProfile`: `[roleProofs]` → `handles/{h}` (claim atômico) → `users/{uid}` → `userPrivate/{uid}/email`.
  Pedido de "professor" com código errado cria **aluno** e avisa.
- **Login:** e‑mail ou @ (`handles/{h}` → e‑mail) → Auth → `getIdToken(true)` → lê `users/{uid}` → `startApp` (checa ban/timeout, carrega bloqueios, migração preguiçosa).
- **Feed:** `posts` (leitura para verificados); postar grava `posts/{id}` e `postCount+1`; se o filtro de palavras acusar, grava em `moderation/{id}` (autor = você).
- **Moderação:** admin lê `moderation`; aprovar = `update` atômico (`posts/{id}` com `approved:true` + remove da fila; regra só aceita se o item existe na fila com o mesmo autor); rejeitar = remove.
  Denúncias: `reports/{users|posts}/{denunciante}_{alvo}`; punição = `users/{uid}/status` (só admin).
- **Chat:** `sendDm` = 1 `update` multipath (mensagem + `userChats` dos dois lados). Não lidas: 1 listener por conversa do índice. Grupos: `groups/{gid}` + `userGroups/{uid}/{gid}` (criado depois de a membresia existir — ordem exigida pelas regras).
- **Notificações:** terceiros só *criam*, com tipo/remetente validados; o dono lê/marca/apaga.

## Estrutura de dados
Ver tabela em [SECURITY.md §4](./SECURITY.md). Mudanças em relação ao modelo antigo (todas aditivas e migráveis): `handles`, `userPrivate`, `userChats`, `userGroups`, `roleProofs`/`roleCodes`; removidos `rolesAuth` e a escrita de `commentCount` em posts.

## Limitações da arquitetura sem backend
Sem servidor confiável não é possível: rate limiting por usuário, contadores/badges à prova de fraude, Custom Claims, e‑mails/notificações push, exclusão da conta no Auth por admin,
nem listas de domínios impostas. Ver [SECURITY.md §8](./SECURITY.md). A decisão foi **não** introduzir backend: o ganho de segurança principal (cargos e acesso a dados) é obtido só com regras.

## Dívida técnica assumida
`app.js` ainda concentra ~4.800 linhas de UI/estado. A extração foi feita **onde havia risco/benefício direto** (acesso a dados, validação, escape, config). Próximos passos incrementais sugeridos:
extrair `modules/chat`, `modules/feed`, `modules/admin` (renderização) usando o padrão já adotado; trocar handlers inline por `addEventListener` (habilita CSP estrita).
