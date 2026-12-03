-- Produtividade Industrial · Ficha de tempos: a rota do produto vem da ESTRUTURA, não de um fluxo "específico"
-- (Frioeste PR3, CEO 02/12 · piloto coxão mole). Num frigorífico uma mesma raia (ex.: "Desossa traseiro") corta
-- VÁRIOS produtos da mesma bola — travar a raia num produto só (modo='especifico') quebra o chão de fábrica.
-- Então a ligação produto→rota passa a ser gravada na prod_estrutura (coluna fluxo_id, que já existe), mantendo a
-- raia COMPARTILHADA; e a medição passa a carregar o PRODUTO medido, para o tempo padrão sair por posto × produto ×
-- origem mesmo quando a raia é compartilhada. Tudo aditivo; a única escrita de dado é o conserto escopado de 1 raia
-- da Frioeste que a PR anterior deixou como "especifico" sem nenhuma medição (a ligação sobrevive pela estrutura).

-- 1) A medição carrega o produto medido (NULL = medição genérica da raia, como antes).
ALTER TABLE public.prod_tarefa_tempo
  ADD COLUMN IF NOT EXISTS produto_id uuid REFERENCES public.prod_produto(id);

COMMENT ON COLUMN public.prod_tarefa_tempo.produto_id IS
  'Produto medido nesta amostra (raia compartilhada corta vários produtos). NULL = medição genérica da raia.';

