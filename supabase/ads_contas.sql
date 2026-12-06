-- Aba Contas AdsPower (2026-11-29) — agente local no PC do dono via AdsPower.
--
-- Depende das tabelas emulator_agents e emulator_jobs que foram apagadas em
-- 29/11 (remoção do Emulador/Contas VPS). Este arquivo recria ambas e adiciona
-- as colunas extras (kind, slots, media) mais as tabelas ads_lotes e ads_perfis.
--
-- Aplicar à mão no Supabase SQL Editor. Idempotente: pode rodar várias vezes.

-- ═══════════════════════════════════════════════════════════════
-- 1. Recriar emulator_agents (base para o agente-adspower)
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.emulator_agents (
  id             uuid        primary key default gen_random_uuid(),
  user_id        uuid        not null references auth.users(id) on delete cascade,
  token_hash     text        not null unique,
  hostname       text,
  agent_version  text,
  mumu_version   text,
  mumu_error     text,
  instances      jsonb       not null default '[]'::jsonb,
  tasks          jsonb       not null default '[]'::jsonb,
  last_seen_at   timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists emulator_agents_user_idx on public.emulator_agents (user_id);

alter table public.emulator_agents add column if not exists kind  text    not null default 'mumu';
alter table public.emulator_agents add column if not exists slots integer;
alter table public.emulator_agents add column if not exists media jsonb   not null default '[]'::jsonb;
alter table public.emulator_agents add column if not exists ads_profiles jsonb not null default '[]'::jsonb;
alter table public.emulator_agents add column if not exists proxy_info jsonb not null default '{}'::jsonb;

alter table public.emulator_agents enable row level security;
revoke all on public.emulator_agents from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 2. Recriar emulator_jobs (base para ads_perfis FK)
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.emulator_jobs (
  id              uuid        primary key default gen_random_uuid(),
  user_id         uuid        not null references auth.users(id) on delete cascade,
  agent_id        uuid        not null references public.emulator_agents(id) on delete cascade,
  kind            text        not null default 'nova-conta',
  label           text,
  template_index  integer     not null default 0,
  instance_index  integer,
  input_enc       text        not null,
  steps           jsonb       not null default '[]'::jsonb,
  status          text        not null default 'queued'
                              check (status in ('queued', 'running', 'done', 'error')),
  error           text,
  prompt          text,
  reply           text,
  created_at      timestamptz not null default now(),
  started_at      timestamptz,
  finished_at     timestamptz,
  updated_at      timestamptz not null default now()
);

create index if not exists emulator_jobs_agent_status_idx on public.emulator_jobs (agent_id, status);
create index if not exists emulator_jobs_user_created_idx on public.emulator_jobs (user_id, created_at desc);

alter table public.emulator_jobs enable row level security;
revoke all on public.emulator_jobs from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 3. ads_lotes — cada lote do painel
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.ads_lotes (
  id               uuid        primary key default gen_random_uuid(),
  user_id          uuid        not null references auth.users(id) on delete cascade,
  quantidade       int         not null,
  portal_link      text        not null,
  link_saas        text        not null,
  link_suite       text        not null,
  legenda_sticker  text,
  nome_destaque    text,
  bio              text,
  status           text        not null default 'pendente',
  criado_em        timestamptz not null default now()
);

alter table public.ads_lotes enable row level security;
revoke all on public.ads_lotes from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 4. ads_perfis — cada perfil dentro de um lote
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.ads_perfis (
  id               uuid        primary key default gen_random_uuid(),
  job_id           uuid        not null unique references public.emulator_jobs(id) on delete cascade,
  lote_id          uuid        not null references public.ads_lotes(id) on delete cascade,
  perfil_id        text,
  username         text,
  status           text        not null default 'fila',
  motivo           text,
  criado_em        timestamptz not null default now()
);

alter table public.ads_perfis add column if not exists ads_profile_id text;
alter table public.ads_perfis add column if not exists proxy_ip text;

create index if not exists ix_ads_perfis_lote on public.ads_perfis(lote_id, status);

alter table public.ads_perfis enable row level security;
revoke all on public.ads_perfis from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 5. Reload do PostgREST e verificação
-- ═══════════════════════════════════════════════════════════════

notify pgrst, 'reload schema';

select (
  select count(*) from information_schema.tables
   where table_schema = 'public'
     and table_name in ('emulator_agents', 'emulator_jobs', 'ads_lotes', 'ads_perfis')
) = 4 as aplicado;
