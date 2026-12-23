# Galc CRM — Relatório de entrega (23/12/2026)

Sistema real construído e testado. **Não publicado**: deploy, credenciais e
publicação dependem do Guilherme (aprovação antes de publicar/enviar/gastar).
Nenhum cliente foi contatado, nenhuma mensagem enviada, nenhum gasto feito.

> **Atualização (23/12/2026):** o login migrou do hash PBKDF2 próprio para
> **Supabase Auth** (proxy no backend, tokens em cookies HttpOnly
> `galc_access`/`galc_refresh`, recuperação de senha por e-mail). As menções
> a hash/segredo de sessão abaixo são o registro histórico da entrega; o
> estado atual está no README (§5 e §9).

## 1. Arquitetura final

```
Navegador (login do proprietário)
   │  mesma origem, cookie de sessão HttpOnly
Cloudflare Pages ── frontend estático (index.html, css/, js/, assets/)
   │              └─ Pages Functions: functions/api/[[path]].js (runtime Workers)
   │                    ├─ functions/_lib/ (auth, supabase, validação, CSV,
   │                    │                  whatsapp, automações)
   │                    └─ service_role só no servidor
Supabase Postgres (projeto galc-crm) ── RLS travado, sem policy pública
Meta WhatsApp Cloud API ── webhook /api/whatsapp/webhook (quando conectar)
```

Pages + Pages Functions cumprem "Pages + Workers" sem dois deploys e sem CORS.

## 2. Tecnologias

- Frontend: HTML/CSS/JS ES modules, zero build, zero CDN (padrão do Guilherme:
  arquivos separados, `.html` na raiz, deploy por zip). Desvio documentado de
  React/Vite/Tailwind (sugeridos, não obrigatórios): manutenção pelo próprio
  Guilherme, sem etapa de build, performance e deploy simples no Pages.
- Backend: Cloudflare Pages Functions (Workers), WebCrypto, fetch.
- Banco: Supabase Postgres via PostgREST com `service_role` só no servidor.
- Testes: `bun:test` (40 testes). Script de credenciais em Node/Bun.

## 3. Funcionalidades implementadas

- **Auth privada**: sem cadastro público; **Supabase Auth** com proxy no
  backend (só o `OWNER_EMAIL` passa), tokens em cookies
  HttpOnly/Secure/SameSite=Lax; rate-limit de login
  persistido (>5 falhas/15 min por e-mail+IP → 429); toda rota `/api/*` exige
  sessão no servidor, exceto login e webhook verificado.
- **Dashboard**: KPIs reais do banco (leads, novos 7d, negócios abertos/
  ganhos/perdidos, valor do pipeline, conversão, tarefas pendentes,
  follow-ups atrasados), gráfico por etapa e por origem, atividades recentes.
- **Leads/Contatos**: CRUD, busca, filtros, ordenação, paginação, ficha com
  notas/atividades/tags (associar/remover), duplicidade 409 por
  telefone/e-mail, import/export CSV, exclusão lógica com confirmação.
- **Empresas**: CRUD completo.
- **Pipeline Kanban**: 8 etapas seed, drag-and-drop persistido (+ select no
  mobile), criar/editar/excluir negócio, valor, previsão, origem, motivo de
  perda, etapas/pipelines personalizáveis em Configurações.
- **WhatsApp Inbox**: lista com busca/não lidas, conversa, contato associado,
  marcar lida, responder (erro honesto 503/409 quando desconectado/fora da
  janela), templates. Webhook real: verificação GET, assinatura HMAC,
  idempotência, status sent/delivered/read/failed, janela de 24h.
- **Tarefas**: CRUD, prazo, prioridade, vínculos lead/negócio, concluir/
  reabrir, atrasadas, calendário mensal simples.
- **Automações**: motor real (gatilho/condição/ação), 4 regras seed ativas
  (lead criado → tarefa de primeiro contato; negócio movido/ganho/perdido →
  atividade/tag), execuções registradas, verificação manual
  `tarefa_vencida`/`lead_sem_contato`. `preparar_whatsapp` nunca envia.
- **Configurações**: perfil, preferências, preços base, pipelines/etapas,
  tags, respostas rápidas (37 preservadas), bot_config real
  (`botAtivo`/`nomeAssistente`/`precosBase`), status honesto de WhatsApp/IA.
- **Busca global**, toasts, skeleton, estados vazios/erro com retry, modais
  acessíveis, responsivo desktop/mobile, headers de segurança (`_headers`).

## 4. Pendente (nomeado, sem maquiagem)

1. **Deploy**: conta Cloudflare do Guilherme + secrets + aprovação dele.
2. **Credenciais Meta**: app WhatsApp Business, token, phone number id,
   verify token, app secret (passo a passo em `docs/whatsapp-meta.md`).
3. **IA do bot**: não configurada (status honesto na tela); o CRM funciona
   sem ela. Respostas rápidas e automações não dependem de IA.
4. **Agendamento de automações**: verificação é manual (botão); Cron Trigger
   futuro documentado em `docs/automacoes.md`, não ativo.
5. **Mídia do WhatsApp**: recebida registra `media_id`; download autenticado
   da mídia é evolução futura.
