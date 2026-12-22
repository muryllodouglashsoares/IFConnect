# Segurança — IFConnect

> Leia primeiro: **o que está garantido** é só o que as Security Rules impõem no servidor do Firebase e o que os testes abaixo
> comprovam. Esconder um botão **não** é autorização.
> Status da verificação: ver [TESTING.md](./TESTING.md) (o que rodou no Emulator e o que rodou apenas no simulador).

## 1. Modelo de autenticação
- Firebase Authentication: e‑mail/senha (com verificação de e‑mail) e Google.
- **Todas** as regras exigem `auth.token.email_verified === true` — claim do **token**, não um campo do banco. Por isso o app força
  `getIdToken(true)` depois de verificar o e‑mail.
- O app **não usa mais** login anônimo (desative o provedor *Anonymous* no Console).
- Sem sessão, só são legíveis: `config/*` (campi, cursos, palavras bloqueadas — necessário no cadastro) e `handles/{@}` (leitura pontual, para login por @).

## 2. Matriz de permissões (política implementada e testada)

| Operação | Anônimo | Aluno | Professor | Administrador |
|---|---|---|---|---|
| Ler perfis, posts, comentários, avisos, resumos, labs | ❌ | ✅ | ✅ | ✅ |
| Criar publicação / comentário / resumo (próprios; não banido) | ❌ | ✅ | ✅ | ✅ |
| Editar **própria** publicação/comentário | ❌ | ✅ | ✅ | ✅ |
| Editar publicação/comentário de terceiros | ❌ | ❌ | ❌ | ❌ |
| Excluir publicação/comentário/resumo de terceiros | ❌ | ❌ | ❌ | ✅ |
| Publicar aviso institucional | ❌ | ❌ | ✅ | ✅ |
| Excluir aviso | ❌ | ❌ | ❌ | ✅ |
| Curtir / upvote / favoritar (só com o próprio uid) | ❌ | ✅ | ✅ | ✅ |
| Seguir (grava só a própria aresta) | ❌ | ✅ | ✅ | ✅ |
| Enviar / ler DM | ❌ | só participante | só participante | só participante (admin **não** lê DMs alheias) |
| Marcar mensagem como lida | ❌ | só destinatário | só destinatário | só destinatário |
| Chat em grupo | ❌ | só membro | só membro | só membro |
| Adicionar/remover membros de grupo | ❌ | só criador | só criador | ✅ |
| Denunciar (1× por alvo) | ❌ | ✅ | ✅ | ✅ |
| Ler/decidir fila de moderação e denúncias | ❌ | ❌ | ❌ | ✅ |
| Banir / aplicar timeout / remover punição | ❌ | ❌ | ❌ | ✅ |
| Alterar o **próprio** cargo | ❌ | →professor só com código; →aluno livre; **nunca** →admin | →aluno livre | idem |
| Alterar cargo de **outro** | ❌ | ❌ | ❌ | ✅ |
| Alterar `config`, labs, horários | ❌ | ❌ | ❌ | ✅ |
| Apagar todas as mensagens (faxina) | ❌ | ❌ | ❌ | ✅ (só apaga) |
| Excluir a própria conta | ❌ | ✅ | ✅ | ✅ |
| Excluir dados de outro usuário | ❌ | ❌ | ❌ | ✅ |

*Professor não modifica conteúdo de terceiros nem modera* — o código original já era assim (moderação era só do admin); a política foi mantida.

## 3. Proteção dos cargos (o ponto central)
- O cargo continua em `users/{uid}/role` (sem migração de dados). As regras o tornam **imutável pelo cliente**:
  - **Criação do perfil:** `aluno` livre; `professor` somente com prova válida; `admin` **nunca** (a regra consulta o cargo **atual** do autor da requisição, lido do banco, não do cliente).
  - **Alteração pelo dono:** →`aluno` livre; →`professor` com prova; →`admin` negado.
  - **Alteração por admin:** qualquer cargo, avaliado pelo cargo gravado do **solicitante**.
