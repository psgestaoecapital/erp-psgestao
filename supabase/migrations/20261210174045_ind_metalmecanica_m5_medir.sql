-- Indústria › Metal-mecânica · M5 · Medir os passos da ficha e virar tempo padrão.
-- Code: code-desenvolvedor-3. Depende de: M1..M4 (M1 20261210090045; M2..M4 20261210131845..132045).
--
-- Não duplica a produtividade do épico: os passos da ficha viram a rota de medição da PRÓPRIA estrutura de produtividade
-- (prod_produto → prod_fluxo "montagem" → prod_posto/prod_fluxo_etapa/prod_tarefa, uma etapa por passo, ligada em
-- ficha_passo.etapa_id). A medição (iniciar/parar + peças) grava pela função que já existe (fn_prod_tarefa_cronometro_salvar),
-- a mesma da Ficha de tempos. O P2 (medição do épico) ainda não está publicado; quando estiver, ele enxerga estas etapas.
-- Aprovar o tempo padrão: a aprovação do épico exige medição com peso (kg, frigorífico); montagem mede por peça, então há
-- uma função nova com sufixo _montagem (regra do épico): média seg/peça → prod_tempo_padrao (min_por_unidade, cronometrado)
-- e tempo da ficha = padrão × (1 + folga), folga padrão 12%. Só gestor/supervisor/MASTER aprova (mesmos papéis do épico).
-- ADITIVA: 1 coluna nova (fichas_tecnicas.prod_produto_id), funções novas, 1 tela no menu, system_screens e "?".

ALTER TABLE public.fichas_tecnicas ADD COLUMN IF NOT EXISTS prod_produto_id uuid REFERENCES public.prod_produto(id) ON DELETE SET NULL;

