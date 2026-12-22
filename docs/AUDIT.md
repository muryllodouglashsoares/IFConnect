# Auditoria de segurança, autorização e confiabilidade — IFConnect

> Escopo: `src/app.js` (4.832 linhas), `src/index.html`, `src/style.css`, README, LICENSE e configuração de deploy.
> Método: leitura integral dos fluxos de autenticação, cargos e de **todos** os caminhos do Realtime Database tocados pelo código.

## 0. Achado de partida

O repositório **não contém arquivo de Security Rules**. Pelo comportamento do código, as regras publicadas só podem ter sido
permissivas (`auth != null` em tudo, ou pior): o app lê `users` e `messages` **inteiros**, grava `role` pelo cliente e usa uma
sessão **anônima** (`signInAnonymously`) para consultar dados antes do login. Os testes de regressão usam essa linha de base
inferida (`tests/rules/legacy.rules.json`). Se suas regras reais eram diferentes, confira o que estava publicado no Console.

## 1. Como a autorização funcionava

| Aspecto | Antes |
|---|---|
| Onde fica o cargo | `users/{uid}/role` (`aluno`/`professor`/`admin`), gravado **pelo próprio cliente** no cadastro |
| Como se "provava" ser professor/admin | O cliente baixava `rolesAuth/p` e `rolesAuth/a` (hash SHA‑256 da senha) e comparava localmente |
| Quem podia ler esses hashes | Qualquer sessão (inclusive anônima) → ataque offline por dicionário; e bastava gravar `role:"admin"` direto |
| Onde as permissões eram aplicadas | Só em JavaScript (botões/telas escondidos por `CU.role`) |
| Moderação, ban, badges, contadores | Decididos e gravados pelo cliente |

## 2. Vulnerabilidades encontradas

Cada item tem um teste de regressão em `tests/rules/07-regression.test.mjs` (ANTES: ataque funciona na linha de base legada; DEPOIS: rejeitado).

