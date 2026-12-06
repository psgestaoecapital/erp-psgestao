-- P&M · tela 115 "Produtividade da equipe (meta +50%)" · trilha 6 — "cobrança do cliente parado".
-- A produtividade ponderada (fn_pm_produtividade_ponderada, #7359) já traz a ALAVANCA "espera do
-- cliente" como uma CONTAGEM de jobs parados. Esta função é o detalhe acionável: QUAIS clientes
-- estão com job(s) parado(s) aguardando retorno do cliente há N dias ou mais, para a agência
-- avaliar cobrar o cliente ou acioná-lo. Não duplica a produtividade (lá é número; aqui é a lista
-- por cliente, com dias e motivo).
--
-- Fonte: agency_jobs.aguardando_de = 'cliente' + agency_jobs.aguardando_desde; nome pelo cadastro
-- agency_clientes. Jobs concluídos/publicados/cancelados não entram (só os ativos parados).
--
-- 100% aditiva (RD-38): cria só a função nova e as chaves de ajuda; não toca tabela nem linha
-- existente. Leitura pura (STABLE). Escopo por company_id (mesmo guard de fn_pm_produtividade_*).
-- Semeia o "?" (RD-95) e o erro diz o motivo (regra do CEO 01/12). Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_cliente_parado(
  p_company_id uuid,
  p_dias_min   int DEFAULT 3
) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_eu   uuid := auth.uid();
  v_dias int  := GREATEST(COALESCE(p_dias_min, 3), 0);
  v_clientes jsonb;
  v_total_clientes int;
  v_total_jobs int;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só vê a própria empresa.
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH parados AS (
    SELECT j.cliente_id, j.id AS job_id, j.titulo,
           (current_date - j.aguardando_desde::date) AS dias,
           j.aguardando_motivo
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id
       AND j.excluido_em IS NULL
       AND j.aguardando_de = 'cliente'
       AND j.status NOT IN ('concluida','publicado','cancelada')
       AND j.aguardando_desde IS NOT NULL
       AND j.aguardando_desde::date <= current_date - v_dias
  ),
  por_cliente AS (
    SELECT p.cliente_id,
           COALESCE(cl.nome_fantasia, cl.nome, 'Cliente sem nome') AS cliente,
           count(*)    AS jobs_parados,
           max(p.dias) AS dias_max,
           min(p.dias) AS dias_min,
           jsonb_agg(jsonb_build_object('job_id', p.job_id, 'titulo', p.titulo,
                     'dias', p.dias, 'motivo', p.aguardando_motivo) ORDER BY p.dias DESC) AS jobs
      FROM parados p
      -- Isolamento multi-tenant (gilberto-revisor #7400): escopar o cliente pela MESMA empresa.
      -- Sem o AND company_id, um cliente_id apontando para outra empresa resolveria o nome dela.
      LEFT JOIN public.agency_clientes cl
             ON cl.id = p.cliente_id
            AND cl.company_id = p_company_id
     GROUP BY p.cliente_id, COALESCE(cl.nome_fantasia, cl.nome, 'Cliente sem nome')
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'cliente_id', cliente_id, 'cliente', cliente, 'jobs_parados', jobs_parados,
           'dias_max', dias_max, 'dias_min', dias_min, 'jobs', jobs)
           ORDER BY dias_max DESC, jobs_parados DESC), '[]'::jsonb),
         COALESCE(count(*), 0), COALESCE(sum(jobs_parados), 0)
    INTO v_clientes, v_total_clientes, v_total_jobs
  FROM por_cliente;

  RETURN jsonb_build_object(
    'gerado_em', now(),
    'dias_min', v_dias,
    'total_clientes', v_total_clientes,
    'total_jobs', v_total_jobs,
    'clientes', v_clientes,
    'mensagem', CASE WHEN v_total_jobs = 0
      THEN format('Nenhum cliente parado há %s dia(s) ou mais.', v_dias)
      ELSE format('%s cliente(s) com %s job(s) parado(s) há %s dia(s) ou mais — avalie cobrar ou acionar o cliente.',
                  v_total_clientes, v_total_jobs, v_dias) END
  );
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_cliente_parado(uuid, int) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_cliente_parado(uuid, int) TO authenticated, service_role;

-- "?" (RD-95) do bloco "cliente parado" da tela 115. Chaves semeadas aqui para a UI entrar front-only.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.produtividade.parado_painel', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Clientes parados',
   'Não se preenche: é a lista dos clientes com job(s) ativos aguardando retorno do cliente há o número de dias escolhido ou mais.',
   'Mostra onde a entrega está travada no cliente, para a agência cobrar ou acionar o cliente — a espera no cliente não vira entrega.',
   'Academia Pulso — 1 job parado há 5 dias',
   'Esperar ver job já concluído ou cancelado: só entram jobs ativos parados aguardando o cliente.',
   'pm', 78, 1, 'publicado'),
  ('pm.produtividade.parado_dias', '/dashboard/pm/produtividade', 'Produtividade (meta +50%)', 'Dias parado (mínimo)',
   'Quantos dias de espera no cliente um job precisa ter para aparecer na lista. Padrão: 3 dias.',
   'Filtra o que já merece ação: subir o número mostra só os casos mais antigos; baixar mostra todos os que estão parados.',
   '3 dias (padrão) · 7 dias para ver só os mais críticos',
   'Confundir com o prazo do job: aqui conta desde quando o job está aguardando o cliente, não o prazo de entrega.',
   'pm', 79, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
