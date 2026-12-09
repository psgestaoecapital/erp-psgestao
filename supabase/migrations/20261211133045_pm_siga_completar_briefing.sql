-- P&M · chamado #14617 (alta) — briefing dos jobs vindos do sistema anterior.
-- Na agência piloto, 409 dos jobs importados (etiqueta 'siga') ficaram sem briefing: a coluna de briefing da planilha
-- não foi reconhecida e o texto bruto não foi guardado. Esta migration dá o caminho para COMPLETAR pela tela:
--   1) fn_pm_siga_completar_briefing — reimporta a planilha e preenche SÓ o briefing VAZIO dos jobs que já existem
--      (casa pelo número). Prévia por padrão ("X jobs vão ganhar briefing"); grava só com p_gravar = true. Nunca
--      sobrescreve texto existente (o UPDATE re-confere "vazio" na própria linha). Deixa a linha no feed de cada job
--      (quem/quando) e o registro da rodada no histórico de importações (modo 'completar_briefing').
--   2) fn_pm_job_briefing_preencher — no job sem briefing, a pessoa digita o briefing ali mesmo (só se estiver vazio).
--   3) histórico de importações passa a dizer o modo da rodada e quantos briefings foram preenchidos.
-- Migration NÃO corrige dado de cliente: só cria as funções; quem completa é a pessoa autorizada, pela tela (RD-38).
-- Aditiva e idempotente. RD-100: sem nome de sistema de terceiros em texto visível.

-- 1) Histórico: modo da rodada + briefings preenchidos (colunas novas, com padrão para as linhas antigas)
ALTER TABLE public.erp_pm_siga_importacao ADD COLUMN IF NOT EXISTS modo text NOT NULL DEFAULT 'importar';
ALTER TABLE public.erp_pm_siga_importacao ADD COLUMN IF NOT EXISTS briefings_preenchidos integer NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_pm_siga_importacao_modo_check') THEN
    ALTER TABLE public.erp_pm_siga_importacao ADD CONSTRAINT erp_pm_siga_importacao_modo_check CHECK (modo IN ('importar', 'completar_briefing'));
  END IF;
END $$;

