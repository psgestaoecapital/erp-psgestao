-- Reauditoria de cobertura do blueprint SEM PR (CEO aprovou 05/12/2026).
-- Antes, cada reavaliacao de requisito abria uma migration + PR so para gravar linhas em
-- blueprint_tela_cobertura (append-only). Isso enchia a fila de merge (~1/3 das PRs do Hub eram
-- so cobertura). Esta funcao permite gravar a cobertura por chamada (SELECT), sem PR.
-- Requisito NOVO ou mudanca de ESTRUTURA continua exigindo migration + PR.
--
-- Aditiva: cria APENAS a funcao nova fn_blueprint_cobertura_registrar. Nao altera nenhum requisito,
-- nenhuma tabela e nenhum dado existente. A funcao so faz INSERT em blueprint_tela_cobertura
-- (append-only: avaliado_em = now()), nunca UPDATE/DELETE, e ignora item identico ao ultimo registro
-- do mesmo requisito (mesmo status e mesma evidencia) para nao duplicar.
--
-- Guarda (SECURITY DEFINER): equipe PS ativa (fn_dev_painel_pode_ver) OU sessao de servico
-- (auth.uid() nulo, rotina de Code). REVOKE PUBLIC/anon; GRANT authenticated, service_role.

CREATE OR REPLACE FUNCTION public.fn_blueprint_cobertura_registrar(p_itens jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item       jsonb;
  v_rid        uuid;
  v_status     text;
  v_evidencia  text;
  v_foto       text;
  v_last_st    text;
  v_last_ev    text;
  v_chave      text;
  v_vistos     text[] := ARRAY[]::text[];
  v_idx        int := 0;
  v_inseridos  int := 0;
  v_ignorados  int := 0;
  v_erros      jsonb := '[]'::jsonb;
BEGIN
  -- Guarda: so equipe PS logada ou sessao de servico (Code).
  IF NOT (public.fn_dev_painel_pode_ver() OR auth.uid() IS NULL) THEN
    RAISE EXCEPTION 'sem permissao: fn_blueprint_cobertura_registrar exige equipe PS ativa ou sessao de servico';
  END IF;

  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' THEN
    RAISE EXCEPTION 'p_itens deve ser um array jsonb de itens {requisito_id, status, evidencia, foto_url?}';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_itens)
  LOOP
    v_idx := v_idx + 1;
    BEGIN
      v_status    := nullif(btrim(v_item->>'status'), '');
      v_evidencia := v_item->>'evidencia';
      v_foto      := nullif(btrim(coalesce(v_item->>'foto_url', '')), '');

      -- requisito_id presente e uuid valido
      IF (v_item->>'requisito_id') IS NULL THEN
        v_erros := v_erros || jsonb_build_object('indice', v_idx, 'erro', 'requisito_id ausente');
        CONTINUE;
      END IF;
      BEGIN
        v_rid := (v_item->>'requisito_id')::uuid;
      EXCEPTION WHEN others THEN
        v_erros := v_erros || jsonb_build_object('indice', v_idx, 'erro', 'requisito_id nao e uuid: ' || (v_item->>'requisito_id'));
        CONTINUE;
      END;

      -- requisito tem de existir
      IF NOT EXISTS (SELECT 1 FROM public.blueprint_tela_requisito r WHERE r.id = v_rid) THEN
        v_erros := v_erros || jsonb_build_object('indice', v_idx, 'requisito_id', v_rid, 'erro', 'requisito nao existe');
        CONTINUE;
      END IF;

      -- status no conjunto permitido
      IF v_status IS NULL OR v_status NOT IN ('atendido', 'parcial', 'ausente', 'quebrado', 'nao_avaliavel') THEN
        v_erros := v_erros || jsonb_build_object('indice', v_idx, 'requisito_id', v_rid,
          'erro', 'status invalido: ' || coalesce(v_status, '(nulo)') || ' (use atendido/parcial/ausente/quebrado/nao_avaliavel)');
        CONTINUE;
      END IF;

      -- evidencia nao vazia, com pelo menos 20 caracteres (deve trazer rota/consulta)
      IF v_evidencia IS NULL OR length(btrim(v_evidencia)) < 20 THEN
        v_erros := v_erros || jsonb_build_object('indice', v_idx, 'requisito_id', v_rid,
          'erro', 'evidencia vazia ou com menos de 20 caracteres (cite rota/consulta/PR)');
        CONTINUE;
      END IF;

      -- idempotencia (1/2): item identico ja tratado NESTE mesmo lote (now() e constante na transacao,
      -- entao nao da para distinguir por avaliado_em dentro do lote — deduplicamos pela chave).
      v_chave := md5(v_rid::text || '|' || v_status || '|' || v_evidencia);
      IF v_chave = ANY (v_vistos) THEN
        v_ignorados := v_ignorados + 1;
        CONTINUE;
      END IF;
      v_vistos := v_vistos || v_chave;

      -- idempotencia (2/2): item identico ao ULTIMO registro do mesmo requisito ja gravado.
      SELECT c.status, c.evidencia INTO v_last_st, v_last_ev
      FROM public.blueprint_tela_cobertura c
      WHERE c.requisito_id = v_rid
      ORDER BY c.avaliado_em DESC, c.id DESC
      LIMIT 1;

      IF v_last_st IS NOT DISTINCT FROM v_status AND v_last_ev IS NOT DISTINCT FROM v_evidencia THEN
        v_ignorados := v_ignorados + 1;
        CONTINUE;
      END IF;

      INSERT INTO public.blueprint_tela_cobertura (requisito_id, status, evidencia, foto_url, avaliado_em)
      VALUES (v_rid, v_status, v_evidencia, v_foto, now());
      v_inseridos := v_inseridos + 1;

    EXCEPTION WHEN others THEN
      v_erros := v_erros || jsonb_build_object('indice', v_idx, 'erro', SQLERRM);
    END;
  END LOOP;

  RETURN jsonb_build_object('inseridos', v_inseridos, 'ignorados', v_ignorados, 'erros', v_erros);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_blueprint_cobertura_registrar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_blueprint_cobertura_registrar(jsonb) TO authenticated, service_role;
