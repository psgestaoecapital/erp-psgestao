-- Hub · Orçamento por EAP (tela 315) · BDI detalhado (composição analítica) — além do BDI como % direto.
-- Blueprint vivo hub_projetos tela 315 (essencial: do custo ao preço). O BDI simples (um % sobre o custo) já
-- existe (projetos_orcamento_bdi.bdi_pct, migration 20261207192345). Esta fatia acrescenta a COMPOSIÇÃO do BDI
-- pela fórmula consagrada do setor (TCU · Acórdão 2622/2013): Administração Central, Seguro e Garantia, Risco,
-- Despesas Financeiras, Lucro e Tributos sobre a venda, dos quais o próprio bdi_pct passa a ser CALCULADO.
--
--   BDI = [ (1 + AC + S + R) × (1 + DF) × (1 + L) / (1 − I) − 1 ] × 100
--
-- RD-52 (aditiva e idempotente): só ADD COLUMN IF NOT EXISTS na tabela que já existe e uma RPC NOVA; a RPC do
-- BDI simples (fn_projetos_orcamento_bdi_salvar) fica intacta — quem quiser só o % direto continua usando-a, e
-- o último a salvar (simples ou composição) define o bdi_pct. RD-35: nada de financeiro de cliente aqui — é o
-- preço projetado do próprio orçamento da obra, guardado por empresa. Escrita só por RPC (SECURITY DEFINER com
-- guarda de empresa); leitura por RLS (a policy de SELECT por empresa já vale para as colunas novas).
-- Code: auditor_pdca_1

-- 1) Colunas da composição (fração em %). Todas aditivas, default 0 (as linhas antigas ficam íntegras) e com
--    faixa validada. Tributos < 100 por definição (entra no denominador 1 − I).
ALTER TABLE public.projetos_orcamento_bdi
  ADD COLUMN IF NOT EXISTS adm_central_pct     numeric(6,3) NOT NULL DEFAULT 0 CHECK (adm_central_pct     >= 0 AND adm_central_pct     <= 100),
  ADD COLUMN IF NOT EXISTS seguro_garantia_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (seguro_garantia_pct >= 0 AND seguro_garantia_pct <= 100),
  ADD COLUMN IF NOT EXISTS risco_pct           numeric(6,3) NOT NULL DEFAULT 0 CHECK (risco_pct           >= 0 AND risco_pct           <= 100),
  ADD COLUMN IF NOT EXISTS desp_financeira_pct numeric(6,3) NOT NULL DEFAULT 0 CHECK (desp_financeira_pct >= 0 AND desp_financeira_pct <= 100),
  ADD COLUMN IF NOT EXISTS lucro_pct           numeric(6,3) NOT NULL DEFAULT 0 CHECK (lucro_pct           >= 0 AND lucro_pct           <= 100),
  ADD COLUMN IF NOT EXISTS tributos_pct        numeric(6,3) NOT NULL DEFAULT 0 CHECK (tributos_pct        >= 0 AND tributos_pct        <  100),
  ADD COLUMN IF NOT EXISTS composicao_ativa    boolean      NOT NULL DEFAULT false;

COMMENT ON COLUMN public.projetos_orcamento_bdi.composicao_ativa IS
  'Hub/tela 315: quando true, o bdi_pct foi calculado pela composição (TCU 2622/2013); quando false, foi digitado direto.';

