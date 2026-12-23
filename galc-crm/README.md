# Galc CRM

CRM privado da Galc Sites: leads, contatos, empresas, pipeline de vendas,
tarefas, automações e caixa de entrada do WhatsApp (API oficial da Meta),
num painel só do dono — **sem cadastro público, sem outros usuários**.

Este README é o manual de operação: o que é, como funciona por dentro, como
testar, como publicar e como recuperar se algo der errado.

---

## 1. O que é

- **Uso:** acompanhar a venda de sites da Galc Sites do primeiro contato até
  o fechamento (pipeline em etapas), com tarefas, histórico e automações
  simples (ex.: lead novo → criar tarefa de ligação).
- **Acesso:** um único usuário (o dono), login por e-mail + senha via
  **Supabase Auth**. Não existe tela de cadastro (cadastro público desligado
  no Supabase): quem não é o dono não entra, mesmo com conta criada.
- **Onde roda:** Cloudflare Pages (site + API) e Supabase (banco Postgres),
  ambos em plano gratuito na largada.

## 2. Arquitetura

```
Navegador (só o dono)
   │
   │  HTTPS
   ▼
Cloudflare Pages ─────────────────────────────────────────────
   │  index.html + css/ + js/        (frontend estático, raiz)
   │  functions/api/[[path]].js     (API: Pages Functions)
   │  functions/_lib/*.js           (auth, supabase, whatsapp,
   │                                 automações, csv, http, validação)
   │
   │  HTTPS + service_role (só no servidor, nunca no navegador)
   ▼
Supabase Postgres (projeto galc-crm)
      leads, empresas, contatos, negocios (pipeline), tarefas,
      conversas/mensagens WhatsApp, automações, atividades...
      RLS ligado e travado: sem a service_role, ninguém lê nada.

Meta (WhatsApp Cloud API) ──webhook──► /api/whatsapp/webhook
```

Ideias que mandam no desenho:

- **O navegador nunca fala com o banco.** Ele só chama `/api/...`; quem fala
  com o Supabase é a Function, usando a chave `service_role` que só existe
  nas variáveis de ambiente da Cloudflare.
- **Sem build.** HTML, CSS e JS são servidos como estão na raiz do projeto
  (padrão dos sites da Galc). Publicar é subir os arquivos.
- **WhatsApp só oficial.** Envio e recebimento pela Cloud API da Meta, com
  janela de 24h respeitada e assinatura do webhook conferida. Sem credencial
  configurada, o CRM mostra "não conectado" — nunca finge que enviou.

### Mapa de pastas

| Pasta/arquivo | O que é |
|---|---|
| `index.html`, `css/`, `js/` | Frontend (telas em `js/views/`: dashboard, leads, empresas, pipeline...) |
| `functions/api/[[path]].js` | Todas as rotas `/api/...` (login, CRUD, dashboard, webhook) |
| `functions/_lib/auth.js` | Login via Supabase Auth (proxy no backend, tokens em cookies HttpOnly) |
| `redefinir-senha.html`, `js/redefinir.js` | Página do link de recuperação de senha |
| `functions/_lib/supabase.js` | Cliente PostgREST mínimo (fetch injetável, testável) |
| `functions/_lib/whatsapp.js` | Janela 24h, assinatura do webhook, envio oficial |
| `functions/_lib/automacoes.js` | Motor de regras (gatilho → condições → ações) |
| `functions/_lib/csv.js` | Exportar/importar CSV (aspas, vírgula, quebra de linha) |
| `supabase/migrations/` | Schema do banco (migration já aplicada, ver §6) |
| `tests/` | Testes automatizados (`bun:test`, sem rede real) |
| `docs/whatsapp-meta.md` | Passo a passo para ligar o WhatsApp na Meta |
| `docs/automacoes.md` | Como funcionam as regras de automação |

## 3. Rodar os testes

