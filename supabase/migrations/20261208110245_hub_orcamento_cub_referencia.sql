-- Hub · Orçamento por EAP (tela 315) · CUB de referência do mês e o custo da obra por m² como % do CUB.
-- Blueprint vivo hub_projetos tela 315 (essencial, req ecd5fc8b): "Custo por m² da obra e % sobre o CUB do
-- mês de referência." O custo/m² já é exibido; faltava guardar o CUB de referência da obra e mostrar o
-- quanto o custo/m² representa sobre ele.
--
-- RD-26: erp_orcamentos é COMPARTILHADO com o Comércio — NÃO acrescentar colunas do Hub nela. O CUB é uma
-- tabela complementar 1:1 do Hub (mesmo padrão de projetos_orcamento_bdi/reserva), guardada por empresa.
-- Aditiva e idempotente (RD-52). Escrita só por RPC (SECURITY DEFINER com guarda de empresa); leitura por RLS.
-- Code: auditor_pdca_1

-- 1) Tabela complementar 1:1 do orçamento (CUB de referência do Hub).
CREATE TABLE IF NOT EXISTS public.projetos_orcamento_cub (
  orcamento_id uuid PRIMARY KEY REFERENCES public.erp_orcamentos(id) ON DELETE CASCADE,
  company_id   uuid NOT NULL,
  cub_m2       numeric(14,2) NOT NULL DEFAULT 0 CHECK (cub_m2 >= 0),
  competencia  date,
  observacao   text,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.projetos_orcamento_cub IS
  'Hub/tela 315: CUB (Custo Unitário Básico) de referência do mês para a obra, em R$/m². Complemento 1:1 de erp_orcamentos; permite comparar o custo/m² da obra com o CUB da competência. Não altera a tabela compartilhada.';

ALTER TABLE public.projetos_orcamento_cub ENABLE ROW LEVEL SECURITY;

-- Leitura por empresa (mesmo padrão de projetos_orcamento_bdi). Sem policy de escrita: grava só pela RPC.
DROP POLICY IF EXISTS orc_cub_select ON public.projetos_orcamento_cub;
CREATE POLICY orc_cub_select ON public.projetos_orcamento_cub
  FOR SELECT USING (company_id IN (SELECT get_user_company_ids()));

REVOKE ALL ON public.projetos_orcamento_cub FROM anon, PUBLIC;
GRANT SELECT ON public.projetos_orcamento_cub TO authenticated, service_role;

-- 2) RPC de escrita: upsert do CUB de referência, com guarda de empresa idêntica à do BDI.
CREATE OR REPLACE FUNCTION public.fn_projetos_orcamento_cub_salvar(
  p_orcamento_id uuid,
  p_cub_m2       numeric,
  p_competencia  date DEFAULT NULL,
  p_observacao   text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_cub     numeric := COALESCE(p_cub_m2, 0);
BEGIN
  -- Guarda de empresa: o orçamento tem de ser da empresa do usuário.
  SELECT o.company_id INTO v_company
  FROM public.erp_orcamentos o
  WHERE o.id = p_orcamento_id
    AND o.company_id IN (SELECT get_user_company_ids());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'sem acesso ao orçamento %', p_orcamento_id USING ERRCODE = '42501';
  END IF;

  IF v_cub < 0 THEN
    RAISE EXCEPTION 'o CUB de referência não pode ser negativo' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.projetos_orcamento_cub (orcamento_id, company_id, cub_m2, competencia, observacao)
  VALUES (p_orcamento_id, v_company, round(v_cub, 2), p_competencia, NULLIF(btrim(p_observacao), ''))
  ON CONFLICT (orcamento_id) DO UPDATE
    SET cub_m2        = EXCLUDED.cub_m2,
        competencia   = EXCLUDED.competencia,
        observacao    = EXCLUDED.observacao,
        atualizado_em = now();

  RETURN jsonb_build_object('ok', true, 'cub_m2', round(v_cub, 2), 'competencia', p_competencia);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_projetos_orcamento_cub_salvar(uuid, numeric, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_orcamento_cub_salvar(uuid, numeric, date, text) TO authenticated, service_role;

-- 3) RD-95: "?" nos campos novos da tela 315.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.orcamento_eap.cub_referencia',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'CUB de referência (R$/m²)',
  'O valor do CUB (Custo Unitário Básico) em R$/m² do mês que você quer usar como referência, publicado pelo Sinduscon do seu estado para o tipo de obra. Informe também a competência (mês/ano).',
  'Serve de régua de mercado: o sistema compara o custo da sua obra por m² com o CUB da competência e mostra o quanto a obra está acima ou abaixo da referência.',
  'CUB de R$ 2.350,00/m² em 11/2026. Se o custo da obra for R$ 2.820,00/m², a obra está em 120% do CUB.',
  'Informar o CUB total da obra em vez do valor por m² — o campo é sempre R$ por metro quadrado.',
  'hub_projetos', 27, 1, 'publicado'),
 ('projetos.orcamento_eap.custo_m2_vs_cub',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Custo/m² sobre o CUB',
  'Indicador calculado: não é digitado. É o custo da obra por m² dividido pelo CUB de referência da competência, em percentual.',
  'Mostra em uma só régua se a obra está cara ou barata frente ao mercado: acima de 100% está mais cara que o CUB; abaixo, mais barata.',
  'Custo R$ 2.820,00/m² ÷ CUB R$ 2.350,00/m² = 120% do CUB.',
  'Comparar com um CUB de mês diferente do da obra — use sempre o CUB da competência correta.',
  'hub_projetos', 28, 1, 'publicado'),
 ('projetos.orcamento_eap.cub_competencia',
  '/dashboard/projetos/obras/[id]/orcamento', 'Orçamento por EAP', 'Competência do CUB',
  'O mês e o ano a que se refere o valor do CUB informado. Escolha a mesma competência da publicação do Sinduscon.',
  'Registra de quando é o CUB usado como referência, para a comparação ficar sempre contra o índice do mês correto e não se confundir com meses anteriores.',
  'Novembro de 2026 (11/2026), quando o CUB informado foi o publicado para esse mês.',
  'Usar o mês atual em vez do mês do CUB informado — a competência tem de ser a do próprio valor do CUB.',
  'hub_projetos', 29, 1, 'publicado')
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
