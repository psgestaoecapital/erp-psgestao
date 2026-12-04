-- DRE gerencial da indústria (ATAK) — DRE-1 COMPLETO E CORRIGIDO (CEO 02/12).
-- Substitui a 20261204123010_ind_dre_fato_dre1.sql, revertida/retirada da main pela #7412
-- (expunha salário individual na folha e deixava o DRE legível a qualquer usuário).
-- Esta versão nasce com os AJUSTES do revisor: folha agregada (LGPD), leitura/escrita só da
-- direção (fn__dre_pode_ver) e item_ref com nº de ordem. Migration ÚNICA, aditiva e idempotente
-- (ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS / CREATE OR REPLACE / INSERT guardado).
-- DRE gerencial da indústria (ATAK) — DRE-1: camada de fatos + classificação (CEO 02/12)
-- =============================================================================
-- Gerencial, NÃO contábil. NÃO grava nada no ATAK. Reutiliza o plano padrão PS
-- (psgc_contas / psgc_contas_custom) e a tabela psgc_dre (source 'atak'): o DRE
-- Consolidado e a Análise do DRE que já existem passam a mostrar a indústria também.
-- Nenhum reader de psgc_dre filtra por `source` (conferido em pg_get_functiondef),
-- então source='atak' entra naturalmente, sem segundo plano de contas.
--
-- Camada de fatos: um fato por item de documento, para o drill "clicar e abrir"
-- (linha -> dia -> fornecedor -> nota -> item), igual ao BI Comercial.
--
-- SEGURANÇA DE PRODUÇÃO (incidente 03/10): a carga é 100% set-based sobre
-- ind_atak_fato / MVs / títulos / folha, SEM chamada de função por linha e SEM
-- varredura fora de company_id + período. Nada de cron sem OK do CEO.
-- Aditiva e idempotente (recarrega por empresa+período).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1) As regras de classificação do DRE-ATAK ficam numa tabela DEDICADA (ind_dre_regra),
--    criada na seção 3. NÃO sobrecarregamos a ind_fin_classificacao: o CHECK de
--    campo/ramo/regra dela é do modelo receber/pagar (receber|pagar|ambos / natureza|imposto
--    / documento|parceiro|forma) e não comporta 'tmv'/'divisao2'.
-- -----------------------------------------------------------------------------

-- -----------------------------------------------------------------------------
-- 2) Contas custom de frigorífico (só o que NÃO existe no plano padrão).
--    Gado->4.1, carne de terceiros->4.2, MOD->4.3, frete de compra->4.5,
--    embalagens->4.6, frete de venda->5.2, pessoal->6.1, serviços adm->6.5,
--    veículos->6.8, utilidades->6.4, consumo->6.10 já são do plano padrão.
--    Criadas para toda empresa com industria_subtipo='bovinos' (sem fixar UUID).
-- -----------------------------------------------------------------------------
INSERT INTO public.psgc_contas_custom
  (company_id, codigo, nome, pai_psgc_codigo, natureza, dre_grupo, dre_ordem, descricao, keywords, ativo)
