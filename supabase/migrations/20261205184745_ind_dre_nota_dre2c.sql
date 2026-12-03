-- Indústria · Inteligência · Financeiro · aba "DRE gerencial" (CEO 02/12, DRE-2c · nota/item).
-- A fatia DRE-2b abriu o drill "De onde vem este valor" agrupável por fornecedor/produto/centro de custo/documento.
-- DRE-2c desce o último degrau pedido pelo CEO: clicar numa linha agrupada por DOCUMENTO abre a NOTA — cabeçalho
-- (fornecedor, CNPJ/CPF, tipo/número/série, emissão, entrada, chave, centro de custo) e os ITENS (produto, quantidade,
-- unidade, kg, valor unitário, valor, centro de custo). É o mesmo "clicar e abrir até a nota e o item" do BI Comercial.
--
-- Gerencial, não contábil. Lê SÓ a camada de fatos já tratada (ind_dre_fato), com a MESMA seleção de conta/mês/documento
-- do drill (fn_ind_dre_fato_drill) — não cria segundo plano de contas, não toca o ATAK, não grava nada.
-- Aditiva e idempotente: cria uma função nova e insere só a chave de ajuda que falta. Não altera estrutura nem dado.
--
-- SEGURANÇA (LGPD / dado financeiro = só a direção): a MESMA guarda do drill — fn__guarda_empresa (empresa do usuário)
-- + fn__dre_pode_ver (admin / dono-gerente / acesso Financeiro). REVOKE anon/PUBLIC; GRANT só authenticated/service_role.
-- Não expõe nome nem salário de pessoa: a nota é documento fiscal (fornecedor/produto), nunca folha individual.
--
-- RD-38 (prova no dado da Frioeste, só leitura):
--   SELECT da nota NEE 9109 (fornecedor "Iluminar", CNPJ 13774413000175) na conta "Manutenção industrial"
--   (custom:e1cbe969-0cb6-429e-8e01-4520a93c2b43), out/26, competência:
--     itens = 242 · total = R$ 11.685,33 · série 001 · entrada 31/10/2026 · chave NEE|9109|99|0 · CC MANUTENÇÃO INDUSTRIAL.
--   O total bate com o grupo "NEE 9109" do drill DRE-2b (fn_ind_dre_fato_drill, agrupar=documento) = R$ 11.685,33.

CREATE OR REPLACE FUNCTION public.fn_ind_dre_nota(
  p_company_id uuid, p_ano integer, p_mes integer, p_conta text, p_documento text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_ini    date := make_date(p_ano, p_mes, 1);
  v_custom uuid := NULL;
  v_cab    jsonb;
  v_itens  jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__dre_pode_ver(p_company_id) THEN
    RAISE EXCEPTION 'dre_acesso_negado: a nota do DRE gerencial é so da direcao';
  END IF;
  IF p_conta LIKE 'custom:%' THEN
    SELECT id INTO v_custom FROM public.psgc_contas_custom
     WHERE company_id = p_company_id AND codigo = substr(p_conta, 8);
  END IF;

  WITH base AS (
    SELECT f.*
    FROM public.ind_dre_fato f
    WHERE f.company_id = p_company_id AND f.mes = v_ini AND f.regime = 'competencia'
      AND coalesce(f.doc_tipo, '') || ' ' || coalesce(f.doc_numero, '') = p_documento
      AND ( (p_conta = 'NAO_CLASSIFICADO' AND f.nao_classificado)
         OR (v_custom IS NOT NULL AND f.psgc_custom_id = v_custom)
         OR (v_custom IS NULL AND p_conta NOT LIKE 'custom:%' AND p_conta <> 'NAO_CLASSIFICADO' AND f.psgc_codigo = p_conta) )
  )
  SELECT
    jsonb_build_object(
      'origem',       max(origem),
      'doc_tipo',     max(doc_tipo),
      'doc_numero',   max(doc_numero),
      'doc_serie',    max(doc_serie),
      'chave',        max(chave_fato),
      'emissao',      max(emissao),
      'entrada',      max(entrada),
      'parceiro',     max(parceiro),
      'parceiro_cod', max(parceiro_cod),
      'parceiro_doc', max(parceiro_doc),
      'cidade',       max(cidade),
      'uf',           max(uf),
      'centro_custo', max(centro_custo),
      'total',        round(sum(valor_abs), 2),
      'itens',        count(*)),
    jsonb_agg(jsonb_build_object(
      'produto_cod',    produto_cod,
      'produto',        coalesce(nullif(produto, ''), '(sem descrição)'),
      'quantidade',     quantidade,
      'unidade',        unidade,
      'kg',             kg,
      'valor_unitario', valor_unitario,
      'valor',          round(valor_abs, 2),
      'centro_custo',   centro_custo)
      ORDER BY valor_abs DESC)
  INTO v_cab, v_itens
  FROM base;

  IF v_cab IS NULL OR (v_cab->>'itens')::int = 0 THEN
    RETURN jsonb_build_object('status', 'vazio', 'documento', p_documento, 'cabecalho', NULL, 'itens', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object('status', 'ok', 'documento', p_documento,
                            'cabecalho', v_cab, 'itens', coalesce(v_itens, '[]'::jsonb));
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_nota(uuid, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_nota(uuid, integer, integer, text, text) TO authenticated, service_role;

-- Ajuda "?" (RD-95) do controle novo: o detalhe da nota que abre ao clicar numa linha agrupada por documento.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/inteligencia/financeiro', 'DRE gerencial', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, 'industrial', v.ordem
FROM (VALUES
  ('ind.dre_ger.nota', 'Esta nota',
   'O detalhe que abre quando você, no painel "De onde vem este valor" agrupado por Documento, clica numa nota. Mostra o cabeçalho (fornecedor, CNPJ/CPF, tipo, número, série, emissão, entrada, chave, centro de custo) e todos os itens da nota (produto, quantidade, unidade, valor unitário e valor).',
   'Fecha o caminho do DRE gerencial até o último degrau: da linha do DRE ao mês, à conta, ao documento e, aqui, aos ITENS que formaram o valor — para a direção conferir produto a produto de onde veio o custo ou a receita, sem sair da tela.',
   'Em "Manutenção industrial" de outubro, agrupar por Documento e abrir a nota NEE 9109 (Iluminar) mostra os 242 itens que somaram R$ 11.685,33.',
   'Procurar aqui títulos a pagar ou nota de outro mês: a nota lista só os itens daquele documento, daquela conta e daquele mês do DRE gerencial.',
   32)
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
