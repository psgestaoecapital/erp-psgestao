-- RH · Folha (Indústria) — reenvio do "Encargos da Empresa" IDEMPOTENTE, sem duplicar verba.
--
-- BUG (apontado pelo Code, antes do RH da Frioeste carregar o ano): a rota de upload da folha
-- (src/app/api/industrial/folha/upload/route.ts, via Encargos) fazia:
--     supabaseAdmin.from('folha_verba').delete().eq(competencia).or(origem planilha/null)
--     + insert das novas verbas
-- Mas folha_verba tem o gatilho trg_bloqueia_delete_fisico (RD-30: folha/documento financeiro NÃO
-- se apaga), que LEVANTA exceção no DELETE físico. A rota NÃO capturava o erro do delete
-- (`await ...delete()` sem `{ error }`), então o delete falhava em silêncio e o insert seguinte
-- DUPLICAVA as verbas. No reenvio de Mar–Out (que o RH faz ao carregar o ano) as verbas ficariam
-- em DOBRO nos BIs financeiros.
--
-- CORREÇÃO (mesmo padrão já usado pelo recibo em fn_rh_folha_recibo_gravar — "Sem DELETE (RD-30)"):
-- esta RPC SECURITY DEFINER troca as verbas 'planilha' (e legadas sem origem) da competência de
-- forma IDEMPOTENTE, sem apagar fisicamente:
--   1) ZERA (valor = 0) as verbas planilha/legadas da competência que NÃO vierem no novo Encargos;
--   2) faz UPSERT por (matrícula, código_verba): atualiza a verba existente da mesma chave ou insere
--      a nova — somando duplicatas do mesmo código na própria planilha.
-- Reenviar o MESMO Encargos N vezes mantém a contagem e o total das verbas (as mesmas chaves são
-- atualizadas, nenhuma é inserida de novo). As verbas do recibo (origem 'pdf_leitor') ficam intactas.
--
-- ADITIVO: cria uma função nova. Não altera tabela, nem trigger, nem nenhuma verba já existente além
-- da troca idempotente da própria competência. SECURITY DEFINER com guarda de empresa + gestor
-- (fn__guarda_empresa / fn__mao_obra_exige_gestor), igual ao recibo. Autoria por auth.uid() preservada
-- pela guarda; criado_por de verba nova é herdado do padrão da tabela (não há coluna de autor na verba).

CREATE OR REPLACE FUNCTION public.fn_rh_folha_encargos_verbas_gravar(
  p_company_id uuid, p_competencia date, p_verbas jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  vb        record;
  v_fid     uuid;
  v_vid     uuid;
  n_upsert  int := 0;
  n_zeradas int := 0;
  n_total   int := 0;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);
  IF p_competencia IS NULL OR jsonb_typeof(p_verbas) <> 'array' THEN
    RAISE EXCEPTION 'Informe a competência e as verbas do Encargos.';
  END IF;
  p_competencia := date_trunc('month', p_competencia)::date;

  -- 1) Zera (RD-30: não apaga) as verbas planilha/legadas da competência que não vierem no novo Encargos.
  UPDATE public.folha_verba fv SET valor = 0
   WHERE fv.company_id = p_company_id
     AND fv.competencia = p_competencia
     AND (fv.origem = 'planilha' OR fv.origem IS NULL)
     AND fv.valor <> 0
     AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_verbas) nv
        WHERE (nv->>'matricula') ~ '^\d+$'
          AND (nv->>'matricula')::int = fv.matricula
          AND COALESCE(NULLIF(nv->>'codigo_verba', ''), '(sem código)') = fv.codigo_verba);
  GET DIAGNOSTICS n_zeradas = ROW_COUNT;

  -- 2) Upsert por (matrícula, código_verba): soma duplicatas do mesmo código na planilha.
  FOR vb IN
    SELECT (v->>'matricula')::int AS matricula,
           COALESCE(NULLIF(v->>'codigo_verba', ''), '(sem código)') AS codigo_verba,
           max(NULLIF(v->>'descricao', '')) AS descricao,
           sum(COALESCE(NULLIF(v->>'valor', '')::numeric, 0)) AS valor,
           max(NULLIF(v->>'tipo', '')) AS tipo
      FROM jsonb_array_elements(p_verbas) v
     WHERE (v->>'matricula') ~ '^\d+$'
     GROUP BY 1, 2
  LOOP
    -- a verba só existe atrelada à linha de competência da matrícula (mesma regra da rota)
    v_fid := NULL;
    SELECT fc.id INTO v_fid FROM public.folha_competencia fc
     WHERE fc.company_id = p_company_id AND fc.matricula = vb.matricula AND fc.competencia = p_competencia
     LIMIT 1;
    IF v_fid IS NULL THEN CONTINUE; END IF;

    v_vid := NULL;
    SELECT fv.id INTO v_vid FROM public.folha_verba fv
     WHERE fv.company_id = p_company_id AND fv.competencia = p_competencia AND fv.matricula = vb.matricula
       AND (fv.origem = 'planilha' OR fv.origem IS NULL) AND fv.codigo_verba = vb.codigo_verba
     ORDER BY fv.criado_em LIMIT 1;

    IF v_vid IS NULL THEN
      INSERT INTO public.folha_verba
        (folha_competencia_id, company_id, matricula, competencia, codigo_verba, descricao, valor, tipo, origem)
      VALUES
        (v_fid, p_company_id, vb.matricula, p_competencia, vb.codigo_verba, vb.descricao, vb.valor, vb.tipo, 'planilha');
    ELSE
      UPDATE public.folha_verba
         SET folha_competencia_id = v_fid, descricao = vb.descricao, valor = vb.valor, tipo = vb.tipo, origem = 'planilha'
       WHERE id = v_vid;
    END IF;
    n_upsert := n_upsert + 1;
  END LOOP;

  SELECT count(*) INTO n_total FROM public.folha_verba
   WHERE company_id = p_company_id AND competencia = p_competencia AND (origem = 'planilha' OR origem IS NULL);

  RETURN jsonb_build_object(
    'ok', true,
    'competencia', to_char(p_competencia, 'YYYY-MM-DD'),
    'verbas_gravadas', n_upsert,
    'verbas_zeradas', n_zeradas,
    'verbas_planilha_no_mes', n_total);
END
$function$;

-- Guarda de função: não abre a anônimo; execução só para quem está logado / serviço (a guarda de
-- empresa + gestor dentro da função valida o acesso real).
REVOKE ALL ON FUNCTION public.fn_rh_folha_encargos_verbas_gravar(uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_encargos_verbas_gravar(uuid, date, jsonb) TO authenticated, service_role;
