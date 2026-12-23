-- Galc CRM — migration aditiva "CRM completo" (23/12/2026)
-- Projeto Supabase: galc-crm (ref cnibnodcgccgecokruku)
--
-- Princípios:
--   * NADA é apagado: só ADD COLUMN / CREATE TABLE / CREATE INDEX / seeds.
--   * Idempotente na medida do possível (IF NOT EXISTS, ON CONFLICT,
--     WHERE NOT EXISTS, blocos DO para constraints), para poder rodar de novo
--     sem quebrar se algo já tiver sido aplicado manualmente.
--   * Segurança igual ao schema inicial: RLS ligado SEM policy pública,
--     REVOKE de public/anon/authenticated e GRANT só para service_role.
--     O acesso é exclusivamente pela Pages Function com a service role key.
--   * A função public.crm_tocar_atualizado_em() já existe (schema inicial)
--     e é reaproveitada nos triggers de atualizado_em.

begin;

-- pgcrypto normalmente já vem habilitada no Supabase; garante gen_random_uuid().
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1) Empresas (criada antes de leads.empresa_id por causa da FK)
-- ---------------------------------------------------------------------------
create table if not exists public.empresas (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  telefone text,
  email text,
  site text,
  endereco text,
  area_atuacao text,
  observacoes text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2) Colunas novas nas tabelas existentes
-- ---------------------------------------------------------------------------
alter table public.leads
  add column if not exists email text,
  add column if not exists status text not null default 'novo',
  add column if not exists responsavel text,
  add column if not exists ultimo_contato_em timestamptz,
  add column if not exists empresa_id uuid references public.empresas(id) on delete set null,
  add column if not exists observacoes text,
  add column if not exists excluido_em timestamptz;

alter table public.conversas
  add column if not exists status text not null default 'aberta',
  add column if not exists nao_lidas integer not null default 0,
  add column if not exists responsavel text,
  add column if not exists ultima_mensagem_em timestamptz,
  add column if not exists ultima_mensagem_texto text,
  add column if not exists atualizado_em timestamptz not null default now();

alter table public.mensagens
  add column if not exists conversa_id uuid references public.conversas(id) on delete set null,
  add column if not exists tipo text not null default 'texto',
  add column if not exists status text,
  add column if not exists midia_url text,
  add column if not exists erro text,
  add column if not exists template_nome text;

-- Checks das colunas novas (ADD CONSTRAINT não tem IF NOT EXISTS: bloco DO).
do $$
begin
  alter table public.leads
    add constraint leads_status_check
    check (status in ('novo', 'contatado', 'qualificado', 'cliente', 'perdido', 'inativo'));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.conversas
    add constraint conversas_status_check
    check (status in ('aberta', 'pendente', 'fechada'));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.conversas
    add constraint conversas_nao_lidas_check check (nao_lidas >= 0);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.mensagens
    add constraint mensagens_status_check
    check (status is null or status in ('recebido', 'enviando', 'enviado', 'entregue', 'lido', 'falhou'));
exception when duplicate_object then null;
end $$;

-- E-mail de lead único quando preenchido (vários leads sem e-mail são ok).
create unique index if not exists leads_email_unico_idx
  on public.leads (lower(email))
  where email is not null;

-- Backfill leve e seguro das conversas existentes a partir das mensagens:
-- ultima_mensagem_em/texto = última mensagem do lead (só onde ainda é nulo).
update public.conversas c
set ultima_mensagem_em = sub.criado_em,
    ultima_mensagem_texto = left(sub.texto, 500)
from (
  select distinct on (lead_id) lead_id, criado_em, texto
  from public.mensagens
  order by lead_id, criado_em desc
) sub
where sub.lead_id = c.lead_id
  and c.ultima_mensagem_em is null;

-- Vincula mensagens antigas à conversa do lead (só onde ainda é nulo).
update public.mensagens m
set conversa_id = c.id
from public.conversas c
where c.lead_id = m.lead_id
  and m.conversa_id is null;

