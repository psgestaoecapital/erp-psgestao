-- P&M · Telas 8/10 · Comissão POR PAPEL (recorrente × única, base contrato ou fee)
-- Requisito 14fdb9ae / 37ecb681: "Comissão por papel (recorrente × única, base contrato ou fee)".
--
-- Esta migration estende o CADASTRO da comissão (tela /dashboard/pm/comissao) para capturar, já na
-- criação/edição, a classificação da comissão: papel do beneficiário, tipo (recorrente × única) e a
-- base sobre a qual incide (contrato ou fee). Hoje a tela só grava vendedor/base/percentual; o
-- enriquecimento do título na GE (fn_agency_comissao_aprovar) já lê papel/base_tipo/tipo quando
-- presentes — aqui passamos a PREENCHÊ-LOS na origem.
--
-- 100% ADITIVO e ORDEM-INDEPENDENTE:
--   * As colunas papel/base_tipo/base_ref_id e o CHECK de base_tipo são os MESMOS que a #7282 cria.
--     Ambas usam ADD COLUMN IF NOT EXISTS + guarda por pg_constraint, então rodem em qualquer ordem
--     o resultado é idêntico (nenhuma recria nem sobrescreve a outra). Nada de UPDATE/DELETE/backfill.
--   * fn_agency_comissao_criar / _editar: a assinatura ganha 3 parâmetros NOVOS no fim, todos com
--     DEFAULT NULL — chamadas antigas (6 args) continuam válidas e com o MESMO comportamento. Como a
--     adição de parâmetros cria sobrecarga ambígua, trocamos a função pela assinatura estendida via
--     DROP + CREATE (as duas só são chamadas pela própria tela de comissão).
--   * ACL preservada: REVOKE anon/PUBLIC + GRANT authenticated (check-fn-guards).
-- Regra Pdois 00: só vale para registro CRIADO/EDITADO depois do merge; nada retroativo, nenhuma
--   linha existente muda (colunas novas nascem NULL = o que a tela mostra hoje é idêntico).

-- 1) Colunas de classificação (idempotentes; iguais às da #7282) --------------------------------
ALTER TABLE public.agency_comissao
  ADD COLUMN IF NOT EXISTS papel       text,   -- papel do beneficiário (ex.: atendimento, criação, mídia)
  ADD COLUMN IF NOT EXISTS base_tipo   text,   -- sobre o que incide: 'contrato' ou 'fee'
  ADD COLUMN IF NOT EXISTS base_ref_id uuid;   -- id do contrato ou do fee que originou a base

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.agency_comissao'::regclass AND conname = 'agency_comissao_base_tipo_check'
  ) THEN
    ALTER TABLE public.agency_comissao
      ADD CONSTRAINT agency_comissao_base_tipo_check
      CHECK (base_tipo IS NULL OR base_tipo IN ('contrato','fee')) NOT VALID;
  END IF;
END $$;

-- 2) CRIAR: assinatura estendida (papel/tipo/base) -----------------------------------------------
DROP FUNCTION IF EXISTS public.fn_agency_comissao_criar(uuid,uuid,numeric,numeric,date,uuid);

CREATE OR REPLACE FUNCTION public.fn_agency_comissao_criar(
  p_company_id uuid, p_vendedor_id uuid, p_base_valor numeric, p_percentual numeric,
  p_competencia date, p_job_id uuid DEFAULT NULL::uuid,
  p_papel text DEFAULT NULL, p_tipo text DEFAULT NULL, p_base_tipo text DEFAULT NULL,
  p_base_ref_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_valor numeric; v_tipo text; v_base text;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso'); END IF;
  IF COALESCE(p_base_valor,0) < 0 OR COALESCE(p_percentual,0) < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'base e percentual não podem ser negativos'); END IF;
  -- job informado tem de ser da mesma empresa
  IF p_job_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agency_jobs WHERE id = p_job_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job de outra empresa'); END IF;
  -- classificação nova (opcional): quando informada, tem de ser um valor conhecido (erro amigável)
  v_tipo := NULLIF(btrim(p_tipo), '');
  IF v_tipo IS NOT NULL AND v_tipo NOT IN ('recorrente','unica') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo da comissão inválido (use recorrente ou única)', 'campo', 'tipo'); END IF;
  v_base := NULLIF(btrim(p_base_tipo), '');
  IF v_base IS NOT NULL AND v_base NOT IN ('contrato','fee') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'base da comissão inválida (use contrato ou fee)', 'campo', 'base_tipo'); END IF;

  v_valor := round(COALESCE(p_base_valor,0) * COALESCE(p_percentual,0) / 100.0, 2);

  INSERT INTO agency_comissao (company_id, job_id, vendedor_id, base_valor, percentual, valor_comissao,
                               competencia, status, papel, tipo, base_tipo, base_ref_id)
  VALUES (p_company_id, p_job_id, p_vendedor_id, p_base_valor, p_percentual, v_valor,
          p_competencia, 'prevista', NULLIF(btrim(p_papel), ''), v_tipo, v_base, p_base_ref_id)
  RETURNING id INTO v_id;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (p_company_id, v_uid, (SELECT email FROM users WHERE id = v_uid), 'agency_comissao', v_id, 'comissao_criar',
          NULL,
          jsonb_build_object('vendedor_id', p_vendedor_id, 'job_id', p_job_id, 'base_valor', p_base_valor,
                             'percentual', p_percentual, 'valor_comissao', v_valor, 'competencia', p_competencia,
                             'papel', NULLIF(btrim(p_papel), ''), 'tipo', v_tipo, 'base_tipo', v_base));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'valor_comissao', v_valor);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_comissao_criar(uuid,uuid,numeric,numeric,date,uuid,text,text,text,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_comissao_criar(uuid,uuid,numeric,numeric,date,uuid,text,text,text,uuid) TO authenticated;

-- 3) EDITAR: assinatura estendida (papel/tipo/base) ----------------------------------------------
DROP FUNCTION IF EXISTS public.fn_agency_comissao_editar(uuid,uuid,numeric,numeric,date,uuid);

