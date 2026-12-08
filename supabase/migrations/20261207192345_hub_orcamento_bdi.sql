-- Hub · Orçamento por EAP (tela 315) · BDI (Benefícios e Despesas Indiretas) como % sobre o custo da obra,
-- com o preço de venda projetado. Blueprint vivo hub_projetos tela 315 (essencial: orçamento inicial e valor
-- da obra — faltava o BDI que leva do custo ao preço).
--
-- RD-26: erp_orcamentos é COMPARTILHADO com o Comércio — NÃO acrescentar colunas do Hub nela. O BDI é uma
-- tabela complementar 1:1 do Hub (mesmo padrão de projetos_orcamento_reserva), guardada por empresa.
-- Aditiva e idempotente (RD-52). Escrita só por RPC (SECURITY DEFINER com guarda de empresa); leitura por RLS.
-- Code: auditor_pdca_1

-- 1) Tabela complementar 1:1 do orçamento (BDI do Hub)
CREATE TABLE IF NOT EXISTS public.projetos_orcamento_bdi (
  orcamento_id uuid PRIMARY KEY REFERENCES public.erp_orcamentos(id) ON DELETE CASCADE,
  company_id   uuid NOT NULL,
  bdi_pct      numeric(6,3) NOT NULL DEFAULT 0 CHECK (bdi_pct >= 0 AND bdi_pct <= 100),
  observacao   text,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.projetos_orcamento_bdi IS
  'Hub/tela 315: BDI do orçamento (benefícios e despesas indiretas) como % sobre o custo, com preço de venda projetado. Complemento 1:1 de erp_orcamentos; não altera a tabela compartilhada.';

ALTER TABLE public.projetos_orcamento_bdi ENABLE ROW LEVEL SECURITY;

-- Leitura por empresa (mesmo padrão de projetos_orcamento_reserva). Sem policy de escrita: grava só pela RPC.
DROP POLICY IF EXISTS orc_bdi_select ON public.projetos_orcamento_bdi;
CREATE POLICY orc_bdi_select ON public.projetos_orcamento_bdi
  FOR SELECT USING (company_id IN (SELECT get_user_company_ids()));

REVOKE ALL ON public.projetos_orcamento_bdi FROM anon, PUBLIC;
GRANT SELECT ON public.projetos_orcamento_bdi TO authenticated, service_role;

-- 2) RPC de escrita: upsert do BDI do orçamento, com guarda de empresa idêntica à da reserva.
CREATE OR REPLACE FUNCTION public.fn_projetos_orcamento_bdi_salvar(
  p_orcamento_id uuid,
  p_bdi_pct      numeric,
  p_observacao   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_bdi     numeric := COALESCE(p_bdi_pct, 0);
BEGIN
  -- Guarda de empresa: o orçamento tem de ser da empresa do usuário.
  SELECT o.company_id INTO v_company
  FROM public.erp_orcamentos o
  WHERE o.id = p_orcamento_id
    AND o.company_id IN (SELECT get_user_company_ids());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'sem acesso ao orçamento %', p_orcamento_id USING ERRCODE = '42501';
  END IF;

  IF v_bdi < 0 OR v_bdi > 100 THEN
    RAISE EXCEPTION 'o BDI deve ficar entre 0 e 100' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.projetos_orcamento_bdi (orcamento_id, company_id, bdi_pct, observacao)
  VALUES (p_orcamento_id, v_company, round(v_bdi, 3), NULLIF(btrim(p_observacao), ''))
  ON CONFLICT (orcamento_id) DO UPDATE
    SET bdi_pct       = EXCLUDED.bdi_pct,
        observacao    = EXCLUDED.observacao,
        atualizado_em = now();

  RETURN jsonb_build_object('ok', true, 'bdi_pct', round(v_bdi, 3));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_projetos_orcamento_bdi_salvar(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_orcamento_bdi_salvar(uuid, numeric, text) TO authenticated, service_role;

-- 3) RD-95: "?" nos campos novos da tela 315.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.orcamento_eap.bdi',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'BDI (%)',
  'O percentual de BDI (benefícios e despesas indiretas) aplicado sobre o custo estruturado pela EAP. Deixe 0 enquanto o orçamento for só de custo.',
  'Leva do custo da obra ao preço de venda: cobre administração central, custos financeiros, impostos sobre a venda, risco e o lucro, sem embutir isso no custo de cada serviço.',
  '25 (vinte e cinco por cento) sobre o custo da obra.',
  'Somar o BDI dentro do custo de cada item — ele é uma taxa sobre o custo total, não um valor por serviço.',
  'hub_projetos', 23, 1, 'publicado'),
 ('projetos.orcamento_eap.preco_venda',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Preço de venda projetado',
  'Indicador calculado: não é digitado. É o custo estruturado pela EAP acrescido do BDI.',
  'Mostra por quanto a obra precisa ser vendida para cobrir o custo e o BDI, base para a proposta ao cliente.',
  'Custo EAP R$ 100.000 + 25% de BDI = R$ 125.000 de preço de venda.',
  'Ler o preço de venda como se fosse o custo — o custo é o que a obra gasta; o preço é o que o cliente paga.',
  'hub_projetos', 24, 1, 'publicado')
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
