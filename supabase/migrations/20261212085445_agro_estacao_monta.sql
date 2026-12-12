-- Estação de monta (agro · Reprodução/Cria) — requisito do blueprint 35ea2f8c (tela 7, essencial): além de
-- IATF / gestação / parição (que a tela já registra por erp_pec_repro_evento), a fazenda precisa registrar a
-- ESTAÇÃO DE MONTA — o período de reprodução por propriedade (nome, início, fim, tipo).
-- ADITIVO (RD-52): só tabela nova + 3 funções SECURITY DEFINER; nada do que existe é tocado.
-- RLS por empresa (get_user_company_ids), REVOKE anon/PUBLIC; escrita só pelas funções guardadas por empresa.

CREATE TABLE IF NOT EXISTS public.erp_pec_estacao_monta (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  propriedade_id uuid NOT NULL,
  nome           text NOT NULL,
  data_inicio    date NOT NULL,
  data_fim       date NOT NULL,
  tipo           text NOT NULL DEFAULT 'monta_natural' CHECK (tipo IN ('monta_natural','iatf','misto')),
  observacao     text,
  status         text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','encerrada')),
  criado_por     uuid DEFAULT auth.uid(),
  criado_em      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT erp_pec_estacao_monta_periodo_chk CHECK (data_fim >= data_inicio)
);
CREATE INDEX IF NOT EXISTS idx_erp_pec_estacao_monta_prop
  ON public.erp_pec_estacao_monta (company_id, propriedade_id, data_inicio DESC);

ALTER TABLE public.erp_pec_estacao_monta ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS erp_pec_estacao_monta_sel ON public.erp_pec_estacao_monta;
CREATE POLICY erp_pec_estacao_monta_sel ON public.erp_pec_estacao_monta FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()));
REVOKE ALL ON TABLE public.erp_pec_estacao_monta FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.erp_pec_estacao_monta TO authenticated;

-- listar as estações de monta da propriedade (mais recentes primeiro)
CREATE OR REPLACE FUNCTION public.fn_pec_estacao_monta_listar(p_company_id uuid, p_propriedade_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_out jsonb;
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'nome', e.nome, 'data_inicio', e.data_inicio, 'data_fim', e.data_fim,
      'tipo', e.tipo, 'status', e.status, 'observacao', e.observacao
    ) ORDER BY e.data_inicio DESC, e.criado_em DESC), '[]'::jsonb)
  INTO v_out
  FROM public.erp_pec_estacao_monta e
  WHERE e.company_id = p_company_id AND e.propriedade_id = p_propriedade_id;
  RETURN jsonb_build_object('ok', true, 'estacoes', v_out);
END $fn$;

-- criar/editar uma estação de monta (p_id nulo = nova). Valida empresa e que a propriedade é da empresa.
CREATE OR REPLACE FUNCTION public.fn_pec_estacao_monta_salvar(
  p_company_id uuid, p_propriedade_id uuid, p_id uuid,
  p_nome text, p_data_inicio date, p_data_fim date, p_tipo text, p_observacao text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid; v_tipo text := coalesce(nullif(btrim(p_tipo), ''), 'monta_natural');
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.erp_pec_propriedade WHERE id = p_propriedade_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'propriedade_invalida');
  END IF;
  IF coalesce(btrim(p_nome), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio');
  END IF;
  IF p_data_inicio IS NULL OR p_data_fim IS NULL OR p_data_fim < p_data_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido');
  END IF;
  IF v_tipo NOT IN ('monta_natural','iatf','misto') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido');
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.erp_pec_estacao_monta (company_id, propriedade_id, nome, data_inicio, data_fim, tipo, observacao, criado_por)
    VALUES (p_company_id, p_propriedade_id, btrim(p_nome), p_data_inicio, p_data_fim, v_tipo, nullif(btrim(p_observacao), ''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.erp_pec_estacao_monta
       SET nome = btrim(p_nome), data_inicio = p_data_inicio, data_fim = p_data_fim,
           tipo = v_tipo, observacao = nullif(btrim(p_observacao), '')
     WHERE id = p_id AND company_id = p_company_id AND status = 'aberta'
     RETURNING id INTO v_id;
    IF v_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada_ou_encerrada');
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;

-- encerrar uma estação de monta (status -> encerrada)
CREATE OR REPLACE FUNCTION public.fn_pec_estacao_monta_encerrar(p_company_id uuid, p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_id uuid;
BEGIN
  IF p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  UPDATE public.erp_pec_estacao_monta SET status = 'encerrada'
   WHERE id = p_id AND company_id = p_company_id AND status = 'aberta'
   RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada_ou_ja_encerrada');
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;

REVOKE ALL ON FUNCTION public.fn_pec_estacao_monta_listar(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pec_estacao_monta_salvar(uuid, uuid, uuid, text, date, date, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pec_estacao_monta_encerrar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pec_estacao_monta_listar(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pec_estacao_monta_salvar(uuid, uuid, uuid, text, date, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pec_estacao_monta_encerrar(uuid, uuid) TO authenticated;
