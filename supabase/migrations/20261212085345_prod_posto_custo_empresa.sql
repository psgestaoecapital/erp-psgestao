-- Indústria · Custos do posto (tela 80) · req 9dd0e72e — total da empresa + filtro por período.
-- A tela /dashboard/produtividade/custos-posto hoje só mostra o custo de UM posto por vez (drill-down).
-- O blueprint pede a lista dos custos POR POSTO com o TOTAL DA EMPRESA e filtro por período. Esta
-- função agregada devolve, para um mês de referência, o custo mensal vigente de cada posto da planta
-- (a vigência que vale na data pedida), já somado pela mesma conta da tela, com o custo por hora.
-- O total da empresa é a soma no cliente (só dos postos com custo informado).
--
-- SÓ LEITURA. SECURITY DEFINER com search_path fixo; valida a empresa do usuário (get_user_company_ids
-- ou is_admin) antes de devolver qualquer número — nunca lista posto de outra empresa.

CREATE OR REPLACE FUNCTION public.fn_prod_posto_custo_empresa(
  p_company_id uuid,
  p_plant_id   uuid,
  p_data_ref   date
)
RETURNS TABLE(
  posto_id uuid,
  numero text,
  atividade text,
  setor_nome text,
  vigencia_inicio date,
  total_mes numeric,
  horas_operacao_mes numeric,
  custo_hora numeric
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- guarda de empresa: só a própria empresa do usuário (ou admin PS)
  IF p_company_id IS NULL OR NOT (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin()) THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT
      po.id AS posto_id,
      po.numero,
      po.atividade,
      s.nome AS setor_nome,
      c.vigencia_inicio,
      c.total_mes,
      c.horas_operacao_mes,
      CASE WHEN c.horas_operacao_mes IS NOT NULL AND c.horas_operacao_mes > 0
           THEN round(c.total_mes / c.horas_operacao_mes, 2) ELSE NULL END AS custo_hora
    FROM public.prod_posto po
    LEFT JOIN public.prod_setor s ON s.id = po.setor_id
    LEFT JOIN LATERAL (
      -- a vigência que vale na data de referência (início <= ref e fim em aberto ou >= ref)
      SELECT cc.vigencia_inicio, cc.horas_operacao_mes,
             ( COALESCE(cc.mao_obra_mes,0) * (1 + COALESCE(cc.encargos_pct,0) / 100)
             + COALESCE(cc.energia_mes, COALESCE(cc.energia_kwh_mes,0) * COALESCE(cc.energia_tarifa_kwh,0))
             + COALESCE(cc.agua_mes,0) + COALESCE(cc.vapor_mes,0) + COALESCE(cc.frio_mes,0)
             + COALESCE(cc.ar_comprimido_mes,0) + COALESCE(cc.gas_mes,0) + COALESCE(cc.manutencao_mes,0)
             + COALESCE(cc.depreciacao_mes,0) + COALESCE(cc.outros_mes,0)
             ) AS total_mes
      FROM public.prod_posto_custo cc
      WHERE cc.posto_id = po.id
        AND cc.deleted_at IS NULL
        AND cc.vigencia_inicio <= p_data_ref
        AND (cc.vigencia_fim IS NULL OR cc.vigencia_fim >= p_data_ref)
      ORDER BY cc.vigencia_inicio DESC, cc.created_at DESC
      LIMIT 1
    ) c ON true
    WHERE po.company_id = p_company_id
      AND po.plant_id = p_plant_id
      AND po.ativo = true
    ORDER BY po.ordem_linha NULLS LAST, po.numero;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_prod_posto_custo_empresa(uuid, uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_prod_posto_custo_empresa(uuid, uuid, date) TO authenticated;

-- RD-95: "?" dos campos novos da seção "Visão da empresa" (texto no banco, aditiva e idempotente)
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT * FROM (VALUES
  ('prod.custos_posto.empresa_mes', '/dashboard/produtividade/custos-posto', 'Custos do posto', 'Mês de referência',
   'Escolha o mês para ver o custo que estava valendo em cada posto naquele período.',
   'Filtra a visão da empresa pela vigência que valia no mês escolhido — dá para comparar meses.',
   'Dezembro/2026', '—', 'industria', 210, 'publicado'),
  ('prod.custos_posto.empresa_total', '/dashboard/produtividade/custos-posto', 'Custos do posto', 'Custo total da empresa no mês',
   'Soma do custo mensal vigente de todos os postos com custo informado, no mês escolhido.',
   'Mostra o custo total dos postos da planta de uma vez, sem abrir posto por posto.',
   'R$ 56.616,00 em 11 postos', '—', 'industria', 211, 'publicado'),
  ('prod.custos_posto.empresa_tabela', '/dashboard/produtividade/custos-posto', 'Custos do posto', 'Custo por posto',
   'Lista cada posto da planta com o custo do mês e o custo por hora vigentes no período escolhido.',
   'Compara os postos entre si e aponta onde o custo está concentrado; clique no posto para editar.',
   'Sangria · R$ 6.048,00/mês · R$ 27,27/h', 'Posto sem custo aparece como "a informar".', 'industria', 212, 'publicado')
) AS v(chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);
