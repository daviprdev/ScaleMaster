-- Aba Produção (06/12): modelos de conta (pools de mídia e texto), apps Meta e o
-- vínculo do lote. Padrão do projeto: RLS ligada, revoke para anon/authenticated,
-- tudo passa pelas rotas do servidor (service role). Idempotente.
--
-- prod_modelos: nome + ativo. Pools ficam em prod_modelo_midias.
-- prod_modelo_midias: pool por linha — 'perfil' e 'story' são fotos (bucket
--   prod-midias, storage_path + public_url, estado livre/usada, job_id);
--   'bio', 'legenda_sticker' e 'legenda_destaque' são textos (coluna texto).
--   Mídia usada não volta para a pool: estado='usada' até o botão Liberar.
-- prod_apps_meta: nome, link /add/<token>, perfil que hospeda o destaque, nome
--   do destaque, ativo. O lote só escolhe: link e perfil vêm daqui.

create table if not exists public.prod_modelos (
  id        uuid        primary key default gen_random_uuid(),
  user_id   uuid        not null references auth.users(id) on delete cascade,
  nome      text        not null,
  ativo     boolean     not null default true,
  criado_em timestamptz not null default now()
);

create index if not exists prod_modelos_user_idx on public.prod_modelos (user_id, ativo);

create table if not exists public.prod_modelo_midias (
  id           uuid        primary key default gen_random_uuid(),
  user_id      uuid        not null references auth.users(id) on delete cascade,
  modelo_id    uuid        not null references public.prod_modelos(id) on delete cascade,
  pool         text        not null check (pool in ('perfil', 'story', 'bio', 'legenda_sticker', 'legenda_destaque')),
  -- Fotos (perfil/story):
  storage_path text,
  public_url   text,
  -- Textos (bio/legendas):
  texto        text,
  estado       text        not null default 'livre' check (estado in ('livre', 'usada')),
  job_id       uuid        references public.emulator_jobs(id) on delete set null,
  criado_em    timestamptz not null default now(),
  -- Foto tem arquivo, texto tem conteúdo: exatamente um dos dois.
  constraint prod_modelo_midias_conteudo check (
    (pool in ('perfil','story') and storage_path is not null and public_url is not null and texto is null)
    or (pool in ('bio','legenda_sticker','legenda_destaque') and texto is not null and storage_path is null)
  )
);

create index if not exists prod_modelo_midias_pool_idx on public.prod_modelo_midias (modelo_id, pool, estado);

create table if not exists public.prod_apps_meta (
  id              uuid        primary key default gen_random_uuid(),
  user_id         uuid        not null references auth.users(id) on delete cascade,
  nome            text        not null,
  link_add        text        not null,
  perfil_destaque text,
  nome_destaque   text,
  ativo           boolean     not null default true,
  criado_em       timestamptz not null default now()
);

create index if not exists prod_apps_meta_user_idx on public.prod_apps_meta (user_id, ativo);

alter table public.prod_modelos       enable row level security;
alter table public.prod_modelo_midias enable row level security;
alter table public.prod_apps_meta     enable row level security;

revoke all on public.prod_modelos       from anon, authenticated;
revoke all on public.prod_modelo_midias from anon, authenticated;
revoke all on public.prod_apps_meta     from anon, authenticated;

notify pgrst, 'reload schema';

select (
  select count(*) from information_schema.tables
   where table_schema = 'public'
     and table_name in ('prod_modelos', 'prod_modelo_midias', 'prod_apps_meta')
) = 3 as aplicado;
