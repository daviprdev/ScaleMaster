-- contas_agente_v2.sql — Correções para o fluxo real de cadastro.
-- ALTER TABLEs idempotentes. Aplica sobre contas_agente.sql (já em prod).

-- ───────────────── contas_lotes: novos campos ─────────────────
ALTER TABLE public.contas_lotes ADD COLUMN IF NOT EXISTS portal_url text NOT NULL DEFAULT '';
ALTER TABLE public.contas_lotes ADD COLUMN IF NOT EXISTS oauth_link text NOT NULL DEFAULT '';
ALTER TABLE public.contas_lotes ADD COLUMN IF NOT EXISTS codigos_portal text[] NOT NULL DEFAULT '{}';

-- ───────────────── contas: novo campo ─────────────────
ALTER TABLE public.contas ADD COLUMN IF NOT EXISTS portal_codigo text;
ALTER TABLE public.contas ADD COLUMN IF NOT EXISTS convidado_em timestamptz;

-- Expandir CHECK de status para incluir novos estados
ALTER TABLE public.contas DROP CONSTRAINT IF EXISTS contas_status_check;
ALTER TABLE public.contas ADD CONSTRAINT contas_status_check
  CHECK (status IN (
    'pendente', 'cadastrando', 'cadastrada',
    'perfil', 'convidando', 'aguardando_aceite',
    'aceitando', 'oauth', 'conectada',
    'aquecendo', 'pronta', 'falha'
  ));

-- ───────────────── contas_comandos: novos campos + CHECK ─────────────────
ALTER TABLE public.contas_comandos ADD COLUMN IF NOT EXISTS disponivel_em timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.contas_comandos ADD COLUMN IF NOT EXISTS aguardando text;
ALTER TABLE public.contas_comandos ADD COLUMN IF NOT EXISTS resposta text;

-- Expandir CHECK de kind para incluir novos tipos
ALTER TABLE public.contas_comandos DROP CONSTRAINT IF EXISTS contas_comandos_kind_check;
ALTER TABLE public.contas_comandos ADD CONSTRAINT contas_comandos_kind_check
  CHECK (kind IN ('cadastrar', 'perfil', 'convidar', 'aceitar_convite', 'oauth', 'aquecer', 'excluir'));

-- Índice em disponivel_em para o filtro do sync
CREATE INDEX IF NOT EXISTS contas_comandos_disponivel_idx
  ON public.contas_comandos (status, disponivel_em);

notify pgrst, 'reload schema';

SELECT 'v2_aplicado' AS resultado;
