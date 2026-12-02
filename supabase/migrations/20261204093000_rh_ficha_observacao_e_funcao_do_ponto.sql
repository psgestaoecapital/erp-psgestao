-- RH · Ficha de mão de obra (Frioeste A, CEO 02/12): a ficha "sumia" quando a empresa não tinha função cadastrada
-- (o select de Função ficava vazio e a ficha nunca gravava). Esta migration:
--  1) ADITIVA: erp_mao_obra_custo.observacao text (≤ 2.000, CHECK) — "Observação do RH", separada do motivo;
--  2) fn_mao_obra_funcao_do_ponto_uma: cria (ou reaproveita) UMA função a partir do nome do ponto, dentro do card,
--     para a pessoa com função no ponto sem função equivalente — idempotente, devolve o id para já selecionar;
--  3) fn_mao_obra_ficha_salvar / _reajustar gravam a observação (novo campo em p_ficha);
--  4) fn_mao_obra_listar expõe observacao + quem conferiu (nome) por ficha; fn_mao_obra_ficha_historico expõe a observação.
-- Núcleo (mão de obra é compartilhada Hub+Indústria): CREATE OR REPLACE de função existente = revisão do Eng. Chefe.

-- 1) Observação do RH (aditiva, idempotente)
ALTER TABLE public.erp_mao_obra_custo ADD COLUMN IF NOT EXISTS observacao text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_mao_obra_custo_observacao') THEN
    ALTER TABLE public.erp_mao_obra_custo
      ADD CONSTRAINT chk_mao_obra_custo_observacao CHECK (observacao IS NULL OR length(observacao) <= 2000);
  END IF;
END $$;