-- ---------------------------------------------------------------------------
-- 3) Tabelas novas do CRM
-- ---------------------------------------------------------------------------
create table if not exists public.pipelines (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  padrao boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- No máximo um pipeline padrão.
create unique index if not exists pipelines_um_padrao_idx
  on public.pipelines ((true))
  where padrao;

create table if not exists public.pipeline_etapas (
  id uuid primary key default gen_random_uuid(),
  pipeline_id uuid not null references public.pipelines(id) on delete cascade,
  nome text not null,
  ordem integer not null,
  cor text,
  tipo text not null default 'aberta' check (tipo in ('aberta', 'ganho', 'perdido')),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (pipeline_id, ordem)
);

create table if not exists public.negocios (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  lead_id uuid references public.leads(id) on delete set null,
  empresa_id uuid references public.empresas(id) on delete set null,
  pipeline_id uuid references public.pipelines(id) on delete set null,
  etapa_id uuid references public.pipeline_etapas(id) on delete set null,
  valor numeric(12, 2),
  previsao_fechamento date,
  origem text,
  responsavel text,
  motivo_perda text,
  ganho_em timestamptz,
  perdido_em timestamptz,
  observacoes text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.tarefas (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  descricao text,
  lead_id uuid references public.leads(id) on delete set null,
  negocio_id uuid references public.negocios(id) on delete set null,
  prazo timestamptz,
  prioridade text not null default 'media' check (prioridade in ('baixa', 'media', 'alta', 'urgente')),
  status text not null default 'pendente' check (status in ('pendente', 'concluida', 'cancelada')),
  responsavel text,
  concluida_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.atividades (
  id uuid primary key default gen_random_uuid(),
  tipo text not null default 'nota',
  titulo text not null,
  descricao text,
  lead_id uuid references public.leads(id) on delete cascade,
  negocio_id uuid references public.negocios(id) on delete cascade,
  autor text,
  criado_em timestamptz not null default now()
);

create table if not exists public.notas (
  id uuid primary key default gen_random_uuid(),
  texto text not null,
  lead_id uuid references public.leads(id) on delete cascade,
  negocio_id uuid references public.negocios(id) on delete cascade,
  autor text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  cor text,
  criado_em timestamptz not null default now()
);

create table if not exists public.lead_tags (
  lead_id uuid not null references public.leads(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (lead_id, tag_id)
);

create table if not exists public.negocio_tags (
  negocio_id uuid not null references public.negocios(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (negocio_id, tag_id)
);

create table if not exists public.automacoes_regras (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  descricao text,
  gatilho text not null,
  condicoes jsonb not null default '{}'::jsonb,
  acoes jsonb not null default '[]'::jsonb,
  ativa boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.automacoes_execucoes (
  id uuid primary key default gen_random_uuid(),
  regra_id uuid references public.automacoes_regras(id) on delete set null,
  gatilho text not null,
  contexto jsonb not null default '{}'::jsonb,
  resultado jsonb not null default '{}'::jsonb,
  status text not null default 'sucesso' check (status in ('sucesso', 'erro', 'ignorado')),
  erro text,
  criado_em timestamptz not null default now()
);

create table if not exists public.configuracoes (
  chave text primary key,
  valor jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  acao text not null,
  entidade text not null,
  entidade_id text,
  detalhes jsonb not null default '{}'::jsonb,
  autor text,
  ip text,
  criado_em timestamptz not null default now()
);

create table if not exists public.login_tentativas (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ip text,
  sucesso boolean not null default false,
  criado_em timestamptz not null default now()
);

create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  idioma text not null default 'pt_BR',
  categoria text,
  corpo text,
  parametros jsonb not null default '[]'::jsonb,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4) Índices úteis
-- ---------------------------------------------------------------------------
create index if not exists leads_status_idx on public.leads (status) where excluido_em is null;
create index if not exists leads_criado_em_idx on public.leads (criado_em desc);
create index if not exists leads_empresa_id_idx on public.leads (empresa_id);
create index if not exists leads_ultimo_contato_idx on public.leads (ultimo_contato_em) where excluido_em is null;
create index if not exists conversas_ultima_mensagem_idx on public.conversas (ultima_mensagem_em desc nulls last);
create index if not exists conversas_status_idx on public.conversas (status);
create index if not exists mensagens_conversa_idx on public.mensagens (conversa_id, criado_em);
create index if not exists mensagens_lead_idx on public.mensagens (lead_id, criado_em);
create index if not exists empresas_nome_idx on public.empresas (lower(nome));
create index if not exists negocios_etapa_idx on public.negocios (etapa_id);
create index if not exists negocios_pipeline_idx on public.negocios (pipeline_id);
create index if not exists negocios_lead_idx on public.negocios (lead_id);
create index if not exists negocios_criado_em_idx on public.negocios (criado_em desc);
create index if not exists tarefas_status_prazo_idx on public.tarefas (status, prazo);
create index if not exists tarefas_lead_idx on public.tarefas (lead_id);
create index if not exists tarefas_negocio_idx on public.tarefas (negocio_id);
create index if not exists atividades_lead_idx on public.atividades (lead_id, criado_em desc);
create index if not exists atividades_negocio_idx on public.atividades (negocio_id, criado_em desc);
create index if not exists atividades_criado_em_idx on public.atividades (criado_em desc);
create index if not exists notas_lead_idx on public.notas (lead_id, criado_em desc);
create index if not exists notas_negocio_idx on public.notas (negocio_id, criado_em desc);
create index if not exists automacoes_regras_gatilho_idx on public.automacoes_regras (gatilho) where ativa;
create index if not exists automacoes_execucoes_criado_idx on public.automacoes_execucoes (criado_em desc);
create index if not exists audit_logs_entidade_idx on public.audit_logs (entidade, entidade_id, criado_em desc);
create index if not exists login_tentativas_email_ip_idx on public.login_tentativas (lower(email), ip, criado_em desc);

-- ---------------------------------------------------------------------------
-- 5) Triggers de atualizado_em (reaproveita a função do schema inicial)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'empresas', 'conversas', 'pipelines', 'pipeline_etapas', 'negocios',
    'tarefas', 'notas', 'automacoes_regras', 'configuracoes', 'whatsapp_templates'
  ]
  loop
    execute format('drop trigger if exists trg_%s_atualizado_em on public.%I', t, t);
    execute format(
      'create trigger trg_%s_atualizado_em before update on public.%I
         for each row execute function public.crm_tocar_atualizado_em()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 6) RLS travado + permissões só para service_role (todas as tabelas novas)
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'empresas', 'pipelines', 'pipeline_etapas', 'negocios', 'tarefas',
    'atividades', 'notas', 'tags', 'lead_tags', 'negocio_tags',
    'automacoes_regras', 'automacoes_execucoes', 'configuracoes',
    'audit_logs', 'login_tentativas', 'whatsapp_templates'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- Reforço nas tabelas antigas alteradas (já estavam assim; não custa garantir).
alter table public.leads enable row level security;
alter table public.conversas enable row level security;
alter table public.mensagens enable row level security;
revoke all on table public.leads, public.conversas, public.mensagens from public, anon, authenticated;
grant all on table public.leads, public.conversas, public.mensagens to service_role;

-- ---------------------------------------------------------------------------
-- 7) Seeds idempotentes
-- ---------------------------------------------------------------------------
-- Pipeline padrão "Vendas Galc" + 8 etapas.
insert into public.pipelines (nome, padrao)
select 'Vendas Galc', true
where not exists (select 1 from public.pipelines where nome = 'Vendas Galc');

insert into public.pipeline_etapas (pipeline_id, nome, ordem, cor, tipo)
select p.id, e.nome, e.ordem, e.cor, e.tipo
from public.pipelines p
cross join (values
  ('Novo lead',        1, '#64748b', 'aberta'),
  ('Primeiro contato', 2, '#0ea5e9', 'aberta'),
  ('Qualificação',     3, '#8b5cf6', 'aberta'),
  ('Apresentação',     4, '#f59e0b', 'aberta'),
  ('Proposta enviada', 5, '#f97316', 'aberta'),
  ('Negociação',       6, '#ec4899', 'aberta'),
  ('Fechado',          7, '#22c55e', 'ganho'),
  ('Perdido',          8, '#ef4444', 'perdido')
) as e(nome, ordem, cor, tipo)
where p.nome = 'Vendas Galc'
  and not exists (
    select 1 from public.pipeline_etapas pe
    where pe.pipeline_id = p.id and pe.ordem = e.ordem
  );

-- Configurações iniciais (preços-base da Galc Sites).
insert into public.configuracoes (chave, valor) values
  ('perfil', '{"nome": "Guilherme", "empresa": "Galc Sites", "email": "", "telefone": ""}'::jsonb),
  ('preferencias', '{"tema": "escuro", "itens_por_pagina": 25, "dias_sem_contato_alerta": 7}'::jsonb),
  ('precos_base', '{"basico": 790, "landing_page": 990, "profissional": 1490, "loja_virtual": 3490, "manutencao_mensal": 99}'::jsonb),
  ('ia', '{"modelo": "", "temperatura": 0.7, "ativo": false}'::jsonb)
on conflict (chave) do nothing;

-- Automações seed (formato de acoes: array de objetos {tipo, ...}).
insert into public.automacoes_regras (nome, descricao, gatilho, condicoes, acoes, ativa)
select v.nome, v.descricao, v.gatilho, v.condicoes, v.acoes, true
from (values
  (
    'Primeiro contato ao criar lead',
    'Ao criar um lead, cria tarefa de primeiro contato para o mesmo dia.',
    'lead_criado',
    '{}'::jsonb,
    '[{"tipo": "criar_tarefa", "titulo": "Primeiro contato com {nome}", "prioridade": "alta", "prazo_horas": 4}]'::jsonb
  ),
  (
    'Registrar movimentação de negócio',
    'Ao mover um negócio de etapa, registra a atividade no histórico.',
    'negocio_movido',
    '{}'::jsonb,
    '[{"tipo": "registrar_atividade", "titulo": "Negócio movido de etapa: {titulo}"}]'::jsonb
  ),
  (
    'Negócio ganho vira cliente',
    'Ao ganhar um negócio, registra a atividade e marca o lead com a tag cliente.',
    'negocio_ganho',
    '{}'::jsonb,
    '[{"tipo": "registrar_atividade", "titulo": "Negócio ganho 🎉"}, {"tipo": "adicionar_tag", "tag": "cliente"}]'::jsonb
  ),
  (
    'Lembrete de tarefa vencida',
    'Tarefa vencida gera uma tarefa de lembrete para reagendar ou concluir.',
    'tarefa_vencida',
    '{}'::jsonb,
    '[{"tipo": "criar_tarefa", "titulo": "Lembrete: tarefa vencida — {titulo}", "prioridade": "urgente", "prazo_horas": 2}]'::jsonb
  )
) as v(nome, descricao, gatilho, condicoes, acoes)
where not exists (select 1 from public.automacoes_regras r where r.nome = v.nome);

commit;
