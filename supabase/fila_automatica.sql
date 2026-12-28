-- Fila automática do Postar (2026-12-25) — regras em docs/fila-automatica.md.
--
-- A campanha do Postar deixa de ter fim: as contas alternam entre os vídeos
-- ativos da fila, e o dono desliga os ruins na aba Fila. Até 28/12/2026 a média
-- de views (métrica obrigatória) tirava vídeos sozinha; o que era só dela no
-- banco (cut_*, count_from, test_*) ficou, sem uso no código.
--
-- 1. distribute_campaigns.min_views: preenchida = fila automática (o valor
--    não é usado); nula = campanha comum (Modo Ciclo e fila ideal).
-- 2. fila_videos: a sequência da fila, com o estado de cada vídeo nela.
-- 3. fila_auto_videos / fila_auto_contas / fila_auto_usos /
--    fila_medias_da_pasta: agregados que o motor, o Postar e a aba Fila
--    leem (a conta é feita no banco: o PostgREST corta respostas em 1000 linhas).
--
-- Só acrescenta: não altera nem apaga linha nenhuma. Idempotente.
-- Aplicar ANTES de publicar o código que usa.

-- ── 1. Campanha ─────────────────────────────────────────────────────────────
alter table public.distribute_campaigns
  add column if not exists min_views            integer,
  add column if not exists account_ids          uuid[] not null default '{}',
  add column if not exists enrolled_account_ids uuid[] not null default '{}',
  add column if not exists starts_at            timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'distribute_campaigns_min_views_check') then
    alter table public.distribute_campaigns
      add constraint distribute_campaigns_min_views_check check (min_views is null or min_views > 0);
  end if;
end $$;

comment on column public.distribute_campaigns.min_views is
  'Preenchida = fila automática (sem fim). O valor não é usado desde 28/12/2026 (era a métrica obrigatória).';
comment on column public.distribute_campaigns.account_ids is
  'Fila automática: contas escolhidas uma a uma (as de pasta vêm de account_folder_ids).';
comment on column public.distribute_campaigns.enrolled_account_ids is
  'Fila automática: contas que já entraram. Conta fora daqui e na pasta é nova: entra e é ativada.';
comment on column public.distribute_campaigns.starts_at is
  'Fila automática: data e hora do primeiro post.';

-- ── 2. Sequência da fila ────────────────────────────────────────────────────
create table if not exists public.fila_videos (
  campaign_id uuid        not null references public.distribute_campaigns(id) on delete cascade,
  video_id    uuid        not null references public.videos_library(id) on delete cascade,
  position    integer     not null,
  -- Desligado à mão na aba Fila (só nesta fila).
  paused_at   timestamptz,
  -- Tirado pela métrica antiga, com os números do momento: fora até ser religado.
  cut_at      timestamptz,
  cut_avg     numeric,
  cut_posts   integer,
  -- Sem uso desde 28/12/2026 (religar recomeçava o teste da métrica).
  count_from  timestamptz,
  added_at    timestamptz not null default now(),
  primary key (campaign_id, video_id)
);

create index if not exists fila_videos_video_idx on public.fila_videos (video_id);

-- Só o servidor (service role) lê e grava.
alter table public.fila_videos enable row level security;
revoke all on public.fila_videos from anon, authenticated;

-- ── 3. Agregados ────────────────────────────────────────────────────────────
-- Números de cada vídeo na fila.
--   posts/views    tudo o que a fila publicou com ele.
--   mature_*       o que entra na média: as p_window postagens mais recentes com
--                  leitura de views feita p_mature_hours depois de publicar.
--   test_*         postagens do teste já feitas ou agendadas, e em quantas
--                  contas. Falha não conta; publicada antes de p_unread_since e
--                  ainda sem leitura válida também não (outra conta posta no lugar).
-- Religado à mão (count_from): só valem os posts dali em diante.
-- A versão de 2 parâmetros, da 1ª publicação, fica no banco para o rollback.
create or replace function public.fila_auto_videos(
  p_campaign_id uuid, p_mature_hours integer, p_window integer, p_unread_since timestamptz
)
returns table (
  video_id uuid, "position" integer, paused_at timestamptz, cut_at timestamptz,
  cut_avg numeric, cut_posts integer, count_from timestamptz,
  posts bigint, views bigint, mature_posts bigint, mature_views bigint,
  test_posts bigint, test_accounts bigint
)
language sql stable
set search_path = public
as $$
  with p as (
    select sp.id, sp.video_id, sp.account_id, sp.status, sp.published_at, sp.insights_plays,
           fv.count_from is null or coalesce(sp.published_at, sp.scheduled_at) >= fv.count_from as counts,
           sp.status = 'published' and sp.published_at is not null and sp.insights_plays is not null
             and coalesce(sp.insights_plays_at, sp.insights_fetched_at)
                 >= sp.published_at + make_interval(hours => p_mature_hours) as mature
      from public.scheduled_posts sp
      join public.fila_videos fv on fv.campaign_id = sp.campaign_id and fv.video_id = sp.video_id
     where sp.campaign_id = p_campaign_id
       and sp.status in ('pending', 'publishing', 'published')
  ), n as (
    select p.*,
           counts and coalesce(mature, false) as ok,
           counts and (status <> 'published' or coalesce(mature, false) or published_at >= p_unread_since) as testing,
           row_number() over (
             partition by p.video_id, counts and coalesce(mature, false)
             order by p.published_at desc nulls last, p.id
           ) as rn
      from p
  ), a as (
    select n.video_id,
           count(*) filter (where status = 'published') as posts,
           coalesce(sum(insights_plays) filter (where status = 'published'), 0)::bigint as views,
           count(*) filter (where ok and rn <= p_window) as mature_posts,
           coalesce(sum(insights_plays) filter (where ok and rn <= p_window), 0)::bigint as mature_views,
           count(*) filter (where testing) as test_posts,
           count(distinct account_id) filter (where testing) as test_accounts
      from n
     group by n.video_id
  )
  select fv.video_id, fv.position, fv.paused_at, fv.cut_at, fv.cut_avg, fv.cut_posts, fv.count_from,
         coalesce(a.posts, 0), coalesce(a.views, 0), coalesce(a.mature_posts, 0), coalesce(a.mature_views, 0),
         coalesce(a.test_posts, 0), coalesce(a.test_accounts, 0)
    from public.fila_videos fv
    left join a on a.video_id = fv.video_id
   where fv.campaign_id = p_campaign_id
