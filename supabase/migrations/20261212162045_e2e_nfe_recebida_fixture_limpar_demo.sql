-- Limpeza de fixture de teste visível na DEMO (robô/CEO · caixa 6a249172 · Code: aud8claudeps).
--
-- SINTOMA (RD-38): em NF-e recebidas da DEMO Comércio (b0700000-…004) aparecem dezenas de notas de
-- teste "E2E 1692 A CONCLUIR …"/"E2E 1692 CONCLUIDA …" (origem focus_distribuicao), 2 novas por run.
--
-- CAUSA: o teste e2e e2e/jornadas/aceitacao/gean-recebimento-nfe-tela-1692.spec.ts cria 2 NF-e por run
-- e tenta apagá-las no afterAll com DELETE físico via service_role. O gatilho trg_bloqueia_delete_fisico
-- (fn_bloqueia_delete_fisico, RD-30) barra o DELETE físico a menos que app.permitir_delete_fisico='on';
-- o teste não seta esse GUC e o .catch(() => {}) do afterAll engole o erro — por isso as fixtures ficam.
--
-- FIX DURÁVEL: função de manutenção SÓ-DEMO que apaga por id, setando o GUC local (contorna RD-30 apenas
-- para linhas de fixture 'E2E %' em empresa is_demo). O afterAll do teste passa a chamá-la (PR). Mais a
-- limpeza imediata dos órfãos já acumulados. Nada toca dado de cliente (guarda is_demo + prefixo 'E2E ').

-- ci-sem-guarda: fn_e2e_nfe_recebida_fixture_limpar — manutenção de fixtures de teste só por service_role
-- (REVOKE anon/PUBLIC + GRANT só service_role), guardada por is_demo + emitente 'E2E %'; não é função de
-- usuário, logo não há company de auth.uid() a conferir — a própria guarda is_demo delimita o universo.
CREATE OR REPLACE FUNCTION public.fn_e2e_nfe_recebida_fixture_limpar(p_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_n integer;
BEGIN
  IF p_ids IS NULL OR array_length(p_ids, 1) IS NULL THEN
    RETURN 0;
  END IF;
  -- trava de segurança: só apaga linhas que EXISTEM e são fixture de teste ('E2E %') em empresa de
  -- demonstração (is_demo). Qualquer id que aponte para fora disso aborta a chamada inteira.
  IF EXISTS (
    SELECT 1
    FROM erp_nfe_recebidas n
    JOIN companies c ON c.id = n.company_id
    WHERE n.id = ANY(p_ids)
      AND (c.is_demo IS NOT TRUE OR n.emitente_razao NOT LIKE 'E2E %')
  ) THEN
    RAISE EXCEPTION 'fn_e2e_nfe_recebida_fixture_limpar: só fixtures de teste (emitente E2E %%) em empresa de demonstração';
  END IF;
  PERFORM set_config('app.permitir_delete_fisico', 'on', true);
  WITH del AS (
    DELETE FROM erp_nfe_recebidas
    WHERE id = ANY(p_ids)
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM del;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_e2e_nfe_recebida_fixture_limpar(uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_e2e_nfe_recebida_fixture_limpar(uuid[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_e2e_nfe_recebida_fixture_limpar(uuid[]) TO service_role;

-- Limpeza imediata dos órfãos já acumulados (só empresa is_demo, só fixtures de teste 'E2E %').
DO $$
DECLARE
  v_n integer;
BEGIN
  PERFORM set_config('app.permitir_delete_fisico', 'on', true);
  WITH del AS (
    DELETE FROM erp_nfe_recebidas n
    USING companies c
    WHERE c.id = n.company_id
      AND c.is_demo IS TRUE
      AND n.emitente_razao LIKE 'E2E %'
    RETURNING 1
  )
  SELECT count(*) INTO v_n FROM del;
  RAISE NOTICE 'fixtures E2E de NF-e recebida apagadas na DEMO: %', v_n;
END;
$$;
