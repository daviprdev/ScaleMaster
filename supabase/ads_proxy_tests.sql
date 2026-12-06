-- Proxy tests: agent tests proxies on behalf of the dialog
CREATE TABLE IF NOT EXISTS ads_proxy_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id UUID NOT NULL,
  user_id UUID NOT NULL,
  lines JSONB NOT NULL DEFAULT '[]'::jsonb,
  results JSONB DEFAULT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Proxy line per perfil (shows in shield)
ALTER TABLE ads_perfis ADD COLUMN IF NOT EXISTS proxy_line TEXT DEFAULT NULL;