6. **Limites conhecidos**: Kanban/Tarefas/Inbox carregam até 100 itens;
   somas do dashboard leem até 5.000 linhas (suficiente p/ 1 pessoa).
7. **QA visual no aparelho do Guilherme**: sem navegador headless neste
   ambiente; login real, drag-and-drop e mobile precisam da prova dele.

## 5. Testes realizados e resultados

- `bun test tests/` → **40 pass, 0 fail** (auth/hash/sessão, CSV, janela 24h,
  assinatura HMAC, automações com db fake, integração API com PostgREST
  mockado: 401 sem sessão, login errado/certo + cookie HttpOnly, dashboard,
  webhook).
- Smoke tests das frentes: WhatsApp/automações 29/29; backend 25/25.
- Servidor local (bun) servindo frontend + API: `/`, CSS, JS e logo 200;
  dashboard sem sessão 401; login errado 401; login certo 200 + cookie
  HttpOnly; `/api/auth/me` 200; dashboard com sessão 200 com agregados;
  `/api/whatsapp/status` 200 `conectado:false` nomeando as 4 variáveis.
- Sintaxe de todos os JS conferida com `bun build`.
- Banco real: migration aplicada (abaixo), registro de teste inserido e
  apagado via SQL, contagem final de leads = 0, limpeza conferida.
- Scan de segredos no projeto: nenhum token/chave; frontend só cita nomes
  de variáveis em texto de ajuda.

## 6. Relatório de segurança

- RLS ligado em **todas as 24 tabelas**, nenhuma policy pública, REVOKE de
  public/anon/authenticated, GRANT só `service_role`. Advisor de segurança do
  Supabase: apenas o INFO esperado `rls_enabled_no_policy` (trava intencional).
- Service key, DATABASE_URL e token Meta nunca vão ao frontend nem ao zip.
- Senha só no Supabase Auth; sessão em cookies HttpOnly; rate-limit persistido.
- Validação whitelist de campos/tipos/limites, UUIDs validados, erros JSON
  sem stack/segredo, escape HTML em todo dado renderizado (XSS), CSP e
  headers em `_headers`, `noindex`.
- Audit log em criar/editar/excluir/mover; atividades automáticas.

## 7. Estrutura do banco

Migration aditiva `supabase/migrations/20261223090000_crm_completo.sql`
**aplicada em 23/12/2026** no projeto `galc-crm`
(ref `cnibnodcgccgecokruku`, sa-east-1, Free) e conferida: **24 tabelas**,
todas com RLS. Preservadas: leads, conversas, mensagens, pesquisas_empresa,
historico_camadas, respostas_rapidas (**37 linhas intactas**), bot_config
(1), handoffs. Novas: empresas, pipelines (1 seed), pipeline_etapas
(**8 seed**: Novo lead > Primeiro contato > Qualificação > Apresentação >
Proposta enviada > Negociação > Fechado > Perdido), negocios, tarefas,
atividades, notas, tags, lead_tags, negocio_tags, automacoes_regras
(4 seed), automacoes_execucoes, configuracoes (4 seed), audit_logs,
login_tentativas, whatsapp_templates. Colunas novas em leads/conversas/
mensagens (status, e-mail, responsável, não lidas, tipo/status de mensagem
etc.), constraints, FKs, índices e triggers de `atualizado_em`.

## 8. Variáveis de ambiente (servidor, Cloudflare)

Obrigatórias: `SUPABASE_URL` (já no `wrangler.toml`, não é segredo),
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PUBLISHABLE_KEY` (pública),
`OWNER_EMAIL`. WhatsApp (quando conectar): `WHATSAPP_TOKEN`,
`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`.
Modelo comentado em `.env.example`. O usuário do dono é criado no Supabase
(Authentication → Users → Add user, Auto Confirm), com cadastro público
desligado — passo a passo no README §5.

## 9. Supabase

Já criado e migrado; nada a fazer além de copiar a `service_role` em
Settings → API para a Cloudflare. Riscos do Free nomeados: pausa após ~7 dias
de baixa atividade (despausar no painel; uso diário do CRM evita) e **sem
backup automático** — export CSV pelo CRM e `pg_dump` manual (README).

## 10. Cloudflare

Pages: projeto `galc-crm`, build command vazio, output = raiz. Upload do zip
ou conexão Git. Variáveis em Settings → Environment variables (Production,
Encrypt nos segredos). Domínio personalizado é opcional.

## 11. Deploy (passo a passo resumido; detalhe no README)

1. Criar o usuário do dono no Supabase Auth e desligar o cadastro público (README §5).
2. Cloudflare → Workers & Pages → Create → Pages → Upload assets (zip) ou Git.
3. Cadastrar as variáveis da seção 8 e redeployar.
4. Abrir a URL, logar com `OWNER_EMAIL` + senha do Supabase Auth.
5. WhatsApp: seguir `docs/whatsapp-meta.md` e cadastrar as 4 variáveis.

## 12. URL de produção

Nenhuma — **não publicado** (sem credenciais/aprovação). Não inventar URL.

## 13. Pendências de credenciais/integrações

Conta Cloudflare + secrets (seção 8); credenciais Meta/WhatsApp; provedor de
IA do bot (opcional, futuro). Nada disso foi simulado como funcionando.