-- 2) Criar UMA função a partir do ponto (dentro do card). Idempotente: se já existe função ativa com o mesmo nome,
--    devolve o id dela. SD + guarda + exige gestor + REVOKE anon.
CREATE OR REPLACE FUNCTION public.fn_mao_obra_funcao_do_ponto_uma(p_company_id uuid, p_nome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_nome text := btrim(COALESCE(p_nome, '')); v_id uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);
  IF length(v_nome) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o nome da função (o ponto não trouxe um nome válido).');
  END IF;
  SELECT id INTO v_id FROM erp_funcao_mao_obra
   WHERE company_id = p_company_id AND lower(btrim(nome)) = lower(v_nome) AND ativo LIMIT 1;
  IF v_id IS NULL THEN
    INSERT INTO erp_funcao_mao_obra (company_id, nome, forma_pagamento, ativo, created_by)
    VALUES (p_company_id, v_nome, 'mensal', true, auth.uid())
    RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'nome', v_nome);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_funcao_do_ponto_uma(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_funcao_do_ponto_uma(uuid, text) TO authenticated, service_role;

-- 3a) Salvar a ficha gravando a observação (novo campo em p_ficha). Idêntica à versão viva + observacao.
CREATE OR REPLACE FUNCTION public.fn_mao_obra_ficha_salvar(p_company_id uuid, p_ficha jsonb, p_pessoa jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_tipo text := COALESCE(p_ficha->>'tipo', 'perfil'); v_func uuid := NULLIF(p_ficha->>'funcionario_id', '')::uuid;
  v_funcao uuid := NULLIF(p_ficha->>'funcao_id', '')::uuid; v_id uuid; c jsonb := public.fn__mao_obra_ficha_campos(p_ficha);
  aj jsonb := public.fn__mao_obra_ficha_ajustes(p_ficha); v_tem_ajuste boolean;
  v_nome_funcao text; v_vinc text := NULLIF(p_ficha->>'vinculo', ''); v_forma text := COALESCE(NULLIF(p_ficha->>'forma_pagamento', ''), 'mensal');
  v_obs text := NULLIF(btrim(COALESCE(p_ficha->>'observacao', '')), '');
  v_cpf text := regexp_replace(COALESCE(p_pessoa->>'cpf', ''), '\D', '', 'g');
  -- componentes; tela antiga (ainda aberta no navegador durante o deploy) manda salário/valor: vira componente equivalente
  v_comps jsonb := CASE
    WHEN jsonb_typeof(p_ficha->'componentes') = 'array' THEN p_ficha->'componentes'
    WHEN COALESCE(NULLIF(p_ficha->>'salario', '')::numeric, 0) > 0 THEN jsonb_build_array(jsonb_build_object('tipo', 'fixo', 'subtipo', 'mensal', 'valor', (p_ficha->>'salario')::numeric))
    WHEN COALESCE(NULLIF(p_ficha->>'valor_unidade', '')::numeric, 0) > 0 THEN jsonb_build_array(jsonb_build_object(
      'tipo', CASE WHEN p_ficha->>'vinculo' = 'diarista' THEN 'diaria' WHEN p_ficha->>'forma_pagamento' = 'hora' THEN 'fixo' ELSE 'producao' END,
      'subtipo', CASE WHEN p_ficha->>'vinculo' <> 'diarista' AND p_ficha->>'forma_pagamento' = 'hora' THEN 'hora' END,
      'valor', (p_ficha->>'valor_unidade')::numeric,
      'quantidade', CASE WHEN p_ficha->>'vinculo' = 'diarista' THEN COALESCE(NULLIF(p_ficha->>'dias_mes', '')::numeric, 22)
                         WHEN p_ficha->>'forma_pagamento' = 'hora' THEN COALESCE(NULLIF(p_ficha->>'horas_produtivas_mes', '')::numeric, 176) ELSE 0 END,
      'unidade', CASE WHEN p_ficha->>'vinculo' <> 'diarista' AND p_ficha->>'forma_pagamento' IN ('m2', 'producao') THEN 'm2' END))
    ELSE '[]'::jsonb END;
  v_fixo numeric := (SELECT sum(NULLIF(x->>'valor', '')::numeric) FROM jsonb_array_elements(v_comps) x
                     WHERE x->>'tipo' = 'fixo' AND COALESCE(x->>'subtipo', 'mensal') = 'mensal');
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  PERFORM public.fn__mao_obra_exige_gestor(p_company_id);
  IF length(COALESCE(p_ficha->>'observacao', '')) > 2000 THEN RAISE EXCEPTION 'A observação do RH tem no máximo 2.000 caracteres.'; END IF;
  SELECT nome INTO v_nome_funcao FROM erp_funcao_mao_obra WHERE id = v_funcao AND company_id = p_company_id AND ativo;
  IF v_nome_funcao IS NULL THEN RAISE EXCEPTION 'Escolha uma função ativa desta empresa.'; END IF;
  IF v_vinc IS NULL OR v_vinc NOT IN ('clt', 'clt_intermitente', 'rpa', 'pj', 'diarista') THEN RAISE EXCEPTION 'Informe o vínculo.'; END IF;
  IF NOT public.fn__mao_obra_componentes_tem_valor(jsonb_build_object('componentes', v_comps)) THEN RAISE EXCEPTION 'Informe pelo menos um componente da remuneração com valor.'; END IF;
  IF v_tipo = 'pessoa' THEN
    IF v_func IS NULL THEN
      IF length(btrim(COALESCE(p_pessoa->>'nome_completo', ''))) < 3 THEN RAISE EXCEPTION 'Informe o nome completo do funcionário.'; END IF;
      IF NOT public.fn__cpf_valido(v_cpf) THEN RAISE EXCEPTION 'CPF inválido — confira os números.'; END IF;
      IF NULLIF(p_pessoa->>'data_admissao', '') IS NULL THEN RAISE EXCEPTION 'Informe a data de admissão.'; END IF;
      IF EXISTS (SELECT 1 FROM compliance_funcionarios WHERE company_id = p_company_id AND regexp_replace(COALESCE(cpf, ''), '\D', '', 'g') = v_cpf AND COALESCE(ativo, true)) THEN
        RAISE EXCEPTION 'Já existe funcionário ativo com este CPF nesta empresa.';
      END IF;
      INSERT INTO compliance_funcionarios (company_id, nome_completo, cpf, rg, data_nascimento, email, telefone, cep, logradouro, numero, complemento,
             bairro, cidade, uf, matricula, cargo, setor, funcao, data_admissao, tipo_contrato, obra_nome, salario_base)
      VALUES (p_company_id, btrim(p_pessoa->>'nome_completo'), v_cpf,
             NULLIF(p_pessoa->>'rg', ''), NULLIF(p_pessoa->>'data_nascimento', '')::date, NULLIF(p_pessoa->>'email', ''), NULLIF(p_pessoa->>'telefone', ''),
             NULLIF(p_pessoa->>'cep', ''), NULLIF(p_pessoa->>'logradouro', ''), NULLIF(p_pessoa->>'numero', ''), NULLIF(p_pessoa->>'complemento', ''),
             NULLIF(p_pessoa->>'bairro', ''), NULLIF(p_pessoa->>'cidade', ''), NULLIF(p_pessoa->>'uf', ''), NULLIF(p_pessoa->>'matricula', ''),
             NULLIF(p_pessoa->>'cargo', ''), NULLIF(p_pessoa->>'setor', ''), v_nome_funcao, (p_pessoa->>'data_admissao')::date,
             upper(v_vinc), NULLIF(p_pessoa->>'obra_nome', ''), v_fixo)
      RETURNING id INTO v_func;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM compliance_funcionarios WHERE id = v_func AND company_id = p_company_id) THEN
        RAISE EXCEPTION 'Funcionário não encontrado nesta empresa (a ficha é da empresa que emprega).';
      END IF;
      IF EXISTS (SELECT 1 FROM erp_mao_obra_custo WHERE funcionario_id = v_func AND vigencia_fim IS NULL) THEN
        RAISE EXCEPTION 'Este funcionário já tem ficha de custo — use "Editar / reajuste".';
      END IF;
      UPDATE compliance_funcionarios SET funcao = v_nome_funcao, updated_at = now() WHERE id = v_func;
    END IF;
  ELSIF v_tipo <> 'perfil' THEN RAISE EXCEPTION 'Tipo de ficha inválido.';
  END IF;
  v_tem_ajuste := EXISTS (SELECT 1 FROM jsonb_each(aj) WHERE value <> 'null'::jsonb);
  INSERT INTO erp_mao_obra_custo (company_id, tipo, funcionario_id, funcao_id, descricao, setor, vinculo, forma_pagamento, salario, valor_unidade, dias_mes,
         beneficio_vt, beneficio_alimentacao, beneficio_saude, beneficio_seguro, beneficio_epi,
         quantidade_pessoas, horas_produtivas_mes, vigencia_inicio, motivo, observacao, mei_servico_obra,
         encargos_folha_pct_ajuste, prov_13_pct_ajuste, prov_ferias_pct_ajuste, prov_rescisao_pct_ajuste, dsr_fator_ajuste, ajuste_por, ajuste_em,
         chaves_confirmadas_por, chaves_confirmadas_em)
  VALUES (p_company_id, v_tipo, CASE WHEN v_tipo = 'pessoa' THEN v_func END, v_funcao, c->>'descricao', c->>'setor', v_vinc, v_forma,
         COALESCE(v_fixo, 0), 0, 22,
         COALESCE((c->>'beneficio_vt')::numeric, 0), COALESCE((c->>'beneficio_alimentacao')::numeric, 0),
         COALESCE((c->>'beneficio_saude')::numeric, 0), COALESCE((c->>'beneficio_seguro')::numeric, 0), COALESCE((c->>'beneficio_epi')::numeric, 0),
         CASE WHEN v_tipo = 'pessoa' THEN 1 ELSE COALESCE((c->>'quantidade_pessoas')::int, 1) END, COALESCE((c->>'horas_produtivas_mes')::numeric, 176),
         COALESCE(NULLIF(p_ficha->>'vigencia_inicio', '')::date, current_date), 'cadastro', v_obs, COALESCE((p_ficha->>'mei_servico_obra')::boolean, false),
         NULLIF(aj->>'encargos_folha_pct_ajuste', '')::numeric, NULLIF(aj->>'prov_13_pct_ajuste', '')::numeric,
         NULLIF(aj->>'prov_ferias_pct_ajuste', '')::numeric, NULLIF(aj->>'prov_rescisao_pct_ajuste', '')::numeric, NULLIF(aj->>'dsr_fator_ajuste', '')::numeric,
         CASE WHEN v_tem_ajuste THEN auth.uid() END, CASE WHEN v_tem_ajuste THEN now() END,
         CASE WHEN COALESCE((p_ficha->>'chaves_confirmadas')::boolean, false) THEN auth.uid() END, CASE WHEN COALESCE((p_ficha->>'chaves_confirmadas')::boolean, false) THEN now() END)
  RETURNING id INTO v_id;
  PERFORM public.fn__mao_obra_componentes_gravar(v_id, p_company_id, v_vinc, v_comps);
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'funcionario_id', v_func);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_ficha_salvar(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_ficha_salvar(uuid, jsonb, jsonb) TO authenticated, service_role;

-- 3b) Reajuste carrega a observação da vigência anterior e aceita a nova (quando o campo vem em p_dados).
CREATE OR REPLACE FUNCTION public.fn_mao_obra_ficha_reajustar(p_ficha_id uuid, p_dados jsonb, p_vigencia date DEFAULT CURRENT_DATE, p_motivo text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a erp_mao_obra_custo%ROWTYPE; n erp_mao_obra_custo%ROWTYPE; c jsonb := public.fn__mao_obra_ficha_campos(p_dados);
  aj jsonb := public.fn__mao_obra_ficha_ajustes(p_dados); v_vig date := COALESCE(p_vigencia, current_date); v_comps jsonb;
BEGIN
  SELECT * INTO a FROM erp_mao_obra_custo WHERE id = p_ficha_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ficha não encontrada.'; END IF;
  PERFORM public.fn__guarda_empresa(a.company_id);
  PERFORM public.fn__mao_obra_exige_gestor(a.company_id);
  IF a.vigencia_fim IS NOT NULL OR NOT a.ativo THEN RAISE EXCEPTION 'Esta ficha não está vigente.'; END IF;
  IF v_vig < a.vigencia_inicio THEN RAISE EXCEPTION 'A nova vigência não pode ser anterior à atual (%).', a.vigencia_inicio; END IF;
  IF length(COALESCE(p_dados->>'observacao', '')) > 2000 THEN RAISE EXCEPTION 'A observação do RH tem no máximo 2.000 caracteres.'; END IF;
  IF c ? 'funcao_id' AND NOT EXISTS (SELECT 1 FROM erp_funcao_mao_obra WHERE id = (c->>'funcao_id')::uuid AND company_id = a.company_id AND ativo) THEN
    RAISE EXCEPTION 'Escolha uma função ativa desta empresa.';
  END IF;
  -- componentes: os informados, ou os da vigência anterior
  v_comps := CASE WHEN jsonb_typeof(p_dados->'componentes') = 'array' THEN p_dados->'componentes'
                  ELSE (SELECT COALESCE(jsonb_agg(to_jsonb(x) - ARRAY['id', 'ficha_id', 'company_id', 'created_at', 'chaves_ajustadas'] ORDER BY x.ordem), '[]'::jsonb)
                          FROM erp_mao_obra_componente x WHERE x.ficha_id = a.id) END;
  IF jsonb_array_length(v_comps) = 0 AND a.salario > 0 THEN
    v_comps := jsonb_build_array(jsonb_build_object('tipo', 'fixo', 'subtipo', 'mensal', 'valor', a.salario));  -- ficha antiga
  END IF;
  IF NOT public.fn__mao_obra_componentes_tem_valor(jsonb_build_object('componentes', v_comps)) THEN
    RAISE EXCEPTION 'Informe pelo menos um componente da remuneração com valor.';
  END IF;
  n := jsonb_populate_record(a, c || aj || jsonb_strip_nulls(jsonb_build_object('vinculo', p_dados->>'vinculo', 'mei_servico_obra', p_dados->'mei_servico_obra')));
  n.id := gen_random_uuid(); n.vigencia_inicio := v_vig; n.vigencia_fim := NULL; n.conferido := false; n.conferido_por := NULL; n.conferido_em := NULL;
  n.motivo := COALESCE(NULLIF(btrim(p_motivo), ''), 'reajuste'); n.created_at := now(); n.created_by := auth.uid();
  IF p_dados ? 'observacao' THEN n.observacao := NULLIF(btrim(p_dados->>'observacao'), ''); END IF;  -- edita a observação; ausente = mantém a anterior
  n.salario := COALESCE((SELECT sum(NULLIF(x->>'valor', '')::numeric) FROM jsonb_array_elements(v_comps) x WHERE x->>'tipo' = 'fixo' AND COALESCE(x->>'subtipo', 'mensal') = 'mensal'), 0);
  n.chaves_confirmadas_por := CASE WHEN COALESCE((p_dados->>'chaves_confirmadas')::boolean, false) THEN auth.uid() END;
  n.chaves_confirmadas_em := CASE WHEN COALESCE((p_dados->>'chaves_confirmadas')::boolean, false) THEN now() END;
  IF a.tipo = 'pessoa' THEN n.quantidade_pessoas := 1; END IF;
  IF (n.encargos_folha_pct_ajuste, n.prov_13_pct_ajuste, n.prov_ferias_pct_ajuste, n.prov_rescisao_pct_ajuste, n.dsr_fator_ajuste)
     IS DISTINCT FROM (a.encargos_folha_pct_ajuste, a.prov_13_pct_ajuste, a.prov_ferias_pct_ajuste, a.prov_rescisao_pct_ajuste, a.dsr_fator_ajuste) THEN
    IF COALESCE(n.encargos_folha_pct_ajuste, n.prov_13_pct_ajuste, n.prov_ferias_pct_ajuste, n.prov_rescisao_pct_ajuste, n.dsr_fator_ajuste) IS NULL THEN
      n.ajuste_por := NULL; n.ajuste_em := NULL;          -- voltou ao padrão
    ELSE n.ajuste_por := auth.uid(); n.ajuste_em := now(); END IF;
  END IF;
  IF v_vig = a.vigencia_inicio THEN
    UPDATE erp_mao_obra_custo SET vigencia_fim = v_vig, ativo = false WHERE id = a.id;
  ELSE
    UPDATE erp_mao_obra_custo SET vigencia_fim = v_vig - 1 WHERE id = a.id;
  END IF;
  INSERT INTO erp_mao_obra_custo SELECT n.*;
  PERFORM public.fn__mao_obra_componentes_gravar(n.id, a.company_id, n.vinculo, v_comps);
  IF a.tipo = 'pessoa' AND c ? 'funcao_id' THEN
    UPDATE compliance_funcionarios SET funcao = (SELECT nome FROM erp_funcao_mao_obra WHERE id = n.funcao_id), updated_at = now() WHERE id = a.funcionario_id;
  END IF;
  PERFORM public.fn__mao_obra_sync_catalogo(a.funcao_id);
  IF n.funcao_id <> a.funcao_id THEN PERFORM public.fn__mao_obra_sync_catalogo(n.funcao_id); END IF;
  RETURN jsonb_build_object('ok', true, 'id', n.id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_ficha_reajustar(uuid, jsonb, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_ficha_reajustar(uuid, jsonb, date, text) TO authenticated, service_role;

-- 4a) Listar: expõe a observação e quem conferiu (nome) por ficha — só para quem vê individual (LGPD).
CREATE OR REPLACE FUNCTION public.fn_mao_obra_listar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_pode boolean; v_enc jsonb; v_funcoes jsonb; v_equipe jsonb; v_encerradas jsonb;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  v_pode := public.fn__mao_obra_pode_ver_individual(p_company_id);
  v_enc := public.fn_mao_obra_encargos_vigentes(p_company_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', f.id, 'nome', f.nome, 'cbo', f.cbo, 'forma_pagamento', f.forma_pagamento, 'unidade_producao', f.unidade_producao,
           'custo_hora_manual', f.custo_hora_manual, 'he50_horas_padrao', f.he50_horas_padrao, 'he100_horas_padrao', f.he100_horas_padrao, 'custo_hora_usa_he', f.custo_hora_usa_he, 'unida_a_id', f.unida_a_id, 'ativo', f.ativo,
           'unida_a_nome', (SELECT u.nome FROM erp_funcao_mao_obra u WHERE u.id = f.unida_a_id),
           'migrada_de', f.projetos_mao_obra_id, 'custo', public.fn_funcao_custo_hora(f.id),
           -- LGPD: salário sugerido só para quem vê salário (média de poucas pessoas revelaria o salário de alguém)
           'salario_sugerido', CASE WHEN v_pode THEN public.fn__mao_obra_salario_sugerido(f.id, v_enc) END) ORDER BY f.ativo DESC, f.nome), '[]'::jsonb)
    INTO v_funcoes FROM erp_funcao_mao_obra f WHERE f.company_id = p_company_id;
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'nome'), '[]'::jsonb) INTO v_equipe FROM (
    SELECT jsonb_build_object('id', k.id, 'grupo_id', k.grupo_id, 'tipo', k.tipo, 'funcionario_id', k.funcionario_id,
      'nome', CASE WHEN k.tipo = 'pessoa' THEN cf.nome_completo ELSE COALESCE(k.descricao, fn.nome || ' (perfil padrão)') END,
      'funcao_id', k.funcao_id, 'funcao', fn.nome, 'vinculo', k.vinculo, 'forma_pagamento', k.forma_pagamento, 'setor', COALESCE(k.setor, cf.setor),
      'quantidade_pessoas', k.quantidade_pessoas, 'horas_produtivas_mes', k.horas_produtivas_mes,
      'vigencia_inicio', k.vigencia_inicio, 'conferido', k.conferido, 'conferido_em', k.conferido_em, 'ativo', k.ativo,
      'matricula', cf.matricula, 'data_admissao', cf.data_admissao, 'chaves_confirmadas', k.chaves_confirmadas_em IS NOT NULL,
      'observacao', CASE WHEN v_pode THEN k.observacao END,
      'conferido_por_nome', CASE WHEN v_pode AND k.conferido_por IS NOT NULL THEN (SELECT COALESCE(NULLIF(btrim(u.full_name), ''), u.email) FROM users u WHERE u.id = k.conferido_por) END,
      'ficha', CASE WHEN v_pode THEN public.fn__mao_obra_ficha_json(k.id) - ARRAY['company_id', 'created_by', 'conferido_por', 'ajuste_por', 'chaves_confirmadas_por'] END,
      'ajuste_por_nome', CASE WHEN v_pode AND k.ajuste_por IS NOT NULL THEN (SELECT COALESCE(NULLIF(btrim(u.full_name), ''), u.email) FROM users u WHERE u.id = k.ajuste_por) END,
      'custo', CASE WHEN v_pode THEN public.fn_mao_obra_custo_calcular(public.fn__mao_obra_ficha_json(k.id), public.fn_mao_obra_encargos_vigentes(k.company_id)) END) x
    FROM erp_mao_obra_custo k
    JOIN erp_funcao_mao_obra fn ON fn.id = k.funcao_id
    LEFT JOIN compliance_funcionarios cf ON cf.id = k.funcionario_id
   WHERE k.company_id = p_company_id AND k.vigencia_fim IS NULL) z;
  -- fichas encerradas (vigencia_fim preenchida): só identificação e motivo, sem custo — para oferecer Restaurar
  SELECT COALESCE(jsonb_agg(y ORDER BY y->>'vigencia_fim' DESC), '[]'::jsonb) INTO v_encerradas FROM (
    SELECT jsonb_build_object('id', k.id, 'grupo_id', k.grupo_id, 'tipo', k.tipo,
      'nome', CASE WHEN k.tipo = 'pessoa' THEN cf.nome_completo ELSE COALESCE(k.descricao, fn.nome || ' (perfil padrão)') END,
      'funcao', fn.nome, 'vinculo', k.vinculo, 'vigencia_inicio', k.vigencia_inicio, 'vigencia_fim', k.vigencia_fim,
      'motivo', k.motivo, 'quantidade_pessoas', k.quantidade_pessoas,
      'ajuste_por_nome', CASE WHEN k.ajuste_por IS NOT NULL THEN (SELECT COALESCE(NULLIF(btrim(u.full_name), ''), u.email) FROM users u WHERE u.id = k.ajuste_por) END) y
    FROM erp_mao_obra_custo k
    JOIN erp_funcao_mao_obra fn ON fn.id = k.funcao_id
    LEFT JOIN compliance_funcionarios cf ON cf.id = k.funcionario_id
   WHERE k.company_id = p_company_id AND k.vigencia_fim IS NOT NULL) w;
  IF v_pode AND auth.uid() IS NOT NULL THEN
    INSERT INTO erp_mao_obra_acesso_log (company_id, user_id, ficha_id, grupo_id, origem)
    SELECT k.company_id, auth.uid(), k.id, k.grupo_id, 'lista' FROM erp_mao_obra_custo k
     WHERE k.company_id = p_company_id AND k.vigencia_fim IS NULL;
  END IF;
  RETURN jsonb_build_object('pode_ver_individual', v_pode, 'encargos', v_enc, 'funcoes', v_funcoes, 'equipe', v_equipe, 'encerradas', v_encerradas);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_listar(uuid) TO authenticated, service_role;

