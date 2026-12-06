-- P&M · tela 118 (Campanhas) — rota /dashboard/pm/campanhas nasce (hoje 404).
-- Requisito blueprint c454ac85: "Cadastro e tela de campanha ligando jobs, PIs, fees e
-- planejamentos, com custo e resultado por campanha." Esta entrega cobre o ELO JOBS→CAMPANHA
-- (agency_jobs.campanha_id já existe) com custo/receita/resultado por campanha. PI/mídia entram
-- quando a tela /dashboard/pm/midia nascer (marca o requisito como PARCIAL no merge).
--
-- ADITIVA e idempotente: só ADD COLUMN IF NOT EXISTS em agency_campanhas (tabela já com RLS por
-- empresa, policy agency_campanhas_empresa, sem grant a anon), funções NOVAS (SECURITY DEFINER,
-- guarda por empresa, rastro em audit_log_global), linhas NOVAS em erp_ajuda_campo / module_catalog
-- / system_screens. Nada existente é apagado nem alterado; nenhum dado de cliente é tocado.
-- RD-52: arquivo + PR, acima da main, renumerada 20261202150045 (acima de 20261202143345, dentro de now+2d).

-- 1) Colunas aditivas da campanha (orçamento/fee, objetivo, status, exclusão rastreável RD-98) ----------
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS status          text        NOT NULL DEFAULT 'ativa';
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS objetivo        text;
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS orcamento       numeric;
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS atualizado_em   timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS atualizado_por  uuid;
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS excluido_por    uuid;
ALTER TABLE public.agency_campanhas ADD COLUMN IF NOT EXISTS excluido_motivo text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agency_campanhas_status_chk') THEN
    ALTER TABLE public.agency_campanhas
      ADD CONSTRAINT agency_campanhas_status_chk
      CHECK (status IN ('planejada','ativa','encerrada','cancelada'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS agency_campanhas_company_idx ON public.agency_campanhas (company_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_jobs_campanha_idx    ON public.agency_jobs (campanha_id)      WHERE campanha_id IS NOT NULL;

-- 2) Leitura com rollup (custo/receita/resultado por campanha, a partir dos jobs ligados) --------------
-- Agrega só jobs não-excluídos da própria empresa. receita = Σ valor_job; custo = Σ (custo_real ?? custo_estimado).
CREATE OR REPLACE FUNCTION public.fn_agency_campanhas_rollup(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.inicio DESC NULLS LAST, t.nome), '[]'::jsonb)
    INTO v_arr
  FROM (
    SELECT c.id, c.nome, c.cliente_id, c.inicio, c.fim, c.status, c.objetivo,
           COALESCE(c.orcamento, 0)                                   AS orcamento,
           cl.nome                                                    AS cliente_nome,
           COALESCE(j.n_jobs, 0)                                      AS n_jobs,
           COALESCE(j.receita, 0)                                     AS receita,
           COALESCE(j.custo, 0)                                       AS custo,
           COALESCE(j.receita, 0) - COALESCE(j.custo, 0)              AS resultado,
           COALESCE(j.horas_estimadas, 0)                             AS horas_estimadas,
           COALESCE(j.horas_realizadas, 0)                            AS horas_realizadas
    FROM agency_campanhas c
    LEFT JOIN agency_clientes cl ON cl.id = c.cliente_id
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_jobs,
             sum(COALESCE(jb.valor_job, 0))                        AS receita,
             sum(COALESCE(jb.custo_real, jb.custo_estimado, 0))    AS custo,
             sum(COALESCE(jb.horas_estimadas, 0))                  AS horas_estimadas,
             sum(COALESCE(jb.horas_realizadas, 0))                 AS horas_realizadas
      FROM agency_jobs jb
      WHERE jb.campanha_id = c.id AND jb.company_id = c.company_id AND jb.excluido_em IS NULL
    ) j ON true
    WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
  ) t;

  RETURN jsonb_build_object('ok', true, 'campanhas', v_arr);
END $function$;

