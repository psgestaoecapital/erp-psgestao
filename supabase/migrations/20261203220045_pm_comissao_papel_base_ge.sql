-- P&M · Telas 8/10 · Comissão por papel lançada no Contas a Pagar da GE por evento
-- Requisito 37ecb681: "Comissão por papel (recorrente × única, base contrato ou fee) lançada no
-- Contas a Pagar da Gestão Empresarial por evento."
--
-- Fronteira financeira (CEO/Eng. Chefe): a P&M NÃO grava financeiro direto — ela registra a comissão
-- prevista e, quando aprovada, EMITE o evento; quem cria o TÍTULO A PAGAR é a Gestão Empresarial,
-- pela função canônica da GE fn_pagar_criar_com_parcelas_v2 (a GE gateia pelo plano
-- v15_gestao_empresarial_pro). Padrão idêntico ao da cobrança por etapa (tela 16).
--
-- 100% ADITIVO:
--   * 3 colunas NOVAS, todas nullable, DEFAULT NULL (neutro) — não mudam nenhum número que a tela já
--     mostra hoje (contagem/soma/status das linhas existentes permanecem idênticos);
--   * 1 CHECK que só restringe VALOR NOVO (NULL sempre passa — todas as linhas existentes ficam NULL);
--   * 1 função NOVA (fn_agency_comissao_gerar_ge). NÃO toca fn_agency_comissao_aprovar/editar/
--     marcar_paga/criar/excluir nem qualquer linha existente. Sem UPDATE/DELETE/backfill.
-- Regra Pdois 00: registro só é criado/alterado DEPOIS do merge; nada retroativo; nada escrito em
-- empresa da Pdois. A função é idempotente pelo lancamento_id e valida empresa, usuário e o id recebido.

-- 1) Colunas neutras de classificação da comissão (papel + base: contrato ou fee)
ALTER TABLE public.agency_comissao
  ADD COLUMN IF NOT EXISTS papel       text,   -- papel do beneficiário (ex.: atendimento, criação, mídia)
  ADD COLUMN IF NOT EXISTS base_tipo   text,   -- sobre o que incide: 'contrato' ou 'fee'
  ADD COLUMN IF NOT EXISTS base_ref_id uuid;   -- id do contrato ou do fee que originou a base

-- CHECK só do valor novo: NULL (todas as linhas de hoje) sempre passa; valor novo tem de ser contrato|fee
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.agency_comissao'::regclass AND conname = 'agency_comissao_base_tipo_check'
  ) THEN
    ALTER TABLE public.agency_comissao
      ADD CONSTRAINT agency_comissao_base_tipo_check
      CHECK (base_tipo IS NULL OR base_tipo IN ('contrato','fee')) NOT VALID;
    -- NOT VALID: não varre as linhas existentes (todas NULL já passariam); passa a valer para o que entrar.
  END IF;
END $$;

-- 2) Emitir a comissão aprovada → a GE cria o título A PAGAR (por evento/fronteira, função canônica da GE)
--    Caminho canônico pedido pelo requisito 37ecb681. Idempotente: se já há lançamento, não duplica.
CREATE OR REPLACE FUNCTION public.fn_agency_comissao_gerar_ge(
  p_comissao_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_c      public.agency_comissao%ROWTYPE;
  v_vend   text;
  v_prop   text;
  v_desc   text;
  v_venc   date;
  v_pagar  jsonb;
  v_pagar_id uuid;
BEGIN
  SELECT * INTO v_c FROM public.agency_comissao WHERE id = p_comissao_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'comissao_nao_encontrada'); END IF;

  -- guarda de empresa: só a própria empresa do usuário (ou admin)
  IF NOT (v_c.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  -- idempotência: comissão que já virou título não é relançada
  IF v_c.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'ja_lancada', true, 'pagar_id', v_c.lancamento_id); END IF;

  -- validações amigáveis (dizem POR QUE não lançou — regra do CEO 01/12 + RD-95 'f')
  IF v_c.status = 'cancelada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'comissao_cancelada'); END IF;
  IF COALESCE(v_c.valor_comissao, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'valor_comissao_invalido', 'campo', 'valor_comissao'); END IF;

  SELECT COALESCE(full_name, email) INTO v_vend FROM public.users WHERE id = v_c.vendedor_id;
  SELECT numero INTO v_prop FROM public.agency_propostas WHERE id = v_c.proposta_id;

  v_venc := GREATEST(COALESCE(v_c.competencia, current_date), current_date);
  v_desc := 'Comissão P&M'
            || COALESCE(' · ' || NULLIF(btrim(v_c.papel), ''), '')
            || COALESCE(' · ' || v_vend, '')
            || COALESCE(' · ' || CASE v_c.base_tipo WHEN 'fee' THEN 'base fee'
                                                    WHEN 'contrato' THEN 'base contrato' END, '')
            || COALESCE(' · proposta ' || v_prop, '')
            || COALESCE(' · ' || CASE v_c.tipo WHEN 'recorrente' THEN 'recorrente'
                                               WHEN 'unica' THEN 'única' END, '');

  -- A GE cria o título a pagar (gateia pelo plano da GE; fornecedor_id nulo = beneficiário interno)
  v_pagar := public.fn_pagar_criar_com_parcelas_v2(
    p_company_id    := v_c.company_id,
    p_fornecedor_id := NULL,
    p_fornecedor_nome := COALESCE(v_vend, 'Beneficiário'),
    p_descricao     := v_desc,
    p_data_emissao  := current_date,
    p_categoria     := 'Comissões',
    p_parcelas      := jsonb_build_array(
                         jsonb_build_object('valor', v_c.valor_comissao, 'data_vencimento', v_venc))
  );

  IF COALESCE((v_pagar->>'sem_plano')::boolean, false) THEN
    -- empresa P&M sem o módulo de Gestão Empresarial: não há Contas a Pagar para receber o título
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_modulo_ge', 'ge', 'sem_modulo_ge'); END IF;
  IF NOT COALESCE((v_pagar->>'sucesso')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', COALESCE(v_pagar->>'erro', 'falha_ge_pagar'), 'origem', 'ge'); END IF;

  v_pagar_id := ((v_pagar->'ids')->>0)::uuid;

  UPDATE public.agency_comissao
     SET status = 'a_pagar', lancamento_id = v_pagar_id
   WHERE id = p_comissao_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global
      (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES
      (v_c.company_id, v_uid, (SELECT email FROM public.users WHERE id = v_uid),
       'agency_comissao', p_comissao_id::text, 'comissao_gerar_ge',
       jsonb_build_object('status', v_c.status, 'lancamento_id', v_c.lancamento_id),
       jsonb_build_object('status', 'a_pagar', 'lancamento_id', v_pagar_id,
                          'papel', v_c.papel, 'base_tipo', v_c.base_tipo, 'valor', v_c.valor_comissao));
  END IF;

  RETURN jsonb_build_object('ok', true, 'pagar_id', v_pagar_id, 'valor', v_c.valor_comissao, 'ge', 'emitido');
END $$;

REVOKE ALL ON FUNCTION public.fn_agency_comissao_gerar_ge(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_comissao_gerar_ge(uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_agency_comissao_gerar_ge(uuid) IS
  'P&M telas 8/10 (req 37ecb681): emite a comissão aprovada como título A PAGAR na GE via '
  'fn_pagar_criar_com_parcelas_v2. Aditiva, idempotente pelo lancamento_id, guarda de empresa.';
