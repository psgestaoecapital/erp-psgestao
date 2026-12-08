-- Gestão Empresarial · Fiscal · RD-107 · NT 2026.005 v1.01 (Simples Nacional no RTC) · PL_010i v1.02.
-- PR D fatia 3: origem do tpRegimeIBSCBS (C21a) — o que a EMPRESA declara sobre o regime do IBS/CBS.
-- Norma: docs/fiscal/nt/NT_2026.005_v1.01_RTC_SimplesNacional.pdf (item 2.1, tabela 2.3, leiaute C21a).
-- Agente code-desenvolvedor-3 (faixa :35).
--
-- O QUE A NT PEDE (item 2.1): tpRegimeIBSCBS = 1 para Simples (CRT 1/2) que optou pelo regime regular do IBS/CBS;
-- 2, 3 ou 4 para Regime Normal (CRT 3) com opção pelo Simples PENDENTE (pedido indeferido em discussão
-- administrativa ou judicial). Fora disso, a tag não vai. Os dois fatos não existem hoje no banco e não são
-- deduzíveis: a empresa declara (Configuração fiscal). O cálculo fica em src/lib/fiscal/rtcTpRegimeIbsCbs.ts.
--
-- PROVA (RD-38, lida no banco antes desta migration):
--   * to_regclass('public.erp_fiscal_regime_ibscbs') = NULL;
--   * nenhuma coluna de regime do IBS/CBS ou opção pendente em companies/erp_fiscal_provider_config;
--   * get_user_company_ids() e is_admin() existem (guardas padrão).
--
-- SEGURANÇA:
--   * ADITIVA e IDEMPOTENTE: tabela NOVA, função NOVA, ajuda por ON CONFLICT DO NOTHING. Nenhum objeto existente
--     alterado, nenhum dado de cliente tocado. Sem linha = a empresa não declarou = a tag não vai (como hoje).
--   * RLS ligada; leitura só para quem é da empresa (ou admin). Sem policy de escrita: grava só pela função,
--     SECURITY DEFINER com search_path fixo, que confere a empresa do usuário. REVOKE de PUBLIC e anon.
--   * RD-100: nenhum nome de sistema de terceiro.

CREATE TABLE IF NOT EXISTS public.erp_fiscal_regime_ibscbs (
  company_id             uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  regime_regular_ibs_cbs boolean NOT NULL DEFAULT false,
  opcao_pendente_simples text CHECK (opcao_pendente_simples IS NULL OR opcao_pendente_simples IN ('crt1','crt2')),
  norma_ref              text NOT NULL DEFAULT 'NT 2026.005 v1.01 RTC · item 2.1 (C21a tpRegimeIBSCBS)',
  updated_by             uuid,
  updated_at             timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.erp_fiscal_regime_ibscbs IS
  'RD-107 · NT 2026.005 (C21a tpRegimeIBSCBS): declaração da empresa — optou pelo regime regular do IBS/CBS; '
  'opção pelo Simples pendente (crt1/crt2). Sem linha = não declarou = a tag não vai na NF-e/NFC-e.';

ALTER TABLE public.erp_fiscal_regime_ibscbs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_fiscal_regime_ibscbs FROM PUBLIC, anon;
REVOKE ALL ON public.erp_fiscal_regime_ibscbs FROM authenticated;
GRANT SELECT ON public.erp_fiscal_regime_ibscbs TO authenticated;
GRANT ALL ON public.erp_fiscal_regime_ibscbs TO service_role;

DROP POLICY IF EXISTS erp_fiscal_regime_ibscbs_select ON public.erp_fiscal_regime_ibscbs;
CREATE POLICY erp_fiscal_regime_ibscbs_select ON public.erp_fiscal_regime_ibscbs
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

CREATE OR REPLACE FUNCTION public.fn_fiscal_regime_ibscbs_salvar(
  p_company_id uuid,
  p_regime_regular boolean,
  p_opcao_pendente text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_pend text := NULLIF(btrim(coalesce(p_opcao_pendente, '')), '');
BEGIN
  IF p_company_id IS NULL OR p_regime_regular IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'parametros_ausentes');
  END IF;
  IF NOT (auth.role() = 'service_role' OR p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  IF v_pend IS NOT NULL AND v_pend NOT IN ('crt1', 'crt2') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'opcao_pendente_invalida');
  END IF;
  INSERT INTO erp_fiscal_regime_ibscbs (company_id, regime_regular_ibs_cbs, opcao_pendente_simples, updated_by, updated_at)
  VALUES (p_company_id, p_regime_regular, v_pend, auth.uid(), now())
  ON CONFLICT (company_id) DO UPDATE
    SET regime_regular_ibs_cbs = EXCLUDED.regime_regular_ibs_cbs,
        opcao_pendente_simples = EXCLUDED.opcao_pendente_simples,
        updated_by = EXCLUDED.updated_by,
        updated_at = now();
  RETURN jsonb_build_object('ok', true, 'regime_regular_ibs_cbs', p_regime_regular, 'opcao_pendente_simples', v_pend);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_fiscal_regime_ibscbs_salvar(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_regime_ibscbs_salvar(uuid, boolean, text) TO authenticated, service_role;

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Configuração fiscal · Reforma', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem,
       '/dashboard/configuracoes/fiscal', 'gestao_empresarial', 'publicado'
FROM (VALUES
 ('fiscal.config.regime_regular_ibscbs', 'Optou pelo regime regular do IBS/CBS',
  'Marque só se a empresa do Simples Nacional fez a opção de recolher o IBS e a CBS fora do DAS (regime regular). Na dúvida, pergunte ao contador.',
  'A partir de 14/12/2026 a nota informa o regime do IBS/CBS do emitente (NT 2026.005). Marcado, a nota da empresa do Simples sai com o tipo 1; desmarcado, a informação não vai.',
  'Empresa do Simples que vende para outras empresas e quer transferir crédito integral de IBS/CBS: marcada.',
  'Marcar sem ter feito a opção: a nota passa a dizer um regime que a empresa não tem.',
  60),
 ('fiscal.config.opcao_pendente_simples', 'Opção pelo Simples pendente',
  'Só para empresa do Regime Normal que pediu para entrar no Simples, teve o pedido negado e está discutindo isso (recurso ou ação). Escolha para qual enquadramento era o pedido. Nos demais casos, deixe "Não se aplica".',
  'Nessa situação a NT 2026.005 manda informar na nota o tipo 2, 3 ou 4 e o código de atividade do Simples em cada item.',
  'Pedido de ME negado, com recurso em andamento: "Pendente para Simples Nacional".',
  'Escolher uma opção sem ter pedido pendente: a nota sai com um regime que a empresa não tem.',
  61),
 ('fiscal.config.salvar_regime_ibscbs', 'Salvar regime do IBS/CBS',
  'Grava as duas respostas acima para as próximas notas.',
  'As notas emitidas depois de salvar já saem com a informação certa; notas antigas não mudam.',
  'Depois de marcar a opção do regime regular, toque em Salvar.',
  'Mudar a escolha e sair sem salvar: a nota continua com a informação anterior.',
  62)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