-- 3) Escrita: criar / editar / excluir (soft-delete) --------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_agency_campanha_criar(
  p_company_id uuid, p_nome text, p_cliente_id uuid, p_inicio date, p_fim date,
  p_status text, p_objetivo text, p_orcamento numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_id uuid; v_status text := COALESCE(NULLIF(trim(p_status), ''), 'ativa');
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF p_nome IS NULL OR length(trim(p_nome)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  IF v_status NOT IN ('planejada','ativa','encerrada','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido'); END IF;
  IF p_inicio IS NOT NULL AND p_fim IS NOT NULL AND p_fim < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido'); END IF;
  IF p_orcamento IS NOT NULL AND p_orcamento < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'orcamento_negativo'); END IF;
  IF p_cliente_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_clientes WHERE id = p_cliente_id AND company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_invalido'); END IF;

  INSERT INTO agency_campanhas (company_id, nome, cliente_id, inicio, fim, status, objetivo, orcamento, criado_em, atualizado_em, atualizado_por)
  VALUES (p_company_id, trim(p_nome), p_cliente_id, p_inicio, p_fim, v_status, NULLIF(trim(COALESCE(p_objetivo, '')), ''), p_orcamento, now(), now(), v_uid)
  RETURNING id INTO v_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_campanhas', v_id::text, 'campanha_criar', NULL,
            jsonb_build_object('nome', trim(p_nome), 'status', v_status, 'orcamento', p_orcamento));
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_agency_campanha_editar(
  p_id uuid, p_nome text, p_cliente_id uuid, p_inicio date, p_fim date,
  p_status text, p_objetivo text, p_orcamento numeric)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_c agency_campanhas%ROWTYPE; v_status text := COALESCE(NULLIF(trim(p_status), ''), 'ativa');
BEGIN
  SELECT * INTO v_c FROM agency_campanhas WHERE id = p_id AND excluido_em IS NULL;
  IF v_c.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada'); END IF;
  IF NOT (v_c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF p_nome IS NULL OR length(trim(p_nome)) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  IF v_status NOT IN ('planejada','ativa','encerrada','cancelada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'status_invalido'); END IF;
  IF p_inicio IS NOT NULL AND p_fim IS NOT NULL AND p_fim < p_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido'); END IF;
  IF p_orcamento IS NOT NULL AND p_orcamento < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'orcamento_negativo'); END IF;
  IF p_cliente_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_clientes WHERE id = p_cliente_id AND company_id = v_c.company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_invalido'); END IF;

  UPDATE agency_campanhas
     SET nome = trim(p_nome), cliente_id = p_cliente_id, inicio = p_inicio, fim = p_fim,
         status = v_status, objetivo = NULLIF(trim(COALESCE(p_objetivo, '')), ''), orcamento = p_orcamento,
         atualizado_em = now(), atualizado_por = v_uid
   WHERE id = p_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_c.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_campanhas', p_id::text, 'campanha_editar',
            jsonb_build_object('nome', v_c.nome, 'status', v_c.status, 'orcamento', v_c.orcamento),
            jsonb_build_object('nome', trim(p_nome), 'status', v_status, 'orcamento', p_orcamento));
  END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_agency_campanha_excluir(p_id uuid, p_motivo text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_c agency_campanhas%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM agency_campanhas WHERE id = p_id AND excluido_em IS NULL;
  IF v_c.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrada'); END IF;
  IF NOT (v_c.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  -- Solta os jobs da campanha (não apaga job nenhum — só desfaz o elo) e marca a campanha como excluída.
  UPDATE agency_jobs SET campanha_id = NULL
   WHERE campanha_id = p_id AND company_id = v_c.company_id AND excluido_em IS NULL;

  UPDATE agency_campanhas
     SET excluido_em = now(), excluido_por = v_uid, excluido_motivo = NULLIF(trim(COALESCE(p_motivo, '')), ''),
         atualizado_em = now(), atualizado_por = v_uid
   WHERE id = p_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_c.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_campanhas', p_id::text, 'campanha_excluir',
            jsonb_build_object('nome', v_c.nome), jsonb_build_object('motivo', NULLIF(trim(COALESCE(p_motivo, '')), '')));
  END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- 4) Elo job → campanha (vincular / desvincular, sem alterar mais nada do job) -------------------------
