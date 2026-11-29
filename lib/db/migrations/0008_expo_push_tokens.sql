-- Notificações nativas (Expo Push) dos apps Ampara (responsável) e Ampara Kids.
-- Só adiciona uma tabela nova. Não altera nem apaga dados existentes.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS expo_push_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  parent_user_id text REFERENCES users(id) ON DELETE CASCADE,
  child_id text REFERENCES users(id) ON DELETE CASCADE,
  platform text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT expo_push_tokens_one_owner CHECK (
    (parent_user_id IS NOT NULL AND child_id IS NULL)
    OR (parent_user_id IS NULL AND child_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS expo_push_tokens_parent_idx ON expo_push_tokens (parent_user_id);
CREATE INDEX IF NOT EXISTS expo_push_tokens_child_idx ON expo_push_tokens (child_id);

COMMIT;