-- 2) Completar o briefing dos jobs já importados (prévia × gravar)
CREATE OR REPLACE FUNCTION public.fn_pm_siga_completar_briefing(p_company_id uuid, p_linhas jsonb, p_gravar boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_lin jsonb; v_total int; v_sem_job int; v_ja_tem int; v_vao int; v_gravados int := 0; v_exemplos jsonb;
  r record;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.uid() IS NOT NULL AND NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RAISE EXCEPTION 'Só o gestor da empresa completa os jobs importados' USING ERRCODE = '42501';
  END IF;
  IF p_linhas IS NULL OR jsonb_typeof(p_linhas) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'linhas_invalidas', 'mensagem', 'A planilha não trouxe linhas para conferir. Escolha o arquivo de novo.');
  END IF;
  IF jsonb_array_length(p_linhas) > 5000 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'muitas_linhas', 'mensagem', 'Complete no máximo 5.000 jobs por vez — divida a planilha.');
  END IF;

  -- linhas válidas (número só com dígitos, briefing não vazio); número repetido vale a 1ª ocorrência
  SELECT COALESCE(jsonb_agg(jsonb_build_object('numero', x.numero, 'briefing', x.briefing)), '[]'::jsonb) INTO v_lin
    FROM (SELECT DISTINCT ON (btrim(e->>'numero')) btrim(e->>'numero') AS numero, left(btrim(e->>'briefing'), 20000) AS briefing
            FROM jsonb_array_elements(p_linhas) WITH ORDINALITY AS t(e, ord)
           WHERE btrim(COALESCE(e->>'numero', '')) ~ '^\d{1,12}$' AND length(btrim(COALESCE(e->>'briefing', ''))) > 0
           ORDER BY btrim(e->>'numero'), ord) x;

  SELECT count(*),
         count(*) FILTER (WHERE j.id IS NULL),
         count(*) FILTER (WHERE j.id IS NOT NULL AND (length(btrim(COALESCE(j.descricao, ''))) > 0 OR j.briefing_id IS NOT NULL)),
         count(*) FILTER (WHERE j.id IS NOT NULL AND length(btrim(COALESCE(j.descricao, ''))) = 0 AND j.briefing_id IS NULL)
    INTO v_total, v_sem_job, v_ja_tem, v_vao
    FROM jsonb_to_recordset(v_lin) AS c(numero text, briefing text)
    LEFT JOIN agency_jobs j ON j.company_id = p_company_id AND j.numero = c.numero AND j.excluido_em IS NULL;
  SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) INTO v_exemplos FROM (
    SELECT j.numero, j.titulo, left(c.briefing, 140) AS briefing
      FROM jsonb_to_recordset(v_lin) AS c(numero text, briefing text)
      JOIN agency_jobs j ON j.company_id = p_company_id AND j.numero = c.numero AND j.excluido_em IS NULL
     WHERE length(btrim(COALESCE(j.descricao, ''))) = 0 AND j.briefing_id IS NULL
     ORDER BY j.numero LIMIT 10) x;

  IF p_gravar THEN
    FOR r IN
      UPDATE agency_jobs j
         SET descricao = c.briefing, updated_at = now()
        FROM jsonb_to_recordset(v_lin) AS c(numero text, briefing text)
       WHERE j.company_id = p_company_id AND j.numero = c.numero AND j.excluido_em IS NULL
         AND length(btrim(COALESCE(j.descricao, ''))) = 0 AND j.briefing_id IS NULL   -- nunca sobrescreve
      RETURNING j.id
    LOOP
      v_gravados := v_gravados + 1;
      PERFORM public.fn__pm_job_registrar(p_company_id, r.id, 'Briefing completado pela reimportação da planilha do sistema anterior.');
    END LOOP;

    INSERT INTO public.erp_pm_siga_importacao
      (company_id, importado_por, total, novos, ja_existem, gravados, n_clientes_nao_encontrados, n_responsaveis_nao_encontrados, modo, briefings_preenchidos)
    VALUES (p_company_id, auth.uid(), v_total, 0, v_ja_tem, v_gravados, 0, 0, 'completar_briefing', v_gravados);
  END IF;

  RETURN jsonb_build_object('ok', true, 'gravou', p_gravar,
    'linhas_com_briefing', v_total, 'vao_ganhar', v_vao, 'ja_tem_briefing', v_ja_tem, 'sem_job', v_sem_job,
    'gravados', v_gravados, 'exemplos', v_exemplos);
END $$;

REVOKE ALL ON FUNCTION public.fn_pm_siga_completar_briefing(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_siga_completar_briefing(uuid, jsonb, boolean) TO authenticated, service_role;

-- 3) Preencher o briefing de UM job, na tela do job (só quando está vazio)
CREATE OR REPLACE FUNCTION public.fn_pm_job_briefing_preencher(p_job_id uuid, p_texto text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE j record; v_txt text := left(btrim(COALESCE(p_texto, '')), 20000);
BEGIN
  SELECT id, company_id, descricao, briefing_id INTO j FROM agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'job_nao_encontrado', 'mensagem', 'Este job não existe mais ou foi para a lixeira.'); END IF;
  PERFORM public.fn__guarda_empresa(j.company_id);
  IF length(v_txt) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_curto', 'mensagem', 'Escreva o briefing (pelo menos algumas palavras) antes de salvar.');
  END IF;
  IF length(btrim(COALESCE(j.descricao, ''))) > 0 OR j.briefing_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ja_tem_briefing', 'mensagem', 'Este job já tem briefing — para mudar, use Alterar no job.');
  END IF;
  UPDATE agency_jobs SET descricao = v_txt, updated_at = now()
   WHERE id = j.id AND length(btrim(COALESCE(descricao, ''))) = 0 AND briefing_id IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ja_tem_briefing', 'mensagem', 'Alguém acabou de preencher o briefing deste job. Recarregue para ver.');
  END IF;
  PERFORM public.fn__pm_job_registrar(j.company_id, j.id, 'Briefing preenchido no job.');
  RETURN jsonb_build_object('ok', true, 'job_id', j.id);
