-- Comercial · app do vendedor sem tela em branco (P0 CEO 02/12) — PR 2 (banco).
-- Depende do escopo da PR 1 (fn_bi_comercial_scope ja aplicado em totais/produtos). Aditivo.
--
-- 1) fn_com_equipe: usa o vendedor_nome mais recente da MV quando o cadastro ATAK nao tem nome (sai "CARINE",
--    nao "Vendedor 80012"). So muda a coluna nome (cargo/superior/ordem inalterados; o escopo usa codigo/cargo).
-- 2) fn_bi_comercial_referencia_empresa: agregados da EMPRESA (preco medio/kg por linha, desconto medio, prazo
--    medio) — sem nenhum valor por vendedor ou cliente. Serve o "indice vs a media da empresa" no modo vendedor.
-- 3) fn_bi_comercial_ranking_pontuacao: modo VENDEDOR passa a devolver a posicao dele e a pontuacao dele; os
--    outros aparecem sem nome e sem valor ("Vendedor A, B..."), so posicao + faixa. Lider inalterado.
-- 4) Administracao > Vendedores: lista codigos com venda nos ultimos 90 dias e SEM usuario vinculado (nome vindo
--    das vendas); previa ("vai ver: N notas, N clientes, R$ X"); vincular aceita codigo com venda (nao so da equipe).

-- =====================================================================================================
-- 1) fn_com_equipe — nome da MV como fallback
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_com_equipe(p_company_id uuid)
 RETURNS TABLE(codigo text, nome text, cargo text, superior text, ordem text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
  WITH mv_nome AS (
    SELECT vendedor AS cod,
           (array_agg(vendedor_nome ORDER BY dia DESC) FILTER (WHERE NULLIF(btrim(vendedor_nome), '') IS NOT NULL))[1] AS nome
    FROM public.bi_comercial_venda_item_mv
    WHERE company_id = p_company_id AND NULLIF(btrim(vendedor_nome), '') IS NOT NULL
    GROUP BY vendedor
  )
  SELECT DISTINCT ON (trim(f.raw->>'Cod_cadastro'))
    trim(f.raw->>'Cod_cadastro'),
    CASE WHEN translate(trim(f.raw->>'Apelido'), '0123456789', '') = ''
         THEN COALESCE(mv.nome, trim(f.raw->>'Cargo') || ' ' || trim(f.raw->>'Cod_cadastro'))
         ELSE initcap(trim(f.raw->>'Apelido')) END,
    trim(f.raw->>'Cargo'),
    CASE WHEN trim(f.raw->>'Subordinado_a') = trim(f.raw->>'Cod_cadastro') THEN NULL ELSE trim(f.raw->>'Subordinado_a') END,
    trim(f.raw->>'Nivel')
  FROM public.ind_atak_fato f
  LEFT JOIN mv_nome mv ON mv.cod = trim(f.raw->>'Cod_cadastro')
  WHERE f.company_id = p_company_id AND f.dominio = 'comercial_hierarquia'
  ORDER BY trim(f.raw->>'Cod_cadastro'), f.imported_at DESC
$fn$;

-- Bloco interno (hierarquia/nome): chamada pelas demais funcoes SECURITY DEFINER como dono; nao e RPC de tela.
REVOKE ALL ON FUNCTION public.fn_com_equipe(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_com_equipe(uuid) TO service_role;

-- =====================================================================================================
-- 2) fn_bi_comercial_referencia_empresa — agregados da empresa (sem identidade), para o "indice vs media".
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_bi_comercial_referencia_empresa(p_company_id uuid, p_de date, p_ate date)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_modo text;
BEGIN
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  v_modo := public.fn_bi_comercial_scope(p_company_id)->>'modo';
  IF COALESCE(v_modo, 'sem_acesso') = 'sem_acesso' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_comercial');
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'ok', true, 'modo', v_modo,
      'desconto_medio_pct', round(100 * (sum(valor_tabela) - sum(valor)) / nullif(sum(valor_tabela), 0), 2),
      'prazo_medio', round(avg(prazo_medio) FILTER (WHERE prazo_medio IS NOT NULL), 1),
      'preco_kg', round(sum(valor) FILTER (WHERE carne AND kg > 0) / nullif(sum(kg) FILTER (WHERE carne), 0), 2),
      'preco_kg_linha', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('linha', COALESCE(z.linha, '(sem linha)'), 'preco_kg', round(z.pk, 2)) ORDER BY z.linha)
        FROM (SELECT linha, sum(valor) FILTER (WHERE carne AND kg > 0) / nullif(sum(kg) FILTER (WHERE carne), 0) AS pk
              FROM public.bi_comercial_venda_item_mv
              WHERE company_id = p_company_id AND dia BETWEEN p_de AND p_ate
              GROUP BY linha HAVING COALESCE(sum(kg) FILTER (WHERE carne), 0) > 0) z), '[]'::jsonb))
      FROM public.bi_comercial_venda_item_mv
      WHERE company_id = p_company_id AND dia BETWEEN p_de AND p_ate);
