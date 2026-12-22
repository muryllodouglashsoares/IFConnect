# IFConnect

Plataforma web de rede social acadêmica, desenvolvida para conectar estudantes, professores e administradores em um ambiente digital integrado, com feed, chat e recursos de moderação.

## 📸 Preview

<table>
  <tr>
    <td><img src="./screenshots/Captura%20de%20Tela%20(206).png" width="400"/></td>
    <td><img src="./screenshots/Captura%20de%20Tela%20(210).png" width="400"/></td>
  </tr>
  <tr>
    <td align="center"><sub>Feed</sub></td>
    <td align="center"><sub>Avisos</sub></td>
  </tr>
  <tr>
    <td><img src="./screenshots/Captura%20de%20Tela%20(209).png" width="400"/></td>
    <td><img src="./screenshots/Captura%20de%20Tela%20(208).png" width="400"/></td>
  </tr>
  <tr>
    <td align="center"><sub>Explorar</sub></td>
    <td align="center"><sub>Perfil</sub></td>
  </tr>
  <tr>
    <td><img src="./screenshots/Captura%20de%20Tela%20(207).png" width="400"/></td>
    <td><img src="./screenshots/Captura%20de%20Tela%20(211).png" width="400"/></td>
  </tr>
  <tr>
    <td align="center"><sub>Resumos</sub></td>
    <td align="center"><sub>Laboratórios</sub></td>
  </tr>
  <tr>
    <td><img src="./screenshots/Captura%20de%20Tela%20(212).png" width="400"/></td>
    <td><img src="./screenshots/IFConnect_QR_Code.png" width="200"/></td>
  </tr>
  <tr>
    <td align="center"><sub>Painel Admin</sub></td>
    <td align="center"><sub>QR Code de acesso</sub></td>
  </tr>
</table>

## Sobre

O IFConnect foi criado para centralizar a comunicação acadêmica de uma instituição de ensino, unindo em um só lugar recursos de rede social (feed, posts, curtidas, seguidores), comunicação em tempo real (chat privado e em grupo) e gestão de conteúdo institucional, com diferentes níveis de acesso para alunos, professores e administradores.

## Funcionalidades

- [x] Cadastro e login por e-mail/senha **ou @usuário**; login com Google; verificação de e-mail; recuperação de senha
- [x] Perfis com `@handle` único (reservado de forma atômica no banco), foto, banner e curso
- [x] Feed com curtidas, upvotes, comentários, favoritos e feed personalizado por quem o usuário segue
- [x] Seguidores, bloqueio (privado), denúncia de usuários e posts
- [x] Chat privado e em grupo em tempo real; indicadores de não lidas
- [x] Notificações; badges/conquistas
- [x] Cargos (aluno, professor, administrador) **impostos pelas Security Rules do Firebase**
- [x] Avisos institucionais, resumos por matéria, horários e laboratórios (fila/uso)
- [x] Moderação (filtro de palavras → fila, punições: timeout/ban) e painel administrativo

## Tecnologias
HTML5, CSS3 e JavaScript puro (**ES Modules nativos**, sem framework/bundler) · Firebase Authentication · Firebase Realtime Database · Cloudflare Pages.
Ferramentas de desenvolvimento: Node ≥ 20, Firebase Emulator Suite, `@firebase/rules-unit-testing`, ESLint.

## Segurança em uma página
- A autorização **não depende da interface**: é aplicada em `database.rules.json` (negação por padrão), gerado por `scripts/build-rules.mjs`.
- **Cargos**: ninguém altera o próprio cargo para admin; professor exige código conferido no servidor; admin só por outro admin (ou Console).
- **Privacidade**: DMs só para participantes (nem admin lê); e-mail e bloqueios em `userPrivate`; notificações só do dono.
- **Integridade**: autoria/cargo exibidos conferidos com o perfil; mensagens imutáveis; 1 voto/denúncia por par; limites de tamanho; anti-XSS armazenado.
- **O que NÃO é garantido** (rate limiting real, anti-spam, contadores à prova de fraude, filtro de palavras no servidor…): veja [docs/SECURITY.md §8](./docs/SECURITY.md).
- Evidências: 30 vulnerabilidades documentadas em [docs/AUDIT.md](./docs/AUDIT.md), cada uma com teste de regressão (*antes* funcionava, *depois* é rejeitada).
- Status de verificação — ver [docs/TESTING.md](./docs/TESTING.md) e a seção "Status dos testes" abaixo.

