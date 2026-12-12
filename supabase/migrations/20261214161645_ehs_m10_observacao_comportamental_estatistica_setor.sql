-- PS EHS · M10 Campo · req 1596e38b "Observação comportamental: Estatística por setor" (onda E3/E7, baseline ausente)
-- Observação comportamental (BBS): o observador registra se o comportamento visto foi SEGURO ou ABAIXO DO PADRÃO,
-- por setor e categoria. O requisito essencial é a ESTATÍSTICA POR SETOR (quantas observações, quantas abaixo do
-- padrão e o % por setor), que orienta onde atuar. Esta fatia abre a camada de dados do zero:
--   tabela ehs_observacao_comportamental + CRUD guardado + função de estatística por setor + ajuda (RD-95).
-- A UI (registro no campo + painel da estatística) entra na fatia 2. Aditiva e idempotente: tabela/índices/funções/
-- policy NOVOS; RLS por empresa, REVOKE anon/PUBLIC; escrita só por RPC guardada (SECURITY DEFINER valida a empresa).
-- RD-98: exclusão lógica com rastro. Dado de demonstração só nas empresas DEMO (guardado por is_demo). Não altera nem
-- apaga dado de cliente real. Code: auditor_pdca_1

-- 1) Observação comportamental
CREATE TABLE IF NOT EXISTS public.ehs_observacao_comportamental (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  observado_em date NOT NULL DEFAULT current_date,
  setor text,                                    -- texto livre (mesma convenção de ehs_dds/ehs_incidente)
  observador text,
  local_texto text,
  classificacao text NOT NULL CHECK (classificacao IN ('seguro','abaixo_do_padrao')),
  categoria text,                                 -- ex.: EPI, procedimento, ergonomia, organização, reação das pessoas
  descricao text,
  acao_imediata text,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz, excluido_por uuid, excluido_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_obs_comportamental_empresa
  ON public.ehs_observacao_comportamental(company_id, observado_em DESC) WHERE ativo;
CREATE INDEX IF NOT EXISTS ix_ehs_obs_comportamental_setor
  ON public.ehs_observacao_comportamental(company_id, setor) WHERE ativo;

ALTER TABLE public.ehs_observacao_comportamental ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_observacao_comportamental FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_observacao_comportamental TO authenticated;
DROP POLICY IF EXISTS ehs_obs_comportamental_sel_por_empresa ON public.ehs_observacao_comportamental;
CREATE POLICY ehs_obs_comportamental_sel_por_empresa ON public.ehs_observacao_comportamental
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Salvar (incluir/editar) — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_obs_comportamental_salvar(p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_classif text := NULLIF(btrim(coalesce(p_dados->>'classificacao','')),'');
  v_dono uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_classif IS NULL OR v_classif NOT IN ('seguro','abaixo_do_padrao') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'classificacao_invalida'); END IF;

  IF v_id IS NULL THEN
    INSERT INTO ehs_observacao_comportamental
      (company_id, observado_em, setor, observador, local_texto, classificacao, categoria, descricao, acao_imediata, criado_por)
    VALUES
      (v_comp,
       coalesce(NULLIF(p_dados->>'observado_em','')::date, current_date),
       NULLIF(btrim(coalesce(p_dados->>'setor','')),''),
       NULLIF(btrim(coalesce(p_dados->>'observador','')),''),
       NULLIF(btrim(coalesce(p_dados->>'local_texto','')),''),
       v_classif,
       NULLIF(btrim(coalesce(p_dados->>'categoria','')),''),
       NULLIF(btrim(coalesce(p_dados->>'descricao','')),''),
       NULLIF(btrim(coalesce(p_dados->>'acao_imediata','')),''),
       auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_dono FROM ehs_observacao_comportamental WHERE id = v_id AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
    UPDATE ehs_observacao_comportamental SET
      observado_em = coalesce(NULLIF(p_dados->>'observado_em','')::date, observado_em),
      setor = NULLIF(btrim(coalesce(p_dados->>'setor','')),''),
      observador = NULLIF(btrim(coalesce(p_dados->>'observador','')),''),
      local_texto = NULLIF(btrim(coalesce(p_dados->>'local_texto','')),''),
      classificacao = v_classif,
      categoria = NULLIF(btrim(coalesce(p_dados->>'categoria','')),''),
      descricao = NULLIF(btrim(coalesce(p_dados->>'descricao','')),''),
      acao_imediata = NULLIF(btrim(coalesce(p_dados->>'acao_imediata','')),''),
      atualizado_em = now()
    WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_obs_comportamental_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_obs_comportamental_salvar(jsonb) TO authenticated;

-- 3) Listar (período opcional) — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_obs_comportamental_listar(p_company_id uuid, p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'observado_em', o.observado_em, 'setor', o.setor, 'observador', o.observador,
      'local_texto', o.local_texto, 'classificacao', o.classificacao, 'categoria', o.categoria,
      'descricao', o.descricao, 'acao_imediata', o.acao_imediata
    ) ORDER BY o.observado_em DESC, o.criado_em DESC), '[]'::jsonb)
    INTO v
    FROM ehs_observacao_comportamental o
   WHERE o.company_id = p_company_id AND o.ativo
     AND (p_de IS NULL OR o.observado_em >= p_de)
     AND (p_ate IS NULL OR o.observado_em <= p_ate);
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_obs_comportamental_listar(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_obs_comportamental_listar(uuid, date, date) TO authenticated;

-- 4) Excluir (lógico, rastro, motivo obrigatório — RD-98)
CREATE OR REPLACE FUNCTION public.fn_ehs_obs_comportamental_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_observacao_comportamental WHERE id = p_id AND ativo;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_observacao_comportamental
     SET ativo = false, excluido_em = now(), excluido_por = auth.uid(), excluido_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_obs_comportamental_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_obs_comportamental_excluir(uuid, text) TO authenticated;

