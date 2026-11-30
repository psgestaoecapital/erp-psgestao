-- Hub · Tabela de preço (tela 329 /dashboard/projetos/tabelas-preco) — GAP 1 do PDCA (bae16415):
-- "Tabela contratada: REAJUSTE POR ÍNDICE e VERSÕES com diferença visível".
-- Aditivo: duas tabelas novas (versão + snapshot do item antes/depois) e dois RPCs (aplicar reajuste · listar versões).
-- NUNCA apaga faixa; o reajuste atualiza o preço vigente da faixa e guarda o preço anterior na versão (diff visível).
-- Índice puxado da série canônica public.indice_economico_serie (sem cadastro paralelo). RLS por empresa, REVOKE anon.
-- Idempotente (CREATE IF NOT EXISTS / CREATE OR REPLACE / ajuda ON CONFLICT DO NOTHING).

-- ───────────────────────────── 1) Tabelas ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.erp_tabela_preco_versao (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL REFERENCES public.companies(id),
  tabela_id        uuid NOT NULL REFERENCES public.erp_tabela_preco_cliente(id) ON DELETE CASCADE,
  versao           int  NOT NULL,                       -- 1,2,3… por tabela
  indice           text,                                -- 'IGP-M','INCC-M','IPCA'… ou NULL (reajuste manual por %)
  competencia_base date,                                -- competência do número-índice base (quando por índice)
  competencia_novo date,                                -- competência do número-índice novo (quando por índice)
  percentual       numeric(10,4) NOT NULL,              -- % aplicado (ex.: 7.5 = +7,5%; negativo = deflação)
  motivo           text,
  vigencia_inicio  date NOT NULL DEFAULT current_date,  -- a partir de quando o preço reajustado vale
  itens_afetados   int  NOT NULL DEFAULT 0,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  criado_por       uuid DEFAULT auth.uid(),
  CHECK (percentual > -100)                             -- não zera nem inverte o preço
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_tp_versao ON public.erp_tabela_preco_versao (tabela_id, versao);
CREATE INDEX IF NOT EXISTS ix_tp_versao_company ON public.erp_tabela_preco_versao (company_id, tabela_id);

CREATE TABLE IF NOT EXISTS public.erp_tabela_preco_versao_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id),
  versao_id     uuid NOT NULL REFERENCES public.erp_tabela_preco_versao(id) ON DELETE CASCADE,
  item_id       uuid REFERENCES public.erp_tabela_preco_item(id) ON DELETE SET NULL,
  servico_ref   text NOT NULL,
  servico_nome  text NOT NULL,
  faixa_de      numeric(15,3),
  faixa_ate     numeric(15,3),
  preco_antigo  numeric(15,4) NOT NULL,
  preco_novo    numeric(15,4) NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_tp_versao_item ON public.erp_tabela_preco_versao_item (versao_id);

-- ───────────────────────────── 2) RLS (leitura por empresa; escrita só por RPC) ─────────────────────────────
DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['erp_tabela_preco_versao','erp_tabela_preco_versao_item'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())', t || '_select', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, PUBLIC', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
  END LOOP;
END $rls$;