- **Código de professor:** o cliente grava o que o usuário digitou em `roleProofs/{uid}` (somente escrita; leitura `false`). A regra compara
  com `roleCodes/professor`, que **só existe no Console/Admin SDK** — o cliente nunca vê o segredo (antes, o hash ficava legível).
  A prova é apagada logo após o uso.
- **Administrador inicial:** definido manualmente no Console (`users/{uid}/role = "admin"`). Administradores existentes continuam valendo (sem migração).
  O cadastro com "código de admin" foi **removido** — era um segredo compartilhado, sem limite de tentativas.
- **Custom Claims:** *não* foram adotadas porque exigem Admin SDK em ambiente confiável (Cloud Functions/backend), o que a stack atual não tem.
  O cargo no banco + regras entrega a mesma garantia de autorização aqui. Se um backend for adotado no futuro, migrar o cargo para Custom Claims é o próximo passo natural.
- **Admin desativado:** rebaixar o cargo (ou remover `users/{uid}`) revoga **imediatamente** todos os poderes, pois cada regra relê o cargo.

## 4. Estrutura de dados e visibilidade

| Caminho | Leitura | Escrita |
|---|---|---|
| `config` | público | admin |
| `handles/{@}` | público, **só pontual** (sem listar) | criar se livre, com o próprio uid/e‑mail do token; apagar: dono/admin |
| `roleProofs/{uid}`, `roleCodes` | ninguém | dono (prova) / só Console (códigos) |
| `users/{uid}` (perfil público) | verificados | campo a campo, só o dono (+admin: `role`, `status`) |
| `userPrivate/{uid}` (`email`, `blocked`) | dono e admin | dono |
| `posts`, `notices`, `resumos` | verificados | ver matriz |
| `messages/{uidA_uidB}` | só participantes | só criar (participante); `read` só destinatário |
| `userChats/{uid}`, `userGroups/{uid}` | dono (+admin: metadados) | dono/par; membros |
| `groups/{gid}`, `groupMessages/{gid}` | só membros | ver matriz |
| `notifications/{uid}` | só o dono | terceiros **criam** com forma validada; dono marca lida/apaga |
| `moderation`, `reports/*` | só admin | autor cria o **próprio** item / denunciante cria 1 por alvo; admin decide |
| `labs`, `schedules` | verificados | admin |
| `lab_usos`, `lab_sessoes`, `lab_fila` | verificados | próprio uid; admin remove; fila: dono/admin/ou qualquer um com lab livre |

Toda raiz não listada é **negada** (inclusive para admin). Lembrete: `.read/.write` **cascateiam**; por isso as escritas ficam nos nós mais específicos
(ex.: não há `.write` amplo em `users/{uid}`, que cascatearia para `role`). `.validate` roda também nos ancestrais quando um filho muda, então só contém invariantes; checagens de criação ficam no `.write`.

## 5. Validação de entrada e anti‑XSS
- Limites compartilhados (`src/shared/limits.js`) usados pelo cliente **e** pelo gerador das regras: post 2000, comentário 500, mensagem 2000, aviso 2000, resumo 5000, bio 300, nome 60, motivo de denúncia 100…
- `$other: false` em cada nó: campos inesperados são rejeitados. Timestamps do cliente precisam estar a ±1 h da hora do servidor. `id` interno = chave do nó. Autoria denormalizada conferida com o perfil.
- Chaves de nó `^[A-Za-z0-9_-]{1,64}$` e URLs `https:`/`data:image` sem `" ' < > espaço` — fecha o vetor de XSS armazenado via atributos/handlers.
- Cliente: `escH` (inclui `'`), `escJs` para valores dentro de `onclick="..."`, `safeUrl` em `src`.
- `email_verified` é exigido pelas regras. **A lista de domínios permitidos (`config/allowedDomains`) continua sendo controle de UX no cadastro**: as regras não conseguem iterar listas.

