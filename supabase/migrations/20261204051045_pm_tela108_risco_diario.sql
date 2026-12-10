-- P&M · tela 108 (Previsão de estouro) · trilha 6 — "detector de risco diário".
-- Lista, para HOJE, os jobs ativos que estão em risco e POR QUÊ (prazo, ritmo, margem, responsável,
-- estimativa), para o gestor agir antes de o problema estourar. "Diário": reflete o estado de hoje a
-- cada abertura — NÃO cria cron nem job agendado; é leitura pura chamada pela tela.
--
-- 100% aditiva (RD-38): cria uma função nova; não toca tabela nem linha existente. Escopo por company_id
-- (mesmo guard de fn_pm_projecao_ritmo). Fronteira financeira preservada: só LÊ custo/valor do job; não grava.
-- Reaproveita a meta de margem configurada (agency_margem_alvo, via o mesmo critério de fn_pm_margem_alvo_listar).
-- Também semeia o "?" (RD-95) do bloco novo.
-- Code: aud8claudeps.

CREATE OR REPLACE FUNCTION public.fn_pm_risco_diario(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb; v_resumo jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH j AS (
    SELECT jb.id, jb.titulo, jb.status, jb.responsavel_id, jb.responsavel_nome,
           jb.servico_id, jb.data_inicio, jb.data_prazo,
           COALESCE(jb.horas_estimadas, 0) AS he, COALESCE(jb.horas_realizadas, 0) AS hr,
           COALESCE(jb.valor_job, 0) AS vj,
           GREATEST(COALESCE(jb.custo_estimado, 0), COALESCE(jb.custo_real, 0)) AS custo
      FROM public.agency_jobs jb
     WHERE jb.company_id = p_company_id
       AND jb.excluido_em IS NULL
       AND jb.status NOT IN ('concluida','publicado','entregue','finalizado','cancelado','arquivado')
  ),
  -- meta de margem: específica do serviço quando houver; senão a geral (servico_id IS NULL) da empresa.
  alvo AS (
    SELECT m.servico_id, m.margem_pct
      FROM public.agency_margem_alvo m
     WHERE m.company_id = p_company_id AND m.deleted_at IS NULL
  ),
  calc AS (
    SELECT j.*,
           CASE WHEN j.vj > 0 THEN round((j.vj - j.custo) / j.vj * 100) END AS margem_pct,
           COALESCE(ae.margem_pct, ag.margem_pct) AS alvo_pct,
           CASE WHEN j.data_inicio IS NOT NULL AND j.data_inicio <= current_date
                THEN GREATEST((current_date - j.data_inicio), 1) ELSE NULL END AS dias_decorridos
      FROM j
      LEFT JOIN alvo ae ON ae.servico_id = j.servico_id
      LEFT JOIN alvo ag ON ag.servico_id IS NULL
  ),
  prev AS (
    SELECT c.*,
           CASE WHEN c.dias_decorridos IS NOT NULL AND c.hr > 0 AND c.he > c.hr
                THEN current_date + CEIL(GREATEST(c.he - c.hr, 0) / (c.hr::numeric / c.dias_decorridos))::int
                END AS data_prevista
      FROM calc c
  ),
  mot AS (
    SELECT p.*,
           (CASE WHEN p.data_prazo IS NOT NULL AND p.data_prazo < current_date THEN 1 ELSE 0 END) AS m_vencido,
           (CASE WHEN p.data_prazo IS NOT NULL AND p.data_prazo >= current_date
                      AND p.data_prazo <= current_date + 3 THEN 1 ELSE 0 END) AS m_proximo,
           (CASE WHEN p.data_prevista IS NOT NULL AND p.data_prazo IS NOT NULL
                      AND p.data_prevista > p.data_prazo THEN 1 ELSE 0 END) AS m_estourar,
           (CASE WHEN p.responsavel_id IS NULL THEN 1 ELSE 0 END) AS m_semresp,
           (CASE WHEN p.he = 0 THEN 1 ELSE 0 END) AS m_semestim,
           (CASE WHEN p.margem_pct IS NOT NULL AND p.margem_pct < 0 THEN 1 ELSE 0 END) AS m_margneg,
           (CASE WHEN p.margem_pct IS NOT NULL AND p.margem_pct >= 0
                      AND p.alvo_pct IS NOT NULL AND p.margem_pct < p.alvo_pct THEN 1 ELSE 0 END) AS m_margbaixa
      FROM prev p
  ),
  risc AS (
    SELECT m.*,
           CASE WHEN (m.m_vencido + m.m_estourar + m.m_margneg) > 0 THEN 'alto'
                WHEN (m.m_proximo + m.m_semresp + m.m_semestim + m.m_margbaixa) > 0 THEN 'medio'
                ELSE NULL END AS nivel,
           (ARRAY_REMOVE(ARRAY[
              CASE WHEN m.m_vencido = 1 THEN 'prazo_vencido' END,
              CASE WHEN m.m_estourar = 1 THEN 'ritmo_vai_estourar' END,
              CASE WHEN m.m_margneg = 1 THEN 'margem_negativa' END,
              CASE WHEN m.m_proximo = 1 THEN 'prazo_proximo' END,
              CASE WHEN m.m_margbaixa = 1 THEN 'margem_abaixo_do_alvo' END,
              CASE WHEN m.m_semresp = 1 THEN 'sem_responsavel' END,
              CASE WHEN m.m_semestim = 1 THEN 'sem_estimativa_de_horas' END
           ], NULL)) AS motivos
      FROM mot m
  )
  SELECT jsonb_agg(jsonb_build_object(
           'job_id', id,
           'titulo', COALESCE(titulo, '(sem título)'),
           'status', status,
           'responsavel', responsavel_nome,
           'data_prazo', data_prazo,
           'data_prevista', data_prevista,
           'margem_pct', margem_pct,
           'alvo_pct', alvo_pct,
           'nivel', nivel,
           'motivos', to_jsonb(motivos),
           'rota', '/dashboard/pm/painel-jobs')
           ORDER BY CASE nivel WHEN 'alto' THEN 1 WHEN 'medio' THEN 2 ELSE 3 END,
                    data_prazo ASC NULLS LAST)
    INTO v_lista
    FROM risc
   WHERE nivel IS NOT NULL;

  v_lista := COALESCE(v_lista, '[]'::jsonb);

  SELECT jsonb_build_object(
           'gerado_para', current_date,
           'total', jsonb_array_length(v_lista),
           'alto',  (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'nivel' = 'alto'),
           'medio', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'nivel' = 'medio'))
    INTO v_resumo;

  RETURN jsonb_build_object('ok', true, 'gerado_em', now(), 'resumo', v_resumo, 'jobs', v_lista);