Pré-requisito: [Bun](https://bun.sh) instalado. Não precisa de Node nem de
`npm install` — o projeto não tem dependências.

```bash
bun test tests/        # ou: bun run test
```

O que a suíte cobre:

- `tests/auth.test.js` — proxy do Supabase Auth com fetch mockado: login
  certo/errado, guarda de rota (dono, não-dono, refresh renovando cookies,
  sem cookies), cookies HttpOnly e recuperação sem vazar existência.
- `tests/csv.test.js` — aspas, vírgula e quebra de linha dentro de campo,
  cabeçalho e round-trip gerar → ler.
- `tests/whatsapp.test.js` — janela de 24h (23h dentro, 25h fora, sem data
  fora), assinatura HMAC do webhook certa/errada/adulterada e status sem
  credencial = não conectado.
- `tests/automacoes.test.js` — regra `lead_criado` cria tarefa e grava a
  execução; condição falsa = ignorado; banco quebrado não derruba o motor.
- `tests/api-integracao.test.js` — handler inteiro em memória, com o
  Supabase mockado: rota protegida sem sessão = 401, login errado = 401,
  login certo = 200 + cookie, dashboard com sessão = 200, verificação do
  webhook da Meta.

Nenhum teste usa rede de verdade nem toca o banco real.

### Rodar localmente (opcional)

```bash
bunx wrangler pages dev .
```

Isso exige o Wrangler (baixado pelo `bunx` na primeira vez) e um arquivo
`.dev.vars` com as variáveis da §5 (copie de `.env.example`). O `.dev.vars`
está no `.gitignore` — nunca commite valores reais.

## 4. Deploy no Cloudflare Pages (passo a passo)

Duas formas de publicar; a primeira é a recomendada para o dia a dia.

### Forma A — conectado ao repositório Git

1. Suba o projeto para um repositório **privado** (GitHub/GitLab).
2. Painel Cloudflare → **Workers & Pages → Create → Pages → Connect to Git**
   e escolha o repositório.
3. Configuração de build:
   - **Build command:** *(vazio — não há build)*
   - **Build output directory:** `/` (a raiz do projeto)
4. Salve e faça o primeiro deploy. A Cloudflare mostra o endereço público
   do projeto (algo como `nome-do-projeto.pages.dev`) — é esse o endereço
   do CRM; ele não fica fixo neste README porque quem define é a Cloudflare
   na criação do projeto.
5. Cadastre as variáveis de ambiente (§5) e faça um **novo deploy**
   (variável nova só vale a partir do próximo deploy).
6. Daí em diante, cada push na branch principal publica sozinho.

### Forma B — upload manual (zip)

> ⚠️ O upload manual (arrastar o zip no painel) **não compila a pasta
> `functions/`** — é limitação da Cloudflare. Por isso o backend também vai
> empacotado num único **`_worker.js`** na raiz do projeto (Pages Advanced
> Mode), que esse modo de upload aceita. Sem o `_worker.js`, o site abre
> mas toda rota `/api/*` cai no fallback estático e o login não funciona
> (foi o que aconteceu no primeiro deploy, em 23/12/2026). Depois de mexer
> em `functions/`, regenere o bundle com `scripts/build-worker.sh`.

1. Painel Cloudflare → **Workers & Pages → Create → Pages → Upload assets**.
2. Envie o `.zip` do projeto com os arquivos **na raiz do zip**
   (`index.html` e `_worker.js` na primeira camada, sem pasta por cima).
3. Cadastre as variáveis (§5) e refaça o upload/deploy.

> O `wrangler.toml` já declara `name = "galc-crm"`, saída na raiz e a
> `SUPABASE_URL` (que não é segredo). Segredo nenhum vai nesse arquivo.

## 5. Variáveis de ambiente e segredos

Onde cadastrar: **Cloudflare Pages → galc-crm → Settings → Variables and
secrets → Production** (painel novo; era "Environment variables").
Tipo **Text** nos valores públicos e **Secret** nos segredos. Variável
cadastrada só vale no **próximo deploy** — depois de cadastrar, redeploye
(Retry deployment ou um commit novo) e só então teste.

| Variável | O que é | Onde pegar / como gerar |
|---|---|---|
| `SUPABASE_URL` | Endereço do projeto Supabase (não é segredo; já está no `wrangler.toml`) | Supabase → projeto `galc-crm` → Settings → API → Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | **Segredo máximo.** Chave que ignora o RLS e lê/escreve o banco inteiro | Supabase → Settings → API Keys → **Secret keys** → `default` (`sb_secret_...`; a Publishable NÃO serve). O backend aceita também a legada `service_role`. Só no servidor; **nunca** no frontend, no Git ou em print |
| `SUPABASE_PUBLISHABLE_KEY` | Chave **pública** do Supabase (`sb_publishable_...`), usada pelo backend para falar com o Auth e exposta em `/api/auth/config` para a página de redefinir senha. Não é segredo (o banco está com RLS travado) | Supabase → Settings → API Keys → **Publishable key**. Na Cloudflare, tipo **Text** |
| `OWNER_EMAIL` | E-mail de login do dono (único usuário; só ele passa da guarda de rota) | Você define (o mesmo do usuário criado no Supabase Auth, abaixo) |
| `WHATSAPP_TOKEN` | Token permanente do app Meta (System User) | `docs/whatsapp-meta.md` |
| `WHATSAPP_PHONE_NUMBER_ID` | ID do número na Meta (só dígitos) | `docs/whatsapp-meta.md` |
| `WHATSAPP_VERIFY_TOKEN` | Senha que você inventa p/ validar o webhook (mesmo valor aqui e na Meta) | Você inventa uma string aleatória longa |
| `WHATSAPP_APP_SECRET` | App Secret da Meta; valida a assinatura de cada webhook | `docs/whatsapp-meta.md` |

O arquivo `.env.example` lista todas, comentadas e sem valores reais.

### Login: Supabase Auth (criar o usuário e fechar o cadastro)

O login é do **Supabase Auth**, com o backend fazendo proxy: o navegador
nunca vê token no JavaScript; os tokens ficam em cookies `HttpOnly`
(`galc_access`, até 1h, e `galc_refresh`, 30 dias, renovado sozinho).
Configuração única, no painel do Supabase (projeto `galc-crm`):

1. **Criar o usuário do dono:** Authentication → Users → **Add user** →
   e-mail (o mesmo do `OWNER_EMAIL`) + senha, marcando **Auto Confirm User**.
2. **Desligar o cadastro público:** Authentication → Providers → Email →
   **"Allow new users to sign up" OFF**. Sem isso, qualquer pessoa criaria
   conta — ela ainda não entraria (a guarda só aceita o `OWNER_EMAIL`),
   mas não há motivo para deixar a porta aberta.
3. **URLs de recuperação:** Authentication → URL Configuration →
   **Site URL** `https://galccrm.pages.dev` e, em **Redirect URLs**,
   `https://galccrm.pages.dev/redefinir-senha.html` (é para lá que o
   e-mail de "esqueci minha senha" leva).
4. Na Cloudflare, cadastrar `SUPABASE_PUBLISHABLE_KEY` (tipo **Text**) e
   redeployar (variável cadastrada depois do deploy só vale no próximo).
   As variáveis antigas `OWNER_PASSWORD_HASH` e `SESSION_SECRET` não são
   mais usadas e **podem ser apagadas** do painel.

Esqueceu a senha? Na tela de login, **"Esqueci minha senha"** manda o
e-mail de recuperação do Supabase (a resposta é sempre genérica, sem
confirmar se o e-mail existe). Trocar a senha também dá pelo painel:
Authentication → Users → usuário → reset/update password.

## 6. Banco de dados (Supabase)

- Projeto: **galc-crm** (`https://cnibnodcgccgecokruku.supabase.co`), região
  `sa-east-1`, plano Free.
- A migration `supabase/migrations/20261223090000_crm_completo.sql` **já foi
  aplicada** no banco real (tabelas, índices e RLS travado sem policy
  pública). Não precisa rodar de novo; ela fica versionada como registro do
  schema e para recriar o banco do zero se um dia precisar.
- Mudança futura de schema = nova migration em `supabase/migrations/`,
  aplicada com consciência (nunca editar migration já aplicada).

## 7. WhatsApp

Resumo: o CRM recebe mensagens pelo webhook `/api/whatsapp/webhook`
(assinatura HMAC conferida com o `WHATSAPP_APP_SECRET`), guarda a conversa
ligada ao lead e envia texto livre só dentro da **janela de 24h** desde a
última mensagem do cliente; fora dela, só template aprovado pela Meta.
Sem as variáveis configuradas, a tela mostra "não conectado" e nada é
enviado nem simulado.

O passo a passo completo (criar app na Meta, número, token permanente,
cadastrar webhook, templates) está em
**[docs/whatsapp-meta.md](docs/whatsapp-meta.md)**.

## 8. Backup e recuperação

O plano **Free do Supabase não tem backup automático** (nem point-in-time
recovery). Quem cuida do backup é você — três camadas, da mais simples à
mais completa:

1. **Exportação pelo próprio CRM (rotina):** exporte leads/empresas/negócios
   em CSV pela interface e guarde o arquivo fora da nuvem (PC + Drive).
   Simples, mas não cobre tudo (conversas, automações, histórico completo).
2. **`pg_dump` manual (backup de verdade):** com a connection string do
   projeto (Supabase → Settings → Database → Connection string; ela contém
   a senha do banco — trate como segredo):

   ```bash
   pg_dump "postgresql://postgres:SENHA@db.cnibnodcgccgecokruku.supabase.co:5432/postgres" \
     --no-owner --no-privileges -f galc-crm-backup.sql
   ```

   Restaurar num projeto novo: `psql "CONNECTION_STRING_NOVA" -f galc-crm-backup.sql`.
   Faça isso antes de qualquer mudança grande de schema e, no mínimo,
   uma vez por mês.
3. **Schema versionado:** as migrations em `supabase/migrations/` recriam a
   estrutura do zero; sem o dump, porém, os **dados** não voltam.

### Pausa por inatividade (plano Free)

Projeto Free com pouca atividade por ~7 dias é **pausado** pelo Supabase
(os dados ficam intactos; a API para de responder e o CRM mostra erro de
banco). Como lidar:

- **Evitar:** usar o CRM no dia a dia já gera atividade real. Se ficar uma
  semana sem abrir, entre no painel do Supabase de vez em quando — ou
  aceite a pausa sabendo despausar.
- **Despausar:** painel do Supabase → projeto `galc-crm` → botão
  **Restore/Unpause**. Leva alguns minutos; depois confira se o CRM voltou
  a responder (login + dashboard). Nenhum dado se perde na pausa.

## 9. Segurança (como está montado)

- **Um usuário só**, sem cadastro público (desligado no Supabase Auth); a
  senha fica só no Supabase, e a guarda de rota só aceita o `OWNER_EMAIL`.
- **Sessão** do Supabase Auth em cookies `galc_access`/`galc_refresh`
  `HttpOnly` + `Secure` + `SameSite=Lax` (JavaScript da página não lê os
  tokens); o backend valida o access no Supabase a cada requisição e
  renova pelo refresh quando expira.
- **Rate-limit de login:** mais de 5 falhas em 15 minutos para o mesmo
  e-mail + IP → HTTP 429 por um tempo.
- **RLS travado** em todas as tabelas, sem policy pública: com a chave
  pública (`sb_publishable_...`) não se lê nada do banco. A chave secreta
  (`sb_secret_...`) só vive no servidor.
- **Webhook** só processa o que tiver assinatura HMAC válida da Meta;
  verificação inicial exige o `WHATSAPP_VERIFY_TOKEN`.
- **Segredos fora do código:** nada de chave no Git, no frontend ou neste
  README. `.env*` e `.dev.vars` estão no `.gitignore`.

Se suspeitar que a chave secreta vazou: Supabase → Settings → API Keys →
regenerar a chave, atualizar a variável na Cloudflare e redeployar. Se
vazar a senha do dono: troque a senha no Supabase (Authentication → Users)
ou pelo "Esqueci minha senha"; sessões antigas podem ser revogadas no
painel do usuário.

## 10. Limitações honestas

- **Plano Free dos dois lados:** Supabase pausa por inatividade (~7 dias) e
  não faz backup automático; Cloudflare Pages Free tem limites generosos
  para um CRM de uma pessoa, mas não é SLA de empresa.
- **Um usuário, sem papéis:** não há equipe, permissão por pessoa nem
  auditoria de "quem fez" além do histórico de atividades.
- **WhatsApp depende da Meta:** número, templates e limites de envio são
  regras da Cloud API; fora da janela de 24h só template aprovado, e
  template pode ser recusado pela Meta.
- **Automações são regras simples** (gatilho + condições de igualdade +
  ações fixas), não um construtor visual nem IA decidindo sozinha.
- **Sem tempo real:** a caixa de entrada atualiza ao recarregar/consultar;
  não há push instantâneo de mensagem nova.
- **Recuperação de senha depende do e-mail do Supabase** (plano Free tem
  limite baixo de envios e o remetente é o padrão do Supabase); se o
  e-mail não chegar, a troca pelo painel (Authentication → Users) resolve.
