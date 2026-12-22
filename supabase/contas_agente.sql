-- contas_agente.sql — Pipeline de contas (agente-local + agente-vps).
--
-- Tabelas novas: contas_agentes, contas_proxies, contas_lotes, contas,
-- contas_comandos, contas_eventos. O sync do agente é por token sha256,
-- fail-closed. Tudo pela service role; RLS ligada, sem policy, revoke.
-- Idempotente. Depende de producao.sql (prod_modelos, prod_apps_meta,
-- prod_modelo_midias).

-- ───────────────── contas_agentes ─────────────────
create table if not exists public.contas_agentes (
  id            uuid        primary key default gen_random_uuid(),
  nome          text        not null,
  token_sha256  text        not null unique,
  slots         int         not null default 6,
  capacidade    jsonb       not null default '{}'::jsonb,
  ultimo_sync   timestamptz,
  versao        text,
  criado_em     timestamptz not null default now()
);

-- ───────────────── contas_proxies ─────────────────
create table if not exists public.contas_proxies (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users(id) on delete cascade,
  host          text        not null,
  porta         int         not null,
  usuario_cript text        not null,
  senha_cript   text        not null,
  session_id    text        not null unique,
  ip            text,
  cidade        text,
  uf            text,
  pais          text        not null default 'BR',
  status        text        not null default 'livre'
                            check (status in ('livre', 'em_uso', 'queimado')),
  conta_id      uuid,
  criado_em     timestamptz not null default now()
);

create index if not exists contas_proxies_user_status_idx
  on public.contas_proxies (user_id, status);
create index if not exists contas_proxies_conta_idx
  on public.contas_proxies (conta_id);

-- ───────────────── contas_lotes ─────────────────
create table if not exists public.contas_lotes (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users(id) on delete cascade,
  app_id        uuid        not null references public.prod_apps_meta(id) on delete cascade,
  modelo_id     uuid        not null references public.prod_modelos(id) on delete cascade,
  quantidade    int         not null check (quantidade between 1 and 12),
  modo          text        not null default 'completo'
                            check (modo in ('completo', 'cadastro', 'perfil_e_vincular')),
  status        text        not null default 'pendente'
                            check (status in ('pendente', 'rodando', 'concluido', 'falha')),
  criado_em     timestamptz not null default now()
);

create index if not exists contas_lotes_user_idx
  on public.contas_lotes (user_id, criado_em desc);

-- ───────────────── contas ─────────────────
create table if not exists public.contas (
  id              uuid        primary key default gen_random_uuid(),
  lote_id         uuid        not null references public.contas_lotes(id) on delete cascade,
  user_id         uuid        not null references auth.users(id) on delete cascade,
  status          text        not null default 'pendente'
                              check (status in (
                                'pendente', 'cadastrando', 'cadastrada',
                                'perfil', 'conectando', 'conectada',
                                'aquecendo', 'pronta', 'falha'
                              )),
  etapa           text,
  usuario         text,
  nome            text,
  bio             text,
  senha_cript     text,
  email           text,
  proxy_id        uuid        references public.contas_proxies(id) on delete set null,
  agente_id       uuid        references public.contas_agentes(id) on delete set null,
  link_add        text,
  perfil_tar_url  text,
  erro            text,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);

create index if not exists contas_lote_idx on public.contas (lote_id, status);
create index if not exists contas_user_idx on public.contas (user_id, criado_em desc);
create index if not exists contas_agente_idx on public.contas (agente_id, status);

-- ───────────────── contas_comandos ─────────────────
create table if not exists public.contas_comandos (
  id            uuid        primary key default gen_random_uuid(),
  conta_id      uuid        not null references public.contas(id) on delete cascade,
  kind          text        not null
                            check (kind in ('cadastrar', 'perfil', 'conectar', 'aquecer', 'excluir')),
  payload       jsonb       not null default '{}'::jsonb,
  status        text        not null default 'pendente'
                            check (status in ('pendente', 'rodando', 'done', 'falha', 'aguardando_humano')),
  lease_ate     timestamptz,
  tentativas    int         not null default 0,
  resultado     jsonb,
  criado_em     timestamptz not null default now()
);

create index if not exists contas_comandos_status_idx
  on public.contas_comandos (status, lease_ate);
create index if not exists contas_comandos_conta_idx
  on public.contas_comandos (conta_id, criado_em desc);

-- ───────────────── contas_eventos ─────────────────
create table if not exists public.contas_eventos (
  id            uuid        primary key default gen_random_uuid(),
  conta_id      uuid        not null references public.contas(id) on delete cascade,
  passo         text        not null,
  ms            int,
  print_url     text,
  criado_em     timestamptz not null default now()
);

create index if not exists contas_eventos_conta_idx
  on public.contas_eventos (conta_id, criado_em);

-- ───────────────── RLS + revoke ─────────────────
alter table public.contas_agentes  enable row level security;
alter table public.contas_proxies  enable row level security;
alter table public.contas_lotes    enable row level security;
alter table public.contas          enable row level security;
alter table public.contas_comandos enable row level security;
alter table public.contas_eventos  enable row level security;

revoke all on public.contas_agentes  from anon, authenticated;
revoke all on public.contas_proxies  from anon, authenticated;
revoke all on public.contas_lotes    from anon, authenticated;
revoke all on public.contas          from anon, authenticated;
revoke all on public.contas_comandos from anon, authenticated;
revoke all on public.contas_eventos  from anon, authenticated;

-- FK de contas_proxies.conta_id (depois de contas existir).
do $$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'contas_proxies_conta_fk'
  ) then
    alter table public.contas_proxies
      add constraint contas_proxies_conta_fk
      foreign key (conta_id) references public.contas(id) on delete set null;
  end if;
end $$;

-- Incremento atômico de contas_conectadas no app.
create or replace function public.contas_app_conectada(p_app uuid)
returns int language sql security definer set search_path = public as $$
  update public.prod_apps_meta
     set contas_conectadas = contas_conectadas + 1
   where id = p_app
  returning contas_conectadas;
$$;
revoke all on function public.contas_app_conectada(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';

select (
  select count(*) from information_schema.tables
   where table_schema = 'public'
     and table_name in (
       'contas_agentes', 'contas_proxies', 'contas_lotes',
       'contas', 'contas_comandos', 'contas_eventos'
     )
) = 6 as aplicado;