-- ───────────────────────────── 3) RPC: aplicar reajuste (por índice ou por % manual) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_tabela_preco_reajustar(
  p_tabela_id        uuid,
  p_percentual       numeric DEFAULT NULL,
  p_indice           text    DEFAULT NULL,
  p_competencia_base date    DEFAULT NULL,
  p_competencia_novo date    DEFAULT NULL,
  p_motivo           text    DEFAULT NULL,
  p_vigencia_inicio  date    DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $$
DECLARE
  v_co      uuid;
  v_pct     numeric;
  v_base    numeric;
  v_novo    numeric;
  v_versao  int;
  v_vid     uuid;
  v_vig     date := COALESCE(p_vigencia_inicio, current_date);
  v_n       int := 0;
  r         record;
  v_preco_novo numeric;
BEGIN
  SELECT company_id INTO v_co FROM public.erp_tabela_preco_cliente WHERE id = p_tabela_id;
  IF v_co IS NULL THEN RAISE EXCEPTION 'Contrato não encontrado.'; END IF;
  PERFORM public.fn__guarda_empresa(v_co);
  IF NOT public.fn_tabela_preco_pode_gravar(v_co) THEN
    RAISE EXCEPTION 'Seu perfil é de consulta: o reajuste fica com o administrativo.' USING ERRCODE = '42501';
  END IF;

  -- Percentual: por índice (duas competências da série canônica) OU informado à mão.
  IF p_indice IS NOT NULL AND btrim(p_indice) <> '' AND p_competencia_base IS NOT NULL AND p_competencia_novo IS NOT NULL THEN
    SELECT numero_indice INTO v_base FROM public.indice_economico_serie
      WHERE company_id = v_co AND upper(btrim(indice)) = upper(btrim(p_indice))
        AND competencia = p_competencia_base AND deleted_at IS NULL;
    SELECT numero_indice INTO v_novo FROM public.indice_economico_serie
      WHERE company_id = v_co AND upper(btrim(indice)) = upper(btrim(p_indice))
        AND competencia = p_competencia_novo AND deleted_at IS NULL;
    IF v_base IS NULL OR v_novo IS NULL THEN
      RAISE EXCEPTION 'Número-índice de % não encontrado para uma das competências. Cadastre a série antes de reajustar por índice.', p_indice;
    END IF;
    v_pct := round((v_novo / v_base - 1) * 100, 4);
  ELSIF p_percentual IS NOT NULL THEN
    v_pct := round(p_percentual, 4);
  ELSE
    RAISE EXCEPTION 'Informe o índice com as duas competências (base e nova) ou um percentual de reajuste.';
  END IF;

  IF v_pct <= -100 THEN RAISE EXCEPTION 'O reajuste não pode zerar ou inverter o preço (percentual <= -100%%).'; END IF;

  SELECT COALESCE(max(versao), 0) + 1 INTO v_versao FROM public.erp_tabela_preco_versao WHERE tabela_id = p_tabela_id;

  INSERT INTO public.erp_tabela_preco_versao
    (company_id, tabela_id, versao, indice, competencia_base, competencia_novo, percentual, motivo, vigencia_inicio)
  VALUES (v_co, p_tabela_id, v_versao, NULLIF(btrim(COALESCE(p_indice,'')),''), p_competencia_base, p_competencia_novo, v_pct, NULLIF(btrim(COALESCE(p_motivo,'')),''), v_vig)
  RETURNING id INTO v_vid;

  FOR r IN
    SELECT id, servico_ref, servico_nome, faixa_de, faixa_ate, preco_base
      FROM public.erp_tabela_preco_item
     WHERE tabela_id = p_tabela_id AND deleted_at IS NULL
  LOOP
    v_preco_novo := round(r.preco_base * (1 + v_pct / 100), 4);
    IF v_preco_novo < 0 THEN v_preco_novo := 0; END IF;
    INSERT INTO public.erp_tabela_preco_versao_item
      (company_id, versao_id, item_id, servico_ref, servico_nome, faixa_de, faixa_ate, preco_antigo, preco_novo)
    VALUES (v_co, v_vid, r.id, r.servico_ref, r.servico_nome, r.faixa_de, r.faixa_ate, r.preco_base, v_preco_novo);
    UPDATE public.erp_tabela_preco_item SET preco_base = v_preco_novo WHERE id = r.id;
    v_n := v_n + 1;
  END LOOP;

  IF v_n = 0 THEN
    RAISE EXCEPTION 'O contrato não tem faixas para reajustar. Cadastre as faixas antes.';
  END IF;

  UPDATE public.erp_tabela_preco_versao SET itens_afetados = v_n WHERE id = v_vid;

  INSERT INTO public.audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
  VALUES (v_co, auth.uid(), 'erp_tabela_preco_versao', v_vid::text, 'reajuste',
          jsonb_build_object('tabela_id', p_tabela_id, 'versao', v_versao, 'indice', p_indice,
                             'percentual', v_pct, 'itens', v_n, 'vigencia_inicio', v_vig));

  RETURN jsonb_build_object('ok', true, 'id', v_vid, 'versao', v_versao, 'percentual', v_pct, 'itens', v_n);
END $$;

REVOKE ALL ON FUNCTION public.fn_tabela_preco_reajustar(uuid, numeric, text, date, date, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_tabela_preco_reajustar(uuid, numeric, text, date, date, text, date) TO authenticated, service_role;

-- ───────────────────────────── 4) RPC: listar versões com a diferença (antigo → novo) ─────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_tabela_preco_versoes(p_tabela_id uuid)
  RETURNS jsonb
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE(jsonb_agg(v ORDER BY (v->>'versao')::int DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'id', ve.id, 'versao', ve.versao, 'indice', ve.indice,
      'competencia_base', ve.competencia_base, 'competencia_novo', ve.competencia_novo,
      'percentual', ve.percentual, 'motivo', ve.motivo,
      'vigencia_inicio', ve.vigencia_inicio, 'itens_afetados', ve.itens_afetados, 'criado_em', ve.criado_em,
      'itens', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'servico_ref', vi.servico_ref, 'servico_nome', vi.servico_nome,
                 'faixa_de', vi.faixa_de, 'faixa_ate', vi.faixa_ate,
                 'preco_antigo', vi.preco_antigo, 'preco_novo', vi.preco_novo)
               ORDER BY vi.servico_nome, vi.faixa_de)
        FROM public.erp_tabela_preco_versao_item vi WHERE vi.versao_id = ve.id), '[]'::jsonb)
    ) AS v
    FROM public.erp_tabela_preco_versao ve
    WHERE ve.tabela_id = p_tabela_id
      AND (ve.company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
  ) s;
$$;

REVOKE ALL ON FUNCTION public.fn_tabela_preco_versoes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_tabela_preco_versoes(uuid) TO authenticated, service_role;