CREATE OR REPLACE FUNCTION public.fn_agency_comissao_editar(
  p_id uuid, p_vendedor_id uuid, p_base_valor numeric, p_percentual numeric,
  p_competencia date, p_job_id uuid DEFAULT NULL::uuid,
  p_papel text DEFAULT NULL, p_tipo text DEFAULT NULL, p_base_tipo text DEFAULT NULL,
  p_base_ref_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_c agency_comissao%ROWTYPE; v_valor numeric; v_tipo text; v_base text;
BEGIN
  SELECT * INTO v_c FROM agency_comissao WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'comissão não encontrada'); END IF;
  IF NOT (v_c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso'); END IF;
  IF v_c.deleted_em IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'comissão excluída'); END IF;
  IF v_c.status <> 'prevista' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'só comissão prevista pode ser editada (a pagar/paga já estão no financeiro)'); END IF;
  IF COALESCE(p_base_valor,0) < 0 OR COALESCE(p_percentual,0) < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'base e percentual não podem ser negativos'); END IF;
  IF p_job_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM agency_jobs WHERE id = p_job_id AND company_id = v_c.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job de outra empresa'); END IF;
  v_tipo := NULLIF(btrim(p_tipo), '');
  IF v_tipo IS NOT NULL AND v_tipo NOT IN ('recorrente','unica') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo da comissão inválido (use recorrente ou única)', 'campo', 'tipo'); END IF;
  v_base := NULLIF(btrim(p_base_tipo), '');
  IF v_base IS NOT NULL AND v_base NOT IN ('contrato','fee') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'base da comissão inválida (use contrato ou fee)', 'campo', 'base_tipo'); END IF;

  v_valor := round(COALESCE(p_base_valor,0) * COALESCE(p_percentual,0) / 100.0, 2);

  UPDATE agency_comissao
     SET job_id = p_job_id, vendedor_id = p_vendedor_id, base_valor = p_base_valor,
         percentual = p_percentual, valor_comissao = v_valor, competencia = p_competencia,
         papel = NULLIF(btrim(p_papel), ''), tipo = v_tipo, base_tipo = v_base, base_ref_id = p_base_ref_id
   WHERE id = p_id;

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_c.company_id, v_uid, (SELECT email FROM users WHERE id = v_uid), 'agency_comissao', p_id, 'comissao_editar',
          jsonb_build_object('vendedor_id', v_c.vendedor_id, 'job_id', v_c.job_id, 'base_valor', v_c.base_valor,
                             'percentual', v_c.percentual, 'valor_comissao', v_c.valor_comissao, 'competencia', v_c.competencia,
                             'papel', v_c.papel, 'tipo', v_c.tipo, 'base_tipo', v_c.base_tipo),
          jsonb_build_object('vendedor_id', p_vendedor_id, 'job_id', p_job_id, 'base_valor', p_base_valor,
                             'percentual', p_percentual, 'valor_comissao', v_valor, 'competencia', p_competencia,
                             'papel', NULLIF(btrim(p_papel), ''), 'tipo', v_tipo, 'base_tipo', v_base));

  RETURN jsonb_build_object('ok', true, 'valor_comissao', v_valor);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_comissao_editar(uuid,uuid,numeric,numeric,date,uuid,text,text,text,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_comissao_editar(uuid,uuid,numeric,numeric,date,uuid,text,text,text,uuid) TO authenticated;

-- 4) Ajuda RD-95 dos campos novos (idempotente por chave) ----------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('pm.comissao.campo_papel', '/dashboard/pm/comissao', 'Comissão · Novo lançamento', 'Papel',
   'O papel de quem recebe a comissão (ex.: atendimento, criação, mídia, novos negócios). Deixe em branco se não quiser classificar.',
   'Agrupar e analisar a comissão por função da equipe e descrever melhor o título gerado no contas a pagar.',
   'Novos negócios', 'Texto muito longo — use um rótulo curto do papel.', 'pm', 14),
  ('pm.comissao.campo_tipo', '/dashboard/pm/comissao', 'Comissão · Novo lançamento', 'Tipo',
   'Se a comissão é única (paga uma vez, ex.: fechamento do contrato) ou recorrente (repete, ex.: fee mensal).',
   'Separar a comissão pontual da que se repete todo mês, para projeção e conferência.',
   'Recorrente', 'Deixar vazio quando a regra do contrato define um tipo — escolha única ou recorrente.', 'pm', 17),
  ('pm.comissao.campo_base_tipo', '/dashboard/pm/comissao', 'Comissão · Novo lançamento', 'Base de cálculo',
   'Sobre o que a comissão incide: o valor do contrato ou o fee do período.',
   'Deixar claro de onde sai o valor-base e padronizar o cálculo entre a equipe.',
   'Fee', 'Escolher uma base diferente da que a proposta usou — confira com o contrato.', 'pm', 18)
ON CONFLICT (chave) DO NOTHING;