| ID | Vulnerabilidade | Severidade | Onde (`app.js` original) | Correção |
|---|---|---|---|---|
| V01 | Aluno grava `users/{uid}/role = "admin"` (escalada de privilégio) | **Crítica** | cadastro/`saveRoleChange` | Cargo protegido por regra (`role` `.validate` + `.write`) |
| V02 | `rolesAuth` legível/gravável pelo cliente (hash de "senha de cargo") | **Crítica** | `ensureRolesAuth`, `validateRoleCode` | Caminho removido; código vive em `roleCodes/professor` (sem acesso do cliente), comparado **pelas regras** |
| V03 | Qualquer usuário baixa **todas** as DMs (`messages` inteiro) | **Crítica** | `startUnreadBadgeListener`, `renderChatList` | Leitura só por conversa (participantes); índice `userChats` |
| V04 | Terceiro lê conversa privada alheia | **Crítica** | — (regras) | `messages/$conv/.read` só participantes |
| V05 | Editar texto de mensagem alheia | Alta | — | Mensagem imutável (só `read` false→true, só destinatário) |
| V06 | Enviar mensagem forjando remetente | Alta | — | `from === auth.uid` |
| V07 | Editar post de terceiros | Alta | — | `text` só pelo autor |
| V08 | Excluir post de terceiros | Alta | — | Só autor ou admin |
| V09 | Publicar forjando autoria/cargo exibido | Alta | `doPost` | `uid === auth.uid`; `author`/`handle`/`authorRole` conferidos com o perfil |
| V10 | Alterar perfil de outro usuário | Alta | — | Escrita por campo, só o dono |
| V11 | **XSS armazenado**: `photo` com `" onerror=...` injetado em `<img src="${...}">`; IDs/nomes interpolados em `onclick="fn('${...}')"` | **Alta** | `imgSrc`, `escH` (não escapava `'`), vários `onclick` | Regras exigem URL `https:`/`data:image` sem `"'<>` e chaves `[A-Za-z0-9_-]`; cliente: `safeUrl`, `escH` completo, `escJs` nos handlers |
| V12 | Sessão anônima enumera perfis **e e-mails** de todos | Alta | `doLogin`, `checkHandle` | Login por @ usa `handles/{h}` (leitura pontual, sem listagem); e-mail saiu do perfil público (`userPrivate`) |
| V13 | Forjar notificação "do moderador"/ban | Alta | `sendNotification` | Tipos `admin/ban/timeout` e `fromAdmin` só se o remetente for admin; `relatedUid` = remetente real |
| V14 | Ler notificações de outro usuário | Média | — | Só o dono |
| V15 | Auto‑conceder badge | Média | `checkAndAwardBadges` | Badge só com requisito objetivo gravado no perfil |
| V16 | Inflar contadores (`postCount`…) | Média | — | Só +1 por escrita (mitigação parcial — ver limitações) |
| V17 | Banido remove o próprio ban | Alta | `startApp` | Só admin grava `status`; dono só limpa timeout **expirado** |
| V18 | Aluno decide na fila de moderação | Alta | — | Fila só admin |
| V19 | Aluno lê fila/denúncias | Média | — | Só admin |
| V20 | Enfileirar conteúdo em nome de outro (difamação via aprovação do admin) | Alta | `sendToModeration` | `moderation/$id.uid === auth.uid`; aprovação atômica |
| V21 | Inundar denúncias | Média | `submitUserReport`, `submitPostReport` | Chave determinística `{denunciante}_{alvo}` → 1 por par |
| V22 | Aluno altera `config` (palavras bloqueadas etc.) | Alta | `loadConfig` semeava o banco | Só admin; sem semeadura pelo cliente |
| V23 | Sequestro de `@handle` / unicidade só no cliente (corrida) | Média | `checkHandle` | `handles/{h}` write‑once atômico |
| V24 | Ler grupos/mensagens de grupos alheios | Alta | `renderGroupsList` (lia `groups` e `groupMessages` inteiros) | Só membros; índice `userGroups` |
| V25 | Auto‑adicionar‑se a grupo | Alta | — | Só criador/admin adicionam |
| V26 | Forjar seguidores | Média | — | Cada lado só escreve a **própria** aresta |
| V27 | "Post‑fantasma" (curtir/comentar id inexistente cria nó) | Baixa | — | Reações/comentários exigem o post existir |
| V28 | Aluno apaga todas as mensagens | Alta | — | Faxina em massa só admin e só **apaga** |
| V29 | Aluno publica aviso institucional | Média | `doNotice` | Só professor/admin |
| V30 | Aluno cria/edita laboratórios e horários | Média | — | Só admin |

Outros achados (sem teste de regra, corrigidos no código):
- **Código de cargo de admin no cadastro** (segredo compartilhado, sem limite de tentativas): removido. Admin só por outro admin (ou Console).
- **Cadastro dependia de ler `users` por e‑mail/handle** com sessão anônima → substituído por `handles/{h}` e Auth.
- **Chat**: o app baixava todas as conversas para contar não lidas → um listener por conversa do índice.
- **Exclusão de conta** podia apagar dados e falhar ao apagar o login (exige login recente) → verificação prévia.
- **Falha aberta** do filtro de domínios: se `config` não carregasse, qualquer domínio passava. `config` é público para leitura e a verificação de e‑mail passou a ser **imposta pelas regras** (`email_verified`).
- Lab: notificações sem `id`; `commentCount` em post nunca lido (campo removido da escrita).

## 3. O que já estava correto
- Uso de Firebase Auth (verificação de e‑mail, reset de senha, Google).
- Escape de HTML (`escH`) na maior parte das renderizações; `posts` com id gerado no cliente e dono gravado.
- Reciprocidade de privacidade (último acesso/confirmação de leitura).
- Fila de moderação e denúncias como conceito; confirmações para ações destrutivas.

## 4. Plano executado
1. Regras com negação por padrão, geradas de condições nomeadas (`scripts/build-rules.mjs`).
2. Adaptação do app às regras (índices `userChats`/`userGroups`/`handles`; dados privados em `userPrivate`).
3. Camada de serviços testável (`src/services/*`).
4. Testes: regras (positivos/negativos/regressão), serviços × regras, unitários, smoke do app.
5. Migração aditiva e reversível (`scripts/migrate.mjs`).
6. Documentação.
