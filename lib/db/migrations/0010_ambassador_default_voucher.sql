-- Voucher padrão por embaixador: o link ?ref=CODIGO aplica esse desconto
-- automaticamente no checkout. Só adiciona uma coluna nullable.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE ambassadors
  ADD COLUMN IF NOT EXISTS default_voucher_id uuid REFERENCES vouchers(id) ON DELETE SET NULL;

COMMIT;