## Arquitetura
```
src/
├── index.html · style.css
├── app.js                 entrada (UI/estado) — ES Module
├── config/firebase.js     configuração pública do Firebase (+ App Check opcional)
├── shared/limits.js       limites compartilhados: cliente E regras
├── utils/                 html (escape), ids, validation, errors
└── services/              acesso a dados sob as regras: user, post, chat, notification, moderation, badge, admin
scripts/                   build-rules · window-exports · migrate · check-syntax
database.rules.json        GERADO (não edite): npm run rules:build
tests/                     rules · services · unit
docs/                      AUDIT · SECURITY · ARCHITECTURE · TESTING
```
Detalhes em [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

## Como executar localmente
1. `npm ci`
2. Edite `src/config/firebase.js` com a configuração do seu app web (Console → Configurações do projeto → Seus apps).
3. `npm run serve` e abra a URL exibida. **Não abra `index.html` por `file://`**: ES Modules exigem HTTP.

> A configuração do Firebase do cliente **não é segredo** (qualquer navegador a recebe). O que protege os dados são as regras, os domínios autorizados e, opcionalmente, App Check.
> **Nunca** coloque chaves de conta de serviço no repositório (`.gitignore` já bloqueia `serviceAccount*.json`).

## Configuração do Firebase
Faça **uma vez** no seu projeto (nada disso é automático):

1. **Authentication → Sign-in method:** habilite *E-mail/senha* e *Google*. **Desabilite *Anônimo*** (não é mais usado).
2. **Authentication → Settings → Authorized domains:** deixe só `localhost` (dev) e o domínio do Cloudflare Pages / domínio próprio.
3. **Publicar as regras** (`database.rules.json`):
   ```bash
   cp .firebaserc.example .firebaserc      # edite com o ID do projeto
   npx firebase login
   npx firebase deploy --only database
   ```
   (ou cole o conteúdo do arquivo em Realtime Database → Regras → Publicar). **Faça a migração (passo 6) antes de usar o app em produção.**
4. **Código de professor:** Realtime Database → Dados → crie `roleCodes/professor` com um texto **longo e aleatório** (≥ 16 caracteres). Ninguém do app consegue ler esse valor.
   Não crie `roleCodes/admin` (admin não é obtido por código).
5. **Primeiro administrador:** se for um projeto novo, cadastre-se normalmente e, no Console, altere `users/<seu-uid>/role` para `"admin"`. Administradores já existentes continuam válidos.
6. **Migrar dados existentes** (só se já havia usuários/mensagens). No seu computador:
   ```bash
   # chave de conta de serviço: Console → Configurações → Contas de serviço → Gerar chave (NÃO versionar)
   export GOOGLE_APPLICATION_CREDENTIALS=/caminho/serviceAccount.json
   export FIREBASE_DATABASE_URL=https://SEU_PROJETO-default-rtdb.firebaseio.com
   # Windows (cmd):        set GOOGLE_APPLICATION_CREDENTIALS=C:\\caminho\\serviceAccount.json
   #                       set FIREBASE_DATABASE_URL=https://SEU_PROJETO-default-rtdb.firebaseio.com
   # Windows (PowerShell): $env:GOOGLE_APPLICATION_CREDENTIALS="C:\\caminho\\serviceAccount.json"
   #                       $env:FIREBASE_DATABASE_URL="https://SEU_PROJETO-default-rtdb.firebaseio.com"
   npm run migrate:dry         # só mostra o que faria
   npm run migrate:apply       # cria handles, userPrivate, userChats, userGroups
   # valide o app; depois (remove e-mails públicos legados, bloqueios antigos e rolesAuth, com backup):
   node scripts/migrate.mjs --apply --cleanup
   # desfazer o cleanup:  node scripts/migrate.mjs --restore migration-backup-XXXX.json
   ```
   Usuários criados antes das regras também são migrados no próximo login (@ e e-mail privado), mas **conversas e grupos antigos só aparecem após o script**.
7. **Config global** (campi, cursos, matérias, palavras bloqueadas, domínios): como `config` agora só aceita escrita de admin, salve cada seção uma vez pelo Painel Admin
   (ou cole no Console). Sem `config` no banco, o app usa os padrões embutidos.
8. **Restringir a API key** (Google Cloud Console → APIs e serviços → Credenciais): restrição por *referenciadores HTTP* (seu domínio + `localhost`) e apenas as APIs necessárias.
9. **App Check (recomendado):** registre o app com reCAPTCHA v3 (Console → App Check), coloque a *site key* em `APP_CHECK_SITE_KEY` (`src/config/firebase.js`) e só então **imponha** (enforce) para o Realtime Database.
10. **Cloudinary:** restrinja o *unsigned preset* `ifconnect_uploads` (formatos de imagem, tamanho máximo, pasta).
11. **Cloudflare Pages:** diretório de saída `src`, sem comando de build. O arquivo `src/_headers` adiciona cabeçalhos de segurança.

## Testes
```bash
npm test                   # sem Java: lint, sintaxe, artefatos, unit/smoke, regras+serviços no simulador
npm run test:all:emulator  # motor OFICIAL (Firebase Emulator; requer Java ≥ 21)
```
Detalhes, cenários e como reproduzir: [docs/TESTING.md](./docs/TESTING.md).

### Status dos testes (quando esta evolução foi entregue)
| Verificação | Resultado |
|---|---|
| Unit + smoke do `app.js` com DOM simulado | 15 aprovados |
| Security Rules — **simulador** (`targaryen`) | 206 aprovados |
| Serviços × Regras — **simulador** | 33 aprovados |
| ESLint, sintaxe, artefatos gerados em sincronia | aprovados |
| Security Rules/serviços no **Firebase Emulator** | O 1º run no CI revelou um erro de sintaxe de regex nas regras (`\s`), já corrigido. **Rode `npm run test:all:emulator` / o CI novamente**: outros erros que só o motor oficial acusa ainda podem aparecer |
| Navegação manual em navegador real | **pendente** (ver checklist em TESTING.md) |

## Limitações conhecidas
Resumo — detalhes em [docs/SECURITY.md §8](./docs/SECURITY.md):
sem rate limiting real nem anti-spam (cooldown do cliente é só UX); contadores/badges inflacionáveis (cosmético); lista de domínios permitidos é só UX;
login por @ expõe o e-mail a quem conhece o @; `app.js` ainda grande; sem CSP restritiva (handlers inline).

## Autor

Muryllo Douglas

## Licença

Todos os direitos reservados. Este projeto é disponibilizado apenas para fins de portfólio e educacionais — nenhuma parte do código pode ser copiada, modificada, distribuída ou reutilizada em outros projetos sem autorização prévia por escrito do autor (ver [`LICENSE`](./LICENSE)).