END $fn$;

REVOKE ALL ON FUNCTION public.fn_bi_comercial_referencia_empresa(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_comercial_referencia_empresa(uuid, date, date) TO authenticated, service_role;

-- =====================================================================================================
-- 3) fn_bi_comercial_ranking_pontuacao — calculo INALTERADO; so (a) a guarda passa a aceitar 'vendedor' e
--    (b) no modo vendedor o resultado e anonimizado (minha posicao + "Vendedor A,B.." sem nome/valor).
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_bi_comercial_ranking_pontuacao(p_company_id uuid, p_dt_ini date, p_dt_fim date, p_dt_ini_ant date, p_dt_fim_ant date, p_peso_crescimento numeric DEFAULT 0.5, p_peso_margem numeric DEFAULT 0.5)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_scope jsonb; v_out jsonb; v_pc numeric; v_pm numeric; v_tipos_dev text[]; v_tf text[];
  v_modo text; v_cod text;
BEGIN
  v_scope := public.fn_bi_comercial_scope(p_company_id);
  v_modo  := v_scope->>'modo';
  v_cod   := v_scope->>'cod';
  IF COALESCE(v_modo, 'sem_acesso') NOT IN ('lider', 'vendedor') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_comercial');
  END IF;

  v_pc := COALESCE(NULLIF(p_peso_crescimento, 0), 0.5);
  v_pm := COALESCE(NULLIF(p_peso_margem, 0), 0.5);
  IF (v_pc + v_pm) <= 0 THEN v_pc := 0.5; v_pm := 0.5; END IF;
  SELECT v_pc / (v_pc + v_pm), v_pm / (v_pc + v_pm) INTO v_pc, v_pm;

  BEGIN
    SELECT array_agg(cod_tipo_mv) INTO v_tipos_dev FROM public.fn_comercial_tipos_efetivos(p_company_id, 'devolucao_abate');
  EXCEPTION WHEN undefined_function OR undefined_table THEN v_tipos_dev := ARRAY['T582', 'T583'];
  END;
  IF v_tipos_dev IS NULL OR cardinality(v_tipos_dev) = 0 THEN v_tipos_dev := ARRAY['T582', 'T583']; END IF;

  BEGIN
    SELECT array_agg(cod_tipo_mv) INTO v_tf FROM public.fn_comercial_tipos_efetivos(p_company_id, 'venda_faturamento');
  EXCEPTION WHEN undefined_function OR undefined_table THEN v_tf := NULL;
  END;

  WITH
  vi_atual AS (
    SELECT m.vendedor, m.cliente_cod, m.cidade, m.produto_cod, m.kg, m.valor, m.valor_tabela
    FROM public.bi_comercial_venda_item_mv m
    LEFT JOIN public.ind_atak_fato ft ON ft.company_id = m.company_id AND ft.dominio = 'comercial_venda_item' AND ft.chave_fato = m.fato_id
    WHERE m.company_id = p_company_id AND m.dia BETWEEN p_dt_ini AND p_dt_fim AND m.carne
      AND (v_tf IS NULL OR trim(ft.raw->>'COD_TIPO_MV') = ANY (v_tf))
  ),
  vi_ant AS (
    SELECT m.vendedor, m.cliente_cod, m.cidade, m.kg, m.valor
    FROM public.bi_comercial_venda_item_mv m
    LEFT JOIN public.ind_atak_fato ft ON ft.company_id = m.company_id AND ft.dominio = 'comercial_venda_item' AND ft.chave_fato = m.fato_id
    WHERE m.company_id = p_company_id AND m.dia BETWEEN p_dt_ini_ant AND p_dt_fim_ant AND m.carne
      AND (v_tf IS NULL OR trim(ft.raw->>'COD_TIPO_MV') = ANY (v_tf))
  ),
  preco_prod AS (SELECT produto_cod, sum(valor) / NULLIF(sum(kg), 0) p FROM vi_atual WHERE kg > 0 GROUP BY produto_cod),
  atual AS (
    SELECT v.vendedor cod, sum(v.valor) fat, sum(v.kg) vol, count(DISTINCT v.cliente_cod) cli,
           count(DISTINCT upper(translate(split_part(v.cidade, '/', 1), 'ÁÀÂÃÉÈÊÍÌÓÒÔÕÚÙÇáàâãéèêíìóòôõúùç', 'AAAAEEEIIOOOUUCaaaaeeeiiooouuc'))) cid,
           sum(v.valor_tabela) vtab, sum(COALESCE(v.kg, 0) * COALESCE(pp.p, 0)) exp_val
    FROM vi_atual v LEFT JOIN preco_prod pp ON pp.produto_cod = v.produto_cod
    WHERE v.vendedor <> 's/v'
      AND NOT EXISTS (SELECT 1 FROM public.com_ranking_participante rp WHERE rp.company_id = p_company_id AND rp.cod_vendedor = v.vendedor AND rp.incluido = false)
    GROUP BY v.vendedor
  ),
  ant AS (SELECT vendedor cod, sum(valor) fat_ant, sum(kg) vol_ant FROM vi_ant WHERE vendedor <> 's/v' GROUP BY vendedor),
  novos AS (
    SELECT a.vendedor cod,
      count(DISTINCT a.cliente_cod) FILTER (WHERE NOT EXISTS (SELECT 1 FROM vi_ant b WHERE b.vendedor = a.vendedor AND b.cliente_cod = a.cliente_cod)) cli_novos,
      count(DISTINCT upper(translate(split_part(a.cidade, '/', 1), 'ÁÀÂÃÉÈÊÍÌÓÒÔÕÚÙÇáàâãéèêíìóòôõúùç', 'AAAAEEEIIOOOUUCaaaaeeeiiooouuc'))) FILTER (WHERE NOT EXISTS (
        SELECT 1 FROM vi_ant b WHERE b.vendedor = a.vendedor
          AND upper(translate(split_part(b.cidade, '/', 1), 'ÁÀÂÃÉÈÊÍÌÓÒÔÕÚÙÇáàâãéèêíìóòôõúùç', 'AAAAEEEIIOOOUUCaaaaeeeiiooouuc'))
            = upper(translate(split_part(a.cidade, '/', 1), 'ÁÀÂÃÉÈÊÍÌÓÒÔÕÚÙÇáàâãéèêíìóòôõúùç', 'AAAAEEEIIOOOUUCaaaaeeeiiooouuc')))) cid_novos
    FROM vi_atual a WHERE a.vendedor <> 's/v' GROUP BY a.vendedor
  ),
  dev AS (
    SELECT COALESCE(NULLIF(trim(f.raw->>'COD_VEND_COMP'), ''), 's/v') cod, sum((f.raw->>'VALOR_LIQUIDO_ITEM')::numeric) dev_valor
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id AND f.dominio = 'comercial_devolucao' AND trim(f.raw->>'STATUS') <> 'C'
      AND left(f.raw->>'DATA_MOVTO', 10) BETWEEN to_char(p_dt_ini, 'YYYY-MM-DD') AND to_char(p_dt_fim, 'YYYY-MM-DD')
      AND (v_tipos_dev IS NULL OR f.raw->>'COD_TIPO_MV' = ANY (v_tipos_dev))
    GROUP BY 1
  ),
  ven_nome AS (
    SELECT COALESCE(NULLIF(trim(f.raw->>'COD_VEND_COMP'), ''), 's/v') cod, max(NULLIF(trim(f.raw->>'NOME_COMP'), '')) nome
    FROM public.ind_atak_fato f
    WHERE f.company_id = p_company_id AND f.dominio = 'comercial_venda_item'
      AND left(f.raw->>'DATA_MOVTO', 10) BETWEEN to_char(p_dt_ini, 'YYYY-MM-DD') AND to_char(p_dt_fim, 'YYYY-MM-DD')
    GROUP BY 1
  ),
  base AS (
    SELECT a.cod, COALESCE(vn.nome, a.cod) nome, a.fat, a.vol, a.cli, a.cid,
      COALESCE(n.cli_novos, 0) cli_novos, COALESCE(n.cid_novos, 0) cid_novos,
      CASE WHEN a.vol > 0 THEN a.fat / a.vol END preco_kg,
      CASE WHEN a.exp_val > 0 THEN a.fat / a.exp_val * 100 END indice_preco,
      CASE WHEN a.vtab > 0 THEN (a.vtab - a.fat) / a.vtab * 100 END desconto_pct,
      CASE WHEN COALESCE(b.fat_ant, 0) > 0 THEN (a.fat - b.fat_ant) / b.fat_ant * 100 END cresc_fat,
      CASE WHEN COALESCE(b.vol_ant, 0) > 0 THEN (a.vol - b.vol_ant) / b.vol_ant * 100 END cresc_vol,
      CASE WHEN a.fat > 0 THEN COALESCE(d.dev_valor, 0) / a.fat * 100 ELSE 0 END dev_pct
    FROM atual a
    LEFT JOIN ant b ON b.cod = a.cod LEFT JOIN novos n ON n.cod = a.cod
    LEFT JOIN dev d ON d.cod = a.cod LEFT JOIN ven_nome vn ON vn.cod = a.cod
  ),
  capped AS (SELECT base.*, least(100, greatest(0, cresc_fat)) cfc, least(100, greatest(0, cresc_vol)) cvc FROM base),
  piso AS (SELECT COALESCE(max(vol), 0) * 0.05 pk FROM capped),
  flagged AS (SELECT capped.*, (vol < (SELECT pk FROM piso)) abaixo_min FROM capped),
  mm AS (
    SELECT min(fat) fat_mn, max(fat) fat_mx, min(vol) vol_mn, max(vol) vol_mx, min(cli) cli_mn, max(cli) cli_mx,
           min(cli_novos) cn_mn, max(cli_novos) cn_mx, min(cid) cid_mn, max(cid) cid_mx, min(cid_novos) dn_mn, max(cid_novos) dn_mx,
           min(indice_preco) ip_mn, max(indice_preco) ip_mx, min(desconto_pct) ds_mn, max(desconto_pct) ds_mx,
           min(dev_pct) dv_mn, max(dev_pct) dv_mx, min(cfc) cf_mn, max(cfc) cf_mx, min(cvc) cv_mn, max(cvc) cv_mx
    FROM flagged WHERE NOT abaixo_min
  ),
  calc AS (
    SELECT g.*,
      public.fn_norm_0_100(g.fat, m.fat_mn, m.fat_mx, true) s_fat,
      public.fn_norm_0_100(g.vol, m.vol_mn, m.vol_mx, true) s_vol,
      public.fn_norm_0_100(g.cli, m.cli_mn, m.cli_mx, true) s_cli_a,
      public.fn_norm_0_100(g.cli_novos, m.cn_mn, m.cn_mx, true) s_cli_n,
      public.fn_norm_0_100(g.cid, m.cid_mn, m.cid_mx, true) s_cid_a,
      public.fn_norm_0_100(g.cid_novos, m.dn_mn, m.dn_mx, true) s_cid_n,
      public.fn_norm_0_100(g.indice_preco, m.ip_mn, m.ip_mx, true) s_preco,
      public.fn_norm_0_100(g.desconto_pct, m.ds_mn, m.ds_mx, false) s_desc,
      public.fn_norm_0_100(g.dev_pct, m.dv_mn, m.dv_mx, false) s_dev,
      public.fn_norm_0_100(g.cfc, m.cf_mn, m.cf_mx, true) s_cf,
      public.fn_norm_0_100(g.cvc, m.cv_mn, m.cv_mx, true) s_cv
    FROM flagged g CROSS JOIN mm m
  ),
  notas AS (SELECT c.*, round((c.s_cli_a + c.s_cli_n) / 2.0, 1) s_cli, round((c.s_cid_a + c.s_cid_n) / 2.0, 1) s_cid FROM calc c),
  blocos AS (
    SELECT n.*,
      round(0.25 * n.s_fat + 0.25 * n.s_cf + 0.125 * n.s_vol + 0.125 * n.s_cv + 0.25 * ((n.s_cli + n.s_cid) / 2.0), 1) bloco_crescimento,
      round(0.40 * n.s_preco + 0.30 * n.s_desc + 0.30 * n.s_dev, 1) bloco_margem
    FROM notas n
  ),
  final AS (SELECT b.*, round(v_pc * b.bloco_crescimento + v_pm * b.bloco_margem, 1) nota_final FROM blocos b)
  SELECT jsonb_build_object(
    'ok', true, 'escopo', v_modo, 'base', 'carne (sem despojo/subproduto)',
    'periodo', jsonb_build_object('de', p_dt_ini, 'ate', p_dt_fim, 'de_ant', p_dt_ini_ant, 'ate_ant', p_dt_fim_ant),
    'pesos', jsonb_build_object('crescimento', round(v_pc, 3), 'margem', round(v_pm, 3)),
    'piso_kg', (SELECT round(pk, 0) FROM piso),
    'vendedores', COALESCE(jsonb_agg(jsonb_build_object(
        'cod', cod, 'nome', nome, 'abaixo_minimo', abaixo_min,
        'indicadores', jsonb_build_object(
          'faturamento', round(fat, 2), 'volume_kg', round(vol, 0), 'clientes', cli, 'clientes_novos', cli_novos,
          'cidades', cid, 'cidades_novas', cid_novos, 'preco_kg', round(preco_kg, 2),
          'indice_preco', round(indice_preco, 1), 'desconto_pct', round(desconto_pct, 1),
          'acrescimo_pct', CASE WHEN desconto_pct < 0 THEN round(-desconto_pct, 1) ELSE NULL END,
          'devolucao_pct', round(dev_pct, 1), 'crescimento_fat_pct', round(cresc_fat, 1), 'crescimento_vol_pct', round(cresc_vol, 1)),
        'notas', jsonb_build_object('faturamento', s_fat, 'volume', s_vol, 'crescimento_fat', s_cf, 'crescimento_vol', s_cv,
          'clientes', s_cli, 'cidades', s_cid, 'preco', s_preco, 'desconto', s_desc, 'devolucao', s_dev),
        'bloco_crescimento', CASE WHEN abaixo_min THEN NULL ELSE bloco_crescimento END,
        'bloco_margem', CASE WHEN abaixo_min THEN NULL ELSE bloco_margem END,
        'nota_final', CASE WHEN abaixo_min THEN NULL ELSE nota_final END)
      ORDER BY abaixo_min, nota_final DESC NULLS LAST, fat DESC), '[]'::jsonb),
    'podio', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('pos', pos, 'cod', cod, 'nome', nome, 'nota_final', nota_final) ORDER BY pos)
      FROM (SELECT cod, nome, nota_final, row_number() OVER (ORDER BY nota_final DESC, fat DESC) pos
            FROM final WHERE NOT abaixo_min) p WHERE pos <= 3), '[]'::jsonb)
  ) INTO v_out FROM final;

  -- Modo VENDEDOR: anonimiza o resultado ja calculado (nao recomputa). O proprio vendedor ve a sua linha
  -- completa + a sua posicao; os demais viram "Vendedor A, B..." so com posicao e faixa (sem nome, sem valor).
  IF v_modo = 'vendedor' THEN
    WITH e AS (SELECT elem, ord FROM jsonb_array_elements(v_out->'vendedores') WITH ORDINALITY AS t(elem, ord))
    SELECT jsonb_build_object(
      'ok', true, 'escopo', 'vendedor', 'base', v_out->'base',
      'periodo', v_out->'periodo', 'pesos', v_out->'pesos',
      'minha_posicao', (SELECT jsonb_build_object(
          'lugar', e2.ord, 'de', (SELECT count(*) FROM e e3 WHERE NOT (e3.elem->>'abaixo_minimo')::boolean),
          'nota_final', e2.elem->'nota_final', 'abaixo_minimo', (e2.elem->>'abaixo_minimo')::boolean)
        FROM e e2 WHERE e2.elem->>'cod' = v_cod),
      -- Estado vazio honesto: se o vendedor nao esta no ranking (excluido pelo lider, ou sem venda de carne no periodo), diz o motivo.
      'fora_do_ranking', CASE WHEN NOT EXISTS (SELECT 1 FROM e ex WHERE ex.elem->>'cod' = v_cod)
          THEN COALESCE((SELECT motivo FROM public.com_ranking_participante WHERE company_id = p_company_id AND cod_vendedor = v_cod AND COALESCE(incluido, true) = false),
                        'Você ainda não tem vendas de carne no período para entrar no ranking.')
          ELSE NULL END,
      'vendedores', COALESCE(jsonb_agg(
        CASE WHEN elem->>'cod' = v_cod THEN elem || jsonb_build_object('pos', ord, 'eu', true)
             ELSE jsonb_build_object('pos', ord, 'eu', false,
                   'rotulo', 'Vendedor ' || CASE WHEN ord <= 26 THEN chr((64 + ord)::int) ELSE ord::text END,
                   'faixa', CASE WHEN (elem->>'abaixo_minimo')::boolean THEN 'Abaixo do minimo'
                                 WHEN elem->>'nota_final' IS NULL THEN 'Base'
                                 WHEN (elem->>'nota_final')::numeric >= 80 THEN 'Topo'
                                 WHEN (elem->>'nota_final')::numeric >= 60 THEN 'Alto'
                                 WHEN (elem->>'nota_final')::numeric >= 40 THEN 'Medio' ELSE 'Base' END)
        END ORDER BY ord), '[]'::jsonb)
    ) INTO v_out FROM e;
  END IF;

  RETURN v_out;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_bi_comercial_ranking_pontuacao(uuid, date, date, date, date, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_bi_comercial_ranking_pontuacao(uuid, date, date, date, date, numeric, numeric) TO authenticated, service_role;

-- =====================================================================================================
-- 4) Administracao > Vendedores: previa, lista de codigos sem usuario, e vincular aceitando codigo com venda.
-- =====================================================================================================
CREATE OR REPLACE FUNCTION public.fn_com_vendedor_acesso_previa(p_company_id uuid, p_codigo text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_cods text[]; v_de date := current_date - 30; v_ate date := current_date;
BEGIN
  IF NOT public.fn_com_vendedor_acesso_pode(p_company_id) THEN
    RAISE EXCEPTION 'So quem administra a empresa' USING ERRCODE = '42501';
  END IF;
  WITH RECURSIVE eq AS (SELECT codigo, superior FROM public.fn_com_equipe(p_company_id)),
  team AS (SELECT p_codigo AS codigo UNION SELECT e.codigo FROM eq e JOIN team t ON e.superior = t.codigo)
  SELECT array_agg(DISTINCT codigo) INTO v_cods FROM team;
  IF v_cods IS NULL OR array_length(v_cods, 1) IS NULL THEN v_cods := ARRAY[p_codigo]; END IF;
  RETURN (SELECT jsonb_build_object(
      'ok', true, 'codigo', p_codigo, 'de', v_de, 'ate', v_ate, 'cods', to_jsonb(v_cods),
      'notas', count(DISTINCT m.nota), 'clientes', count(DISTINCT m.cliente_cod), 'faturamento', round(COALESCE(sum(m.valor), 0), 2))
    FROM public.bi_comercial_venda_item_mv m
    WHERE m.company_id = p_company_id AND m.dia BETWEEN v_de AND v_ate AND m.vendedor = ANY(v_cods));
END $fn$;

REVOKE ALL ON FUNCTION public.fn_com_vendedor_acesso_previa(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_com_vendedor_acesso_previa(uuid, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_com_vendedor_acesso_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  IF NOT public.fn_com_vendedor_acesso_pode(p_company_id) THEN RAISE EXCEPTION 'So quem administra a empresa' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'equipe', (SELECT coalesce(jsonb_agg(jsonb_build_object('codigo', e.codigo, 'nome', e.nome, 'cargo', e.cargo, 'superior', e.superior,
                 'user_id', a.user_id, 'ativo', a.ativo, 'usuario', coalesce(u.full_name, u.email), 'email', u.email) ORDER BY e.ordem), '[]'::jsonb)
               FROM public.fn_com_equipe(p_company_id) e
               LEFT JOIN public.com_vendedor_acesso a ON a.company_id = p_company_id AND a.codigo = e.codigo AND a.ativo
               LEFT JOIN public.users u ON u.id = a.user_id),
    'usuarios', (SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'nome', coalesce(u.full_name, u.email), 'email', u.email, 'papel', uc.role)
                 ORDER BY coalesce(u.full_name, u.email)), '[]'::jsonb)
               FROM public.user_companies uc JOIN public.users u ON u.id = uc.user_id WHERE uc.company_id = p_company_id),
    -- Codigos com venda nos ultimos 90 dias e SEM usuario vinculado ativo (nome vindo das vendas).
    'sem_usuario_com_venda', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'codigo', s.cod, 'nome', COALESCE(s.nome, s.cod), 'notas', s.notas, 'clientes', s.clientes, 'faturamento', round(s.fat, 2)) ORDER BY s.fat DESC), '[]'::jsonb)
               FROM (
                 SELECT m.vendedor AS cod,
                        (array_agg(m.vendedor_nome ORDER BY m.dia DESC) FILTER (WHERE NULLIF(btrim(m.vendedor_nome), '') IS NOT NULL))[1] AS nome,
                        count(DISTINCT m.nota) AS notas, count(DISTINCT m.cliente_cod) AS clientes, sum(m.valor) AS fat
                 FROM public.bi_comercial_venda_item_mv m
                 WHERE m.company_id = p_company_id AND m.dia >= current_date - 90 AND m.vendedor <> 's/v'
                   AND NOT EXISTS (SELECT 1 FROM public.com_vendedor_acesso a WHERE a.company_id = p_company_id AND a.codigo = m.vendedor AND a.ativo)
                 GROUP BY m.vendedor
                 HAVING sum(m.valor) <> 0
               ) s));