CREATE OR REPLACE FUNCTION public.fn_agency_campanha_vincular_job(p_campanha_id uuid, p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM agency_campanhas WHERE id = p_campanha_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'campanha_nao_encontrada'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF NOT EXISTS (SELECT 1 FROM agency_jobs WHERE id = p_job_id AND company_id = v_company AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido'); END IF;

  UPDATE agency_jobs SET campanha_id = p_campanha_id, updated_at = now()
   WHERE id = p_job_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.fn_agency_campanha_desvincular_job(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'job_nao_encontrado'); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  UPDATE agency_jobs SET campanha_id = NULL, updated_at = now()
   WHERE id = p_job_id AND company_id = v_company;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Grants das funções (REVOKE anon/public; só authenticated + service_role) ----------------------------
REVOKE EXECUTE ON FUNCTION public.fn_agency_campanhas_rollup(uuid)                               FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_agency_campanha_criar(uuid, text, uuid, date, date, text, text, numeric) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_agency_campanha_editar(uuid, text, uuid, date, date, text, text, numeric) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_agency_campanha_excluir(uuid, text)                         FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_agency_campanha_vincular_job(uuid, uuid)                    FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_agency_campanha_desvincular_job(uuid)                       FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.fn_agency_campanhas_rollup(uuid)                               TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_agency_campanha_criar(uuid, text, uuid, date, date, text, text, numeric) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_agency_campanha_editar(uuid, text, uuid, date, date, text, text, numeric) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_agency_campanha_excluir(uuid, text)                         TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_agency_campanha_vincular_job(uuid, uuid)                    TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_agency_campanha_desvincular_job(uuid)                       TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) — uma linha por campo/coluna/indicador/ação da tela -----------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, vertical, status)
SELECT v.chave, '/dashboard/pm/campanhas', 'Campanhas', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, 'pm', 'publicado'
FROM (VALUES
  ('pm.campanhas.tela',            'Campanhas',            'Nada a preencher; é a visão geral das campanhas.',                       'Agrupa os jobs numa campanha e mostra custo e resultado de cada uma.',        'Campanha "Verão 2026".',                 'Confundir campanha com job: a campanha reúne vários jobs.',        1),
  ('pm.campanhas.acao_novo',       'Nova campanha',        'Clique para cadastrar uma campanha.',                                    'Abre o formulário de cadastro.',                                             '—',                                      'Criar campanha repetida: confira a lista antes.',                  2),
  ('pm.campanhas.kpi_campanhas',   'Campanhas ativas',     'Número calculado; não se preenche.',                                     'Quantas campanhas ativas a empresa tem agora.',                              '3 campanhas',                            '—',                                                                3),
  ('pm.campanhas.kpi_receita',     'Receita ligada',       'Número calculado; não se preenche.',                                     'Soma do valor dos jobs de todas as campanhas.',                              'R$ 120.000,00',                          'Esperar receita sem jobs ligados: ligue jobs à campanha.',         4),
  ('pm.campanhas.kpi_resultado',   'Resultado',            'Número calculado; não se preenche.',                                     'Receita menos custo dos jobs ligados — o lucro das campanhas.',              'R$ 35.000,00',                           'Resultado negativo: custo dos jobs maior que a receita.',          5),
  ('pm.campanhas.col_nome',        'Campanha',             'Informação da campanha; não se preenche aqui.',                                     'Nome da campanha e o cliente dela.',                                         'Verão 2026 · Loja X',                    '—',                                                                6),
  ('pm.campanhas.col_periodo',     'Período',              'Informação da campanha; não se preenche aqui.',                                     'Datas de início e fim da campanha.',                                         '01/12/2026 → 28/02/2027',                '—',                                                                7),
  ('pm.campanhas.col_jobs',        'Jobs',                 'Número calculado; não se preenche.',                                     'Quantos jobs estão ligados à campanha.',                                     '5 jobs',                                 'Zero jobs: use "Ligar jobs" para incluir.',                        8),
  ('pm.campanhas.col_receita',     'Receita',              'Número calculado; não se preenche.',                                     'Soma do valor dos jobs ligados à campanha.',                                 'R$ 40.000,00',                           '—',                                                                9),
  ('pm.campanhas.col_custo',       'Custo',                'Número calculado; não se preenche.',                                     'Soma do custo real (ou estimado) dos jobs ligados.',                         'R$ 28.000,00',                           '—',                                                               10),
  ('pm.campanhas.col_resultado',   'Resultado',            'Número calculado; não se preenche.',                                     'Receita menos custo dos jobs da campanha.',                                  'R$ 12.000,00',                           '—',                                                               11),
  ('pm.campanhas.col_status',      'Situação',             'Informação da campanha; não se preenche aqui.',                                     'Em que fase a campanha está.',                                               'Ativa',                                  '—',                                                               12),
  ('pm.campanhas.col_acoes',       'Ações',                'Botões de ligar jobs, editar e excluir.',                                'Operar a campanha.',                                                         '—',                                      '—',                                                               13),
  ('pm.campanhas.campo_nome',      'Nome da campanha',     'Dê um nome claro para a campanha.',                                      'Identifica a campanha nas listas e relatórios.',                             'Campanha de Verão 2026',                 'Nome genérico ("Campanha 1") dificulta achar depois.',            14),
  ('pm.campanhas.campo_cliente',   'Cliente',              'Escolha o cliente da campanha (opcional).',                              'Liga a campanha a um cliente da carteira.',                                  'Loja X',                                 'Deixar sem cliente quando a campanha é de um cliente só.',         15),
  ('pm.campanhas.campo_inicio',    'Início',               'Data em que a campanha começa.',                                         'Delimita o período da campanha.',                                            '01/12/2026',                             'Início depois do fim: o sistema recusa.',                         16),
  ('pm.campanhas.campo_fim',       'Fim',                  'Data em que a campanha termina.',                                        'Delimita o período da campanha.',                                            '28/02/2027',                             'Fim antes do início: o sistema recusa.',                          17),
  ('pm.campanhas.campo_status',    'Situação',             'Escolha a fase: planejada, ativa, encerrada ou cancelada.',             'Organiza as campanhas por andamento.',                                       'Ativa',                                  'Deixar "ativa" uma campanha já encerrada.',                       18),
  ('pm.campanhas.campo_orcamento', 'Orçamento (R$)',       'Verba prevista da campanha (opcional).',                                 'Compara o previsto com o custo real dos jobs.',                              'R$ 50.000,00',                           'Informar valor negativo: o sistema recusa.',                      19),
  ('pm.campanhas.campo_objetivo',  'Objetivo',             'Descreva a meta da campanha (opcional).',                                'Deixa claro para a equipe o que a campanha busca.',                          'Aumentar vendas de verão em 20%.',       '—',                                                               20),
  ('pm.campanhas.acao_ligar',      'Ligar jobs',          'Escolha jobs sem campanha para incluir nesta campanha.',                 'Monta a campanha com os jobs que vão compor o custo e a receita.',           'Ligar "Post feed" e "Vídeo reels".',     'Esquecer de ligar os jobs: custo e receita ficam zerados.',       21),
  ('pm.campanhas.acao_editar',     'Editar',               'Clique para alterar os dados da campanha.',                              'Corrige nome, período, orçamento ou situação.',                              '—',                                      '—',                                                               22),
  ('pm.campanhas.acao_excluir',    'Excluir',              'Clique para excluir a campanha (com motivo).',                           'Remove a campanha; os jobs ligados voltam a ficar sem campanha.',            'Motivo: "cadastrada em duplicidade".',   'Excluir sem querer: a exclusão fica registrada na auditoria.',    23)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, ordem = EXCLUDED.ordem, status = EXCLUDED.status;

-- 6) Menu (module_catalog) + registro de tela (system_screens) ----------------------------------------
-- CONSERTO-MAIN: a versão original quebrava o db push (e travava TODO o deploy-migrations) por DOIS motivos:
--   (1) "ON CONFLICT (rota)" sem constraint única em module_catalog.rota (há rotas repetidas) → 42P10;
--   (2) a coluna "id" (slug de texto, PK, sem default) não era preenchida → violaria NOT NULL.
-- Correção: id explícito ('pm_campanhas') e ON CONFLICT na PK (id), que é único. Idempotente.
INSERT INTO public.module_catalog (id, nome, grupo, subgrupo, icone, rota, ordem, ativo, descricao, vertical_specific, is_shared)
VALUES ('pm_campanhas', 'Campanhas', 'pm', 'pm_comercial', 'Megaphone', '/dashboard/pm/campanhas', 22, true,
        'Agrupa jobs em campanhas e mostra custo e resultado de cada uma.', ARRAY['pm']::text[], true)
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome, grupo = EXCLUDED.grupo, subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone, rota = EXCLUDED.rota, ativo = EXCLUDED.ativo, descricao = EXCLUDED.descricao;