-- 5) ESTATÍSTICA POR SETOR (o requisito essencial): total, abaixo do padrão e % por setor
CREATE OR REPLACE FUNCTION public.fn_ehs_obs_comportamental_estatistica_setor(p_company_id uuid, p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_tot int; v_abaixo int;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT
    coalesce(jsonb_agg(jsonb_build_object(
      'setor', s.setor, 'total', s.total, 'seguros', s.seguros, 'abaixo_do_padrao', s.abaixo,
      'pct_abaixo', CASE WHEN s.total > 0 THEN round((s.abaixo::numeric / s.total) * 100, 1) ELSE 0 END
    ) ORDER BY s.abaixo DESC, s.total DESC), '[]'::jsonb)
  INTO v
  FROM (
    SELECT coalesce(NULLIF(btrim(o.setor),''),'Sem setor') AS setor,
           count(*) AS total,
           count(*) FILTER (WHERE o.classificacao='seguro') AS seguros,
           count(*) FILTER (WHERE o.classificacao='abaixo_do_padrao') AS abaixo
      FROM ehs_observacao_comportamental o
     WHERE o.company_id = p_company_id AND o.ativo
       AND (p_de IS NULL OR o.observado_em >= p_de)
       AND (p_ate IS NULL OR o.observado_em <= p_ate)
     GROUP BY 1
  ) s;
  SELECT count(*), count(*) FILTER (WHERE classificacao='abaixo_do_padrao')
    INTO v_tot, v_abaixo
    FROM ehs_observacao_comportamental
   WHERE company_id = p_company_id AND ativo
     AND (p_de IS NULL OR observado_em >= p_de) AND (p_ate IS NULL OR observado_em <= p_ate);
  RETURN jsonb_build_object('ok', true, 'por_setor', v, 'total', coalesce(v_tot,0), 'abaixo_do_padrao', coalesce(v_abaixo,0));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_obs_comportamental_estatistica_setor(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_obs_comportamental_estatistica_setor(uuid, date, date) TO authenticated;

-- 6) "?" de ajuda (RD-95)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.obs_comportamental.classificacao', '/dashboard/ehs/observacao-comportamental', 'Observação comportamental',
   'Classificação do comportamento',
   'Marque se o comportamento observado foi "seguro" ou "abaixo do padrão". É o dado que alimenta a estatística.',
   'Mede quanto do comportamento observado está dentro do padrão de segurança, por setor.',
   'Operador usando o EPI correto: seguro. Subir sem cinto: abaixo do padrão.',
   'Deixar sem classificar — a observação não entra na estatística.',
   'compliance', 50, 'publicado'),
  ('ehs.obs_comportamental.setor', '/dashboard/ehs/observacao-comportamental', 'Observação comportamental',
   'Setor observado',
   'Setor/área onde a observação foi feita. A estatística agrupa por setor; sem setor, entra em "Sem setor".',
   'Mostra em quais setores há mais comportamento abaixo do padrão, para priorizar a atuação.',
   'Produção, Expedição, Manutenção.',
   'Escrever o setor de formas diferentes (ex.: "Produção" e "producao") divide a estatística.',
   'compliance', 51, 'publicado'),
  ('ehs.obs_comportamental.categoria', '/dashboard/ehs/observacao-comportamental', 'Observação comportamental',
   'Categoria',
   'Tipo do comportamento observado (EPI, procedimento, ergonomia, organização, reação das pessoas).',
   'Agrupa as observações por tema, além do setor.',
   'EPI, Procedimento, Ergonomia.',
   'Misturar categoria com descrição livre.',
   'compliance', 52, 'publicado'),
  ('ehs.obs_comportamental.estatistica_setor', '/dashboard/ehs/observacao-comportamental', 'Observação comportamental',
   'Estatística por setor',
   'Painel automático: total de observações, quantas abaixo do padrão e o % por setor no período. Não se preenche — é calculado.',
   'Aponta onde o risco comportamental está concentrado para direcionar DDS, treinamento e inspeção.',
   'Produção com 40% abaixo do padrão aparece no topo.',
   'Comparar setores com nº de observações muito diferente sem olhar o total.',
   'compliance', 53, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 7) SEED só nas empresas DEMO (guardado por is_demo; idempotente: só semeia se a DEMO ainda não tem observação)