-- 1) Liga os passos do modelo à rota de medição (idempotente: cria o que falta, atualiza nome/cargo/pessoas do que existe).
CREATE OR REPLACE FUNCTION public.fn_mm_medicao_preparar(p_company_id uuid, p_ficha_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_f record; v_plant uuid; v_prod uuid; v_fluxo uuid; v_setor0 uuid; p record; n int := 0; v_posto uuid; v_etapa uuid; v_criados int := 0;
  v_cod text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF public.fn__mm_ficha_assert(p_company_id, p_ficha_id) <> 'modelo' THEN RAISE EXCEPTION 'Escolha um modelo para medir.'; END IF;
  SELECT f.* INTO v_f FROM fichas_tecnicas f WHERE f.id = p_ficha_id;
  v_plant := COALESCE(v_f.plant_id, (SELECT pl.id FROM industrial_plants pl WHERE pl.company_id = p_company_id AND COALESCE(pl.is_active, true) ORDER BY pl.created_at LIMIT 1));
  IF v_plant IS NULL THEN RAISE EXCEPTION 'Cadastre a planta antes de medir.'; END IF;
  PERFORM public.fn_prod_assert_planta(p_company_id, v_plant);
  SELECT s.id INTO v_setor0 FROM ficha_passo fp JOIN prod_setor s ON s.id = fp.setor_id
   WHERE fp.ficha_id = p_ficha_id AND fp.excluido_em IS NULL ORDER BY fp.ordem LIMIT 1;
  IF v_setor0 IS NULL THEN SELECT s.id INTO v_setor0 FROM prod_setor s WHERE s.company_id = p_company_id AND s.plant_id = v_plant ORDER BY s.ordem LIMIT 1; END IF;
  IF v_setor0 IS NULL THEN RAISE EXCEPTION 'A planta não tem setores. Aplique o preset do ramo em Configuração do ramo.'; END IF;

  v_cod := 'MONT-' || COALESCE(NULLIF(btrim(v_f.codigo), ''), substr(v_f.id::text, 1, 8));
  v_prod := v_f.prod_produto_id;
  IF v_prod IS NULL OR NOT EXISTS (SELECT 1 FROM prod_produto x WHERE x.id = v_prod AND x.company_id = p_company_id) THEN
    INSERT INTO prod_produto (company_id, plant_id, codigo, nome, papel, ativo)
    VALUES (p_company_id, v_plant, v_cod, v_f.nome, 'acabado', true)
    ON CONFLICT (company_id, plant_id, codigo) DO UPDATE SET nome = EXCLUDED.nome, ativo = true
    RETURNING id INTO v_prod;
    UPDATE fichas_tecnicas SET prod_produto_id = v_prod WHERE id = p_ficha_id;
  END IF;
  SELECT fl.id INTO v_fluxo FROM prod_fluxo fl WHERE fl.company_id = p_company_id AND fl.plant_id = v_plant AND fl.produto_id = v_prod
     AND fl.deleted_at IS NULL ORDER BY fl.ordem LIMIT 1;
  IF v_fluxo IS NULL THEN
    INSERT INTO prod_fluxo (company_id, plant_id, setor_id, nome, modo, produto_id, ativo, direcao)
    VALUES (p_company_id, v_plant, v_setor0, 'Montagem ' || COALESCE(v_f.codigo, v_f.nome), 'especifico', v_prod, true, 'montagem')
    RETURNING id INTO v_fluxo;
  END IF;

  FOR p IN SELECT fp.*, COALESCE(k.ordem, 999) AS k_ordem FROM ficha_passo fp LEFT JOIN ficha_conjunto k ON k.id = fp.conjunto_id
            WHERE fp.ficha_id = p_ficha_id AND fp.excluido_em IS NULL ORDER BY COALESCE(k.ordem, 999), fp.ordem, fp.created_at LOOP
    n := n + 1;
    SELECT fe.id, fe.posto_id INTO v_etapa, v_posto FROM prod_fluxo_etapa fe WHERE fe.id = p.etapa_id AND fe.fluxo_id = v_fluxo AND fe.deleted_at IS NULL;
    IF v_etapa IS NULL THEN
      INSERT INTO prod_posto (company_id, plant_id, numero, atividade, setor_id, cargo_id, alocacao, ordem_linha, ativo)
      VALUES (p_company_id, v_plant, left(v_cod, 40) || '-' || substr(p.id::text, 1, 6), left(p.nome, 200), COALESCE(p.setor_id, v_setor0), p.cargo_id, 'fixa', n, true)
      ON CONFLICT (company_id, plant_id, setor_id, numero) DO UPDATE SET atividade = EXCLUDED.atividade, cargo_id = EXCLUDED.cargo_id, ativo = true
      RETURNING id INTO v_posto;
      INSERT INTO prod_fluxo_etapa (company_id, plant_id, fluxo_id, posto_id, ordem, nome, tipo, pessoas, unidade)
      VALUES (p_company_id, v_plant, v_fluxo, v_posto, n, p.nome, 'manual', p.pessoas, 'un')
      ON CONFLICT (fluxo_id, posto_id) DO UPDATE SET ordem = EXCLUDED.ordem, nome = EXCLUDED.nome, pessoas = EXCLUDED.pessoas, deleted_at = NULL
      RETURNING id INTO v_etapa;
      INSERT INTO prod_tarefa (company_id, plant_id, etapa_id, ordem, nome, cargo_id, estado, ativo, criado_por)
      SELECT p_company_id, v_plant, v_etapa, 1, p.nome, p.cargo_id, 'em_validacao', true, auth.uid()
       WHERE NOT EXISTS (SELECT 1 FROM prod_tarefa t WHERE t.etapa_id = v_etapa AND t.ativo);
      UPDATE ficha_passo SET etapa_id = v_etapa, updated_at = now() WHERE id = p.id;
      v_criados := v_criados + 1;
    ELSE
      UPDATE prod_fluxo_etapa SET ordem = n, nome = p.nome, pessoas = p.pessoas WHERE id = v_etapa;
      UPDATE prod_posto SET atividade = left(p.nome, 200), cargo_id = p.cargo_id WHERE id = v_posto;
      UPDATE prod_tarefa SET nome = p.nome, cargo_id = p.cargo_id, atualizado_por = auth.uid() WHERE etapa_id = v_etapa AND ativo;
    END IF;
  END LOOP;
  IF v_criados > 0 THEN PERFORM public.fn__mm_log(p_company_id, p_ficha_id, 'Medição preparada: ' || v_criados || ' passo(s) ligados à rota de medição'); END IF;
  RETURN jsonb_build_object('ok', true, 'plant_id', v_plant, 'produto_id', v_prod, 'fluxo_id', v_fluxo, 'passos', n, 'novos', v_criados);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_medicao_preparar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_medicao_preparar(uuid, uuid) TO authenticated, service_role;

-- 2) Painel de medição: por passo, amostras, média seg/peça, padrão vigente, tempo na ficha e tempo sugerido com a folga.
CREATE OR REPLACE FUNCTION public.fn_mm_medicao_resumo(p_company_id uuid, p_ficha_id uuid, p_folga_pct numeric DEFAULT 12)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_f record; v_passos jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF public.fn__mm_ficha_assert(p_company_id, p_ficha_id) <> 'modelo' THEN RAISE EXCEPTION 'Escolha um modelo para medir.'; END IF;
  IF p_folga_pct IS NULL OR p_folga_pct < 0 OR p_folga_pct >= 100 THEN RAISE EXCEPTION 'A folga precisa ficar entre 0 e 99%%.'; END IF;
  SELECT f.* INTO v_f FROM fichas_tecnicas f WHERE f.id = p_ficha_id;
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'k_ordem')::int, (x->>'ordem')::int), '[]'::jsonb) INTO v_passos FROM (
    SELECT jsonb_build_object('id', fp.id, 'nome', fp.nome, 'tipo', fp.tipo, 'conjunto', k.nome, 'k_ordem', COALESCE(k.ordem, 999), 'ordem', fp.ordem,
      'setor', s.nome, 'cargo', c.nome, 'pessoas', fp.pessoas, 'tempo_min', fp.tempo_min, 'etapa_id', fp.etapa_id,
      'tarefa_id', t.id, 'posto_id', fe.posto_id,
      'amostras', COALESCE(m.n, 0), 'media_seg_peca', m.media, 'desvio_seg', m.desvio, 'ultima_em', m.ultima,
      'sugerido_min', CASE WHEN m.media > 0 THEN round(m.media / 60.0 * (1 + p_folga_pct / 100), 1) END,
      'padrao', (SELECT jsonb_build_object('min_por_unidade', tp.tempo, 'vigencia_inicio', tp.vigencia_inicio, 'origem', tp.origem)
                   FROM prod_tempo_padrao tp WHERE tp.company_id = p_company_id AND tp.posto_id = fe.posto_id
                    AND tp.produto_id IS NOT DISTINCT FROM v_f.prod_produto_id AND tp.unidade_tempo = 'min_por_unidade' AND tp.vigencia_fim IS NULL
                  ORDER BY tp.vigencia_inicio DESC, tp.created_at DESC LIMIT 1)) AS x
      FROM ficha_passo fp
      LEFT JOIN ficha_conjunto k ON k.id = fp.conjunto_id
      LEFT JOIN prod_setor s ON s.id = fp.setor_id
      LEFT JOIN prod_cargo c ON c.id = fp.cargo_id
      LEFT JOIN prod_fluxo_etapa fe ON fe.id = fp.etapa_id
      LEFT JOIN LATERAL (SELECT t2.id FROM prod_tarefa t2 WHERE t2.etapa_id = fp.etapa_id AND t2.ativo ORDER BY t2.ordem LIMIT 1) t ON true
      LEFT JOIN LATERAL (SELECT count(*) AS n, round(avg(tt.seg_por_peca), 1) AS media, round(stddev_samp(tt.seg_por_peca), 1) AS desvio,
                                max(tt.created_at) AS ultima
                           FROM prod_tarefa_tempo tt WHERE tt.tarefa_id = t.id) m ON true
     WHERE fp.ficha_id = p_ficha_id AND fp.excluido_em IS NULL) q;
  RETURN jsonb_build_object('ok', true, 'ficha', jsonb_build_object('id', v_f.id, 'codigo', v_f.codigo, 'nome', v_f.nome, 'plant_id', v_f.plant_id,
           'produto_id', v_f.prod_produto_id), 'folga_pct', p_folga_pct,
         'preparada', NOT EXISTS (SELECT 1 FROM ficha_passo fp WHERE fp.ficha_id = p_ficha_id AND fp.excluido_em IS NULL AND fp.etapa_id IS NULL)
                      AND v_f.prod_produto_id IS NOT NULL,
         'passos', v_passos);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_medicao_resumo(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_medicao_resumo(uuid, uuid, numeric) TO authenticated, service_role;

-- 3) Aprova o tempo padrão de um passo (montagem: por peça) e leva para a ficha com a folga.
CREATE OR REPLACE FUNCTION public.fn_mm_tempo_padrao_aprovar_montagem(p_company_id uuid, p_passo_id uuid, p_folga_pct numeric DEFAULT 12)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_p record; v_f record; v_n int; v_media numeric; v_min numeric; v_novo numeric; v_posto uuid; v_plant uuid; v_antes numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND NOT EXISTS (
       SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id
          AND uc.role IN ('owner','socio','diretor','gerente','admin','adm','acesso_total','gestor_producao','producao','supervisor')) THEN
    RAISE EXCEPTION 'Só gestor de produção, supervisor ou MASTER aprova o tempo padrão.' USING ERRCODE = '42501';
  END IF;
  IF p_folga_pct IS NULL OR p_folga_pct < 0 OR p_folga_pct >= 100 THEN RAISE EXCEPTION 'A folga precisa ficar entre 0 e 99%%.'; END IF;
  SELECT fp.* INTO v_p FROM ficha_passo fp WHERE fp.id = p_passo_id AND fp.company_id = p_company_id AND fp.excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Passo não encontrado.'; END IF;
  SELECT f.* INTO v_f FROM fichas_tecnicas f WHERE f.id = v_p.ficha_id;
  SELECT fe.posto_id, fe.plant_id INTO v_posto, v_plant FROM prod_fluxo_etapa fe WHERE fe.id = v_p.etapa_id;
  IF v_posto IS NULL THEN RAISE EXCEPTION 'Prepare a medição do modelo antes de aprovar.'; END IF;
  SELECT count(*), avg(tt.seg_por_peca) INTO v_n, v_media
    FROM prod_tarefa_tempo tt JOIN prod_tarefa t ON t.id = tt.tarefa_id WHERE t.etapa_id = v_p.etapa_id;
  IF COALESCE(v_n, 0) = 0 OR v_media IS NULL OR v_media <= 0 THEN RAISE EXCEPTION 'Meça este passo pelo menos uma vez antes de aprovar.'; END IF;
  v_min := round(v_media / 60.0, 3);
  v_novo := round(v_min * (1 + p_folga_pct / 100), 1);
  v_antes := v_p.tempo_min;
  UPDATE prod_tempo_padrao SET vigencia_fim = GREATEST(vigencia_inicio, current_date), updated_at = now()
   WHERE company_id = p_company_id AND posto_id = v_posto AND produto_id IS NOT DISTINCT FROM v_f.prod_produto_id
     AND unidade_tempo = 'min_por_unidade' AND vigencia_fim IS NULL;
  INSERT INTO prod_tempo_padrao (company_id, plant_id, posto_id, produto_id, tempo, unidade_tempo, origem, vigencia_inicio)
  VALUES (p_company_id, v_plant, v_posto, v_f.prod_produto_id, v_min, 'min_por_unidade', 'cronometrado', current_date);
  UPDATE ficha_passo SET tempo_min = v_novo, updated_at = now() WHERE id = p_passo_id;
  PERFORM public.fn__mm_log(p_company_id, v_p.ficha_id, 'Tempo padrão aprovado: ' || v_p.nome || ' · ' || v_n || ' medição(ões) · média ' ||
    public.fn__mm_num(v_min) || ' min + folga ' || public.fn__mm_num(p_folga_pct) || '% = ' || public.fn__mm_num(v_novo) || ' min' ||
    CASE WHEN v_antes IS NOT NULL THEN ' (antes ' || public.fn__mm_num(v_antes) || ' min)' ELSE ' (antes a medir)' END);
  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
  VALUES (p_company_id, auth.uid(), 'ficha_passo', p_passo_id::text, 'aprovar_padrao_montagem',
          jsonb_build_object('posto_id', v_posto, 'amostras', v_n, 'media_min', v_min, 'folga_pct', p_folga_pct, 'tempo_min', v_novo, 'antes', v_antes));
  RETURN jsonb_build_object('ok', true, 'amostras', v_n, 'media_min', v_min, 'folga_pct', p_folga_pct, 'tempo_min', v_novo, 'antes', v_antes,
                            'poucas_amostras', v_n < 3);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_mm_tempo_padrao_aprovar_montagem(uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mm_tempo_padrao_aprovar_montagem(uuid, uuid, numeric) TO authenticated, service_role;

-- 4) Menu, system_screens e "?" (RD-95)
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups, descricao) VALUES
  ('metalmecanica_medir', 'Medir passos', '/dashboard/industrial/metalmecanica/medir', 'industrial', 'metalmecanica', 'Timer', 305, true, true,
   ARRAY['metalmecanica']::text[], ARRAY[]::text[], 'Cronometrar os passos da ficha (iniciar/parar + peças) e aprovar o tempo padrão com folga.')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.plan_modules (id, plan_id, module_id)
