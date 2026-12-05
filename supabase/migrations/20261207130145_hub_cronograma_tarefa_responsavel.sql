-- Hub de Projetos · tela 317 (Cronograma) · blueprint essencial ff472e88:
-- "Responsável definido por atividade do cronograma."
-- Fatia banco (aditiva): coluna de texto livre por tarefa (quem responde pela atividade),
-- no mesmo padrão de projetos_obra_os.responsavel, e o salvar com guarda passa a gravá-la.
-- Sem FK a pessoa, sem dado pessoal de titular: é um rótulo que o usuário digita (ex.: "Mestre de obra").
-- RLS por empresa já ligada na tabela; nenhum grant a anon existe (nada a revogar).

ALTER TABLE public.projetos_obra_tarefa
  ADD COLUMN IF NOT EXISTS responsavel text;

COMMENT ON COLUMN public.projetos_obra_tarefa.responsavel IS
  'Responsável pela atividade do cronograma (texto livre). Hub tela 317 · blueprint ff472e88.';

-- Guarda (SECURITY DEFINER) passa a aceitar e gravar o responsável, mantendo tudo que já faz.
-- INSERT: grava o valor informado (vazio vira NULL).
-- UPDATE: só altera quando a chave 'responsavel' vem no payload (permite inclusive limpar com "").
CREATE OR REPLACE FUNCTION public.fn_obra_tarefa_salvar(p_obra_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_id uuid := NULLIF(p_dados->>'id','')::uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.projetos_obras WHERE id = p_obra_id;
  IF v_company IS NULL THEN RAISE EXCEPTION 'Obra não encontrada'; END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF v_id IS NULL THEN
    INSERT INTO public.projetos_obra_tarefa (company_id, obra_id, pai_id, nome, inicio, fim, percentual, ordem, responsavel, criado_por)
    VALUES (v_company, p_obra_id, NULLIF(p_dados->>'pai_id','')::uuid, p_dados->>'nome',
      (p_dados->>'inicio')::date, (p_dados->>'fim')::date,
      COALESCE((p_dados->>'percentual')::numeric, 0), COALESCE((p_dados->>'ordem')::int, 0),
      NULLIF(p_dados->>'responsavel',''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_obra_tarefa SET
      nome = COALESCE(p_dados->>'nome', nome),
      inicio = COALESCE((p_dados->>'inicio')::date, inicio),
      fim = COALESCE((p_dados->>'fim')::date, fim),
      percentual = COALESCE((p_dados->>'percentual')::numeric, percentual),
      ordem = COALESCE((p_dados->>'ordem')::int, ordem),
      responsavel = CASE WHEN p_dados ? 'responsavel' THEN NULLIF(p_dados->>'responsavel','') ELSE responsavel END
    WHERE id = v_id AND obra_id = p_obra_id AND company_id = v_company AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Tarefa não encontrada'; END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

-- Guarda obrigatória (check-fn-guards): função SECURITY DEFINER não fica aberta a quem não está logado.
REVOKE ALL ON FUNCTION public.fn_obra_tarefa_salvar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_tarefa_salvar(uuid, jsonb) TO authenticated, service_role;