END $fn$;

REVOKE ALL ON FUNCTION public.fn_com_vendedor_acesso_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_com_vendedor_acesso_listar(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_com_vendedor_acesso_salvar(p_company_id uuid, p_codigo text, p_user_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF NOT public.fn_com_vendedor_acesso_pode(p_company_id) THEN RAISE EXCEPTION 'So quem administra a empresa' USING ERRCODE = '42501'; END IF;
  -- aceita codigo da equipe (hierarquia) OU com venda nos ultimos 90 dias; recusa o que nao existe em nenhum.
  IF p_codigo IS NULL OR NOT (
       EXISTS (SELECT 1 FROM public.fn_com_equipe(p_company_id) e WHERE e.codigo = p_codigo)
       OR EXISTS (SELECT 1 FROM public.bi_comercial_venda_item_mv m WHERE m.company_id = p_company_id AND m.vendedor = p_codigo AND m.dia >= current_date - 90)
     ) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'codigo_inexistente');
  END IF;
  UPDATE public.com_vendedor_acesso SET ativo = false, atualizado_em = now(), atualizado_por = v_uid
   WHERE company_id = p_company_id AND codigo = p_codigo AND ativo AND user_id IS DISTINCT FROM p_user_id;
  IF p_user_id IS NULL THEN RETURN jsonb_build_object('ok', true, 'acao', 'desvinculado'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.company_id = p_company_id AND uc.user_id = p_user_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'usuario_fora_da_empresa');
  END IF;
  INSERT INTO public.com_vendedor_acesso (company_id, user_id, codigo, ativo, criado_por, atualizado_por)
  VALUES (p_company_id, p_user_id, p_codigo, true, v_uid, v_uid)
  ON CONFLICT (company_id, user_id) DO UPDATE SET codigo = EXCLUDED.codigo, ativo = true, atualizado_em = now(), atualizado_por = v_uid;
  RETURN jsonb_build_object('ok', true, 'acao', 'vinculado');
END $fn$;

REVOKE ALL ON FUNCTION public.fn_com_vendedor_acesso_salvar(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_com_vendedor_acesso_salvar(uuid, text, uuid) TO authenticated, service_role;

-- =====================================================================================================
-- 5) Ajuda RD-95 — chaves novas da tela do app do vendedor e de Administracao > Vendedores.
-- =====================================================================================================
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('comercial.app.ranking.minha_posicao', '/dashboard/comercial/meu-painel', 'Ranking', 'Sua posição',
  'Nada a preencher — mostra em que lugar você está no ranking da equipe e a sua pontuação.',
  'Você se compara com a equipe sem ver os números dos colegas: os outros aparecem como "Vendedor A, B…", só a posição e a faixa.',
  'Você está em 4º de 9 · nota 72,5 (faixa Alto).', 'Nenhum — é só leitura.', 'comercial', 10, 'publicado'),
 ('comercial.app.referencia_empresa', '/dashboard/comercial/meu-painel', 'Visão geral', 'Média da empresa (referência)',
  'Nada a preencher — é a média da empresa (preço por kg por linha, desconto e prazo médios), sem expor nenhum colega.',
  'Serve de régua: o "índice vs a média da empresa (100 = média)" compara o seu número com essa média, não com você mesmo.',
  'Preço médio da empresa: R$ 18,40/kg · desconto médio 3,2%.', 'Nenhum — é só leitura.', 'comercial', 20, 'publicado'),
 ('admin.vendedores.sem_usuario', '/dashboard/admin/vendedores', 'Vendedores', 'Vendedores sem usuário',
  'Lista de códigos com venda nos últimos 90 dias que ainda não têm um usuário do app vinculado. Clique em Convidar/vincular.',
  'Mostra quem já vende mas ainda não enxerga o app, para você ligar o código a um usuário da empresa.',
  '80002 VALCIR · 80006 VOLMAR…', 'Vincular um código sem venda e fora da equipe — o sistema recusa.', 'comercial', 30, 'publicado'),
 ('admin.vendedores.previa', '/dashboard/admin/vendedores', 'Vendedores', 'Prévia do que o vendedor vai ver',
  'Nada a preencher — ao escolher o código, mostra o que aquele usuário passará a ver (notas, clientes e faturamento dos últimos 30 dias).',
  'Confirma, antes de vincular, que o código traz os dados certos (o vendedor vê só o dele).',
  'Vai ver: 23 notas, 20 clientes, R$ 93 mil nos últimos 30 dias.', 'Nenhum — é só leitura.', 'comercial', 40, 'publicado')
ON CONFLICT (chave) DO NOTHING;