END $$;

REVOKE ALL ON FUNCTION public.fn_pm_job_briefing_preencher(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_briefing_preencher(uuid, text) TO authenticated, service_role;

-- 4) Histórico de importações devolve o modo e os briefings preenchidos (mesma assinatura e mesma guarda)
CREATE OR REPLACE FUNCTION public.fn_pm_siga_importacoes_listar(p_company_id uuid, p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE v_itens jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT COALESCE(jsonb_agg(x ORDER BY x.importado_em DESC), '[]'::jsonb) INTO v_itens
  FROM (
    SELECT i.id, i.importado_em, i.total, i.novos, i.ja_existem, i.gravados,
           i.n_clientes_nao_encontrados, i.n_responsaveis_nao_encontrados,
           i.modo, i.briefings_preenchidos,
           u.full_name AS importado_por_nome
    FROM public.erp_pm_siga_importacao i
    LEFT JOIN public.users u ON u.id = i.importado_por
    WHERE i.company_id = p_company_id
    ORDER BY i.importado_em DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
  ) x;
  RETURN jsonb_build_object('ok', true, 'itens', v_itens);
END $$;

REVOKE ALL ON FUNCTION public.fn_pm_siga_importacoes_listar(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_siga_importacoes_listar(uuid, integer) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) das ações novas
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.importacao.modo', 'Importação', 'O que fazer com a planilha',
  'Escolha "Importar jobs novos" para trazer jobs que ainda não estão aqui, ou "Completar jobs já importados" para só preencher o briefing que faltou.',
  'Completar não cria job nem muda nada que já tem texto: preenche só o briefing VAZIO dos jobs que já existem, casando pelo número do job.',
  'Os jobs vieram sem briefing na primeira importação: exporte de novo a pauta COM a coluna de briefing e use "Completar jobs já importados".',
  'Usar "Importar jobs novos" para completar briefing: os jobs que já existem são pulados e o briefing não entra.',
  60, '/dashboard/pm/importar-sistema-anterior'),
 ('pm.importacao.coluna_briefing', 'Importação', 'Coluna do briefing',
  'Confira qual coluna da planilha virou o briefing do job. Se estiver errada ou vazia, troque em "Briefing / descrição" no passo 2.',
  'O briefing é o que o designer lê para produzir. Sem a coluna certa, o job entra sem briefing.',
  'A planilha tem a coluna "Briefing do drop": ela aparece aqui como a coluna do briefing.',
  'Seguir sem coluna de briefing: o job entra vazio e o designer não sabe o que fazer.',
  61, '/dashboard/pm/importar-sistema-anterior'),
 ('pm.importacao.completar', 'Importação', 'Completar briefing',
  'Nada a preencher: confira a prévia ("X jobs vão ganhar briefing") e clique para gravar.',
  'Preenche só o briefing que está vazio nos jobs que já existem. Texto que já existe nunca é trocado. Fica registrado quem fez e quando, no histórico e no próprio job.',
  '409 jobs sem briefing: a prévia mostra "409 jobs vão ganhar briefing" e os exemplos antes de gravar.',
  'Esperar que troque um briefing já escrito: isso não acontece — para mudar um texto existente, use Alterar no job.',
  62, '/dashboard/pm/importar-sistema-anterior'),
 ('pm.job.briefing_faltando', 'Pauta', 'Briefing que não veio',
  'Escreva aqui o briefing do job (o que produzir, formato, texto da arte, legenda) e salve.',
  'O job veio do sistema anterior sem briefing. Preencher aqui deixa o designer saber o que fazer. Também dá para reimportar a planilha com a coluna de briefing em "Completar jobs já importados".',
  'Carrossel 5 cards sobre a história da marca; texto da arte em cada card; legenda curta com chamada para o site.',
  'Deixar o job sem briefing e mandar para produção: o designer não tem o que seguir.',
  40, '/dashboard/pm/pauta')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, rota = EXCLUDED.rota;
