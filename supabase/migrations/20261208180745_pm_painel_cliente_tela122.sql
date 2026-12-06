-- P&M · Tela 122 · Painel do cliente (white-label) · req 10bb6cf1 · FATIA 1
-- Eng. Chefe (rodada 37, 06/12): painel white-label por cliente com os dados que a P&M JÁ tem (trabalhos e
-- peças entregues no período); os canais de marketing que dependem de conector pago (site, redes, anúncios,
-- busca) mostram o estado honesto "conecte sua conta" no front — nada inventado (RD-38).
--
-- 100% ADITIVA e IDEMPOTENTE: cria 1 função nova de leitura; INSERT ... ON CONFLICT no menu, nas telas e na
-- ajuda. Nenhuma rota/tabela/RPC renomeada; nada de UPDATE/DELETE em dado de cliente.

-- ============================================================================
-- 1) RPC de leitura (SECURITY DEFINER): resumo por cliente (trabalhos, peças, última entrega) no período.
--    Faz a agregação no banco (o cliente pode ter milhares de jobs) com guarda de empresa (fn_agency_assert).
--    "Última entrega" = created_at da peça final mais recente do cliente no período.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_pm_painel_cliente_resumo(
  p_company_id uuid,
  p_cliente_id uuid,
  p_desde date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_jobs  integer;
  v_pecas integer;
  v_ultima timestamptz;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT count(*)
    INTO v_jobs
  FROM public.agency_jobs
  WHERE company_id = p_company_id
    AND cliente_id = p_cliente_id
    AND created_at::date >= p_desde;

  SELECT count(*), max(pf.created_at)
    INTO v_pecas, v_ultima
  FROM public.agency_job_peca_final pf
  WHERE pf.company_id = p_company_id
    AND pf.created_at::date >= p_desde
    AND pf.job_id IN (
      SELECT id FROM public.agency_jobs
      WHERE company_id = p_company_id AND cliente_id = p_cliente_id
    );

  RETURN jsonb_build_object(
    'ok', true,
    'jobs', COALESCE(v_jobs, 0),
    'pecas', COALESCE(v_pecas, 0),
    'ultima_entrega', v_ultima
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_painel_cliente_resumo(uuid, uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_painel_cliente_resumo(uuid, uuid, date) TO authenticated;

-- ============================================================================
-- 2) MENU (module_catalog) — RD-98: a tela aparece no menu do P&M, subgrupo Portal.
-- ============================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo, legacy, diferencial, rbac_isento, vertical_specific, descricao)
VALUES
  (
    'pm_painel_cliente',
    'Painel do cliente',
    '/dashboard/pm/painel-cliente',
    'pm',
    'pm_portal',
    'LayoutDashboard',
    NULL,
    431,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Painel white-label por cliente: mostra os trabalhos e as peças já entregues no período e os canais de marketing (site, redes, anúncios, busca) a conectar. Sem conector, o canal pede "conecte sua conta" em vez de inventar número.'
  )
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome,
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone,
  layer = EXCLUDED.layer,
  ordem = EXCLUDED.ordem,
  ativo = EXCLUDED.ativo,
  is_shared = EXCLUDED.is_shared,
  vertical_specific = EXCLUDED.vertical_specific,
  descricao = EXCLUDED.descricao;

-- ============================================================================
-- 3) system_screens (RD-98.3) — a tela fica auditável/selável (Eng. Chefe dá nota e sela).
-- ============================================================================
INSERT INTO system_screens (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento, descricao_funcional, rpcs_chamadas)
VALUES
  (
    'pm_painel_cliente',
    '/dashboard/pm/painel-cliente',
    'pm',
    'P&M · Painel do cliente',
    'pronto',
    true, false, 'media',
    'Painel white-label por cliente (tela 122, req 10bb6cf1): escolhe o cliente e o período; mostra trabalhos no período, peças entregues e a data da última entrega (fn_pm_painel_cliente_resumo, agregação por empresa e cliente). Os canais de marketing (site, redes, anúncios, busca) ficam em estado honesto "conecte sua conta" até existir conector. Leitura pura.',
    ARRAY['fn_pm_painel_cliente_resumo']::text[]
  )
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota,
  area = EXCLUDED.area,
  titulo = EXCLUDED.titulo,
  estado_real = EXCLUDED.estado_real,
  auditavel_robo = EXCLUDED.auditavel_robo,
  descricao_funcional = EXCLUDED.descricao_funcional,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas;

-- ============================================================================
-- 4) AJUDA DE CAMPO (RD-95) — "?" de cada filtro e indicador da tela.
-- ============================================================================
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.painel_cliente.tela', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Painel do cliente',
   'Escolha um cliente e o período para ver um painel white-label só com os dados dele.',
   'Reúne num lugar o que a agência entregou ao cliente e o que falta conectar dos canais de marketing.',
   'Cliente Marca X — últimos 90 dias.',
   'O painel mostra só clientes e trabalhos da sua própria agência.',
   'pm', 1, 'publicado'),
  ('pm.painel_cliente.cliente', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Cliente',
   'O cliente da agência cujo painel você quer ver.',
   'Filtra os trabalhos e as peças pelo cliente escolhido; é a base de todo o painel.',
   'Marca X.',
   'A lista traz só os clientes da sua própria agência (não aparecem clientes de outras empresas).',
   'pm', 2, 'publicado'),
  ('pm.painel_cliente.periodo', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Período',
   'A janela de tempo dos números: 30 dias, 90 dias ou 12 meses.',
   'Conta os trabalhos e as peças criados dentro do período; muda os três indicadores de cima.',
   'Últimos 90 dias.',
   'Se o cliente é novo, períodos curtos podem aparecer zerados — amplie o período.',
   'pm', 3, 'publicado'),
  ('pm.painel_cliente.kpi_jobs', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Trabalhos no período',
   'Não preenche: é calculado.',
   'Quantos trabalhos (jobs) do cliente foram criados no período escolhido.',
   '12 trabalhos nos últimos 90 dias.',
   'Conta pela data de criação do trabalho; um trabalho antigo ainda em aberto não entra se foi criado antes do período.',
   'pm', 4, 'publicado'),
  ('pm.painel_cliente.kpi_pecas', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Peças entregues',
   'Não preenche: é calculado.',
   'Quantas peças finais dos trabalhos do cliente foram registradas no período.',
   '28 peças entregues.',
   'Só conta peça final já registrada; rascunho e versão não aprovada não entram.',
   'pm', 5, 'publicado'),
  ('pm.painel_cliente.kpi_ultima', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Última entrega',
   'Não preenche: é calculado.',
   'A data da peça final mais recente registrada para o cliente no período.',
   '04/12/2026.',
   'Aparece "—" quando ainda não há peça final registrada no período.',
   'pm', 6, 'publicado'),
  ('pm.painel_cliente.canais', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Canais de marketing',
   'Não preenche: cada canal se conecta na tela de Integrações.',
   'Site, redes, anúncios e busca entram no painel quando a conta do cliente estiver conectada; enquanto não houver conta, o canal pede "conecte sua conta" em vez de mostrar número inventado.',
   'Conectar a conta de anúncios para ver investimento e retorno.',
   'Sem conta conectada o canal não mostra dado — isso é esperado, não é erro.',
   'pm', 7, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  status = EXCLUDED.status;
