-- Modelos de conta e Apps Meta para o agente-vps-v2.
-- Aplicar à mão no Supabase SQL Editor. Idempotente.

-- ═══════════════════════════════════════════════════════════════
-- 1. ads_modelos — cada modelo agrupa pools de mídia e texto
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.ads_modelos (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users(id) on delete cascade,
  nome        text        not null,
  ativo       boolean     not null default true,
  criado_em   timestamptz not null default now()
);

create index if not exists ix_ads_modelos_user on public.ads_modelos(user_id, ativo);

alter table public.ads_modelos enable row level security;
revoke all on public.ads_modelos from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 2. Vincular mídia e texto ao modelo (nullable = pool global legada)
-- ═══════════════════════════════════════════════════════════════

alter table public.ads_midias  add column if not exists modelo_id uuid references public.ads_modelos(id) on delete set null;
alter table public.ads_textos  add column if not exists modelo_id uuid references public.ads_modelos(id) on delete set null;

create index if not exists ix_ads_midias_modelo  on public.ads_midias(modelo_id);
create index if not exists ix_ads_textos_modelo  on public.ads_textos(modelo_id);

-- ═══════════════════════════════════════════════════════════════
-- 3. ads_apps_meta — apps Meta com link, perfil e destaque
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.ads_apps_meta (
  id              uuid        primary key default gen_random_uuid(),
  user_id         uuid        not null references auth.users(id) on delete cascade,
  nome            text        not null,
  link_add        text        not null,
  perfil_destaque text,
  nome_destaque   text,
  ativo           boolean     not null default true,
  criado_em       timestamptz not null default now()
);

create index if not exists ix_ads_apps_meta_user on public.ads_apps_meta(user_id, ativo);

alter table public.ads_apps_meta enable row level security;
revoke all on public.ads_apps_meta from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════
-- 4. ads_lotes — vincular ao modelo e ao app
-- ═══════════════════════════════════════════════════════════════

alter table public.ads_lotes add column if not exists modelo_id uuid references public.ads_modelos(id) on delete set null;
alter table public.ads_lotes add column if not exists app_id    uuid references public.ads_apps_meta(id) on delete set null;

-- ═══════════════════════════════════════════════════════════════
-- 5. Reload e verificação
-- ═══════════════════════════════════════════════════════════════

notify pgrst, 'reload schema';

select (
  select count(*) from information_schema.tables
   where table_schema = 'public'
     and table_name in ('ads_modelos', 'ads_apps_meta')
) = 2 as aplicado;