INSERT INTO public.system_screens (id, rota, area, titulo, estado_real, auditada_ok, rpcs_chamadas, views_consumidas)
VALUES (gen_random_uuid(), '/dashboard/pm/campanhas', 'pm', 'P&M · Campanhas', 'pronto', false,
        ARRAY['fn_agency_campanhas_rollup','fn_agency_campanha_criar','fn_agency_campanha_editar','fn_agency_campanha_excluir','fn_agency_campanha_vincular_job','fn_agency_campanha_desvincular_job','fn_ajuda_campo_listar'],
        ARRAY['agency_campanhas','agency_jobs','agency_clientes'])
ON CONFLICT (rota) DO UPDATE SET
  area = EXCLUDED.area, titulo = EXCLUDED.titulo,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas, views_consumidas = EXCLUDED.views_consumidas;

-- 7) SEED SÓ-DEMO (idempotente) — torna a tela demonstrável na DEMO P&M (b07...002) -------------------
-- Guardado pelo id da empresa DEMO e por is_demo: NUNCA toca empresa real. Cria 2 campanhas de id fixo
-- (ON CONFLICT id) e liga até 8 jobs da própria DEMO que hoje estão sem campanha. Reversível no código.
DO $$
DECLARE v_demo uuid := 'b0700000-0000-4000-a000-000000000002';
BEGIN
  IF EXISTS (SELECT 1 FROM public.companies WHERE id = v_demo AND is_demo = true) THEN
    INSERT INTO public.agency_campanhas (id, company_id, nome, inicio, fim, status, objetivo, orcamento, criado_em, atualizado_em)
    VALUES
      ('b0cafe00-0000-4000-a000-000000000c18', v_demo, 'Campanha de Verão 2026', '2026-12-01', '2027-02-28', 'ativa',
       'Impulsionar vendas de verão da loja parceira.', 60000, now(), now()),
      ('b0cafe00-0000-4000-a000-000000000c19', v_demo, 'Lançamento Linha Fitness', '2026-11-01', '2026-12-20', 'ativa',
       'Apresentar a nova linha fitness nas redes.', 35000, now(), now())
    ON CONFLICT (id) DO NOTHING;

    -- Liga até 8 jobs demo sem campanha, alternando entre as duas campanhas (determinístico por id do job).
    -- IDEMPOTENTE: só liga se as campanhas semeadas ainda NÃO têm nenhum job (re-run não liga jobs a mais).
    IF NOT EXISTS (
      SELECT 1 FROM public.agency_jobs
       WHERE company_id = v_demo
         AND campanha_id IN ('b0cafe00-0000-4000-a000-000000000c18'::uuid, 'b0cafe00-0000-4000-a000-000000000c19'::uuid)
    ) THEN
      WITH alvo AS (
        SELECT id, row_number() OVER (ORDER BY id) AS rn
        FROM public.agency_jobs
        WHERE company_id = v_demo AND campanha_id IS NULL AND excluido_em IS NULL
        LIMIT 8
      )
      UPDATE public.agency_jobs j
         SET campanha_id = CASE WHEN a.rn % 2 = 1 THEN 'b0cafe00-0000-4000-a000-000000000c18'::uuid
                                                   ELSE 'b0cafe00-0000-4000-a000-000000000c19'::uuid END
        FROM alvo a
       WHERE j.id = a.id AND j.company_id = v_demo;
    END IF;
  END IF;
END $$;