$$;

-- Última vez (ms) que cada conta postou cada vídeo por esta fila. Uma linha por
-- conta: contas × vídeos passaria do corte de 1000 linhas do PostgREST.
create or replace function public.fila_auto_usos(p_campaign_id uuid, p_account_ids uuid[])
returns table (account_id uuid, used jsonb)
language sql stable
set search_path = public
as $$
  select u.account_id, jsonb_object_agg(u.video_id, u.at)
    from (
      select sp.account_id, sp.video_id, floor(extract(epoch from max(sp.scheduled_at)) * 1000)::bigint as at
        from public.scheduled_posts sp
       where sp.campaign_id = p_campaign_id
         and sp.account_id = any (p_account_ids)
         and sp.video_id is not null
         and sp.status in ('pending', 'publishing', 'published')
       group by sp.account_id, sp.video_id
    ) u
   group by u.account_id
$$;

-- Média de views de cada vídeo da pasta nas contas do usuário, por qualquer
-- fila: a ordem "Mais visualizados". post_views_snapshots (7 dias) cobre os
-- posts de filas já apagadas.
create or replace function public.fila_medias_da_pasta(p_user_id uuid, p_folder_id uuid)
returns table (video_id uuid, posts bigint, avg_views numeric)
language sql stable
set search_path = public
as $$
  with v as (
    select id from public.videos_library where user_id = p_user_id and folder_id = p_folder_id
  ), atuais as (
    select sp.id, sp.video_id, sp.insights_plays as views
      from public.scheduled_posts sp
     where sp.user_id = p_user_id and sp.status = 'published' and sp.post_type = 'reel'
       and sp.insights_plays is not null and sp.video_id in (select id from v)
  ), antigos as (
    select distinct on (s.post_id) s.post_id, s.video_id, s.views
      from public.post_views_snapshots s
     where s.user_id = p_user_id and s.video_id in (select id from v)
     order by s.post_id, s.read_at desc
  )
  select t.video_id, count(*), avg(t.views)
    from (
      select video_id, views from atuais
      union all
      select o.video_id, o.views from antigos o where not exists (select 1 from atuais a where a.id = o.post_id)
    ) t
   group by t.video_id
$$;

-- Relógio de cada conta na fila: posts em voo, horário do último e o vídeo dele
-- (de onde a conta continua a sequência). Cancelado não conta como vídeo postado.
create or replace function public.fila_auto_contas(p_campaign_id uuid)
returns table (account_id uuid, inflight bigint, last_at timestamptz, last_video_id uuid)
language sql stable
set search_path = public
as $$
  select sp.account_id,
         count(*) filter (where sp.status in ('pending', 'publishing')),
         max(sp.scheduled_at),
         (array_agg(sp.video_id order by sp.scheduled_at desc)
            filter (where sp.video_id is not null and sp.status <> 'cancelled'))[1]
    from public.scheduled_posts sp
   where sp.campaign_id = p_campaign_id
   group by sp.account_id
$$;

revoke execute on function public.fila_auto_videos(uuid, integer, integer, timestamptz) from public, anon, authenticated;
revoke execute on function public.fila_auto_usos(uuid, uuid[]) from public, anon, authenticated;
revoke execute on function public.fila_medias_da_pasta(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.fila_auto_contas(uuid) from public, anon, authenticated;
grant execute on function public.fila_auto_videos(uuid, integer, integer, timestamptz) to service_role;
grant execute on function public.fila_auto_usos(uuid, uuid[]) to service_role;
grant execute on function public.fila_medias_da_pasta(uuid, uuid) to service_role;
grant execute on function public.fila_auto_contas(uuid) to service_role;

notify pgrst, 'reload schema';

select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'distribute_campaigns'
      and column_name in ('min_views', 'account_ids', 'enrolled_account_ids', 'starts_at')) = 4 as colunas,
  to_regclass('public.fila_videos') is not null as tabela,
  to_regprocedure('public.fila_auto_videos(uuid, integer, integer, timestamptz)') is not null
    and to_regprocedure('public.fila_auto_usos(uuid, uuid[])') is not null
    and to_regprocedure('public.fila_medias_da_pasta(uuid, uuid)') is not null
    and to_regprocedure('public.fila_auto_contas(uuid)') is not null as funcoes;
