-- URGENTE P&M · Importar pauta (Pdois, Eng. Chefe 04/12 17h15): cliente com CADASTRO DUPLICADO aparecia como
-- "não encontrado (o job entra sem cliente)". Causa: a conferência (fn_pm_importar_jobs_siga) tinha um comparador
-- próprio — lower(nome) = lower(texto) contando erp_clientes; com 2 cadastros do mesmo nome (METAL MILO ×2, Frioeste ×2,
-- Construsui ×2) dava count = 2, desistia e jogava o nome na lista de "sem cliente". O resolvedor canônico achava o nome
-- (nome_exato) mas devolvia ambiguo:true, e a tela tratava isso como não encontrado.
--
-- Correção (spec do Eng. Chefe, ao pé da letra):
--  1) Ambíguo nunca vira "sem cliente": o banco escolhe sozinho o CADASTRO PRINCIPAL
--       agency_cliente ligado → contrato ativo → tem jobs → TEM CNPJ/CPF válido → ativo → o mais antigo
--     e devolve os candidatos para a tela oferecer o seletor de troca (RD-98).
--     (Eng. Chefe 04/12 17h50: "tem CNPJ/CPF" antes de ativo e da idade — na Pdois, em 203 de 243 pares o mais antigo
--      é o sem CNPJ; sem esta regra a nota sairia sem CNPJ. "ativo" evita escolher cadastro inativo.)
--     CNPJ/CPF válido = 14 ou 11 dígitos, não todos iguais (documento_digitos).
--  2) A conferência devolve 3 grupos: encontrados · duplicados resolvidos · realmente não existem.
--     "Criar clientes" em lote para o 3º grupo: fn_pm_importacao_criar_clientes (ação explícita da pessoa).
--  3) Responsáveis sem usuário e peças fora do catálogo continuam como texto, sem bloquear (inalterado).
--  4) Nada é gravado na prévia (p_gravar = false não escreve nada — inalterado).
--
-- Desempenho (regra de 03/10): o resolvedor em LOTE normaliza o cadastro UMA vez (≈ 3 × nº de clientes chamadas de
-- fn_pm_importacao_norm) e casa todos os nomes num único passo; antes a tela chamava o resolvedor 1 vez por nome e
-- cada chamada varria o cadastro inteiro.
--
-- Não unifica nem altera nenhum cadastro existente (a unificação dos duplicados da Pdois é tarefa separada, só proposta).