SELECT c.id, v.codigo, v.nome, v.pai, v.natureza, v.grupo, v.ordem, v.descricao, v.keywords, true
FROM public.companies c
CROSS JOIN (VALUES
  ('C-MANUT-IND', 'Manutenção industrial',        '4', 'custo',   'CMV', 461,
     'Manutenção de máquinas, equipamentos e instalações industriais (notas de manutenção).',
     ARRAY['manutencao industrial','manutenção industrial','manutencao']),
  ('C-HIGI',      'Higienização e químicos',      '4', 'custo',   'CMV', 462,
     'Produtos de higienização, sanitização e químicos de processo.',
     ARRAY['higienizacao','higienização','quimico','sanitiz']),
  ('C-EPI',       'EPI e uniformes',              '4', 'custo',   'CMV', 463,
     'Equipamentos de proteção individual e uniformes da produção.',
     ARRAY['epi','uniforme']),
  ('C-FUNRURAL',  'Funrural e Senar',             '4', 'custo',   'CMV', 412,
     'Contribuições incidentes sobre a compra de gado (Funrural/Senar).',
     ARRAY['funrural','senar']),
  ('C-VAR-ESTOQUE','(+/-) Variacao de estoque',   '4', 'custo',   'CMV', 490,
     'Ajuste do custo das vendas pela variacao do estoque (inicial + compras - final). Preenchido no DRE-3.',
     ARRAY['variacao de estoque','variação de estoque','cmv','estoque']),
  ('C-GRAXARIA',  'Graxaria e subprodutos',       '1', 'receita', 'ROB', 190,
     'Receita de graxaria, sebo, couro e demais subprodutos.',
     ARRAY['graxaria','subproduto','sebo','couro'])
) AS v(codigo, nome, pai, natureza, grupo, ordem, descricao, keywords)
WHERE c.industria_subtipo = 'bovinos'
  AND NOT EXISTS (
    SELECT 1 FROM public.psgc_contas_custom x
    WHERE x.company_id = c.id AND x.codigo = v.codigo
  );