-- 4b) Histórico de versões: expõe a observação de cada vigência.
CREATE OR REPLACE FUNCTION public.fn_mao_obra_ficha_historico(p_grupo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM erp_mao_obra_custo WHERE grupo_id = p_grupo_id LIMIT 1;
  IF v_company IS NULL THEN RETURN '[]'::jsonb; END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF NOT public.fn__mao_obra_pode_ver_individual(v_company) THEN RAISE EXCEPTION 'Só gestor ou financeiro da empresa vê o histórico de custo.' USING ERRCODE = '42501'; END IF;
  IF auth.uid() IS NOT NULL THEN
    INSERT INTO erp_mao_obra_acesso_log (company_id, user_id, ficha_id, grupo_id, origem)
    SELECT k.company_id, auth.uid(), k.id, k.grupo_id, 'historico' FROM erp_mao_obra_custo k WHERE k.grupo_id = p_grupo_id;
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('vigencia_inicio', k.vigencia_inicio, 'vigencia_fim', k.vigencia_fim, 'salario', k.salario,
            'valor_unidade', k.valor_unidade, 'motivo', k.motivo, 'observacao', k.observacao, 'conferido', k.conferido,
            'custo', public.fn_mao_obra_custo_calcular(public.fn__mao_obra_ficha_json(k.id), public.fn_mao_obra_encargos_vigentes(k.company_id, k.vigencia_inicio))) ORDER BY k.vigencia_inicio DESC), '[]'::jsonb)
            FROM erp_mao_obra_custo k WHERE k.grupo_id = p_grupo_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_mao_obra_ficha_historico(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_ficha_historico(uuid) TO authenticated, service_role;

-- 5) Ajuda "?" (RD-95) dos campos/ações novos da ficha.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('projetos.mao_obra.ficha.observacao', '/dashboard/industrial/rh/pessoas', 'Pessoas e custo', 'Observação do RH',
  'Uma anotação livre do RH sobre esta pessoa ou perfil (contexto, pendência, combinado) — até 2.000 caracteres.',
  'Guarda o contexto junto da ficha: aparece na lista (ícone 💬) e no histórico de cada versão. É separada do "Motivo", que explica um reajuste.',
  'Aguardando exame admissional. / Salário combinado na contratação, confirmar no 1º mês.',
  'Não use para o motivo de um reajuste: para isso há o campo "Motivo".', 'industrial', 50, 'publicado'),
 ('projetos.mao_obra.ficha.criar_funcao_ponto', '/dashboard/industrial/rh/pessoas', 'Pessoas e custo', 'Criar a função vinda do ponto',
  'Cria aqui mesmo a função que o ponto registrou para esta pessoa (ex.: "Operador de máquinas"), sem sair da ficha, e já a seleciona.',
  'Sem função cadastrada a ficha não grava e os dados se perdem; este atalho resolve dentro do próprio card.',
  'O ponto diz "Operador de máquinas" e não há função igual → um toque cria e seleciona.',
  'Se já existe uma função com esse nome, ela é reaproveitada (não duplica).', 'industrial', 51, 'publicado')
ON CONFLICT (chave) DO NOTHING;