-- ───────────────────────────── 5) RD-95: "?" dos campos novos ─────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status) VALUES
 ('hub.tabela_preco.reajuste', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Reajustar contrato',
  'Nada a preencher: é o bloco que reajusta os preços do contrato por um índice (IGP-M, INCC, IPCA…) ou por um percentual informado à mão.',
  'Atualiza de uma vez o preço de todas as faixas do contrato, guardando uma versão com o antes/depois (diferença visível). O preço anterior fica registrado na versão — nenhuma faixa é apagada.',
  'Virada de ano: aplicar o IGP-M acumulado do período para repor a inflação do contrato.',
  'Reajuste é cumulativo: aplicar duas vezes soma os dois percentuais. Confira a versão anterior antes de aplicar de novo.',
  'hub_projetos', 345, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_modo', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Como reajustar',
  'Escolha "Por índice econômico" para puxar o percentual da série (IGP-M, INCC…) ou "Percentual à mão" para digitar o reajuste direto.',
  'Define de onde vem o percentual do reajuste: calculado pela variação do índice entre duas competências, ou informado por você.',
  'Por índice econômico quando o contrato prevê IGP-M; percentual à mão quando o reajuste foi um valor negociado.',
  'Sem índice cadastrado na empresa, só o percentual à mão fica disponível.',
  'hub_projetos', 344, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_indice', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Índice de reajuste',
  'Escolha o índice econômico já cadastrado na empresa (IGP-M, INCC-M, IPCA, CUB…). Deixe em "Percentual à mão" para digitar o % direto.',
  'O índice vem da série econômica da empresa (número-índice por mês). O sistema calcula o percentual pela razão entre a competência nova e a base — sem cadastro paralelo de índice.',
  'IGP-M, conforme a cláusula de reajuste do contrato.',
  'Índice sem número-índice cadastrado nas duas competências não reajusta: cadastre a série do índice antes.',
  'hub_projetos', 346, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_competencia_base', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Competência base',
  'O mês de referência do índice no início do período (a última vez que o contrato foi reajustado, ou a assinatura).',
  'É o ponto de partida do índice. O reajuste é a variação do número-índice entre a competência base e a nova.',
  '01/2026 (reajuste anterior).',
  'Base depois da competência nova inverte o cálculo: a base é sempre o mês mais antigo.',
  'hub_projetos', 347, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_competencia_novo', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Competência nova',
  'O mês de referência do índice no fim do período (normalmente o mês do reajuste atual).',
  'Fecha o período do índice. A variação do número-índice entre a base e esta competência vira o percentual do reajuste.',
  '01/2027.',
  'Competência sem número-índice cadastrado não reajusta: lance a série do mês antes.',
  'hub_projetos', 348, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_percentual', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Percentual (à mão)',
  'Quando não usar índice, o percentual de reajuste a aplicar em todas as faixas. Aceita negativo (deflação).',
  'Multiplica o preço de cada faixa por (1 + %/100). Use quando o reajuste foi negociado em número fechado, sem índice.',
  '7,5 para +7,5%.',
  'Não pode ser -100% ou menos (zeraria/inverteria o preço). Percentual e índice não se usam juntos: escolha um.',
  'hub_projetos', 349, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_motivo', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Motivo do reajuste',
  'Uma linha explicando o reajuste (cláusula, acordo, aditivo). Opcional, mas recomendado para o histórico.',
  'Fica guardado na versão e aparece no histórico — explica por que o preço mudou de uma versão para a outra.',
  'Reajuste anual IGP-M, cláusula 7ª do contrato.',
  'Deixar vazio não impede o reajuste, mas o histórico fica sem explicação.',
  'hub_projetos', 350, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_vigencia', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Vigência a partir de',
  'A data a partir da qual o preço reajustado vale. Em branco, assume hoje.',
  'Registra desde quando a versão nova passa a valer; serve de referência no histórico do contrato.',
  '01/01/2027.',
  'O reajuste já atualiza o preço vigente das faixas na hora; a data é o registro de quando passou a valer.',
  'hub_projetos', 351, 1, 'publicado'),
 ('hub.tabela_preco.reajuste_aplicar', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Aplicar reajuste',
  'Nada a preencher: confirma o reajuste e cria uma nova versão do contrato.',
  'Atualiza o preço de todas as faixas e grava a versão com o antes/depois. A ação é rastreável (fica quem aplicou e quando).',
  'Depois de escolher o índice e as competências (ou o percentual), clique para aplicar.',
  'O reajuste é cumulativo e não tem "desfazer" automático: confira o percentual antes de confirmar.',
  'hub_projetos', 352, 1, 'publicado'),
 ('hub.tabela_preco.versoes', '/dashboard/projetos/tabelas-preco', 'Contrato de preços', 'Histórico de versões',
  'Nada a preencher: é a lista das versões do contrato, cada reajuste com a diferença de preço faixa a faixa.',
  'Mostra a evolução do preço do contrato ao longo dos reajustes — qual índice, qual percentual, quando passou a valer e o preço antigo → novo de cada faixa.',
  'Conferir quanto subiu cada serviço no reajuste de janeiro.',
  'A versão guarda a foto do reajuste; o preço que vale hoje é sempre o da faixa atual no topo da tela.',
  'hub_projetos', 353, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
