-- P&M · tela 10 (Workspace/Produção) · req 3fb74697 · FATIA 3b
-- "Modelos de processo (blueprints) ... para padronizar trabalho recorrente."
--
-- O MODELO de processo já existe (agency_servico + agency_servico_etapa) e o job NASCE com as etapas do
-- SEU serviço (fn_agency_job_etapas_listar instancia sozinho na 1ª leitura). Faltava fechar o requisito: o
-- modelo ser REUTILIZÁVEL — aplicar a QUALQUER job o conjunto de etapas de um serviço escolhido, mesmo que o
-- job não tenha serviço ou que o serviço dele não tenha modelo de etapas. Esta fatia entrega isso.
--
-- 100% ADITIVA e IDEMPOTENTE: cria 2 RPCs NOVAS (uma leitura, uma escrita no próprio operacional da agência) +
-- 2 chaves de ajuda (RD-95). NÃO altera tabela, função, RLS, grant ou dado existente. A escrita insere só em
-- agency_job_etapa (etapas do próprio job da empresa), com guarda de empresa e ON CONFLICT (não duplica).

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Leitura: modelos de processo disponíveis = serviços ativos da agência que TÊM etapas-modelo.
--    (nome + quantas etapas o modelo tem, para a pessoa escolher com segurança)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_processo_modelos_listar(
  p_company_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(m ORDER BY m.ordem, m.nome), '[]'::jsonb) INTO v
  FROM (
    SELECT s.id, s.nome, s.ordem, COUNT(e.id)::int AS qtd_etapas
      FROM public.agency_servico s
      JOIN public.agency_servico_etapa e
        ON e.servico_id = s.id AND e.company_id = p_company_id AND e.deleted_at IS NULL
     WHERE s.company_id = p_company_id AND s.ativo = true AND s.deleted_at IS NULL
     GROUP BY s.id, s.nome, s.ordem
    HAVING COUNT(e.id) > 0
  ) m;

  RETURN jsonb_build_object('ok', true, 'modelos', v);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_processo_modelos_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_processo_modelos_listar(uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Escrita: aplicar o modelo de processo de um serviço ESCOLHIDO às etapas de um job.
--    Copia as etapas-modelo do serviço para o job (mesma lógica da instanciação automática), pulando as que
--    o job já tem (ON CONFLICT por servico_etapa_id). Guarda empresa + job da empresa + serviço da empresa.
--    Idempotente: aplicar de novo o mesmo modelo não duplica (devolve quantas foram criadas agora).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_agency_job_etapas_aplicar_modelo(
  p_company_id uuid, p_job_id uuid, p_servico_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_job    uuid;
  v_serv   uuid;
  v_modelo int;
  v_criadas int;
  v_total  int;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- o job precisa ser da própria empresa
  SELECT j.id INTO v_job FROM public.agency_jobs j
   WHERE j.id = p_job_id AND j.company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'job_nao_encontrado'; END IF;

  -- o serviço (modelo de processo) precisa ser da própria empresa e ter etapas-modelo
  SELECT s.id INTO v_serv FROM public.agency_servico s
   WHERE s.id = p_servico_id AND s.company_id = p_company_id AND s.deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'servico_nao_encontrado'; END IF;

  SELECT COUNT(*) INTO v_modelo FROM public.agency_servico_etapa m
   WHERE m.company_id = p_company_id AND m.servico_id = v_serv AND m.deleted_at IS NULL;
  IF v_modelo = 0 THEN RAISE EXCEPTION 'modelo_sem_etapas'; END IF;

  WITH ins AS (
    INSERT INTO public.agency_job_etapa
      (company_id, job_id, servico_etapa_id, nome, descricao, ordem, medir_tempo)
    SELECT p_company_id, p_job_id, m.id, m.nome, m.descricao, m.ordem, m.medir_tempo
      FROM public.agency_servico_etapa m
     WHERE m.company_id = p_company_id AND m.servico_id = v_serv AND m.deleted_at IS NULL
    ON CONFLICT (job_id, servico_etapa_id) WHERE servico_etapa_id IS NOT NULL DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_criadas FROM ins;

  SELECT COUNT(*) INTO v_total FROM public.agency_job_etapa e
   WHERE e.company_id = p_company_id AND e.job_id = p_job_id;

  RETURN jsonb_build_object('ok', true, 'criadas', v_criadas, 'total', v_total, 'modelo_etapas', v_modelo);
END $function$;

REVOKE ALL ON FUNCTION public.fn_agency_job_etapas_aplicar_modelo(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_job_etapas_aplicar_modelo(uuid, uuid, uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) AJUDA DE CAMPO (RD-95) — o "?" dos 2 controles novos do bloco "Etapas do job".
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.pauta.job_etapas_modelo', '/dashboard/producao', 'Etapas do job', 'Modelo de processo',
   'Escolha um serviço que já tenha etapas cadastradas; o job recebe essas etapas como seu processo.',
   'Reaproveita um processo padrão (as etapas de um serviço) em qualquer job, mesmo que o job não tenha serviço — assim o trabalho recorrente segue sempre o mesmo passo a passo e mede o tempo sozinho.',
   'Aplicar o modelo "Social — post único" (4 etapas) a um job avulso.',
   'Só aparecem serviços que já têm etapas no Catálogo de Serviços; se a lista estiver vazia, cadastre as etapas do serviço primeiro.',
   'pm', 1, 'publicado'),
  ('pm.pauta.job_etapas_aplicar', '/dashboard/producao', 'Etapas do job', 'Aplicar modelo',
   'Não preenche: é o botão que aplica ao job o modelo de processo escolhido.',
   'Copia as etapas do modelo para o job. Aplicar de novo não duplica: só acrescenta as etapas que ainda faltam.',
   'Aplicar e o job passar a listar as 4 etapas do modelo, cada uma com Iniciar/Concluir.',
   'Aplicar sem escolher um modelo não faz nada; escolha um serviço com etapas antes.',
   'pm', 2, 'publicado')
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