-- ── (1) núcleo do resolvedor em lote: sem guarda própria, NÃO exposto (só chamado por funções que já guardaram) ──
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_resolver_clientes_lote_nucleo(p_company_id uuid, p_nomes text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH ent AS (
    SELECT DISTINCT ON (n.norm) n.nome, n.norm
      FROM (SELECT btrim(t) AS nome, public.fn_pm_importacao_norm(t) AS norm
              FROM unnest(COALESCE(p_nomes, ARRAY[]::text[])) AS t) n
     WHERE n.norm <> ''
     ORDER BY n.norm, n.nome
  ),
  jobs_ag AS (
    SELECT j.cliente_id, count(*) AS n
      FROM public.agency_jobs j
     WHERE j.company_id = p_company_id AND j.cliente_id IS NOT NULL AND j.excluido_em IS NULL
     GROUP BY j.cliente_id
  ),
  ag AS (
    SELECT a.id, a.erp_cliente_id, a.nome, a.nome_fantasia, a.created_at, COALESCE(ja.n, 0) AS n_jobs,
           EXISTS (SELECT 1 FROM public.agency_contratos c
                    WHERE c.company_id = p_company_id AND c.status = 'ativo'
                      AND (c.cliente_id = a.id OR (a.erp_cliente_id IS NOT NULL AND c.erp_cliente_id = a.erp_cliente_id))) AS contrato
      FROM public.agency_clientes a
      LEFT JOIN jobs_ag ja ON ja.cliente_id = a.id
     WHERE a.company_id = p_company_id AND a.excluido_em IS NULL
  ),
  -- um candidato por CADASTRO: cada erp_cliente (com o melhor espelho da agência, se houver) e cada cliente
  -- da agência sem cadastro geral ligado.
  cad AS MATERIALIZED (
    SELECT e.id AS erp_id,
           (SELECT g.id FROM ag g WHERE g.erp_cliente_id = e.id ORDER BY g.n_jobs DESC, g.created_at ASC NULLS LAST, g.id LIMIT 1) AS ag_id,
           COALESCE((SELECT g.nome FROM ag g WHERE g.erp_cliente_id = e.id ORDER BY g.n_jobs DESC, g.created_at ASC NULLS LAST, g.id LIMIT 1),
                    NULLIF(btrim(e.nome_fantasia), ''), e.razao_social) AS nome,
           e.documento_digitos AS documento,
           (char_length(COALESCE(e.documento_digitos, '')) IN (11, 14) AND e.documento_digitos !~ '^(\d)\1+$') AS tem_doc,
           EXISTS (SELECT 1 FROM ag g WHERE g.erp_cliente_id = e.id) AS tem_ag,
           (EXISTS (SELECT 1 FROM ag g WHERE g.erp_cliente_id = e.id AND g.contrato)
             OR EXISTS (SELECT 1 FROM public.agency_contratos c
                         WHERE c.company_id = p_company_id AND c.status = 'ativo' AND c.erp_cliente_id = e.id)) AS contrato,
           COALESCE((SELECT sum(g.n_jobs) FROM ag g WHERE g.erp_cliente_id = e.id), 0)::int AS n_jobs,
           COALESCE(e.ativo, true) AS ativo,
           e.created_at,
           ARRAY[public.fn_pm_importacao_norm(e.razao_social), public.fn_pm_importacao_norm(e.nome_fantasia)]
             || COALESCE((SELECT array_agg(x) FROM (
                  SELECT public.fn_pm_importacao_norm(g.nome) AS x FROM ag g WHERE g.erp_cliente_id = e.id
                  UNION
                  SELECT public.fn_pm_importacao_norm(g.nome_fantasia) FROM ag g WHERE g.erp_cliente_id = e.id) y), ARRAY[]::text[]) AS normas
      FROM public.erp_clientes e
     WHERE e.company_id = p_company_id AND e.excluido_em IS NULL
    UNION ALL
    SELECT NULL::uuid, g.id, COALESCE(NULLIF(btrim(g.nome_fantasia), ''), g.nome), NULL::text, false,
           true, g.contrato, g.n_jobs::int, true, g.created_at,
           ARRAY[public.fn_pm_importacao_norm(g.nome), public.fn_pm_importacao_norm(g.nome_fantasia)]
      FROM ag g
     WHERE g.erp_cliente_id IS NULL
  ),
  -- (0) vínculo aprendido (a escolha da pessoa vale sempre primeiro)
  apr AS (
    SELECT ent.norm, a.id AS ag_id, a.erp_cliente_id AS erp_id, COALESCE(NULLIF(btrim(a.nome_fantasia), ''), a.nome) AS nome
      FROM ent
      JOIN public.pm_importacao_vinculo v
        ON v.company_id = p_company_id AND v.tipo = 'cliente' AND v.texto_norm = ent.norm
      JOIN public.agency_clientes a ON a.id = v.destino_id AND a.company_id = p_company_id
  ),
  -- (1) nome exato (normalizado) — TODOS os cadastros que casam, já na ordem do "principal"
  cand AS (
    SELECT ent.norm, c.*,
           row_number() OVER (PARTITION BY ent.norm
                              ORDER BY c.tem_ag DESC, c.contrato DESC, (c.n_jobs > 0) DESC, c.n_jobs DESC,
                                       c.tem_doc DESC, c.ativo DESC, c.created_at ASC NULLS LAST, c.erp_id NULLS LAST, c.ag_id) AS ordem
      FROM ent JOIN cad c ON ent.norm = ANY (c.normas)
     WHERE ent.norm NOT IN (SELECT norm FROM apr)
  ),
  cand_json AS (
    SELECT norm,
           count(*) AS n,
           jsonb_agg(jsonb_build_object(
             'erp_cliente_id', erp_id, 'agency_cliente_id', ag_id, 'nome', nome, 'documento', documento, 'tem_cnpj', tem_doc,
             'tem_agencia', tem_ag, 'contrato_ativo', contrato, 'jobs', n_jobs, 'ativo', ativo,
             'criado_em', created_at, 'principal', ordem = 1,
             'motivo', CASE WHEN ordem > 1 THEN NULL
                            WHEN tem_ag THEN 'ligado à agência'
                            WHEN contrato THEN 'tem contrato ativo'
                            WHEN n_jobs > 0 THEN 'tem jobs'
                            WHEN tem_doc THEN 'tem CNPJ/CPF'
                            WHEN ativo THEN 'ativo'
                            ELSE 'o mais antigo' END) ORDER BY ordem) AS candidatos
      FROM cand GROUP BY norm
  ),
  -- (2) sem cadastro: até 3 parecidos (semelhança de trigramas) para a pessoa ligar com um toque
  sug AS (
    SELECT ent.norm,
           COALESCE(jsonb_agg(jsonb_build_object('erp_cliente_id', s.erp_id, 'agency_cliente_id', s.ag_id,
                                                 'nome', s.nome, 'score', s.score) ORDER BY s.score DESC)
                    FILTER (WHERE s.nome IS NOT NULL), '[]'::jsonb) AS sugestoes
      FROM ent
      LEFT JOIN LATERAL (
        SELECT c.erp_id, c.ag_id, c.nome,
               round(max(similarity(x, ent.norm))::numeric, 3) AS score
          FROM cad c, unnest(c.normas) x
         WHERE x <> ''
         GROUP BY c.erp_id, c.ag_id, c.nome
        HAVING max(similarity(x, ent.norm)) >= 0.30
         ORDER BY 4 DESC
         LIMIT 3
      ) s ON true
     WHERE ent.norm NOT IN (SELECT norm FROM apr) AND ent.norm NOT IN (SELECT norm FROM cand_json)
     GROUP BY ent.norm
  )
  SELECT COALESCE(jsonb_agg(r ORDER BY r->>'nome'), '[]'::jsonb)
    FROM (
      SELECT jsonb_build_object('nome', ent.nome, 'norm', ent.norm, 'via', 'aprendido', 'grupo', 'encontrado',
               'match', jsonb_build_object('erp_cliente_id', apr.erp_id, 'agency_cliente_id', apr.ag_id, 'nome', apr.nome, 'ambiguo', false),
               'candidatos', '[]'::jsonb, 'sugestoes', '[]'::jsonb) AS r
        FROM ent JOIN apr USING (norm)
      UNION ALL
      SELECT jsonb_build_object('nome', ent.nome, 'norm', ent.norm, 'via', 'nome_exato',
               'grupo', CASE WHEN cj.n > 1 THEN 'duplicado' ELSE 'encontrado' END,
               'match', (cj.candidatos->0) - 'principal' - 'motivo' || jsonb_build_object('ambiguo', cj.n > 1, 'motivo', cj.candidatos->0->>'motivo'),
               'candidatos', CASE WHEN cj.n > 1 THEN cj.candidatos ELSE '[]'::jsonb END, 'sugestoes', '[]'::jsonb)
        FROM ent JOIN cand_json cj USING (norm)
      UNION ALL
      SELECT jsonb_build_object('nome', ent.nome, 'norm', ent.norm,
               'via', CASE WHEN jsonb_array_length(s.sugestoes) > 0 THEN 'sugestao' ELSE 'sem_match' END,
               'grupo', 'nao_existe', 'match', NULL, 'candidatos', '[]'::jsonb, 'sugestoes', s.sugestoes)
        FROM ent JOIN sug s USING (norm)
    ) q;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_importacao_resolver_clientes_lote_nucleo(uuid, text[]) FROM PUBLIC, anon, authenticated;

-- ── (1b) resolvedor em LOTE para a tela (passo "Ligar clientes"): mesma guarda do resolvedor de 1 nome ──
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_resolver_clientes_lote(p_company_id uuid, p_nomes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF COALESCE(array_length(p_nomes, 1), 0) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'muitos_nomes', 'mensagem', 'Envie no máximo 2.000 nomes por vez.');
  END IF;
  RETURN jsonb_build_object('ok', true, 'itens', public.fn_pm_importacao_resolver_clientes_lote_nucleo(p_company_id, p_nomes));
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_importacao_resolver_clientes_lote(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_resolver_clientes_lote(uuid, text[]) TO authenticated;

-- ── (2) conferência/importação: usa o resolvedor em lote; ambíguo vira o principal; 3 grupos no retorno ──
-- Mesma assinatura e mesmos campos de antes (+ campos novos). A linha pode trazer a troca feita no seletor:
-- cliente_erp_id / cliente_agency_id (validados contra a empresa; inválido = ignora e usa o principal).
CREATE OR REPLACE FUNCTION public.fn_pm_importar_jobs_siga(p_company_id uuid, p_linhas jsonb, p_gravar boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  l jsonb; v_num text; v_cli uuid; v_erp uuid; v_resp uuid; v_resp_nome text; v_srv uuid; v_n int;
  v_total int := 0; v_novos int := 0; v_existem int := 0; v_gravados int := 0;
  v_sem_cli text[] := ARRAY[]::text[]; v_sem_resp text[] := ARRAY[]::text[]; v_sem_peca text[] := ARRAY[]::text[];
  v_status text;
  v_res jsonb := '{}'::jsonb;          -- norm → resolução (do resolvedor em lote)
  v_r jsonb; v_norm text; v_txt text;
  v_enc text[] := ARRAY[]::text[];     -- encontrados (1 cadastro ou vínculo aprendido)
  v_dup jsonb := '[]'::jsonb;          -- duplicados resolvidos pelo principal (com candidatos para o seletor)
  v_dup_vistos text[] := ARRAY[]::text[];
  v_ov_erp uuid; v_ov_ag uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.uid() IS NOT NULL AND NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RAISE EXCEPTION 'Só o gestor da empresa importa jobs' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_linhas) <> 'array' THEN RETURN jsonb_build_object('ok', false, 'erro', 'linhas_invalidas'); END IF;
  IF jsonb_array_length(p_linhas) > 5000 THEN RETURN jsonb_build_object('ok', false, 'erro', 'muitas_linhas', 'mensagem', 'Importe no máximo 5.000 jobs por vez.'); END IF;

  -- clientes: resolve TODOS os nomes distintos de uma vez (cadastro normalizado uma só vez)
  SELECT COALESCE(jsonb_object_agg(x->>'norm', x), '{}'::jsonb) INTO v_res
    FROM jsonb_array_elements(public.fn_pm_importacao_resolver_clientes_lote_nucleo(p_company_id,
           ARRAY(SELECT DISTINCT btrim(e->>'cliente') FROM jsonb_array_elements(p_linhas) e
                  WHERE NULLIF(btrim(e->>'cliente'), '') IS NOT NULL))) x;

  FOR l IN SELECT * FROM jsonb_array_elements(p_linhas) LOOP
    v_total := v_total + 1;
    v_num := NULLIF(btrim(l->>'numero'), '');
    CONTINUE WHEN v_num IS NULL OR v_num !~ '^\d{1,12}$' OR NULLIF(btrim(l->>'titulo'), '') IS NULL;
    IF EXISTS (SELECT 1 FROM agency_jobs WHERE company_id = p_company_id AND numero = v_num) THEN
      v_existem := v_existem + 1; CONTINUE;
    END IF;
    v_novos := v_novos + 1;

    -- cliente
    v_cli := NULL; v_erp := NULL;
    v_txt := NULLIF(btrim(l->>'cliente'), '');
    IF v_txt IS NOT NULL THEN
      v_norm := public.fn_pm_importacao_norm(v_txt);
      v_r := v_res -> v_norm;
      IF v_r IS NOT NULL AND v_r->'match' IS NOT NULL AND jsonb_typeof(v_r->'match') = 'object' THEN
        v_erp := NULLIF(v_r->'match'->>'erp_cliente_id', '')::uuid;
        v_cli := NULLIF(v_r->'match'->>'agency_cliente_id', '')::uuid;
        -- troca feita no seletor (RD-98): só vale se o cadastro é desta empresa
        v_ov_erp := NULL; v_ov_ag := NULL;
        IF COALESCE(l->>'cliente_erp_id', '') ~* '^[0-9a-f-]{36}$' THEN
          SELECT e.id INTO v_ov_erp FROM erp_clientes e
           WHERE e.id = (l->>'cliente_erp_id')::uuid AND e.company_id = p_company_id AND e.excluido_em IS NULL;
        END IF;
        IF COALESCE(l->>'cliente_agency_id', '') ~* '^[0-9a-f-]{36}$' THEN
          SELECT a.id INTO v_ov_ag FROM agency_clientes a
           WHERE a.id = (l->>'cliente_agency_id')::uuid AND a.company_id = p_company_id AND a.excluido_em IS NULL
             AND (v_ov_erp IS NULL OR a.erp_cliente_id = v_ov_erp);
        END IF;
        IF v_ov_erp IS NOT NULL OR v_ov_ag IS NOT NULL THEN v_erp := v_ov_erp; v_cli := v_ov_ag; END IF;

        IF v_r->>'grupo' = 'duplicado' THEN
          IF NOT (v_norm = ANY (v_dup_vistos)) THEN
            v_dup_vistos := v_dup_vistos || v_norm;
            v_dup := v_dup || jsonb_build_array(jsonb_build_object('nome', v_txt, 'escolhido', v_r->'match',
                       'trocado', (v_ov_erp IS NOT NULL OR v_ov_ag IS NOT NULL), 'candidatos', v_r->'candidatos'));
          END IF;
        ELSIF NOT (v_txt = ANY (v_enc)) THEN
          v_enc := v_enc || v_txt;
        END IF;
      ELSIF NOT (v_txt = ANY (v_sem_cli)) THEN
        v_sem_cli := v_sem_cli || v_txt;          -- realmente não existe no cadastro
      END IF;
    END IF;

    -- responsável (inalterado: sem usuário fica o nome escrito, não bloqueia)
    v_resp := NULL; v_resp_nome := NULLIF(btrim(l->>'responsavel'), '');
    IF v_resp_nome IS NOT NULL THEN
      SELECT count(*), min(u.id::text)::uuid INTO v_n, v_resp FROM user_companies uc JOIN users u ON u.id = uc.user_id
       WHERE uc.company_id = p_company_id AND lower(btrim(u.full_name)) = lower(v_resp_nome);
      IF v_n <> 1 THEN
        SELECT count(*), min(u.id::text)::uuid INTO v_n, v_resp FROM user_companies uc JOIN users u ON u.id = uc.user_id
         WHERE uc.company_id = p_company_id AND lower(split_part(btrim(u.full_name), ' ', 1)) = lower(split_part(v_resp_nome, ' ', 1));
        IF v_n <> 1 THEN
          v_resp := NULL;
          IF NOT (v_resp_nome = ANY (v_sem_resp)) THEN v_sem_resp := v_sem_resp || v_resp_nome; END IF;
        END IF;
      END IF;
    END IF;

    -- peça (inalterado: fora do catálogo fica o texto, não bloqueia)
    v_srv := NULL;
    IF NULLIF(btrim(l->>'peca'), '') IS NOT NULL THEN
      SELECT id INTO v_srv FROM agency_servico WHERE company_id = p_company_id AND lower(btrim(nome)) = lower(btrim(l->>'peca')) LIMIT 1;
      IF v_srv IS NULL AND NOT (btrim(l->>'peca') = ANY (v_sem_peca)) THEN v_sem_peca := v_sem_peca || btrim(l->>'peca'); END IF;
    END IF;

    IF p_gravar THEN
      IF v_cli IS NULL AND v_erp IS NOT NULL THEN v_cli := public.fn_pm_cliente_garantir(p_company_id, v_erp); END IF;
      v_status := CASE WHEN l->>'situacao' IN ('nao_iniciada', 'em_producao', 'aguardando', 'em_aprovacao', 'concluida', 'publicado')
                       THEN l->>'situacao' ELSE 'em_producao' END;
      INSERT INTO agency_jobs (company_id, numero, titulo, descricao, tipo, status, cliente_id, servico_id, responsavel_id, responsavel_nome,
                               rodada_ajuste, data_prazo, data_entrega, aguardando_desde, tags, fornecedor, terceiros, created_at)
      VALUES (p_company_id, v_num, left(btrim(l->>'titulo'), 300), NULLIF(btrim(l->>'briefing'), ''), NULLIF(btrim(l->>'peca'), ''),
              v_status, v_cli, v_srv, v_resp, CASE WHEN v_resp IS NULL THEN v_resp_nome END,
              GREATEST(COALESCE((l->>'rodada')::int, 0), 0),
              CASE WHEN l->>'prazo' ~ '^\d{4}-\d{2}-\d{2}$' THEN (l->>'prazo')::date END,
              CASE WHEN v_status IN ('concluida', 'publicado') AND l->>'prazo' ~ '^\d{4}-\d{2}-\d{2}$' THEN (l->>'prazo')::date END,
              CASE WHEN v_status = 'aguardando' THEN now() END,
              ARRAY['siga'],
              NULLIF(btrim(l->>'fornecedor'), ''), NULLIF(btrim(l->>'terceiros'), ''),
              COALESCE(CASE WHEN l->>'criacao' ~ '^\d{4}-\d{2}-\d{2}$' THEN ((l->>'criacao')::date + time '12:00') AT TIME ZONE 'America/Sao_Paulo' END, now()));
      v_gravados := v_gravados + 1;
    END IF;
  END LOOP;

  -- HISTÓRICO (gap 1): só quando gravou de verdade. Deixa o rastro de quem/quando/contagens para auditar a rodada.
  IF p_gravar THEN
    INSERT INTO public.erp_pm_siga_importacao
      (company_id, importado_por, total, novos, ja_existem, gravados, n_clientes_nao_encontrados, n_responsaveis_nao_encontrados)
    VALUES (p_company_id, auth.uid(), v_total, v_novos, v_existem, v_gravados,
            COALESCE(array_length(v_sem_cli, 1), 0), COALESCE(array_length(v_sem_resp, 1), 0));
  END IF;

  RETURN jsonb_build_object('ok', true, 'gravou', p_gravar, 'total', v_total, 'novos', v_novos, 'ja_existem', v_existem,
    'gravados', v_gravados,
    'clientes_encontrados', to_jsonb(v_enc), 'n_clientes_encontrados', COALESCE(array_length(v_enc, 1), 0),
    'clientes_duplicados', v_dup, 'n_clientes_duplicados', jsonb_array_length(v_dup),
    'clientes_nao_encontrados', to_jsonb(v_sem_cli), 'n_clientes_nao_encontrados', COALESCE(array_length(v_sem_cli, 1), 0),
    'responsaveis_nao_encontrados', to_jsonb(v_sem_resp[1:50]), 'n_responsaveis_nao_encontrados', COALESCE(array_length(v_sem_resp, 1), 0),
    'pecas_nao_encontradas', to_jsonb(v_sem_peca[1:50]));
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_importar_jobs_siga(uuid, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_importar_jobs_siga(uuid, jsonb, boolean) TO authenticated;

-- ── (3) "Criar clientes" em lote: só para os que REALMENTE não existem (ação explícita da pessoa, fora da prévia) ──
-- Re-resolve cada nome na hora: o que já existe (ou é duplicado) NÃO é criado de novo. Cria o cadastro geral
-- (nome fantasia = razão social = o texto do sistema anterior, origem 'importacao_pauta') e o espelho da agência.
CREATE OR REPLACE FUNCTION public.fn_pm_importacao_criar_clientes(p_company_id uuid, p_nomes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  x jsonb; v_erp uuid; v_ag uuid;
  v_criados jsonb := '[]'::jsonb; v_ja text[] := ARRAY[]::text[];
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.uid() IS NOT NULL AND NOT public.fn_acessos_pode_gerir(p_company_id) THEN
    RAISE EXCEPTION 'Só o gestor da empresa cria clientes pela importação' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(array_length(p_nomes, 1), 0) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_nomes', 'mensagem', 'Nenhum cliente para criar.');
  END IF;
  IF array_length(p_nomes, 1) > 300 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'muitos_nomes', 'mensagem', 'Crie no máximo 300 clientes por vez.');
  END IF;

  FOR x IN SELECT * FROM jsonb_array_elements(public.fn_pm_importacao_resolver_clientes_lote_nucleo(p_company_id, p_nomes)) LOOP
    IF x->>'grupo' <> 'nao_existe' THEN
      v_ja := v_ja || (x->>'nome');
      CONTINUE;
    END IF;
    INSERT INTO erp_clientes (company_id, nome_fantasia, razao_social, tipo_pessoa, ativo, origem)
    VALUES (p_company_id, left(x->>'nome', 200), left(x->>'nome', 200), 'PJ', true, 'importacao_pauta')
    RETURNING id INTO v_erp;
    v_ag := public.fn_pm_cliente_garantir(p_company_id, v_erp);
    v_criados := v_criados || jsonb_build_array(jsonb_build_object('nome', x->>'nome', 'erp_cliente_id', v_erp, 'agency_cliente_id', v_ag));
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'criados', v_criados, 'n_criados', jsonb_array_length(v_criados),
                            'ja_existiam', to_jsonb(v_ja), 'n_ja_existiam', COALESCE(array_length(v_ja, 1), 0));
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_importacao_criar_clientes(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_importacao_criar_clientes(uuid, text[]) TO authenticated;

-- ── (4) "?" das novas partes da tela (RD-95) ──
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.importacao.clientes_duplicados', '/dashboard/pm/importar-sistema-anterior', 'Importar · Ligar clientes',
   'Clientes com cadastro duplicado',
   'Não se preenche: quando o mesmo nome aparece em mais de um cadastro de cliente, o sistema escolhe sozinho o cadastro principal. Se não for o certo, troque no seletor ao lado do nome antes de importar.',
   'Garante que nenhum job entre sem cliente só porque o cadastro está duplicado. O principal é o que já está ligado à agência; depois o que tem contrato ativo; depois o que tem jobs; depois o que tem CNPJ/CPF; depois o ativo; se empatar, o mais antigo. Nada é gravado na prévia.',
   'Planilha com "METAL MILO" e dois cadastros "METAL MILO" no seu cadastro: os jobs entram no principal e a tela mostra "1 cliente com cadastro duplicado — usamos o principal".',
   'Achar que o job vai entrar sem cliente: duplicado nunca fica sem cliente. Unificar os cadastros duplicados é outro passo, feito no cadastro de clientes.',
   'pm', 20, 'publicado'),
  ('pm.importacao.clientes_criar', '/dashboard/pm/importar-sistema-anterior', 'Importar · Ligar clientes',
   'Criar clientes que não existem',
   'Não se preenche: o botão cria de uma vez, no seu cadastro de clientes, os nomes da planilha que não existem lá. Cada um entra com o nome escrito no sistema anterior.',
   'Para os jobs desses clientes entrarem já ligados, sem você cadastrar um a um. Depois complete CNPJ, endereço e contato no cadastro de clientes. Quem já existe não é criado de novo.',
   '"Lero Solar" não existe no cadastro: clique em Criar clientes e ele vira um cliente novo; confira de novo e o job entra ligado a ele.',
   'Criar antes de olhar os parecidos: se um parecido é o mesmo cliente, ligue a ele em vez de criar outro (senão o cadastro fica duplicado).',
   'pm', 21, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