-- 2) Tempo padrão a partir do medido: agrupa por posto × PRODUTO DA MEDIÇÃO (com queda para o produto do fluxo) × origem.
CREATE OR REPLACE FUNCTION public.fn_prod_tempo_padrao_do_medido(p_company_id uuid, p_plant_id uuid, p_posto_id uuid DEFAULT NULL::uuid, p_produto_id uuid DEFAULT NULL::uuid, p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_grupos integer := 0; v_inseridos integer := 0; v_atualizados integer := 0; r record;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  FOR r IN
    SELECT fe.posto_id, COALESCE(tt.produto_id, f.produto_id) AS produto_id, tt.origem_produto_id,
           round(avg(tt.seg_por_kg) / 60.0, 4) AS media_min_kg, count(*) AS n
      FROM public.prod_tarefa_tempo tt
      JOIN public.prod_tarefa       t  ON t.id  = tt.tarefa_id
      JOIN public.prod_fluxo_etapa  fe ON fe.id = t.etapa_id
      JOIN public.prod_fluxo        f  ON f.id  = fe.fluxo_id
     WHERE tt.company_id = p_company_id AND tt.plant_id = p_plant_id AND tt.seg_por_kg IS NOT NULL
       AND (p_posto_id   IS NULL OR fe.posto_id = p_posto_id)
       AND (p_produto_id IS NULL OR COALESCE(tt.produto_id, f.produto_id) = p_produto_id)
       AND (p_origem_produto_id IS NULL OR tt.origem_produto_id = p_origem_produto_id)
     GROUP BY fe.posto_id, COALESCE(tt.produto_id, f.produto_id), tt.origem_produto_id
    HAVING round(avg(tt.seg_por_kg) / 60.0, 4) > 0
  LOOP
    v_grupos := v_grupos + 1;
    UPDATE public.prod_tempo_padrao
       SET tempo = r.media_min_kg, updated_at = now()
     WHERE company_id = p_company_id AND plant_id = p_plant_id AND posto_id = r.posto_id
       AND produto_id IS NOT DISTINCT FROM r.produto_id
       AND origem_produto_id IS NOT DISTINCT FROM r.origem_produto_id
       AND origem = 'cronometrado' AND unidade_tempo = 'min_por_kg' AND vigencia_fim IS NULL;
    IF FOUND THEN v_atualizados := v_atualizados + 1;
    ELSE
      INSERT INTO public.prod_tempo_padrao (company_id, plant_id, posto_id, produto_id, origem_produto_id, tempo, unidade_tempo, origem, vigencia_inicio)
      VALUES (p_company_id, p_plant_id, r.posto_id, r.produto_id, r.origem_produto_id, r.media_min_kg, 'min_por_kg', 'cronometrado', current_date);
      v_inseridos := v_inseridos + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'grupos', v_grupos, 'inseridos', v_inseridos, 'atualizados', v_atualizados);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_tempo_padrao_do_medido(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tempo_padrao_do_medido(uuid,uuid,uuid,uuid,uuid) TO authenticated, service_role;

-- 3) Cronômetro grava o produto medido (novo parâmetro ao final, opcional — chamadas antigas seguem válidas).
DROP FUNCTION IF EXISTS public.fn_prod_tarefa_cronometro_salvar(uuid,uuid,uuid,numeric,numeric,text,numeric,uuid);
CREATE OR REPLACE FUNCTION public.fn_prod_tarefa_cronometro_salvar(p_company_id uuid, p_plant_id uuid, p_tarefa_id uuid, p_tempo_seg numeric, p_qtd_pecas numeric DEFAULT 1, p_observacao text DEFAULT NULL::text, p_peso_kg numeric DEFAULT NULL::numeric, p_origem_produto_id uuid DEFAULT NULL::uuid, p_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_cap numeric; v_n integer; v_media numeric; v_media_kg numeric; v_n_kg integer;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM public.prod_tarefa t WHERE t.id = p_tarefa_id AND t.company_id = p_company_id AND t.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'tarefa_nao_encontrada';
  END IF;
  IF p_tempo_seg IS NULL OR p_tempo_seg <= 0 THEN RAISE EXCEPTION 'tempo_invalido'; END IF;
  IF coalesce(p_qtd_pecas, 1) <= 0 THEN RAISE EXCEPTION 'pecas_invalido'; END IF;
  IF p_peso_kg IS NOT NULL AND p_peso_kg <= 0 THEN RAISE EXCEPTION 'peso_invalido'; END IF;
  IF p_origem_produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.prod_produto p WHERE p.id = p_origem_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'origem_invalida';
  END IF;
  IF p_produto_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RAISE EXCEPTION 'produto_invalido';
  END IF;

  INSERT INTO public.prod_tarefa_tempo (company_id, plant_id, tarefa_id, tempo_seg, qtd_pecas, observacao, peso_kg, origem_produto_id, produto_id)
  VALUES (p_company_id, p_plant_id, p_tarefa_id, p_tempo_seg, coalesce(p_qtd_pecas, 1), nullif(btrim(p_observacao), ''), p_peso_kg, p_origem_produto_id, p_produto_id);

  SELECT count(*), avg(seg_por_peca) INTO v_n, v_media FROM public.prod_tarefa_tempo WHERE tarefa_id = p_tarefa_id;
  SELECT count(*) FILTER (WHERE seg_por_kg IS NOT NULL), avg(seg_por_kg) INTO v_n_kg, v_media_kg FROM public.prod_tarefa_tempo WHERE tarefa_id = p_tarefa_id;
  v_cap := round(3600.0 / v_media, 1);

  UPDATE public.prod_tarefa SET
    cap_hora = v_cap, unidade_cap = coalesce(nullif(unidade_cap, ''), 'peças/h'),
    estado = CASE WHEN v_n >= 3 THEN 'valida' ELSE estado END, updated_at = now()
  WHERE id = p_tarefa_id AND company_id = p_company_id AND plant_id = p_plant_id;

  RETURN jsonb_build_object('ok', true, 'cap_hora', v_cap, 'n_medicoes', v_n,
    'seg_por_peca_medio', round(v_media, 1),
    'seg_por_kg_medio', CASE WHEN v_media_kg IS NULL THEN NULL ELSE round(v_media_kg, 2) END,
    'n_medicoes_kg', coalesce(v_n_kg, 0));
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_tarefa_cronometro_salvar(uuid,uuid,uuid,numeric,numeric,text,numeric,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_tarefa_cronometro_salvar(uuid,uuid,uuid,numeric,numeric,text,numeric,uuid,uuid) TO authenticated, service_role;

-- 4) Ficha de tempos: a rota vem da ESTRUTURA (prod_estrutura.fluxo_id) — raia compartilhada. Queda para o fluxo
-- "específico" do produto (modo antigo), para não quebrar o que já existe. As amostras de cada posto são filtradas
-- pelo produto da medição (medição sem produto = genérica da raia, entra sempre).
CREATE OR REPLACE FUNCTION public.fn_prod_ficha_tempos(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_prod jsonb; v_origens jsonb; v_fluxo record; v_postos jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT jsonb_build_object('id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'papel', p.papel) INTO v_prod
    FROM public.prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id;
  IF v_prod IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Produto não encontrado nesta planta.'); END IF;

  -- origens possíveis (da estrutura): de qual origem este produto é feito, com o rendimento padrão
  SELECT COALESCE(jsonb_agg(DISTINCT jsonb_build_object('origem_produto_id', e.origem_produto_id, 'codigo', o.codigo, 'nome', o.nome,
            'rendimento_pct', e.rendimento_padrao_pct, 'estrutura_id', e.id)), '[]'::jsonb) INTO v_origens
    FROM public.prod_estrutura e JOIN public.prod_produto o ON o.id = e.origem_produto_id
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo;

  -- rota pela ESTRUTURA: a ligação produto→fluxo é gravada na prod_estrutura (fluxo_id), raia compartilhada.
  SELECT f.id, f.nome INTO v_fluxo
    FROM public.prod_estrutura e
    JOIN public.prod_fluxo f ON f.id = e.fluxo_id AND f.deleted_at IS NULL AND f.ativo
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo
     AND e.fluxo_id IS NOT NULL
     AND (p_origem_produto_id IS NULL OR e.origem_produto_id = p_origem_produto_id)
   ORDER BY f.ordem LIMIT 1;

  -- queda: fluxo específico do produto (modo antigo), caso ainda exista
  IF v_fluxo.id IS NULL THEN
    SELECT f.id, f.nome INTO v_fluxo FROM public.prod_fluxo f
     WHERE f.company_id = p_company_id AND f.plant_id = p_plant_id AND f.produto_id = p_produto_id AND f.deleted_at IS NULL AND f.ativo
     ORDER BY f.ordem LIMIT 1;
  END IF;

  IF v_fluxo.id IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'origens', v_origens, 'fluxo', NULL, 'postos', '[]'::jsonb);
  END IF;

  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'ordem')::int), '[]'::jsonb) INTO v_postos FROM (
    SELECT jsonb_build_object(
      'etapa_id', fe.id, 'ordem', fe.ordem, 'posto_id', po.id, 'posto_numero', po.numero, 'posto_nome', COALESCE(NULLIF(btrim(po.atividade), ''), po.numero),
      'tarefa_id', (SELECT t.id FROM public.prod_tarefa t WHERE t.etapa_id = fe.id AND t.ativo ORDER BY t.ordem LIMIT 1),
      'cargo_id', po.cargo_id, 'cargo_nome', (SELECT cg.nome FROM public.prod_cargo cg WHERE cg.id = po.cargo_id),
      'amostras', ag.n, 'media_seg_peca', ag.media_seg_peca, 'media_seg_kg', ag.media_seg_kg,
      'kg_h_homem', CASE WHEN ag.media_seg_kg > 0 THEN round(3600.0 / ag.media_seg_kg, 1) END,
      'desvio_seg_kg', ag.desvio_seg_kg, 'outliers', ag.outliers,
      'padrao', (SELECT jsonb_build_object('tempo', tp.tempo, 'unidade', tp.unidade_tempo, 'origem', tp.origem, 'vigencia_inicio', tp.vigencia_inicio)
                   FROM public.prod_tempo_padrao tp WHERE tp.company_id = p_company_id AND tp.plant_id = p_plant_id
                     AND tp.posto_id = po.id AND tp.produto_id IS NOT DISTINCT FROM p_produto_id
                     AND tp.origem_produto_id IS NOT DISTINCT FROM p_origem_produto_id AND tp.vigencia_fim IS NULL
                   ORDER BY tp.vigencia_inicio DESC LIMIT 1),
      'custo_hora', cst.custo_hora, 'custo_hora_motivo', cst.motivo,
      'custo_kg', CASE WHEN ag.media_seg_kg > 0 AND cst.custo_hora IS NOT NULL THEN round((ag.media_seg_kg / 3600.0) * cst.custo_hora, 4) END
    ) x
    FROM public.prod_fluxo_etapa fe
    JOIN public.prod_posto po ON po.id = fe.posto_id
    LEFT JOIN LATERAL (
      SELECT count(*) AS n, round(avg(tt.seg_por_peca), 1) AS media_seg_peca,
             round(avg(tt.seg_por_kg) FILTER (WHERE tt.seg_por_kg IS NOT NULL), 2) AS media_seg_kg,
             round(stddev_samp(tt.seg_por_kg) FILTER (WHERE tt.seg_por_kg IS NOT NULL), 2) AS desvio_seg_kg,
             (SELECT count(*) FROM public.prod_tarefa_tempo z JOIN public.prod_tarefa zt ON zt.id = z.tarefa_id
               WHERE zt.etapa_id = fe.id AND z.seg_por_kg IS NOT NULL
                 AND (p_origem_produto_id IS NULL OR z.origem_produto_id = p_origem_produto_id)
                 AND (z.produto_id IS NULL OR z.produto_id = p_produto_id)
                 AND abs(z.seg_por_kg - (SELECT avg(z2.seg_por_kg) FROM public.prod_tarefa_tempo z2 JOIN public.prod_tarefa zt2 ON zt2.id = z2.tarefa_id WHERE zt2.etapa_id = fe.id AND z2.seg_por_kg IS NOT NULL AND (p_origem_produto_id IS NULL OR z2.origem_produto_id = p_origem_produto_id) AND (z2.produto_id IS NULL OR z2.produto_id = p_produto_id)))
                     > 2 * COALESCE((SELECT stddev_samp(z3.seg_por_kg) FROM public.prod_tarefa_tempo z3 JOIN public.prod_tarefa zt3 ON zt3.id = z3.tarefa_id WHERE zt3.etapa_id = fe.id AND z3.seg_por_kg IS NOT NULL AND (p_origem_produto_id IS NULL OR z3.origem_produto_id = p_origem_produto_id) AND (z3.produto_id IS NULL OR z3.produto_id = p_produto_id)), 0)) AS outliers
        FROM public.prod_tarefa_tempo tt JOIN public.prod_tarefa t ON t.id = tt.tarefa_id
       WHERE t.etapa_id = fe.id AND (p_origem_produto_id IS NULL OR tt.origem_produto_id = p_origem_produto_id)
         AND (tt.produto_id IS NULL OR tt.produto_id = p_produto_id)
    ) ag ON true
    LEFT JOIN LATERAL (
      SELECT CASE WHEN cg.funcao_mao_obra_id IS NULL THEN NULL ELSE (public.fn_funcao_custo_hora(cg.funcao_mao_obra_id)->>'custo_hora')::numeric END AS custo_hora,
             CASE WHEN po.cargo_id IS NULL THEN 'Posto sem cargo definido: defina o cargo do posto para calcular o R$/kg.'
                  WHEN cg.funcao_mao_obra_id IS NULL THEN 'Sem custo/hora: o cargo "' || COALESCE(cg.nome, '—') || '" não está ligado a uma função do RH.'
                  WHEN (public.fn_funcao_custo_hora(cg.funcao_mao_obra_id)->>'custo_hora') IS NULL THEN 'Sem custo/hora: a função do RH ligada ao cargo "' || COALESCE(cg.nome, '—') || '" não tem ficha conferida.'
                  ELSE NULL END AS motivo
        FROM (SELECT 1) _ LEFT JOIN public.prod_cargo cg ON cg.id = po.cargo_id
    ) cst ON true
    WHERE fe.fluxo_id = v_fluxo.id AND fe.deleted_at IS NULL
  ) q;

  RETURN jsonb_build_object('ok', true, 'produto', v_prod, 'origens', v_origens,
    'fluxo', jsonb_build_object('id', v_fluxo.id, 'nome', v_fluxo.nome), 'postos', v_postos);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_ficha_tempos(uuid,uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_ficha_tempos(uuid,uuid,uuid,uuid) TO authenticated, service_role;

-- 5) Ligar a rota ao produto GRAVANDO A LIGAÇÃO na estrutura (fluxo_id), sem travar a raia. Se o produto ainda não
-- tem nenhuma origem cadastrada (nenhuma aresta na estrutura), devolve 'sem_origem' para a tela orientar o cadastro.
CREATE OR REPLACE FUNCTION public.fn_prod_produto_ligar_fluxo(p_company_id uuid, p_plant_id uuid, p_produto_id uuid, p_fluxo_id uuid, p_origem_produto_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM public.prod_produto p WHERE p.id = p_produto_id AND p.company_id = p_company_id AND p.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'produto_invalido');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.prod_fluxo f WHERE f.id = p_fluxo_id AND f.company_id = p_company_id AND f.plant_id = p_plant_id AND f.deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'fluxo_invalido');
  END IF;

  UPDATE public.prod_estrutura e
     SET fluxo_id = p_fluxo_id, atualizado_por = auth.uid(), updated_at = now()
   WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id AND e.produto_id = p_produto_id AND e.ativo
     AND (p_origem_produto_id IS NULL OR e.origem_produto_id = p_origem_produto_id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n = 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'sem_origem'); END IF;
  RETURN jsonb_build_object('ok', true, 'ligacoes', v_n);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_produto_ligar_fluxo(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_produto_ligar_fluxo(uuid,uuid,uuid,uuid,uuid) TO authenticated, service_role;

-- 6) Definir o cargo do posto (cargo_id NULL limpa) — permite calcular o R$/kg a partir da ficha do RH.
CREATE OR REPLACE FUNCTION public.fn_prod_posto_cargo_salvar(p_company_id uuid, p_plant_id uuid, p_posto_id uuid, p_cargo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM public.prod_posto po WHERE po.id = p_posto_id AND po.company_id = p_company_id AND po.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'posto_invalido');
  END IF;
  IF p_cargo_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.prod_cargo cg WHERE cg.id = p_cargo_id AND cg.company_id = p_company_id AND cg.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cargo_invalido');
  END IF;
  UPDATE public.prod_posto SET cargo_id = p_cargo_id, updated_at = now()
   WHERE id = p_posto_id AND company_id = p_company_id AND plant_id = p_plant_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_posto_cargo_salvar(uuid,uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_posto_cargo_salvar(uuid,uuid,uuid,uuid) TO authenticated, service_role;

-- 7) Ligar o cargo a uma função do RH (funcao_mao_obra_id NULL desliga) — fecha o cálculo do R$/kg.
CREATE OR REPLACE FUNCTION public.fn_prod_cargo_funcao_salvar(p_company_id uuid, p_plant_id uuid, p_cargo_id uuid, p_funcao_mao_obra_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF NOT EXISTS (SELECT 1 FROM public.prod_cargo cg WHERE cg.id = p_cargo_id AND cg.company_id = p_company_id AND cg.plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cargo_invalido');
  END IF;
  IF p_funcao_mao_obra_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.erp_funcao_mao_obra fm WHERE fm.id = p_funcao_mao_obra_id AND fm.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'funcao_invalida');
  END IF;
  UPDATE public.prod_cargo SET funcao_mao_obra_id = p_funcao_mao_obra_id, updated_at = now()
   WHERE id = p_cargo_id AND company_id = p_company_id AND plant_id = p_plant_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_prod_cargo_funcao_salvar(uuid,uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_cargo_funcao_salvar(uuid,uuid,uuid,uuid) TO authenticated, service_role;

-- 8) Conserto escopado da Frioeste (CEO 02/12): a PR anterior ligou a rota do coxão mole deixando a raia como
-- 'especifico'. Como a raia corta vários cortes, ela volta a ser COMPARTILHADA; a ligação sobrevive pela estrutura
-- (fluxo_id, item 5). Toca SÓ raias da Frioeste que estão 'especifico' e NÃO têm nenhuma medição (seguro, idempotente).
UPDATE public.prod_fluxo f
   SET modo = 'compartilhado', produto_id = NULL, updated_at = now()
 WHERE f.company_id = '975365cc-9e5a-4251-9022-68c6bfde10d8'::uuid
   AND f.modo = 'especifico' AND f.produto_id IS NOT NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.prod_tarefa_tempo tt
       JOIN public.prod_tarefa t ON t.id = tt.tarefa_id
       JOIN public.prod_fluxo_etapa fe ON fe.id = t.etapa_id
      WHERE fe.fluxo_id = f.id);

-- 9) Ajuda "?" (RD-95) dos campos NOVOS das telas desta PR.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('produtividade.ficha_tempos.cargo_posto', '/dashboard/produtividade/ficha-tempos', 'Posto', 'Cargo do posto',
   'Escolha quem trabalha neste posto (ex.: Desossador, Auxiliar).',
   'É pelo cargo que o sistema acha o custo/hora da mão de obra (vindo da ficha do RH) e calcula o R$/kg do corte.',
   'Desossador', 'Posto sem cargo não calcula o R$/kg — defina o cargo aqui.', 'industria', 10),
  ('produtividade.ficha_tempos.cargo_funcao', '/dashboard/produtividade/ficha-tempos', 'Posto', 'Função do RH do cargo',
   'Ligue o cargo deste posto a uma função da folha (ex.: Desossador do RH).',
   'A função do RH traz o custo/hora (salário + encargos). Sem ela o R$/kg fica em branco.',
   'Desossador', 'Cargo sem função do RH não tem custo/hora — ligue a função aqui.', 'industria', 11)
ON CONFLICT (chave) DO UPDATE SET rota = EXCLUDED.rota, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, atualizado_em = now();
