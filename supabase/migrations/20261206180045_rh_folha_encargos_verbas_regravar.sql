-- RH · Folha (Encargos) · REENVIO IDEMPOTENTE das verbas — correção do bug "reenvio duplica verba".
--
-- PROBLEMA (apontado pelo Eng. Chefe, pós #7672): a rota /api/industrial/folha/upload, no caminho
-- Encargos ("Encargos da Empresa", origem='planilha'), fazia um DELETE cru em folha_verba seguido de
-- INSERT. A TRAVA de delete físico (20260714140000_p0_trava_delete_fisico) RAISE em folha_verba, mas a
-- rota NÃO conferia o erro do DELETE — ele falhava silencioso e o INSERT duplicava as verbas. Na carga do
-- ano o RH reenvia Mar–Out (já no banco) e as verbas ficavam EM DOBRO nos BIs.
--
-- CORREÇÃO: mesma doutrina do fn_rh_folha_recibo_gravar (RD-30: "folha não se apaga") — SEM DELETE físico.
-- Esta RPC regrava as verbas do Encargos (origem='planilha', e as legadas sem origem) da competência de
-- forma IDEMPOTENTE: zera as antigas (valor=0) e, por (matrícula, código de verba), ATUALIZA a existente
-- ou INSERE a nova. Reenviar o mesmo Encargos 2× deixa a MESMA contagem de verbas vivas e o mesmo total;
-- verba que some fica zerada (não conta), sem apagar documento de folha. Também cicatriza duplicatas que o
-- bug já tenha gerado (as sobras ficam em valor=0 no próximo reenvio).
--
-- SENSÍVEL (RD-94.1): função nova que grava SALÁRIO (LGPD/trabalhista) → etiqueta revisao-eng-chefe, aguarda
-- MERGE AUTORIZADO. ADITIVA: função nova, sem DDL de estrutura, sem alterar/apagar dado de cliente real.
-- Guardas espelham o fn_rh_folha_recibo_gravar: fn__guarda_empresa (empresa do usuário) + fn__mao_obra_exige_gestor.
-- GRANT igual ao recibo: authenticated + service_role; REVOKE anon/PUBLIC.
-- Code: code-desenvolvedor-3

CREATE OR REPLACE FUNCTION public.fn_rh_folha_encargos_verbas_regravar(
  p_company_id uuid,
  p_competencia date,
  p_verbas jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  vb        record;
  v_fcid    uuid;
  v_vid     uuid;
  n_upd     int := 0;
  n_ins     int := 0;
  n_zeradas int := 0;
  n_vivas   int := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);
  IF p_competencia IS NULL OR jsonb_typeof(p_verbas) <> 'array' THEN
    RAISE EXCEPTION 'Informe a competência e as verbas do Encargos.';
  END IF;
  p_competencia := date_trunc('month', p_competencia)::date;

  -- 1) zera as verbas antigas do Encargos (origem 'planilha' e as legadas sem origem) desta competência.
  --    Sem DELETE (RD-30): a verba que sumir fica em valor=0 (não conta nos BIs); duplicata antiga cicatriza aqui.
  UPDATE public.folha_verba fv SET valor = 0
   WHERE fv.company_id = p_company_id
     AND fv.competencia = p_competencia
     AND (fv.origem = 'planilha' OR fv.origem IS NULL)
     AND fv.valor <> 0;
  GET DIAGNOSTICS n_zeradas = ROW_COUNT;

  -- 2) por (matrícula, código de verba): atualiza a existente ou insere a nova. Idempotente.
  FOR vb IN
    SELECT NULLIF(regexp_replace(COALESCE(v->>'matricula',''), '\D', '', 'g'), '')::int AS matricula,
           NULLIF(btrim(v->>'codigo_verba'), '')                                        AS codigo_verba,
           max(NULLIF(btrim(v->>'descricao'), ''))                                      AS descricao,
           max(NULLIF(v->>'tipo', ''))                                                  AS tipo,
           sum(COALESCE(NULLIF(v->>'valor','')::numeric, 0))                            AS valor
      FROM jsonb_array_elements(p_verbas) v
     WHERE NULLIF(regexp_replace(COALESCE(v->>'matricula',''), '\D', '', 'g'), '') IS NOT NULL
       AND NULLIF(btrim(v->>'codigo_verba'), '') IS NOT NULL
     GROUP BY 1, 2
  LOOP
    IF vb.matricula IS NULL OR vb.matricula <= 0 THEN CONTINUE; END IF;

    -- resolve a competência-mãe da matrícula (já gravada pelo upsert de folha_competencia antes desta chamada)
    SELECT fc.id INTO v_fcid FROM public.folha_competencia fc
     WHERE fc.company_id = p_company_id AND fc.matricula = vb.matricula AND fc.competencia = p_competencia
     LIMIT 1;
    IF v_fcid IS NULL THEN CONTINUE; END IF;

    v_vid := NULL;
    SELECT fv.id INTO v_vid FROM public.folha_verba fv
     WHERE fv.company_id = p_company_id AND fv.competencia = p_competencia AND fv.matricula = vb.matricula
       AND (fv.origem = 'planilha' OR fv.origem IS NULL) AND fv.codigo_verba = vb.codigo_verba
     ORDER BY fv.criado_em LIMIT 1;

    IF v_vid IS NULL THEN
      INSERT INTO public.folha_verba
        (folha_competencia_id, company_id, matricula, competencia, codigo_verba, descricao, valor, tipo, origem)
      VALUES
        (v_fcid, p_company_id, vb.matricula, p_competencia, vb.codigo_verba, vb.descricao, vb.valor, vb.tipo, 'planilha');
      n_ins := n_ins + 1;
    ELSE
      UPDATE public.folha_verba
         SET folha_competencia_id = v_fcid, descricao = vb.descricao, valor = vb.valor, tipo = vb.tipo, origem = 'planilha'
       WHERE id = v_vid;
      n_upd := n_upd + 1;
    END IF;
  END LOOP;

  SELECT count(*) INTO n_vivas FROM public.folha_verba
   WHERE company_id = p_company_id AND competencia = p_competencia AND origem = 'planilha' AND valor <> 0;

  RETURN jsonb_build_object(
    'ok', true,
    'competencia', to_char(p_competencia, 'YYYY-MM-DD'),
    'zeradas', n_zeradas,
    'atualizadas', n_upd,
    'inseridas', n_ins,
    'verbas_vivas', n_vivas
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_rh_folha_encargos_verbas_regravar(uuid, date, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_encargos_verbas_regravar(uuid, date, jsonb) TO authenticated, service_role;