-- -----------------------------------------------------------------------------
-- 3) Regras de classificação do DRE-ATAK — tabela DEDICADA ind_dre_regra, status
--    'proposta' (a direção valida). campo 'tmv' (tipo de movimento exato) ou 'divisao2'
--    (2o nível do centro de custo, ILIKE à prova de acento). Regra de centro de custo
--    (prioridade menor) vence a de tipo de movimento. Mapeia para psgc_codigo (plano
--    padrão) OU psgc_custom_id (conta custom). Leitura por empresa; escrita via serviço/DRE-2.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ind_dre_regra (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  origem         text NOT NULL,
  campo          text NOT NULL,
  padrao         text NOT NULL,
  rotulo         text,
  psgc_codigo    text,
  psgc_custom_id uuid REFERENCES public.psgc_contas_custom(id) ON DELETE SET NULL,
  prioridade     integer NOT NULL DEFAULT 100,
  status         text NOT NULL DEFAULT 'proposta',
  ativo          boolean NOT NULL DEFAULT true,
  observacao     text,
  criado_em      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ind_dre_regra ON public.ind_dre_regra (company_id, origem, campo, padrao);
ALTER TABLE public.ind_dre_regra ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ind_dre_regra_read ON public.ind_dre_regra;
CREATE POLICY ind_dre_regra_read ON public.ind_dre_regra
  FOR SELECT TO authenticated
  USING ((company_id IN (SELECT get_user_company_ids())) OR is_admin());
REVOKE ALL ON public.ind_dre_regra FROM anon;
GRANT SELECT ON public.ind_dre_regra TO authenticated;

INSERT INTO public.ind_dre_regra
  (company_id, origem, campo, padrao, rotulo, psgc_codigo, psgc_custom_id, prioridade, status, ativo, observacao)
SELECT c.id, r.origem, r.campo, r.padrao, r.regra, r.psgc_codigo,
       CASE WHEN r.custom_codigo IS NULL THEN NULL
            ELSE (SELECT x.id FROM public.psgc_contas_custom x WHERE x.company_id = c.id AND x.codigo = r.custom_codigo) END,
       r.prioridade, 'proposta', true, r.observacao
FROM public.companies c
CROSS JOIN (VALUES
  -- centro de custo (2o nível) — vence o tipo de movimento
  ('nf_entrada','divisao2','MANUTEN%INDUSTRIAL',      'Manutenção industrial',   NULL,  'C-MANUT-IND', 10, 'Centro de custo de manutenção industrial -> CPV.'),
  ('nf_entrada','divisao2','MANUTEN%VEICULO%',        'Manutenção de veículos',  '6.8', NULL,          10, 'Manutenção/logística de veículos -> Veículos e combustível.'),
  ('nf_entrada','divisao2','EMBALAGEM',               'Embalagens',              '4.6', NULL,          10, 'Embalagem -> CPV Embalagens.'),
  ('nf_entrada','divisao2','ETIQUETAS',               'Etiquetas',               '4.6', NULL,          10, 'Etiquetas -> CPV Embalagens.'),
  ('nf_entrada','divisao2','EPI',                     'EPI',                     NULL,  'C-EPI',       10, 'EPI/uniformes -> CPV.'),
  ('nf_entrada','divisao2','HONOR%CONTAB%',           'Honorários contábeis',    '6.5', NULL,          10, 'Honorários contábeis -> Serviços administrativos.'),
  ('nf_entrada','divisao2','DESPESA COM PESSOAL',     'Despesa com pessoal',     '6.1', NULL,          15, 'Despesa com pessoal -> Pessoal (folha e encargos).'),
  ('nf_entrada','divisao2','DESPESAS ADMINISTRATIVAS','Despesas administrativas','6.5', NULL,          20, 'Despesas administrativas -> Serviços administrativos.'),
  ('nf_entrada','divisao2','%HIGIEN%',                'Higienização',            NULL,  'C-HIGI',      20, 'Higienização/químicos -> CPV.'),
  ('nf_entrada','divisao2','DIVERSOS',                'Diversos (almox.)',       '6.10',NULL,          50, 'Centro de custo diversos -> Material de consumo.'),
  -- tipo de movimento (genérico)
  ('nf_entrada','tmv',     'T231',                    'Gado para abate',         '4.1', NULL,          60, 'Compra de gado -> Matéria-prima e insumos.'),
  ('nf_entrada','tmv',     'T234',                    'Gado (complemento)',      '4.1', NULL,          60, 'Compra de gado -> Matéria-prima e insumos.'),
  ('nf_entrada','tmv',     'T255',                    'Carne/carcaça terceiros', '4.2', NULL,          60, 'Carne/carcaça de terceiros -> Mercadoria para revenda.')
) AS r(origem, campo, padrao, regra, psgc_codigo, custom_codigo, prioridade, observacao)
WHERE c.industria_subtipo = 'bovinos'
  AND NOT EXISTS (
    SELECT 1 FROM public.ind_dre_regra x
    WHERE x.company_id = c.id AND x.origem = r.origem AND x.campo = r.campo AND x.padrao = r.padrao
  );

-- -----------------------------------------------------------------------------
-- 4) Camada de fatos: ind_dre_fato
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ind_dre_fato (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id      uuid    NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  data            date    NOT NULL,
  mes             date    NOT NULL,                     -- 1o dia do mês de competência
  regime          text    NOT NULL DEFAULT 'competencia', -- competencia | caixa
  origem          text    NOT NULL,                     -- venda_item|devolucao|nf_entrada|titulo_pagar|titulo_receber|folha|encargos|estoque_variacao|depreciacao|ajuste_manual
  psgc_codigo     text,
  psgc_custom_id  uuid,
  valor           numeric NOT NULL DEFAULT 0,           -- COM SINAL (receita +, custo/despesa/dedução -)
  valor_abs       numeric NOT NULL DEFAULT 0,           -- magnitude (o psgc_dre guarda magnitude por conta)
  -- documento
  doc_tipo        text,
  doc_numero      text,
  doc_serie       text,
  chave_fato      text,
  emissao         date,
  entrada         date,
  item_ref        text,                                 -- id natural do item (idempotência)
  -- contraparte
  parceiro_cod    text,
  parceiro        text,
  parceiro_doc    text,
  cidade          text,
  uf              text,
  -- item
  produto_cod     text,
  produto         text,
  quantidade      numeric,
  unidade         text,
  kg              numeric,
  valor_unitario  numeric,
  -- classificação / centro de custo
  centro_custo    text,
  divisao         text,
  vendedor        text,
  regra_id        uuid,
  nao_classificado boolean NOT NULL DEFAULT false,
  criado_em       timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.ind_dre_fato IS 'DRE gerencial da indústria (ATAK): um fato por item de documento, base do drill até a nota e o item. Gerencial, não contábil.';

CREATE INDEX IF NOT EXISTS ix_ind_dre_fato_emp_mes      ON public.ind_dre_fato (company_id, mes);
CREATE INDEX IF NOT EXISTS ix_ind_dre_fato_emp_conta    ON public.ind_dre_fato (company_id, mes, psgc_codigo, psgc_custom_id);
CREATE INDEX IF NOT EXISTS ix_ind_dre_fato_emp_origem   ON public.ind_dre_fato (company_id, origem, data);
CREATE INDEX IF NOT EXISTS ix_ind_dre_fato_naoclass     ON public.ind_dre_fato (company_id, mes) WHERE nao_classificado;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ind_dre_fato_item  ON public.ind_dre_fato
  (company_id, regime, origem, coalesce(item_ref,''));

-- Guarda única de acesso ao DRE (dado financeiro = só a direção, LGPD): admin, dono/gerente
-- da conta (CLIENT_OWNER/CLIENT_MANAGER) ou quem tem acesso Financeiro em fn_acesso_efetivo.
-- Um vendedor/operador (CLIENT_OPERATOR/VIEWER) NUNCA passa.
CREATE OR REPLACE FUNCTION public.fn__dre_pode_ver(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT public.is_admin()
    OR coalesce(public.fn_acesso_efetivo(auth.uid(), p_company_id) ->> 'papel_gestao', '') IN ('CLIENT_OWNER','CLIENT_MANAGER')
    OR coalesce(public.fn_acesso_efetivo(auth.uid(), p_company_id) -> 'acessos' ->> 'financeiro', '') IN ('ver','editar','aprovar');
$fn$;
REVOKE ALL ON FUNCTION public.fn__dre_pode_ver(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__dre_pode_ver(uuid) TO authenticated, service_role;

ALTER TABLE public.ind_dre_fato ENABLE ROW LEVEL SECURITY;

-- leitura só da direção (LGPD + dado financeiro): nunca vendedor/operador da empresa.
DROP POLICY IF EXISTS ind_dre_fato_read ON public.ind_dre_fato;
CREATE POLICY ind_dre_fato_read ON public.ind_dre_fato
  FOR SELECT TO authenticated
  USING (public.fn__dre_pode_ver(company_id));

-- escrita só pela função de carga (SECURITY DEFINER) / serviço
REVOKE ALL ON public.ind_dre_fato FROM anon;
GRANT SELECT ON public.ind_dre_fato TO authenticated;

-- -----------------------------------------------------------------------------
-- 5) fn_ind_dre_refresh(company, de, ate): monta os fatos do período. Set-based.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ind_dre_refresh(p_company_id uuid, p_de date, p_ate date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_mes_ini date := date_trunc('month', p_de)::date;
  v_mes_fim date := (date_trunc('month', p_ate) + interval '1 month - 1 day')::date;
  v_n_venda int; v_n_devol int; v_n_nf int; v_n_folha int; v_n_naoclass int;
BEGIN
  -- guarda: com usuário logado, só a própria empresa; no serviço (sem usuário) passa.
  PERFORM public.fn__guarda_empresa(p_company_id);
  -- recarregar o DRE é só da direção (dono da conta), admin ou serviço (sem usuário).
  IF auth.uid() IS NOT NULL
     AND NOT public.is_admin()
     AND coalesce(public.fn_acesso_efetivo(auth.uid(), p_company_id) ->> 'papel_gestao', '') <> 'CLIENT_OWNER' THEN
    RAISE EXCEPTION 'dre_acesso_negado: recarregar o DRE gerencial é so da direcao (dono da conta) ou do servico';
  END IF;

  -- idempotência: recarrega o período inteiro.
  DELETE FROM public.ind_dre_fato
  WHERE company_id = p_company_id AND data >= v_mes_ini AND data <= v_mes_fim;

  -- 5.1 RECEITA (venda por item) -> 1.1 (sinal +)
  INSERT INTO public.ind_dre_fato
    (company_id, data, mes, regime, origem, psgc_codigo, valor, valor_abs,
     doc_tipo, doc_numero, chave_fato, emissao, item_ref,
     parceiro_cod, parceiro, cidade, produto_cod, produto, kg, valor_unitario, vendedor)
  SELECT v.company_id, v.dia, date_trunc('month', v.dia)::date, 'competencia', 'venda_item', '1.1',
         round(v.valor::numeric, 2), round(abs(v.valor)::numeric, 2),
         'venda', v.nota, v.fato_id::text, v.dia, 'venda:'||v.fato_id::text,
         v.cliente_cod, v.cliente, v.cidade, v.produto_cod, v.produto, v.kg,
         CASE WHEN v.kg > 0 THEN round((v.valor / v.kg)::numeric, 4) END, v.vendedor
  FROM public.bi_comercial_venda_item_mv v
  WHERE v.company_id = p_company_id AND v.dia >= v_mes_ini AND v.dia <= v_mes_fim;
  GET DIAGNOSTICS v_n_venda = ROW_COUNT;

  -- 5.2 DEVOLUÇÕES -> 2.1 (reduz receita: sinal -)
  --     A MV não traz nº de item; um nº de ordem por (nota, produto) garante item_ref único
  --     (duas linhas do mesmo produto na mesma nota não colidem no índice único na recarga).
  INSERT INTO public.ind_dre_fato
    (company_id, data, mes, regime, origem, psgc_codigo, valor, valor_abs,
     doc_tipo, doc_numero, chave_fato, emissao, item_ref,
     parceiro_cod, parceiro, produto_cod, produto, kg, vendedor)
  SELECT d.company_id, d.dia, date_trunc('month', d.dia)::date, 'competencia', 'devolucao', '2.1',
         -round(abs(d.valor)::numeric, 2), round(abs(d.valor)::numeric, 2),
         'devolucao', d.documento, d.chave_fato, d.dia,
         'devol:'||coalesce(d.chave_fato, d.documento, '')||':'||coalesce(d.produto_cod,'')||':'||d.rn,
         d.cliente_cod, d.cliente, d.produto_cod, d.produto, d.kg, d.vendedor
  FROM (
    SELECT dd.*,
           row_number() OVER (PARTITION BY dd.company_id, coalesce(dd.chave_fato, dd.documento, ''), coalesce(dd.produto_cod,'')
                              ORDER BY dd.valor DESC, dd.kg DESC) AS rn
    FROM public.bi_comercial_devolucao_mv dd
    WHERE dd.company_id = p_company_id AND dd.dia >= v_mes_ini AND dd.dia <= v_mes_fim
  ) d;
  GET DIAGNOSTICS v_n_devol = ROW_COUNT;

  -- 5.3 NOTAS DE ENTRADA (custo/despesa) -> classificado por tmv/centro de custo (sinal -)
  --     Fonte: ind_atak_fato dominio='compra_gado' (todas as notas de entrada), só itens
  --     com valor e tipo de movimento 'T%' (F% são movimentos físicos de produção, valor 0).
  WITH base AS (
    SELECT f.chave_fato,
           left(f.raw->>'DATA_MOVTO',10)::date                                   AS dia,
           nullif(f.raw->>'DATA_ESTOQUE','')::date                               AS entrada,
           f.raw->>'COD_TIPO_MV'                                                 AS tmv,
           f.raw->>'COD_DOCTO'                                                   AS doc_tipo,
           btrim(f.raw->>'NUM_DOCTO')                                            AS doc_numero,
           btrim(f.raw->>'SERIE_SEQ')                                            AS doc_serie,
           btrim(f.raw->>'NUM_ITEM')                                             AS num_item,
           btrim(f.raw->>'COD_CLI_FOR')                                          AS parceiro_cod,
           left(initcap(btrim(coalesce(nullif(f.raw->>'APELIDO',''), f.raw->>'NOME_CADASTRO'))),60) AS parceiro,
           btrim(f.raw->>'CPF_CGC')                                              AS parceiro_doc,
           initcap(btrim(f.raw->>'CIDADE'))                                      AS cidade,
           upper(btrim(f.raw->>'UF'))                                            AS uf,
           btrim(f.raw->>'COD_PRODUTO')                                          AS produto_cod,
           btrim(f.raw->>'DESC_PRODUTO_EST')                                     AS produto,
           coalesce(nullif(btrim(f.raw->>'QTDE_PRI'),'')::numeric,0)             AS quantidade,
           coalesce(nullif(btrim(f.raw->>'PESO_LIQUIDO'),'')::numeric,0)         AS kg,
           btrim(f.raw->>'DESC_DIVISAO')                                         AS divisao,
           upper(btrim(split_part(f.raw->>'DESC_DIVISAO',' - ',2)))              AS divisao2,
           coalesce(nullif(btrim(f.raw->>'VALOR_LIQUIDO_ITEM'),'')::numeric,0)   AS valor
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id
      AND f.dominio = 'compra_gado'
      AND left(f.raw->>'DATA_MOVTO',10) >= v_mes_ini::text
      AND left(f.raw->>'DATA_MOVTO',10) <= v_mes_fim::text
      AND f.raw->>'COD_TIPO_MV' LIKE 'T%'
      AND coalesce(nullif(btrim(f.raw->>'VALOR_LIQUIDO_ITEM'),'')::numeric,0) <> 0
  ),
  classif AS (
    SELECT b.*,
           row_number() OVER (PARTITION BY b.chave_fato, b.tmv, b.doc_numero, b.num_item, b.produto_cod
                              ORDER BY b.valor DESC) AS rn,
           rr.id AS regra_id, rr.psgc_codigo, rr.psgc_custom_id
    FROM base b
    LEFT JOIN LATERAL (
      SELECT r.id, r.psgc_codigo, r.psgc_custom_id
      FROM public.ind_dre_regra r
      WHERE r.company_id = p_company_id AND r.ativo AND r.origem = 'nf_entrada'
        AND ( (r.campo = 'tmv'      AND b.tmv = r.padrao)
           OR (r.campo = 'divisao2' AND b.divisao2 ILIKE r.padrao) )
      ORDER BY r.prioridade ASC, r.id
      LIMIT 1
    ) rr ON true
  )
  INSERT INTO public.ind_dre_fato
    (company_id, data, mes, regime, origem, psgc_codigo, psgc_custom_id, valor, valor_abs,
     doc_tipo, doc_numero, doc_serie, chave_fato, entrada, item_ref,
     parceiro_cod, parceiro, parceiro_doc, cidade, uf,
     produto_cod, produto, quantidade, kg, valor_unitario,
     centro_custo, divisao, regra_id, nao_classificado)
  SELECT p_company_id, c.dia, date_trunc('month', c.dia)::date, 'competencia', 'nf_entrada',
         c.psgc_codigo, c.psgc_custom_id,
         -round(c.valor, 2), round(c.valor, 2),
         c.doc_tipo, c.doc_numero, c.doc_serie, c.chave_fato, c.entrada,
         'nf:'||coalesce(c.chave_fato,'')||':'||coalesce(c.tmv,'')||':'||coalesce(c.doc_numero,'')||':'||coalesce(c.num_item,'')||':'||c.rn,
         c.parceiro_cod, c.parceiro, c.parceiro_doc, c.cidade, c.uf,
         c.produto_cod, c.produto, c.quantidade, c.kg,
         CASE WHEN c.quantidade > 0 THEN round(c.valor / c.quantidade, 4) END,
         upper(btrim(split_part(c.divisao,' - ',3))), c.divisao, c.regra_id,
         (c.psgc_codigo IS NULL AND c.psgc_custom_id IS NULL)
  FROM classif c;
  GET DIAGNOSTICS v_n_nf = ROW_COUNT;

  -- 5.4 FOLHA (pessoal) -> 6.1. LGPD: NUNCA por matrícula/pessoa — agrega por competência
  --     (e por departamento quando houver org_unidade_id). Sem matrícula, nome ou salário
  --     individual; valor = soma. Só o total por departamento chega ao DRE.
  INSERT INTO public.ind_dre_fato
    (company_id, data, mes, regime, origem, psgc_codigo, valor, valor_abs,
     doc_tipo, item_ref, parceiro, centro_custo)
  SELECT fc.company_id,
         date_trunc('month', fc.competencia)::date,
         date_trunc('month', fc.competencia)::date, 'competencia', 'folha', '6.1',
         -round(sum(coalesce(fc.total_geral,0))::numeric,2), round(sum(coalesce(fc.total_geral,0))::numeric,2),
         'folha',
         'folha:'||to_char(date_trunc('month', fc.competencia)::date,'YYYY-MM')||':'||coalesce(fc.org_unidade_id::text,'geral'),
         'Folha de pessoal', coalesce(fc.org_unidade_id::text,'geral')
  FROM public.folha_competencia fc
  WHERE fc.company_id = p_company_id
    AND date_trunc('month', fc.competencia)::date >= v_mes_ini
    AND date_trunc('month', fc.competencia)::date <= v_mes_fim
  GROUP BY fc.company_id, date_trunc('month', fc.competencia)::date, fc.org_unidade_id
  HAVING round(sum(coalesce(fc.total_geral,0))::numeric,2) <> 0;
  GET DIAGNOSTICS v_n_folha = ROW_COUNT;

  SELECT count(*) INTO v_n_naoclass
  FROM public.ind_dre_fato
  WHERE company_id = p_company_id AND data >= v_mes_ini AND data <= v_mes_fim AND nao_classificado;

  RETURN jsonb_build_object(
    'status','ok', 'company_id', p_company_id, 'de', v_mes_ini, 'ate', v_mes_fim,
    'venda_item', v_n_venda, 'devolucao', v_n_devol, 'nf_entrada', v_n_nf,
    'folha', v_n_folha, 'nao_classificado', v_n_naoclass
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_refresh(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_refresh(uuid, date, date) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6) fn_ind_dre_para_psgc(company, ano, mes): agrega os fatos CLASSIFICADOS em
--    psgc_dre com source='atak' (magnitude por conta, igual ao resto do psgc_dre).
--    Idempotente: substitui só as linhas source='atak' do mês. Não toca outras fontes.
--    O "Não classificado" NÃO entra no psgc_dre (não distorce o DRE); é reportado à parte.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ind_dre_para_psgc(p_company_id uuid, p_ano integer, p_mes integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_ini date := make_date(p_ano, p_mes, 1);
  v_fim date := (make_date(p_ano, p_mes, 1) + interval '1 month - 1 day')::date;
  v_linhas int; v_class numeric; v_naoclass numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  -- recalcular o DRE é só da direção (dono da conta), admin ou serviço (sem usuário).
  IF auth.uid() IS NOT NULL
     AND NOT public.is_admin()
     AND coalesce(public.fn_acesso_efetivo(auth.uid(), p_company_id) ->> 'papel_gestao', '') <> 'CLIENT_OWNER' THEN
    RAISE EXCEPTION 'dre_acesso_negado: recalcular o DRE gerencial é so da direcao (dono da conta) ou do servico';
  END IF;

  DELETE FROM public.psgc_dre
  WHERE company_id = p_company_id AND ano = p_ano AND mes = p_mes AND source = 'atak';

  -- psgc_dre é a camada PADRÃO consolidada: seu índice único (idx_dre_unique_v3) é por
  -- psgc_codigo e NÃO inclui psgc_custom_id. Logo, agregamos por CÓDIGO PADRÃO EFETIVO:
  -- conta custom entra no código-pai (pai_psgc_codigo, ex.: '4' CMV / '1' ROB). O detalhe
  -- por conta custom (Manutenção industrial, Higienização, …) fica em ind_dre_fato e aparece
  -- no DRE gerencial granular (fn_ind_dre_fato_drill), sem distorcer o DRE Consolidado.
  INSERT INTO public.psgc_dre
    (company_id, ano, mes, psgc_codigo, valor, qtd_lancamentos, source, regime, calculated_at)
  SELECT p_company_id, p_ano, p_mes,
         coalesce(f.psgc_codigo, cc.pai_psgc_codigo),
         round(sum(f.valor_abs), 2), count(*)::int, 'atak', 'competencia', now()
  FROM public.ind_dre_fato f
  LEFT JOIN public.psgc_contas_custom cc ON cc.id = f.psgc_custom_id
  WHERE f.company_id = p_company_id AND f.mes = v_ini
    AND f.regime = 'competencia' AND NOT f.nao_classificado
    AND (f.psgc_codigo IS NOT NULL OR f.psgc_custom_id IS NOT NULL)
  GROUP BY coalesce(f.psgc_codigo, cc.pai_psgc_codigo);
  GET DIAGNOSTICS v_linhas = ROW_COUNT;

  SELECT coalesce(sum(valor_abs),0) INTO v_class
  FROM public.ind_dre_fato
  WHERE company_id = p_company_id AND mes = v_ini AND regime='competencia' AND NOT nao_classificado;
  SELECT coalesce(sum(valor_abs),0) INTO v_naoclass
  FROM public.ind_dre_fato
  WHERE company_id = p_company_id AND mes = v_ini AND regime='competencia' AND nao_classificado;

  RETURN jsonb_build_object('status','ok','ano',p_ano,'mes',p_mes,'linhas_psgc',v_linhas,
                            'soma_classificada',v_class,'soma_nao_classificada',v_naoclass);
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_para_psgc(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_para_psgc(uuid, integer, integer) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 7) fn_ind_dre_fato_drill(company, ano, mes, conta, agrupar): "De onde vem este valor".
--    agrupar ∈ fornecedor|produto|documento|centro_custo. conta = psgc_codigo OU
--    'custom:'||codigo (conta custom) OU 'NAO_CLASSIFICADO'.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ind_dre_fato_drill(
  p_company_id uuid, p_ano integer, p_mes integer, p_conta text, p_agrupar text DEFAULT 'fornecedor')
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_ini date := make_date(p_ano, p_mes, 1);
  v_custom uuid := NULL;
  v_itens jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__dre_pode_ver(p_company_id) THEN
    RAISE EXCEPTION 'dre_acesso_negado: o detalhamento do DRE gerencial é so da direcao';
  END IF;
  IF p_conta LIKE 'custom:%' THEN
    SELECT id INTO v_custom FROM public.psgc_contas_custom
     WHERE company_id = p_company_id AND codigo = substr(p_conta,8);
  END IF;

  SELECT jsonb_agg(x ORDER BY (x->>'valor')::numeric DESC) INTO v_itens
  FROM (
    SELECT jsonb_build_object(
             'rotulo', coalesce(nullif(chave,''),'(sem informação)'),
             'valor', round(sum(valor_abs),2),
             'itens', count(*)) AS x
    FROM (
      SELECT CASE p_agrupar
               WHEN 'produto'      THEN coalesce(produto_cod||' · '||produto, produto)
               WHEN 'documento'    THEN coalesce(doc_tipo,'')||' '||coalesce(doc_numero,'')
               WHEN 'centro_custo' THEN coalesce(centro_custo, divisao)
               ELSE coalesce(parceiro_cod||' · '||parceiro, parceiro)
             END AS chave,
             valor_abs
      FROM public.ind_dre_fato f
      WHERE f.company_id = p_company_id AND f.mes = v_ini AND f.regime = 'competencia'
        AND ( (p_conta = 'NAO_CLASSIFICADO' AND f.nao_classificado)
           OR (v_custom IS NOT NULL AND f.psgc_custom_id = v_custom)
           OR (v_custom IS NULL AND p_conta NOT LIKE 'custom:%' AND p_conta <> 'NAO_CLASSIFICADO' AND f.psgc_codigo = p_conta) )
    ) g
    GROUP BY chave
  ) agg;

  RETURN jsonb_build_object('status','ok','conta',p_conta,'agrupar',p_agrupar,
                            'grupos', coalesce(v_itens,'[]'::jsonb));
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ind_dre_fato_drill(uuid, integer, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_dre_fato_drill(uuid, integer, integer, text, text) TO authenticated, service_role;
