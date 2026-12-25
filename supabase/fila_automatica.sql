-- Fila automática do Postar (2026-12-25) — regras em docs/fila-automatica.md.
--
-- A campanha do Postar deixa de ter fim: cada conta percorre a mesma sequência
-- de vídeos, um post por vez, no intervalo configurado, e recomeça. O vídeo cuja
-- média de views fica abaixo de distribute_campaigns.min_views (a métrica
-- obrigatória) sai da sequência.
--
-- 1. distribute_campaigns.min_views: a métrica. Preenchida = fila automática;
--    nula = campanha comum (Modo Ciclo e fila ideal).
-- 2. fila_videos: a sequência da fila, com o estado de cada vídeo nela.
-- 3. fila_auto_videos / fila_auto_contas: agregados que o motor e a aba Fila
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
  'Métrica obrigatória: média mínima de views por vídeo. Preenchida = fila automática (sem fim).';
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
  -- Descartado pela métrica, com os números do momento.
  cut_at      timestamptz,
  cut_avg     numeric,
  cut_posts   integer,
  -- Religado à mão depois do corte: só contam posts publicados a partir daqui.
  count_from  timestamptz,
  added_at    timestamptz not null default now(),
  primary key (campaign_id, video_id)
);

create index if not exists fila_videos_video_idx on public.fila_videos (video_id);

-- Só o servidor (service role) lê e grava.
alter table public.fila_videos enable row level security;
revoke all on public.fila_videos from anon, authenticated;

-- ── 3. Agregados ────────────────────────────────────────────────────────────
-- Números de cada vídeo na fila. "mature" = post cuja leitura de views foi feita
-- p_mature_hours depois de publicado: só ele entra na média da métrica.
create or replace function public.fila_auto_videos(p_campaign_id uuid, p_mature_hours integer)
returns table (
  video_id uuid, "position" integer, paused_at timestamptz, cut_at timestamptz,
  cut_avg numeric, cut_posts integer, count_from timestamptz,
  posts bigint, views bigint, mature_posts bigint, mature_views bigint
)
language sql stable
set search_path = public
as $$
  select fv.video_id, fv.position, fv.paused_at, fv.cut_at, fv.cut_avg, fv.cut_posts, fv.count_from,
         count(sp.id),
         coalesce(sum(sp.insights_plays), 0)::bigint,
         count(sp.id) filter (where m.ok),
         coalesce(sum(sp.insights_plays) filter (where m.ok), 0)::bigint
    from public.fila_videos fv
    left join public.scheduled_posts sp
      on sp.campaign_id = fv.campaign_id
     and sp.video_id = fv.video_id
     and sp.status = 'published'
     and sp.published_at is not null
    left join lateral (
      select sp.insights_plays is not null
         and coalesce(sp.insights_plays_at, sp.insights_fetched_at)
             >= sp.published_at + make_interval(hours => p_mature_hours)
         and (fv.count_from is null or sp.published_at >= fv.count_from) as ok
    ) m on true
   where fv.campaign_id = p_campaign_id
   group by fv.campaign_id, fv.video_id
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

revoke execute on function public.fila_auto_videos(uuid, integer) from public, anon, authenticated;
revoke execute on function public.fila_auto_contas(uuid) from public, anon, authenticated;
grant execute on function public.fila_auto_videos(uuid, integer) to service_role;
grant execute on function public.fila_auto_contas(uuid) to service_role;

notify pgrst, 'reload schema';

select
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'distribute_campaigns'
      and column_name in ('min_views', 'account_ids', 'enrolled_account_ids', 'starts_at')) = 4 as colunas,
  to_regclass('public.fila_videos') is not null as tabela,
  (select count(*) from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('fila_auto_videos', 'fila_auto_contas')) = 2 as funcoes;
