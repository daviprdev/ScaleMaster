-- Migration: campanha da aba Postar nunca solta posts atrasados em rajada
-- Data: 2026-11-29
-- Aplicação: após distribute_campaigns_pause.sql. Idempotente.
--
-- Caso de 29/11: campanha criada às 13:44 com início em 17/11 (12 dias no
-- passado). Todos os slots de 17/11 até a hora da criação nasceram vencidos e
-- o publish-scheduled publicava um por conta a cada execução: cada conta levou
-- um vídeo a cada ~4 min, em vez de um a cada 30 min.
--
-- realinhar_campanhas_atrasadas(): para cada (campanha, conta) de campanha
-- 'active' e fora do Modo Ciclo com 2 ou mais posts vencidos, empurra TODOS os
-- pendentes daquele par por (now() - vencido mais antigo). O mais antigo sai
-- agora e os seguintes mantêm o intervalo da campanha (mesma lógica do
-- retomar da pausa). Um post vencido só (atraso normal do cron) não mexe.
-- Stories e o Modo Ciclo (burst_mode, 2 s entre vídeos de propósito) ficam fora.
-- Chamada pelo publish-scheduled antes de buscar o lote; devolve quantos
-- posts foram empurrados.

create or replace function public.realinhar_campanhas_atrasadas()
returns integer
language sql
security definer
set search_path = public
as $$
  with atrasados as (
    select p.campaign_id, p.account_id, min(p.scheduled_at) as mais_antigo
    from scheduled_posts p
    join distribute_campaigns c on c.id = p.campaign_id
    where p.status = 'pending'
      and p.scheduled_at <= now()
      and coalesce(p.post_type, 'reel') <> 'story'
      and c.status = 'active'
      and not coalesce(c.burst_mode, false)
    group by p.campaign_id, p.account_id
    having count(*) >= 2
  ),
  empurrados as (
    update scheduled_posts s
       set scheduled_at = s.scheduled_at + (now() - a.mais_antigo)
      from atrasados a
     where s.campaign_id = a.campaign_id
       and s.account_id = a.account_id
       and s.status = 'pending'
       and coalesce(s.post_type, 'reel') <> 'story'
    returning 1
  )
  select count(*)::integer from empurrados;
$$;

revoke execute on function public.realinhar_campanhas_atrasadas() from public, anon, authenticated;
grant execute on function public.realinhar_campanhas_atrasadas() to service_role;
