-- pm · tela 8 (Comissão) · req 14fdb9ae — seed SÓ-DEMO da classificação por papel/base
-- Objetivo (RD-38): a tela /dashboard/pm/comissao mostra o selo "papel · tipo · base" em comissões reais.
-- Hoje a DEMO P&M tem 9 comissões, todas 'unica' e com papel/base_tipo nulos (nenhum selo aparece).
-- Esta migration SÓ-DEMO deixa 2 comissões classificadas: uma ÚNICA (base contrato) e uma RECORRENTE (base fee).
-- Aditiva e idempotente; toda escrita é guardada pelo company_id da empresa DEMO P&M (b0700000-...-002).
-- Não toca estrutura, RLS, permissão nem dado de cliente real.

DO $$
DECLARE
  v_demo   uuid := 'b0700000-0000-4000-a000-000000000002';  -- Agência (P&M) - DEMO
  v_unica  uuid := '9c4df9f1-9463-4b35-91d1-acf31acc8842';  -- comissão única já existente na DEMO (status a_pagar)
  v_rec    uuid := 'b0700000-0000-4000-a000-00000c011a01';  -- id fixo da comissão recorrente semeada (namespace DEMO)
  v_fee    uuid := '09e20559-f938-4c13-82af-52dd034c8171';  -- contrato (fee) recorrente da DEMO, base da comissão
  v_vend   uuid := '4a3b3c86-e1a0-412c-9d0b-ac22f35c2abb';  -- vendedor já usado em comissões da DEMO
BEGIN
  -- Guarda dura: só roda se a empresa DEMO existir e for de demonstração.
  IF NOT EXISTS (
    SELECT 1 FROM public.companies
    WHERE id = v_demo AND is_demo = true
  ) THEN
    RAISE NOTICE 'DEMO P&M nao encontrada ou nao e is_demo; seed ignorado.';
    RETURN;
  END IF;

  -- 1) Comissão ÚNICA, base Contrato, papel comercial (classifica uma comissão já existente da DEMO).
  UPDATE public.agency_comissao
     SET papel = COALESCE(NULLIF(papel, ''), 'comercial'),
         tipo = 'unica',
         base_tipo = 'contrato'
   WHERE company_id = v_demo
     AND id = v_unica
     AND deleted_em IS NULL;

  -- 2) Comissão RECORRENTE, base Fee, papel gestor do fee (semeada, ligada a um fee recorrente da DEMO).
  INSERT INTO public.agency_comissao
    (id, company_id, vendedor_id, base_valor, percentual, valor_comissao,
     competencia, status, tipo, papel, base_tipo, base_ref_id, criado_em)
  SELECT
    v_rec, v_demo, v_vend, 8000.00, 10.00, 800.00,
    date_trunc('month', now())::date, 'a_pagar', 'recorrente', 'gestor do fee', 'fee', v_fee, now()
  WHERE NOT EXISTS (
    SELECT 1 FROM public.agency_comissao WHERE id = v_rec
  );

  -- Reafirma a classificação na linha recorrente (idempotente em re-execução).
  UPDATE public.agency_comissao
     SET tipo = 'recorrente', papel = 'gestor do fee', base_tipo = 'fee', base_ref_id = v_fee
   WHERE company_id = v_demo
     AND id = v_rec;
END $$;
