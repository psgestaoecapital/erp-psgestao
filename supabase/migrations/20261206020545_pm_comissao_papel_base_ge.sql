-- P&M · Telas 8/10 · Comissão por papel lançada no Contas a Pagar da GE por evento
-- Requisito 37ecb681: "Comissão por papel (recorrente × única, base contrato ou fee) lançada no
-- Contas a Pagar da Gestão Empresarial por evento."
--
-- AJUSTES do revisor (#7282): NÃO criar função nova / dois caminhos para o mesmo título. Hoje a
-- fn_agency_comissao_aprovar VIVA grava direto em erp_pagar (fura a fronteira financeira). Esta
-- migration faz CREATE OR REPLACE da PRÓPRIA aprovar a partir do corpo vivo, trocando o INSERT direto
-- pela canônica da GE fn_pagar_criar_com_parcelas_v2 — UM único caminho. A aprovar passa a:
--   * travar a linha (SELECT ... FOR UPDATE): clique duplo serializa e o 2º vê o lançamento já gravado;
--   * emitir pela GE (a GE gateia pelo plano v15_gestao_empresarial_pro) e, sem plano, devolver
--     'sem_modulo_ge' honesto, sem criar nada;
--   * enriquecer a descrição com papel / base (contrato|fee) / recorrente × única;
--   * preservar a linha de negócio 'pm_comercial' (a v2 não recebe esse parâmetro → UPDATE do título
--     recém-criado), a idempotência por lancamento_id e o retorno { ok, pagar_id, valor };
--   * emitir para comissão em qualquer status pendente (inclusive 'prevista'): não há etapa de
--     aprovação separada para "pular", a própria aprovar aprova e emite num passo só.
--
-- 100% ADITIVO:
--   * 3 colunas NOVAS, todas nullable, DEFAULT NULL (neutro) — não mudam nenhum número que a tela já
--     mostra hoje (contagem/soma/status das linhas existentes permanecem idênticos);
--   * 1 CHECK que só restringe VALOR NOVO (NULL sempre passa — todas as linhas existentes ficam NULL);
--   * CREATE OR REPLACE da aprovar (mesma assinatura, ACL preservada). Sem UPDATE/DELETE/backfill em
--     linha existente. Nada é escrito em empresa da Pdois.
-- Regra Pdois 00: registro só é criado/alterado DEPOIS do merge; nada retroativo.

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

-- 2) UM caminho só: a aprovar emite pela GE (função canônica). CREATE OR REPLACE a partir do corpo vivo.
CREATE OR REPLACE FUNCTION public.fn_agency_comissao_aprovar(p_comissao_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_c        agency_comissao%ROWTYPE;
  v_vend     text;
  v_prop     text;
  v_desc     text;
  v_venc     date;
  v_pagar    jsonb;
  v_pagar_id uuid;
BEGIN
  -- trava a linha: clique duplo serializa; o 2º enxerga o lancamento_id já gravado (sem 2 títulos)
  SELECT * INTO v_c FROM agency_comissao WHERE id = p_comissao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'comissão não encontrada'); END IF;
  IF NOT (v_c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso'); END IF;

  -- idempotência: comissão que já virou título não é relançada
  IF v_c.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'ja_lancada', true, 'pagar_id', v_c.lancamento_id);
  END IF;

  -- validações amigáveis (dizem POR QUE não lançou — regra do CEO 01/12 + RD-95 'f')
  IF v_c.deleted_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'comissao_excluida'); END IF;
  IF v_c.status = 'cancelada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'comissao_cancelada'); END IF;
  IF COALESCE(v_c.valor_comissao, 0) <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'valor_comissao_invalido', 'campo', 'valor_comissao'); END IF;

  SELECT COALESCE(full_name, email) INTO v_vend FROM users WHERE id = v_c.vendedor_id;
  SELECT numero INTO v_prop FROM agency_propostas WHERE id = v_c.proposta_id;

  v_venc := GREATEST(COALESCE(v_c.competencia, current_date), current_date);
  v_desc := 'Comissão P&M'
            || COALESCE(' · ' || NULLIF(btrim(v_c.papel), ''), '')
            || COALESCE(' · ' || v_vend, '')
            || COALESCE(' · ' || CASE v_c.base_tipo WHEN 'fee' THEN 'base fee'
                                                    WHEN 'contrato' THEN 'base contrato' END, '')
            || COALESCE(' · proposta ' || v_prop, '')
            || COALESCE(' · ' || CASE v_c.tipo WHEN 'recorrente' THEN 'recorrente'
                                               WHEN 'unica' THEN 'única' END, '');

  -- fronteira financeira: a GE cria o título A PAGAR (gateia pelo plano; fornecedor nulo = beneficiário interno)
  v_pagar := public.fn_pagar_criar_com_parcelas_v2(
    p_company_id      := v_c.company_id,
    p_fornecedor_id   := NULL,
    p_fornecedor_nome := COALESCE(v_vend, 'Beneficiário'),
    p_descricao       := v_desc,
    p_data_emissao    := current_date,
    p_categoria       := 'Comissões',
    p_observacao      := 'Comissão da proposta ' || COALESCE(v_prop, v_c.proposta_id::text),
    p_parcelas        := jsonb_build_array(
                           jsonb_build_object('valor', v_c.valor_comissao, 'data_vencimento', v_venc))
  );

  IF COALESCE((v_pagar->>'sem_plano')::boolean, false) THEN
    -- empresa P&M sem o módulo de Gestão Empresarial: não há Contas a Pagar para receber o título
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_modulo_ge', 'ge', 'sem_modulo_ge'); END IF;
  IF NOT COALESCE((v_pagar->>'sucesso')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', COALESCE(v_pagar->>'erro', 'falha_ge_pagar'), 'origem', 'ge'); END IF;

  v_pagar_id := ((v_pagar->'ids')->>0)::uuid;

  -- preserva a linha de negócio 'pm_comercial' (a v2 não recebe esse parâmetro)
  UPDATE erp_pagar SET linha_negocio = 'pm_comercial' WHERE id = v_pagar_id;

  UPDATE agency_comissao SET status = 'a_pagar', lancamento_id = v_pagar_id WHERE id = p_comissao_id;

  RETURN jsonb_build_object('ok', true, 'pagar_id', v_pagar_id, 'valor', COALESCE(v_c.valor_comissao, 0));
END $function$;

COMMENT ON FUNCTION public.fn_agency_comissao_aprovar(uuid) IS
  'P&M telas 8/10 (req 37ecb681): aprova e emite a comissão como título A PAGAR na GE via '
  'fn_pagar_criar_com_parcelas_v2 (um único caminho, fronteira financeira). FOR UPDATE contra clique '
  'duplo; idempotente pelo lancamento_id; linha_negocio pm_comercial; sem_modulo_ge honesto.';

-- check-fn-guards (regra 1): toda função SECURITY DEFINER recriada em migration carimba o REVOKE
-- explícito de anon/PUBLIC no ledger (o CREATE OR REPLACE preserva a ACL viva, mas o gate exige a linha).
-- ACL viva hoje: authenticated, service_role (e postgres owner) — nenhum é restringido aqui.
REVOKE ALL ON FUNCTION public.fn_agency_comissao_aprovar(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_comissao_aprovar(uuid) TO authenticated;
