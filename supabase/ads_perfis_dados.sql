-- agente-vps-v2: colunas extras para dados da conta + link_sticker no lote
-- Aplicar à mão no Supabase SQL Editor. Idempotente.

-- ads_perfis — dados que o agente envia ao SaaS
alter table public.ads_perfis add column if not exists email           text;
alter table public.ads_perfis add column if not exists nome            text;
alter table public.ads_perfis add column if not exists birthday        text;
alter table public.ads_perfis add column if not exists password_enc    text;
alter table public.ads_perfis add column if not exists totp_secret_enc text;
alter table public.ads_perfis add column if not exists proxy           text;
alter table public.ads_perfis add column if not exists sessao_proxy    text;
alter table public.ads_perfis add column if not exists fingerprint     jsonb;
alter table public.ads_perfis add column if not exists cookies_enc     text;

-- ads_lotes — link_sticker (URL do sticker no story)
alter table public.ads_lotes add column if not exists link_sticker     text;

notify pgrst, 'reload schema';
