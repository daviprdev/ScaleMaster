-- Pool de mídias e textos para o agente-vps-v2.
-- Aplicar à mão no Supabase SQL Editor. Idempotente.

-- ═══════════════════════════════════════════════════════════════
-- 1. ads_midias — fotos de perfil e story por usuário
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.ads_midias (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users(id) on delete cascade,
  tipo        text        not null check (tipo in ('perfil', 'story')),
  storage_path text       not null,
  public_url  text        not null,
  estado      text        not null default 'livre' check (estado in ('livre', 'usada')),
  job_id      uuid        references public.emulator_jobs(id) on delete set null,
  criado_em   timestamptz not null default now()
);

create index if not exists ix_ads_midias_user_tipo on public.ads_midias(user_id, tipo, estado);

alter table public.ads_midias enable row level security;
revoke all on public.ads_midias from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 2. ads_textos — pool de bios e legendas
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.ads_textos (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users(id) on delete cascade,
  tipo        text        not null check (tipo in ('bio', 'legenda')),
  texto       text        not null,
  estado      text        not null default 'livre' check (estado in ('livre', 'usada')),
  job_id      uuid        references public.emulator_jobs(id) on delete set null,
  criado_em   timestamptz not null default now()
);

create index if not exists ix_ads_textos_user_tipo on public.ads_textos(user_id, tipo, estado);

alter table public.ads_textos enable row level security;
revoke all on public.ads_textos from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 3. Colunas extras em ads_perfis para rastrear mídia usada
-- ═══════════════════════════════════════════════════════════════

alter table public.ads_perfis add column if not exists midia_perfil_id uuid references public.ads_midias(id) on delete set null;
alter table public.ads_perfis add column if not exists midia_story_id  uuid references public.ads_midias(id) on delete set null;
alter table public.ads_perfis add column if not exists texto_bio_id    uuid references public.ads_textos(id) on delete set null;
alter table public.ads_perfis add column if not exists texto_legenda_id uuid references public.ads_textos(id) on delete set null;

notify pgrst, 'reload schema';

select
  (select count(*) from information_schema.tables
    where table_schema = 'public' and table_name in ('ads_midias', 'ads_textos')) = 2 as aplicado;