-- 2) RPC NOVA: salva a composição, CALCULA o bdi_pct pela fórmula do setor e faz upsert (guarda de empresa
--    idêntica à da reserva/BDI simples). Idempotente. Não toca na fn_projetos_orcamento_bdi_salvar.
CREATE OR REPLACE FUNCTION public.fn_projetos_orcamento_bdi_composicao_salvar(
  p_orcamento_id     uuid,
  p_adm_central      numeric,
  p_seguro_garantia  numeric,
  p_risco            numeric,
  p_desp_financeira  numeric,
  p_lucro            numeric,
  p_tributos         numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_ac numeric := COALESCE(p_adm_central, 0);
  v_sg numeric := COALESCE(p_seguro_garantia, 0);
  v_r  numeric := COALESCE(p_risco, 0);
  v_df numeric := COALESCE(p_desp_financeira, 0);
  v_l  numeric := COALESCE(p_lucro, 0);
  v_i  numeric := COALESCE(p_tributos, 0);
  v_comp numeric[] := ARRAY[v_ac, v_sg, v_r, v_df, v_l];
  v_x numeric;
  v_bdi numeric;
BEGIN
  -- Guarda de empresa: o orçamento tem de ser da empresa do usuário.
  SELECT o.company_id INTO v_company
  FROM public.erp_orcamentos o
  WHERE o.id = p_orcamento_id
    AND o.company_id IN (SELECT get_user_company_ids());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'sem acesso ao orçamento %', p_orcamento_id USING ERRCODE = '42501';
  END IF;

  -- Faixas: AC, S+G, Risco, Desp. Fin. e Lucro em [0,100]; Tributos em [0,100) (vai ao denominador).
  FOREACH v_x IN ARRAY v_comp LOOP
    IF v_x < 0 OR v_x > 100 THEN
      RAISE EXCEPTION 'cada percentual da composição deve ficar entre 0 e 100' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  IF v_i < 0 OR v_i >= 100 THEN
    RAISE EXCEPTION 'os tributos sobre a venda devem ficar entre 0 e menos de 100' USING ERRCODE = '22023';
  END IF;

  -- BDI = [ (1 + AC + S + R) × (1 + DF) × (1 + L) / (1 − I) − 1 ] × 100  (TCU · Acórdão 2622/2013)
  v_bdi := round(
    (((1 + (v_ac + v_sg + v_r) / 100) * (1 + v_df / 100) * (1 + v_l / 100) / (1 - v_i / 100)) - 1) * 100,
    3);
  IF v_bdi < 0 OR v_bdi > 100 THEN
    RAISE EXCEPTION 'a composição resulta em BDI de %%%, fora da faixa 0 a 100; revise os percentuais', v_bdi USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.projetos_orcamento_bdi
    (orcamento_id, company_id, bdi_pct, adm_central_pct, seguro_garantia_pct, risco_pct,
     desp_financeira_pct, lucro_pct, tributos_pct, composicao_ativa)
  VALUES
    (p_orcamento_id, v_company, v_bdi, round(v_ac,3), round(v_sg,3), round(v_r,3),
     round(v_df,3), round(v_l,3), round(v_i,3), true)
  ON CONFLICT (orcamento_id) DO UPDATE
    SET bdi_pct             = EXCLUDED.bdi_pct,
        adm_central_pct     = EXCLUDED.adm_central_pct,
        seguro_garantia_pct = EXCLUDED.seguro_garantia_pct,
        risco_pct           = EXCLUDED.risco_pct,
        desp_financeira_pct = EXCLUDED.desp_financeira_pct,
        lucro_pct           = EXCLUDED.lucro_pct,
        tributos_pct        = EXCLUDED.tributos_pct,
        composicao_ativa    = true,
        atualizado_em       = now();

  RETURN jsonb_build_object(
    'ok', true,
    'bdi_pct', v_bdi,
    'composicao', jsonb_build_object(
      'adm_central_pct', round(v_ac,3), 'seguro_garantia_pct', round(v_sg,3), 'risco_pct', round(v_r,3),
      'desp_financeira_pct', round(v_df,3), 'lucro_pct', round(v_l,3), 'tributos_pct', round(v_i,3)));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_projetos_orcamento_bdi_composicao_salvar(uuid, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_orcamento_bdi_composicao_salvar(uuid, numeric, numeric, numeric, numeric, numeric, numeric) TO authenticated, service_role;

-- 3) RD-95: "?" dos campos novos da composição do BDI (tela 315).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.orcamento_eap.bdi_composicao',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'BDI detalhado (composição)',
  'Ligue para montar o BDI pelos seus itens (administração central, seguro e garantia, risco, despesas financeiras, lucro e tributos). O percentual de BDI passa a ser calculado por eles, em vez de digitado direto.',
  'Mostra de onde vem o BDI, item a item, pela fórmula do setor (TCU · Acórdão 2622/2013), e deixa a proposta transparente para o cliente e para a auditoria.',
  'Com 4% de administração, 0,8% de seguro/garantia, 0,97% de risco, 1% financeiro, 9,81% de lucro e 6,15% de tributos o BDI dá ~25%.',
  'Somar os itens como se fossem uma conta simples — a fórmula multiplica (1+indiretos)×(1+financeiro)×(1+lucro) e divide por (1−tributos); não é soma direta.',
  'hub_projetos', 25, 1, 'publicado'),
 ('projetos.orcamento_eap.bdi_adm_central',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Administração central (%)',
  'O custo do escritório/sede rateado nesta obra (gerência, administrativo, estrutura que não está no canteiro), como % do custo da obra.',
  'Cobre a estrutura da empresa fora do canteiro, que não entra no custo de cada serviço.',
  '4 (quatro por cento) do custo da obra.',
  'Lançar aqui custos que já estão no custo direto dos serviços (dupla contagem).',
  'hub_projetos', 26, 1, 'publicado'),
 ('projetos.orcamento_eap.bdi_seguro_garantia',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Seguro e garantia (%)',
  'O custo de seguros da obra (risco de engenharia, responsabilidade civil) e das garantias contratuais exigidas, como % do custo.',
  'Cobre as apólices e garantias que o contrato exige, sem embuti-las em cada serviço.',
  '0,8 (zero vírgula oito por cento).',
  'Confundir com o item Risco — seguro/garantia é apólice contratada; risco é a provisão para imprevistos.',
  'hub_projetos', 27, 1, 'publicado'),
 ('projetos.orcamento_eap.bdi_risco',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Risco (%)',
  'A provisão para imprevistos e riscos do negócio desta obra (variação de preço, retrabalho, atraso), como % do custo.',
  'Reserva o que cobre o imprevisível sem precisar reabrir o preço a cada surpresa.',
  '0,97 (zero vírgula noventa e sete por cento).',
  'Inflar o risco para compensar orçamento mal feito — o risco é do negócio, não substitui medir o custo direito.',
  'hub_projetos', 28, 1, 'publicado'),
 ('projetos.orcamento_eap.bdi_desp_financeira',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Despesas financeiras (%)',
  'O custo do capital de giro entre pagar os insumos e receber do cliente (descompasso de fluxo de caixa), como % do custo.',
  'Cobre o custo de bancar a obra enquanto o pagamento do cliente não chega.',
  '1 (um por cento).',
  'Ignorar quando o cliente paga por medição com atraso — aí o custo financeiro existe e precisa entrar.',
  'hub_projetos', 29, 1, 'publicado'),
 ('projetos.orcamento_eap.bdi_lucro',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Lucro (%)',
  'O lucro desejado da empresa nesta obra, como % do custo (entra na fórmula depois dos indiretos e do financeiro).',
  'É o resultado que a obra precisa dar; separado dos custos, fica claro quanto é margem e quanto é custo.',
  '9,81 (nove vírgula oitenta e um por cento).',
  'Tratar o lucro como "o que sobrar" — na fórmula ele é parâmetro, não resto.',
  'hub_projetos', 30, 1, 'publicado'),
 ('projetos.orcamento_eap.bdi_tributos',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Tributos sobre a venda (%)',
  'Os tributos que incidem sobre o preço de venda da obra (ex.: PIS, COFINS, ISS, e a contribuição previdenciária quando desonerada), como % do preço.',
  'Entra no denominador da fórmula porque incide sobre o preço, não sobre o custo — por isso aumenta mais o BDI do que uma soma simples.',
  '6,15 (PIS 0,65 + COFINS 3 + ISS ~2,5).',
  'Somar os tributos junto dos indiretos — eles vão no divisor (1 − tributos), não na soma de cima.',
  'hub_projetos', 31, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  status          = EXCLUDED.status,
  atualizado_em   = now();

-- 4) SÓ-DEMO (guarda is_demo): semeia a composição do orçamento DEMO-ORC-FC1 da obra DEMO, para a tela já
--    mostrar o BDI detalhado. Idempotente (só grava se ainda não estiver com a composição ativa). Mantém o
--    BDI ~25% que o seed anterior usava (AC 4 · S+G 0,8 · Risco 0,97 · Fin. 1 · Lucro 9,81 · Tributos 6,15).
UPDATE public.projetos_orcamento_bdi b
   SET adm_central_pct     = 4.00,
       seguro_garantia_pct = 0.80,
       risco_pct           = 0.97,
       desp_financeira_pct = 1.00,
       lucro_pct           = 9.81,
       tributos_pct        = 6.15,
       composicao_ativa    = true,
       bdi_pct             = round((((1 + (4.00 + 0.80 + 0.97)/100) * (1 + 1.00/100) * (1 + 9.81/100) / (1 - 6.15/100)) - 1) * 100, 3),
       atualizado_em       = now()
  FROM public.erp_orcamentos o
  JOIN public.companies c ON c.id = o.company_id
 WHERE b.orcamento_id = o.id
   AND o.id = '5a13214a-21b3-43f8-bf5f-2b472cdffc36'::uuid  -- orçamento DEMO-ORC-FC1 (obra DEMO)
   AND c.is_demo = true                                     -- guarda SÓ-DEMO: só empresa DEMO
   AND b.composicao_ativa = false;                          -- idempotente: só a 1ª vez
