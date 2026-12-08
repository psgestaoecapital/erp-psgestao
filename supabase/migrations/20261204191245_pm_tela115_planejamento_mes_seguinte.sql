-- P&M · tela 115 · requisito d53d6b08 (planejamento automático do mês seguinte)
-- Rascunho do próximo mês a partir do FEE recorrente ativo + os jobs do mês atual: para cada cliente de
-- fee, repete no próximo mês os mesmos tipos/quantidade de jobs feitos no mês base. Só LEITURA (projeção);
-- não grava nada, não cria job. A P&M não grava financeiro direto (o fee é referência, não gera título aqui).
-- Aditiva: função NOVA + seeds de ajuda (RD-95). Nenhuma linha existente é alterada.

CREATE OR REPLACE FUNCTION public.fn_pm_planejamento_mes_seguinte(
  p_company_id uuid,
  p_mes_base date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_eu uuid := auth.uid();
  v_base_mes date := date_trunc('month', COALESCE(p_mes_base, current_date))::date;
  v_base_de date; v_base_ate date; v_prox_de date; v_prox_ate date;
  v_clientes jsonb; v_tot_clientes int; v_tot_jobs int; v_fee_total numeric;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só vê a própria empresa.
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  v_base_de  := v_base_mes;
  v_base_ate := (v_base_mes + interval '1 month' - interval '1 day')::date;
  v_prox_de  := (v_base_mes + interval '1 month')::date;
  v_prox_ate := (v_base_mes + interval '2 month' - interval '1 day')::date;

  WITH cli AS (                            -- clientes com fee recorrente ativo (vigente no próximo mês)
    SELECT c.id,
           COALESCE(NULLIF(trim(c.nome_fantasia), ''), c.nome, 'Cliente') AS nome,
           COALESCE(c.fee_mensal, 0) AS fee
      FROM public.agency_clientes c
     WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
       AND c.status = 'ativo' AND COALESCE(c.fee_mensal, 0) > 0
       AND (c.data_fim IS NULL OR c.data_fim >= v_prox_de)
  ),
  jb AS (                                  -- jobs abertos no mês base, por cliente de fee e por tipo
    SELECT j.cliente_id,
           COALESCE(NULLIF(trim(j.tipo), ''), '(sem tipo)') AS tipo,
           count(*) AS qtd
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.excluido_em IS NULL
       AND j.cliente_id IN (SELECT id FROM cli)
       AND j.created_at::date BETWEEN v_base_de AND v_base_ate
     GROUP BY 1, 2
  ),
  por_cli AS (
    SELECT cli.id, cli.nome, cli.fee,
           COALESCE(sum(jb.qtd), 0)::int AS jobs_base,
           COALESCE(jsonb_agg(jsonb_build_object('tipo', jb.tipo, 'qtd', jb.qtd)
                     ORDER BY jb.qtd DESC, jb.tipo) FILTER (WHERE jb.tipo IS NOT NULL), '[]'::jsonb) AS tipos
      FROM cli LEFT JOIN jb ON jb.cliente_id = cli.id
     GROUP BY cli.id, cli.nome, cli.fee
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'cliente_id', id,
           'cliente', nome,
           'fee_mensal', fee,
           'jobs_mes_base', jobs_base,
           'tipos', tipos,
           'jobs_sugeridos', jobs_base,   -- rascunho: repete no próximo mês a mesma carga do mês atual
           'nota', CASE WHEN jobs_base = 0
                        THEN 'Sem jobs no mês base: comece pelo escopo do fee.'
                        ELSE 'Rascunho: repetir os mesmos ' || jobs_base || ' job(s) do mês.' END
         ) ORDER BY fee DESC, nome), '[]'::jsonb),
         count(*)::int,
         COALESCE(sum(jobs_base), 0)::int,
         COALESCE(sum(fee), 0)
    INTO v_clientes, v_tot_clientes, v_tot_jobs, v_fee_total
    FROM por_cli;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'mes_base', jsonb_build_object('de', v_base_de, 'ate', v_base_ate),
    'mes_seguinte', jsonb_build_object('de', v_prox_de, 'ate', v_prox_ate),
    'totais', jsonb_build_object(
      'clientes', v_tot_clientes,
      'jobs_sugeridos', v_tot_jobs,
      'fee_total', v_fee_total
    ),
    'clientes', v_clientes,
    'mensagem', CASE
      WHEN v_tot_clientes = 0 THEN 'Nenhum cliente com fee recorrente ativo para planejar o próximo mês.'
      ELSE 'Rascunho do próximo mês a partir do fee e dos jobs do mês atual: '
           || v_tot_clientes || ' cliente(s), ' || v_tot_jobs || ' job(s) sugerido(s).'
    END
  );
END $function$;

-- RD: fechar para anon/PUBLIC; execução só por usuário logado (a guarda de empresa está na função).
REVOKE ALL ON FUNCTION public.fn_pm_planejamento_mes_seguinte(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.fn_pm_planejamento_mes_seguinte(uuid, date) FROM anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_planejamento_mes_seguinte(uuid, date) TO authenticated, service_role;

-- RD-95 · ajuda ("?") das chaves do bloco de planejamento (a tela front vem em PR separada).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.produtividade.planej_painel', '/dashboard/pm/produtividade', 'Planejamento do próximo mês',
   'Planejamento do próximo mês',
   'Não se preenche: é um rascunho automático. Para cada cliente de fee recorrente, repete no próximo mês a mesma carga de jobs (por tipo) feita no mês atual.',
   'Dá um ponto de partida para o planejamento do mês que vem, sem começar do zero — você ajusta o que mudar.',
   '9 clientes de fee, 8 jobs sugeridos', 'Tratar como já agendado: é só um rascunho; nada é criado no sistema.',
   'pm', 80, 'publicado'),
  ('pm.produtividade.planej_cliente', '/dashboard/pm/produtividade', 'Planejamento do próximo mês',
   'Cliente', 'Não se preenche: lista os clientes com fee mensal ativo e vigente no próximo mês.',
   'Mostra quem entra no rascunho do próximo mês.', 'Cliente de fee mensal',
   'Confundir com todos os clientes: aqui só entram os de fee recorrente.', 'pm', 81, 'publicado'),
  ('pm.produtividade.planej_fee', '/dashboard/pm/produtividade', 'Planejamento do próximo mês',
   'Fee mensal', 'Não se preenche: vem do cadastro do cliente (fee mensal).',
   'Mostra a base do contrato recorrente que sustenta o escopo do mês.', 'R$ 5.000',
   'Tratar como valor a faturar aqui: o título financeiro é gerado na GE, não nesta tela.', 'pm', 82, 'publicado'),
  ('pm.produtividade.planej_jobs_base', '/dashboard/pm/produtividade', 'Planejamento do próximo mês',
   'Jobs no mês atual', 'Não se preenche: conta os jobs abertos para o cliente no mês atual (base do rascunho).',
   'Mostra a carga real do mês que serve de referência para o próximo.', '3 jobs',
   'Esperar jobs de meses anteriores: conta só o mês base.', 'pm', 83, 'publicado'),
  ('pm.produtividade.planej_sugeridos', '/dashboard/pm/produtividade', 'Planejamento do próximo mês',
   'Jobs sugeridos', 'Não se preenche: é o rascunho — a mesma quantidade/tipos de jobs do mês atual, repetida no próximo mês.',
   'Dá a lista inicial do próximo mês para você revisar e ajustar.', '3 jobs sugeridos',
   'Achar que já foram criados: a criação dos jobs é feita depois, manualmente.', 'pm', 84, 'publicado')
ON CONFLICT (chave) DO NOTHING;