END $function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC no ledger.
REVOKE ALL ON FUNCTION public.fn_pm_risco_diario(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_risco_diario(uuid) TO authenticated, service_role;

-- Ajuda "?" (RD-95) do bloco "Risco do dia" da tela 108. Aditivo e idempotente.
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.ia_preditiva.risco', '/dashboard/pm/ia-preditiva', 'Risco do dia', 'Risco do dia',
   'Não se preenche: é calculado para hoje. Lista os jobs ativos em risco e o porquê (prazo, ritmo, margem, responsável, estimativa). Atualiza a cada vez que a tela abre.',
   'Dá a lista do dia para agir antes de o problema estourar: comece pelos de risco alto.',
   '4 jobs em risco hoje: 1 alto, 3 médio.',
   'Esperar jobs concluídos aqui: só entram jobs ativos; e só os que têm pelo menos um motivo de risco.',
   'pm', 50, 1, 'publicado'),
  ('pm.ia_preditiva.risco_nivel', '/dashboard/pm/ia-preditiva', 'Risco do dia', 'Nível',
   'Não se preenche: é calculado. Alto quando há prazo vencido, margem negativa ou o ritmo projeta estouro; Médio para prazo próximo, sem responsável, sem estimativa ou margem abaixo do alvo.',
   'Prioriza o que resolver primeiro: resolva o alto hoje; o médio é aviso antecipado.',
   'Alto (vermelho), Médio (amarelo)',
   'Tratar médio como "pode esperar": é justamente o aviso para não virar alto.',
   'pm', 51, 1, 'publicado'),
  ('pm.ia_preditiva.risco_motivos', '/dashboard/pm/ia-preditiva', 'Risco do dia', 'Motivos',
   'Não se preenche: é calculado. Por que o job entrou na lista: prazo vencido/próximo, ritmo vai estourar, margem negativa/abaixo do alvo, sem responsável ou sem estimativa de horas.',
   'Diz exatamente o que corrigir no job (lançar horas, definir responsável, renegociar prazo ou preço).',
   'prazo próximo · sem responsável',
   'Achar que é um motivo só: um job pode aparecer por vários motivos ao mesmo tempo.',
   'pm', 52, 1, 'publicado'),
  ('pm.ia_preditiva.risco_margem', '/dashboard/pm/ia-preditiva', 'Risco do dia', 'Margem',
   'Não se preenche: é calculado. Margem prevista do job (valor menos o maior entre custo estimado e realizado, sobre o valor). O alvo vem da meta de margem do serviço (ou a geral da empresa).',
   'Mostra se o job está perdendo dinheiro ou abaixo da meta — vermelho = negativa.',
   '12% (alvo 20% → abaixo); -5% (prejuízo)',
   'Esperar margem quando o job não tem valor cadastrado: sem valor, aparece "—".',
   'pm', 53, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, versao = excluded.versao, status = excluded.status;