SELECT gen_random_uuid(), pm.plan_id, 'metalmecanica_medir' FROM (SELECT DISTINCT plan_id FROM public.plan_modules WHERE module_id = 'producao_montar_produto') pm
 WHERE NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = 'metalmecanica_medir');

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('mm_medir_passos', '/dashboard/industrial/metalmecanica/medir', 'industria', 'Metal-mecânica · Medir passos',
   'Tela 214 (parte de produtividade): os passos da ficha do modelo viram a rota de medição da produtividade (uma etapa por passo). Cronômetro iniciar/parar + peças grava pela função da Ficha de tempos; aprovar o tempo padrão (média por peça) leva o tempo para a ficha com folga (padrão 12%) e recalcula o custo de mão de obra.',
   'metalmecanica', 'pronto', 'alta', ARRAY['fn_mm_modelos','fn_mm_medicao_preparar','fn_mm_medicao_resumo','fn_prod_tarefa_cronometro_salvar','fn_mm_tempo_padrao_aprovar_montagem']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional,
  modulo = EXCLUDED.modulo, estado_real = EXCLUDED.estado_real, rpcs_chamadas = EXCLUDED.rpcs_chamadas, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Metal-mecânica · Medir', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/industrial/metalmecanica/medir', 'industria', 'publicado'
FROM (VALUES
  ('mm.medir.tela', 'Medir passos', 'Cronometre cada passo da ficha na fábrica e aprove o tempo padrão.', 'O tempo medido substitui o tempo estimado da ficha e corrige o custo de mão de obra.', 'Soldar o chassi: 3 medições', 'Aprovar com uma medição só de um dia atípico.', 1),
  ('mm.medir.modelo', 'Modelo', 'O modelo cujos passos serão medidos.', 'Cada modelo tem a sua rota de medição.', 'RB-3E', 'Medir no modelo errado.', 2),
  ('mm.medir.preparar', 'Preparar medição', 'Liga os passos da ficha à rota de medição da produtividade (uma etapa por passo). Pode repetir depois de mudar a ficha.', 'Os passos passam a aceitar cronometragem.', 'Preparar RB-3E', 'Incluir passo na ficha e não preparar de novo.', 3),
  ('mm.medir.folga', 'Folga %', 'Acréscimo sobre o tempo medido para pausas, fadiga e imprevistos.', 'Tempo da ficha = média medida × (1 + folga).', '12', 'Usar folga zero.', 4),
  ('mm.medir.cronometro', 'Iniciar / Parar', 'Inicie quando o passo começar e pare quando terminar.', 'Mede o tempo real do passo.', '00:47:12', 'Esquecer o cronômetro ligado no intervalo.', 5),
  ('mm.medir.pecas', 'Peças', 'Quantos reboques (ou conjuntos) o passo completou nesta medição.', 'Tempo por peça = tempo medido ÷ peças.', '1', 'Contar peças de outro passo.', 6),
  ('mm.medir.salvar', 'Salvar medição', 'Grava a medição (tempo e peças).', 'Entra na média do passo.', 'Salvar', 'Salvar sem parar o cronômetro.', 7),
  ('mm.medir.amostras', 'Medições', 'Quantas vezes o passo já foi medido.', 'Com 3 ou mais a média é mais confiável.', '3', 'Aprovar com 1 medição.', 8),
  ('mm.medir.media', 'Média por peça', 'Tempo médio por peça das medições.', 'Base do tempo padrão.', '46,5 min', 'Ignorar medição muito fora da média.', 9),
  ('mm.medir.ficha', 'Tempo na ficha', 'O tempo que a ficha usa hoje no custo. "a medir" quando ainda não tem.', 'Comparar com o sugerido.', '45 min', 'Achar que a ficha muda sozinha.', 10),
  ('mm.medir.sugerido', 'Sugerido com folga', 'Média por peça × (1 + folga).', 'O valor que vai para a ficha ao aprovar.', '52,1 min', 'Aprovar sem olhar a diferença.', 11),
  ('mm.medir.aprovar', 'Aprovar padrão', 'Grava o tempo padrão do passo e leva o sugerido para a ficha (fica na trilha). Só gestor de produção, supervisor ou MASTER.', 'Custo de mão de obra com tempo real.', 'Aprovar 52,1 min', 'Aprovar antes de medir o suficiente.', 12),
  ('mm.medir.padrao', 'Padrão vigente', 'Último tempo padrão aprovado para o passo (por peça).', 'Saber o que está valendo.', '46,5 min desde 08/12', 'Confundir com o tempo da ficha (que tem a folga).', 13)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
