-- Reparo: GRANTs ambíguos quando existem overloads de register_* (fase 2 + contas compartilhadas).
-- Seguro reexecutar após falha em apply-financial-ar-ap na linha 671 da fase 2.

DO $$
DECLARE
  fn text;
  rec record;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'register_receivable_settlement',
    'register_payable_settlement',
    'register_receivable_settlement_batch'
  ]
  LOOP
    FOR rec IN
      SELECT p.oid::regprocedure AS sig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = fn
    LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', rec.sig);
    END LOOP;
  END LOOP;
END $$;