## 6. Proteção contra abuso — o que é real e o que não é
| Medida | Natureza |
|---|---|
| Limites de tamanho, campos extras, ts plausível, 1 curtida/upvote/seguidor por uid, 1 denúncia por par, contador +1, mensagem imutável, bloqueio impede DMs/notificações | **Imposto pelo banco** (testado) |
| Banido/em timeout não publica, comenta nem envia mensagens | **Imposto pelo banco** (testado) |
| Cooldown de ~0,4–1,5 s no envio de posts/mensagens | **Apenas UX** (anti duplo‑clique). **Não** é rate limiting |
| Rate limiting de verdade (N posts/min), anti‑spam, anti‑bot | **Não garantido** pela arquitetura atual. Exige **App Check** (já suportado: preencha `APP_CHECK_SITE_KEY`) e, para limites por usuário, Cloud Functions/backend |
| Filtro de palavras (moderação automática) | Cliente (UX). Um usuário malicioso pode escrever direto no banco e **pular** o filtro; a flag `approved` é exclusiva do admin, mas o filtro não é imposto no servidor |

## 7. Dados já existentes e migração
O cargo e os posts/perfis existentes **continuam válidos** (regras só validam novas escritas). Dados do modelo antigo (`users/*/email`, `users/*/blocked`, conversas sem índice, `rolesAuth`)
são tratados por `scripts/migrate.mjs` (dry‑run → apply → cleanup, com backup/restore). Ver README §Configuração e `docs/TESTING.md`.
Há também migração preguiçosa no login (`ensureSelfIndexes`: @ e e‑mail privado).

## 8. Limitações conhecidas (honestas)
1. **Rate limiting real e anti‑spam: não garantidos** (seção 6).
2. **Contadores e badges** (`postCount`, `msgCount`, `commentCount`) só garantem "+1 por escrita"; repetindo gravações um usuário pode inflá‑los e destravar badges (puramente cosmético). `totalLikesRcv` nunca era gravado → o badge "Popular" segue inalcançável (como antes). `early_bird` usa `memberNumber`, que é um timestamp (bug anterior, mantido).
3. **Login por @usuário** exige que `handles/{@}` contenha o e‑mail e seja legível sem login ⇒ quem **souber** o @ de alguém consegue obter o e‑mail dele (não há listagem). Alternativas: desativar login por @ ou usar uma Cloud Function.
4. **Código de professor** sem limitação de tentativas: use um código longo e aleatório (≥ 16 caracteres) e ative App Check.
5. `users/{uid}/status` (motivo de ban), `savedPosts` e `settings` continuam legíveis por qualquer usuário verificado (mesmo nó do perfil público). O e‑mail e os bloqueios **foram** movidos para `userPrivate`.
6. Texto de notificações entre usuários é livre (o **tipo** e o remetente são validados): alguém pode escrever um texto enganoso, mas não passar por moderador.
7. Admin lê **metadados** (`userChats/{uid}`: com quem e quando) para limpar contas; nunca o conteúdo das DMs.
8. Excluir usuário pelo painel apaga os **dados**; a conta no Firebase Authentication só pode ser removida pelo Console/Admin SDK.
9. Sem App Check, qualquer um com a configuração pública pode chamar o banco fora do site (sempre sujeito às regras).
10. Não há CSP restritiva: o app usa handlers inline (`onclick`). Migrar para `addEventListener` permitiria CSP sem `unsafe-inline`.
11. Upload de imagens via Cloudinary com *unsigned preset* (`ifconnect_uploads`): restrinja o preset (formatos, tamanho, pasta) no painel do Cloudinary; um preset aberto pode ser abusado.

## 9. Configuração e manutenção
Procedimento completo (Console, regras, `roleCodes`, primeiro admin, migração, API key, App Check): ver [README → Configuração do Firebase](../README.md#configuração-do-firebase).
Ao mudar limites ou permissões: edite `src/shared/limits.js`/`scripts/build-rules.mjs` → `npm run rules:build` → `npm test` → `firebase deploy --only database`.
