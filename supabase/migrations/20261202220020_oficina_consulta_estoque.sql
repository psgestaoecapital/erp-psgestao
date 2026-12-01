-- Oficina · "Consulta de estoque" (pedido Jordana): o operador consulta itens/custo/venda sem sair da oficina.
-- SOMENTE LEITURA sobre v_erp_produtos_estoque. Não cria tabela, não toca o fiscal; movimentação/inventário/ajuste
-- seguem só na GE. Inclui REGRA DE ACESSO (quem vê custo) — atenção na revisão. ADITIVO/idempotente.
-- Desempenho provado na 163 (12.125 itens): busca por termo 562 ms, lista+total 53 ms (índices existentes
-- idx_produtos_company/idx_produtos_nome; fn_texto_busca_norm é inlinável) — nenhum índice novo necessário.

-- ╔═══ quem pode ver custo/margem (regra no servidor) ═══╗
-- Veem: financeiro, acesso_total, owner, admin, adm, socio (user_companies.role) + OFICINA_DONO + admin PS.
-- "Faturamento" não existe como papel: até a sócia confirmar, fica coberto por 'financeiro'. Demais papéis
-- (OFICINA_MECANICO, operador, comercial, viewer, ...) NÃO veem custo.
CREATE OR REPLACE FUNCTION public.fn_oficina_pode_ver_custo(p_company_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_company_id IS NULL THEN RETURN false; END IF;
  IF public.is_admin() THEN RETURN true; END IF;
  -- precisa ter acesso à empresa
  IF NOT (p_company_id IN (SELECT get_user_company_ids())) THEN RETURN false; END IF;
  IF public.fn_oficina_papel(p_company_id) = 'OFICINA_DONO' THEN RETURN true; END IF;
  RETURN EXISTS (
    SELECT 1 FROM user_companies uc
     WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id
       AND lower(btrim(coalesce(uc.role,''))) IN ('financeiro','acesso_total','owner','admin','adm','socio'));
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_pode_ver_custo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_pode_ver_custo(uuid) TO authenticated, service_role;

-- ╔═══ consulta de estoque (página + total; custo só p/ quem pode) ═══╗
CREATE OR REPLACE FUNCTION public.fn_oficina_estoque_consultar(
  p_company_id uuid, p_termo text DEFAULT NULL, p_situacao text DEFAULT NULL,
  p_categoria text DEFAULT NULL, p_limite int DEFAULT 50, p_deslocamento int DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_custo boolean; v_norm text; v_sit text; v_cat text;
  v_lim int := LEAST(GREATEST(COALESCE(p_limite, 50), 1), 200);
  v_off int := GREATEST(COALESCE(p_deslocamento, 0), 0);
  v_total int; v_itens jsonb; v_cats jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);          -- levanta exceção sem acesso
  v_custo := public.fn_oficina_pode_ver_custo(p_company_id);
  v_norm  := public.fn_texto_busca_norm(btrim(coalesce(p_termo, '')));
  v_sit   := NULLIF(btrim(coalesce(p_situacao, '')), '');
  v_cat   := NULLIF(btrim(coalesce(p_categoria, '')), '');

  -- conjunto filtrado (reaproveita a MESMA regra de busca da OS: sem acento, nome/código/código de barras/descrição;
  -- exclui serviço e inativo; termo vazio = todos). Sem TEMP TABLE (função STABLE): filtro repetido nas 2 leituras.
  SELECT count(*) INTO v_total
  FROM v_erp_produtos_estoque v
   WHERE v.company_id = p_company_id
     AND coalesce(v.ativo, true) = true AND coalesce(v.tipo, '') <> 'servico'
     AND (v_norm = ''
          OR public.fn_texto_busca_norm(v.nome) LIKE '%'||v_norm||'%'
          OR public.fn_texto_busca_norm(v.codigo) LIKE '%'||v_norm||'%'
          OR public.fn_texto_busca_norm(v.codigo_barras) LIKE '%'||v_norm||'%'
          OR public.fn_texto_busca_norm(v.descricao) LIKE '%'||v_norm||'%')
     AND (v_cat IS NULL OR v.categoria = v_cat)
     AND (v_sit IS NULL OR v_sit = 'todos'
          OR (v_sit = 'zerado'        AND coalesce(v.estoque_atual,0) <= 0)
          OR (v_sit = 'com_saldo'     AND coalesce(v.estoque_atual,0) > 0)
          OR (v_sit = 'abaixo_minimo' AND v.estoque_minimo IS NOT NULL AND coalesce(v.estoque_atual,0) < v.estoque_minimo));

  SELECT coalesce(jsonb_agg(x ORDER BY nome_ord), '[]'::jsonb) INTO v_itens FROM (
    SELECT jsonb_build_object(
      'codigo', e.codigo, 'nome', e.nome, 'marca', e.marca, 'unidade', e.unidade,
      'categoria', e.categoria, 'localizacao', e.localizacao,
      'estoque_atual', e.estoque_atual, 'estoque_minimo', e.estoque_minimo, 'status_estoque', e.status_estoque,
      'preco_venda', e.preco_venda,
      -- custo/margem SÓ para quem pode ver (proteção REAL aqui, não só na tela)
      'preco_custo', CASE WHEN v_custo THEN e.preco_custo ELSE NULL END,
      'preco_custo_medio', CASE WHEN v_custo THEN e.preco_custo_medio ELSE NULL END,
      'margem_pct', CASE
        WHEN v_custo AND e.preco_venda IS NOT NULL AND e.preco_venda > 0
             AND coalesce(e.preco_custo_medio, e.preco_custo) IS NOT NULL
        THEN round((e.preco_venda - coalesce(e.preco_custo_medio, e.preco_custo)) / e.preco_venda * 100, 1)
        ELSE NULL END
    ) AS x, e.nome AS nome_ord
    FROM v_erp_produtos_estoque e
     WHERE e.company_id = p_company_id
       AND coalesce(e.ativo, true) = true AND coalesce(e.tipo, '') <> 'servico'
       AND (v_norm = ''
            OR public.fn_texto_busca_norm(e.nome) LIKE '%'||v_norm||'%'
            OR public.fn_texto_busca_norm(e.codigo) LIKE '%'||v_norm||'%'
            OR public.fn_texto_busca_norm(e.codigo_barras) LIKE '%'||v_norm||'%'
            OR public.fn_texto_busca_norm(e.descricao) LIKE '%'||v_norm||'%')
       AND (v_cat IS NULL OR e.categoria = v_cat)
       AND (v_sit IS NULL OR v_sit = 'todos'
            OR (v_sit = 'zerado'        AND coalesce(e.estoque_atual,0) <= 0)
            OR (v_sit = 'com_saldo'     AND coalesce(e.estoque_atual,0) > 0)
            OR (v_sit = 'abaixo_minimo' AND e.estoque_minimo IS NOT NULL AND coalesce(e.estoque_atual,0) < e.estoque_minimo))
    ORDER BY e.nome LIMIT v_lim OFFSET v_off
  ) q;

  -- categorias disponíveis (para o filtro), do conjunto SEM o filtro de categoria — leve, uma passada
  SELECT coalesce(jsonb_agg(DISTINCT c ORDER BY c), '[]'::jsonb) INTO v_cats
  FROM v_erp_produtos_estoque v, LATERAL (SELECT NULLIF(btrim(v.categoria),'') AS c) z
   WHERE v.company_id = p_company_id AND coalesce(v.ativo,true)=true AND coalesce(v.tipo,'')<>'servico' AND z.c IS NOT NULL;

  RETURN jsonb_build_object(
    'ok', true, 'pode_ver_custo', v_custo,
    'total', v_total, 'limite', v_lim, 'deslocamento', v_off,
    'itens', v_itens, 'categorias', v_cats);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_estoque_consultar(uuid, text, text, text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_estoque_consultar(uuid, text, text, text, int, int) TO authenticated, service_role;

-- ╔═══ tela no MENU (module_catalog · junto de "Serviços por mecânico") e em system_screens ═══╗
INSERT INTO public.module_catalog (id, nome, rota, ativo, grupo, layer, ordem, subgrupo, dependencies)
SELECT 'oficina_consulta_estoque', 'Consulta de estoque', '/dashboard/oficina/consulta-estoque', true, 'oficina', '3_specific', 24, 'oficina_operacao', ARRAY['oficina_os']::text[]
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='module_catalog')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens (area, rota, modulo, titulo, rpcs_chamadas, views_consumidas, estado_real, auditavel_robo, prioridade_monitoramento)
SELECT 'oficina', '/dashboard/oficina/consulta-estoque', 'oficina_consulta_estoque', 'Consulta de estoque',
       ARRAY['fn_oficina_estoque_consultar','fn_oficina_pode_ver_custo']::text[], ARRAY['v_erp_produtos_estoque']::text[], 'completo', true, 'media'
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='system_screens')
  AND NOT EXISTS (SELECT 1 FROM public.system_screens WHERE rota = '/dashboard/oficina/consulta-estoque');

