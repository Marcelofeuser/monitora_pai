-- Portal do embaixador (/parceiro): link mágico, sessões, cliques no link de
-- indicação e vínculo da assinatura com o embaixador.
-- Só adiciona tabelas e colunas novas (nullable). Não altera nem apaga dados.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS ambassador_login_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ambassador_id uuid NOT NULL REFERENCES ambassadors(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamp NOT NULL,
  used_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ambassador_login_tokens_ambassador_idx ON ambassador_login_tokens (ambassador_id, created_at);

CREATE TABLE IF NOT EXISTS ambassador_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ambassador_id uuid NOT NULL REFERENCES ambassadors(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamp NOT NULL,
  revoked_at timestamp,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ambassador_clicks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ambassador_id uuid NOT NULL REFERENCES ambassadors(id) ON DELETE CASCADE,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ambassador_clicks_ambassador_idx ON ambassador_clicks (ambassador_id, created_at);

ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS ambassador_id uuid REFERENCES ambassadors(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS subscriptions_ambassador_idx ON subscriptions (ambassador_id);

ALTER TABLE ambassador_commissions
  ADD COLUMN IF NOT EXISTS invoice_amount_cents integer,
  ADD COLUMN IF NOT EXISTS paid_at timestamp;

COMMIT;
