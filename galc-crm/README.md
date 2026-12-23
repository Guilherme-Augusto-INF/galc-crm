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
- **Acesso:** um único usuário (o dono), login por e-mail + senha. Não existe
  tela de cadastro: quem não tem a senha não entra.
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
| `functions/_lib/auth.js` | Senha (PBKDF2) e sessão (cookie HMAC) |
| `functions/_lib/supabase.js` | Cliente PostgREST mínimo (fetch injetável, testável) |
| `functions/_lib/whatsapp.js` | Janela 24h, assinatura do webhook, envio oficial |
| `functions/_lib/automacoes.js` | Motor de regras (gatilho → condições → ações) |
| `functions/_lib/csv.js` | Exportar/importar CSV (aspas, vírgula, quebra de linha) |
| `supabase/migrations/` | Schema do banco (migration já aplicada, ver §6) |
| `tests/` | Testes automatizados (`bun:test`, sem rede real) |
| `scripts/gerar-credenciais.mjs` | Gera hash da senha + segredos (ver §5) |
| `docs/whatsapp-meta.md` | Passo a passo para ligar o WhatsApp na Meta |
| `docs/automacoes.md` | Como funcionam as regras de automação |

## 3. Rodar os testes

Pré-requisito: [Bun](https://bun.sh) instalado. Não precisa de Node nem de
`npm install` — o projeto não tem dependências.

```bash
bun test tests/        # ou: bun run test
```

O que a suíte cobre (40 testes):

- `tests/auth.test.js` — senha certa/errada (hash PBKDF2 gerado no teste),
  sessão válida, expirada, adulterada e com segredo errado.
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
| `OWNER_EMAIL` | E-mail de login do dono (único usuário) | Você define |
| `OWNER_PASSWORD_HASH` | Hash da senha do dono: `pbkdf2$iteracoes$saltB64$hashB64` | `bun scripts/gerar-credenciais.mjs` (abaixo) |
| `SESSION_SECRET` | Assina o cookie de sessão (HMAC). Trocar derruba as sessões abertas | Mesmo script (32 bytes aleatórios em hex) |
| `WHATSAPP_TOKEN` | Token permanente do app Meta (System User) | `docs/whatsapp-meta.md` |
| `WHATSAPP_PHONE_NUMBER_ID` | ID do número na Meta (só dígitos) | `docs/whatsapp-meta.md` |
| `WHATSAPP_VERIFY_TOKEN` | Senha que você inventa p/ validar o webhook (mesmo valor aqui e na Meta) | O script sugere um aleatório |
| `WHATSAPP_APP_SECRET` | App Secret da Meta; valida a assinatura de cada webhook | `docs/whatsapp-meta.md` |

O arquivo `.env.example` lista todas, comentadas e sem valores reais.

### Gerar o hash da senha e os segredos

```bash
bun scripts/gerar-credenciais.mjs
# ou: bun run hash
```

O script pede a senha com **prompt oculto** (não aparece na tela), confirma
a digitação, **autoconfere o hash gerado contra a senha** (pelo mesmo
caminho do backend) e imprime `OWNER_PASSWORD_HASH` (PBKDF2-SHA256, 210 mil
iterações, salt de 16 bytes; o valor tem 83 caracteres e termina com `=` —
copie ele inteiro), um `SESSION_SECRET` novo e uma sugestão de
`WHATSAPP_VERIFY_TOKEN`, com as instruções de onde colar. **Ele não grava
nada em arquivo** — a senha em si nunca é salva, só o hash. Ao trocar
qualquer segredo no painel, é preciso um redeploy para ele valer.

Guarde a senha num gerenciador de senhas: não existe "esqueci minha senha".
Perdeu? Rode o script de novo e troque o `OWNER_PASSWORD_HASH` no painel.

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

- **Um usuário só**, sem cadastro público; a senha nunca existe em texto —
  só o hash PBKDF2-SHA256 (210 mil iterações) nas variáveis da Cloudflare.
- **Sessão** em cookie `galc_sessao` assinado com HMAC (`SESSION_SECRET`),
  `HttpOnly` (JavaScript da página não lê o cookie).
- **Rate-limit de login:** mais de 5 falhas em 15 minutos para o mesmo
  e-mail + IP → HTTP 429 por um tempo.
- **RLS travado** em todas as tabelas, sem policy pública: com a chave
  pública (`anon`) não se lê nada. A `service_role` só vive no servidor.
- **Webhook** só processa o que tiver assinatura HMAC válida da Meta;
  verificação inicial exige o `WHATSAPP_VERIFY_TOKEN`.
- **Segredos fora do código:** nada de chave no Git, no frontend ou neste
  README. `.env*` e `.dev.vars` estão no `.gitignore`.

Se suspeitar que a `service_role` vazou: Supabase → Settings → API →
regenerar a chave, atualizar a variável na Cloudflare e redeployar. Se
vazar a senha do dono: gerar hash novo (§5) e trocar o `SESSION_SECRET`
para derrubar sessões abertas.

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
- **Recuperação de senha não existe** por desenho (sem e-mail de reset):
  perdeu a senha, gera hash novo e troca no painel.
