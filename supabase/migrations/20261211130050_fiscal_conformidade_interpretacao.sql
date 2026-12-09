-- RD-107 · radar legislativo (CEO 03/12, item 6) · Programa de Conformidade 2027 (Ato Conjunto RFB/CGIBS 9/2026).
-- Registro, por empresa, da "interpretação adotada" em cada regra fiscal da Reforma Tributária (tema, interpretação,
-- fundamento legal, data de adoção, contador indicado e anexo), consultável pelo contador para prova de boa-fé.
-- Fonte/prazo: erp_contexto_projeto tag radar_legislativo. PR 1 (backend): tabela + leitura + gravação. A tela vem depois.
-- ADITIVA: tabela NOVA (RLS por empresa, REVOKE anon/public, escrita só pela função com guarda de empresa).
-- Nenhuma função/view/policy existente é alterada.

CREATE TABLE IF NOT EXISTS public.fiscal_conformidade_interpretacao (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         uuid NOT NULL,
  tema               text NOT NULL,
  regra_fiscal       text,
  interpretacao      text NOT NULL,
  fundamento         text,
  data_adocao        date NOT NULL DEFAULT current_date,
  contador_nome      text,
  contador_registro  text,
  anexo_url          text,
  observacao         text,
  situacao           text NOT NULL DEFAULT 'vigente'
                       CHECK (situacao IN ('vigente', 'revisada', 'revogada')),
  criado_por         uuid,
  criado_em          timestamptz NOT NULL DEFAULT now(),
  atualizado_por     uuid,
  atualizado_em      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fiscal_conformidade_interp_empresa
  ON public.fiscal_conformidade_interpretacao (company_id, data_adocao DESC, criado_em DESC);

ALTER TABLE public.fiscal_conformidade_interpretacao ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fiscal_conformidade_interp_select ON public.fiscal_conformidade_interpretacao;
CREATE POLICY fiscal_conformidade_interp_select ON public.fiscal_conformidade_interpretacao
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

REVOKE ALL ON public.fiscal_conformidade_interpretacao FROM anon, public;
REVOKE INSERT, UPDATE, DELETE ON public.fiscal_conformidade_interpretacao FROM authenticated;
GRANT SELECT ON public.fiscal_conformidade_interpretacao TO authenticated;
GRANT ALL ON public.fiscal_conformidade_interpretacao TO service_role;

-- Leitura: lista as interpretações da empresa (para o contador conferir), validando o acesso do usuário à empresa.
CREATE OR REPLACE FUNCTION public.fn_conformidade_interpretacao_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_itens jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não foi possível listar: você precisa estar conectado para ver as interpretações fiscais.'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_admin() AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Não foi possível listar: você não tem acesso a esta empresa.'
      USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(jsonb_agg(t ORDER BY t.data_adocao DESC, t.criado_em DESC), '[]'::jsonb)
    INTO v_itens
  FROM (
    SELECT id, tema, regra_fiscal, interpretacao, fundamento, data_adocao,
           contador_nome, contador_registro, anexo_url, observacao, situacao,
           criado_em, atualizado_em
    FROM public.fiscal_conformidade_interpretacao
    WHERE company_id = p_company_id
  ) t;
  RETURN jsonb_build_object('itens', v_itens);
END $$;

-- Gravação: cria uma nova interpretação adotada. Mensagem de erro sempre diz POR QUE não salvou (CEO 01/12).
CREATE OR REPLACE FUNCTION public.fn_conformidade_interpretacao_registrar(p_company_id uuid, p_dados jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_tema          text := nullif(btrim(p_dados->>'tema'), '');
  v_interpretacao text := nullif(btrim(p_dados->>'interpretacao'), '');
  v_situacao      text := COALESCE(nullif(btrim(p_dados->>'situacao'), ''), 'vigente');
  v_data          date;
  v_id            uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Não foi possível salvar: você precisa estar conectado.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);

  IF v_tema IS NULL THEN
    RETURN jsonb_build_object('sucesso', false,
      'erro', 'Não salvou: informe o tema/regra fiscal da interpretação.');
  END IF;
  IF v_interpretacao IS NULL THEN
    RETURN jsonb_build_object('sucesso', false,
      'erro', 'Não salvou: descreva a interpretação adotada.');
  END IF;
  IF v_situacao NOT IN ('vigente', 'revisada', 'revogada') THEN
    RETURN jsonb_build_object('sucesso', false,
      'erro', 'Não salvou: situação inválida (use vigente, revisada ou revogada).');
  END IF;
  BEGIN
    v_data := COALESCE((p_dados->>'data_adocao')::date, current_date);
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('sucesso', false,
      'erro', 'Não salvou: a data de adoção não é uma data válida.');
  END;

  INSERT INTO public.fiscal_conformidade_interpretacao
    (company_id, tema, regra_fiscal, interpretacao, fundamento, data_adocao,
     contador_nome, contador_registro, anexo_url, observacao, situacao, criado_por)
  VALUES
    (p_company_id, v_tema, nullif(btrim(p_dados->>'regra_fiscal'), ''), v_interpretacao,
     nullif(btrim(p_dados->>'fundamento'), ''), v_data,
     nullif(btrim(p_dados->>'contador_nome'), ''), nullif(btrim(p_dados->>'contador_registro'), ''),
     nullif(btrim(p_dados->>'anexo_url'), ''), nullif(btrim(p_dados->>'observacao'), ''),
     v_situacao, auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('sucesso', true, 'id', v_id);
END $$;

REVOKE ALL ON FUNCTION public.fn_conformidade_interpretacao_listar(uuid) FROM anon, public;
REVOKE ALL ON FUNCTION public.fn_conformidade_interpretacao_registrar(uuid, jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_conformidade_interpretacao_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_conformidade_interpretacao_registrar(uuid, jsonb) TO authenticated;