INSERT INTO public.ehs_observacao_comportamental
  (company_id, observado_em, setor, observador, classificacao, categoria, descricao)
SELECT c.id, current_date - (v.d)::int, v.setor, v.obs, v.classif, v.cat, v.descr
FROM companies c
CROSS JOIN (VALUES
  (2, 'Produção',  'Equipe SESMT', 'abaixo_do_padrao', 'EPI',          'Operador sem protetor auricular na linha 2'),
  (3, 'Produção',  'Equipe SESMT', 'seguro',            'Procedimento', 'Bloqueio de energia feito conforme o procedimento'),
  (4, 'Expedição', 'Equipe SESMT', 'abaixo_do_padrao', 'Ergonomia',    'Levantamento de carga sem flexionar os joelhos'),
  (5, 'Expedição', 'Equipe SESMT', 'seguro',            'Organização',  'Corredor de circulação livre e sinalizado'),
  (6, 'Manutenção','Equipe SESMT', 'seguro',            'EPI',          'Uso correto de luva e óculos na solda')
) AS v(d, setor, obs, classif, cat, descr)
WHERE c.is_demo = true
  AND c.id IN ('b0700000-0000-4000-a000-00000000000b','b0700000-0000-4000-a000-000000000005')
  AND NOT EXISTS (SELECT 1 FROM ehs_observacao_comportamental e WHERE e.company_id = c.id);

-- 8) PROVA RD-38 — falha se a estrutura divergir; prova a estatística por setor na DEMO
DO $$
DECLARE v_fn int; v_pol int; v_aj int; v_cols int; v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_tot int; v_setores int; v_abaixo int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc WHERE proname IN
    ('fn_ehs_obs_comportamental_salvar','fn_ehs_obs_comportamental_listar','fn_ehs_obs_comportamental_excluir','fn_ehs_obs_comportamental_estatistica_setor');
  IF v_fn <> 4 THEN RAISE EXCEPTION 'RD-38: funcoes ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_observacao_comportamental'
     AND column_name IN ('company_id','observado_em','setor','classificacao','categoria','ativo');
  IF v_cols <> 6 THEN RAISE EXCEPTION 'RD-38: colunas ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies WHERE schemaname='public' AND tablename='ehs_observacao_comportamental';
  IF v_pol < 1 THEN RAISE EXCEPTION 'RD-38: policy RLS ausente'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo WHERE rota='/dashboard/ehs/observacao-comportamental';
  IF v_aj < 4 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  -- estatistica por setor na DEMO (leitura direta, mesma logica da funcao)
  SELECT count(*), count(DISTINCT coalesce(NULLIF(btrim(setor),''),'Sem setor')),
         count(*) FILTER (WHERE classificacao='abaixo_do_padrao')
    INTO v_tot, v_setores, v_abaixo
    FROM ehs_observacao_comportamental WHERE company_id = v_demo AND ativo;
  IF v_tot < 1 OR v_setores < 1 THEN RAISE EXCEPTION 'RD-38: seed DEMO nao gerou observacoes (tot=% setores=%)', v_tot, v_setores; END IF;

  RAISE NOTICE 'RD-38 OK: 4 RPCs + tabela + policy + % ajudas; DEMO % obs em % setores (% abaixo do padrao)', v_aj, v_tot, v_setores, v_abaixo;
END $$;