-- ╔═══ AJUDA "?" RD-95 ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Consulta de estoque', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/oficina/consulta-estoque', 'oficina', 'publicado'
FROM (VALUES
 ('oficina.estoque.busca','Busca',
  'Procure por nome, código, código de barras ou um trecho da descrição — o acento não importa.',
  'Acha o item rápido, igual à busca de peça da OS.',
  'Digitar "rebite" acha "REBITE ALUMINIO".', 'Esperar serviço — a consulta só mostra produtos.', 10),
 ('oficina.estoque.situacao','Situação do estoque',
  'Filtra por: Todos, Zerado, Abaixo do mínimo ou Com saldo.',
  'Vê rápido o que falta repor (zerado/abaixo do mínimo).',
  'Filtrar "Abaixo do mínimo" para a lista de compras.', 'Confundir "zerado" com "abaixo do mínimo".', 11),
 ('oficina.estoque.categoria','Categoria',
  'Filtra pela categoria cadastrada do produto.',
  'Restringe a lista a um tipo de item.',
  'Categoria "Filtros".', 'Categoria vazia no cadastro não aparece no filtro.', 12),
 ('oficina.estoque.saldo','Saldo / mínimo / situação',
  'Saldo atual, estoque mínimo e a situação (ok/baixo/zerado) vindos da GE.',
  'Mostra o que tem e o que precisa repor, sem abrir a GE.',
  'Saldo 3 · mínimo 5 · abaixo do mínimo.', 'Achar que dá para ajustar o saldo aqui — é só consulta.', 13),
 ('oficina.estoque.venda','Venda',
  'Preço de venda do produto (cadastro da GE).',
  'Referência para o orçamento da OS.',
  'R$ 0,44.', 'Confundir venda com custo.', 14),
 ('oficina.estoque.custo','Custo e margem',
  'Custo do estoque (médio ou de compra) e a margem = (venda − custo) ÷ venda, em %. Só aparece para quem pode ver custo.',
  'Avalia a margem sem sair da oficina. Nulo → "—".',
  'Custo R$ 0,01 · venda R$ 0,44 · margem ~98%.', 'Custo não aparece para mecânico/operador — é interno.', 15),
 ('oficina.estoque.consulta','Consulta (sem edição)',
  'Esta tela é só consulta.',
  'Para movimentar, ajustar ou fazer inventário, use o módulo de Gestão (GE).',
  'Abrir no cadastro de Produtos para editar.', 'Procurar botão de ajuste/entrada aqui — não existe, é na GE.', 16)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
