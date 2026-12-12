-- PS EHS · M12 Incidentes · req 476fa0b4 "Alerta entre unidades: Com confirmação de leitura" (onda E7, ausente)
-- Tela: /dashboard/ehs/incidentes
-- Um incidente grave numa unidade precisa VIRAR APRENDIZADO nas outras unidades do grupo: a equipe de segurança
-- emite um ALERTA a partir do incidente para as unidades-destino, e cada unidade CONFIRMA A LEITURA (quem/quando).
-- Esta fatia abre a camada de dados sobre o ehs_incidente já existente:
--   ehs_incidente_alerta           — o alerta emitido (origem = a unidade do incidente)
--   ehs_incidente_alerta_destino   — uma linha por unidade-destino, com a confirmação de leitura (lido_em/lido_por)
-- + CRUD guardado por RPC (SECURITY DEFINER valida empresa, incidente e que cada destino é unidade do emissor) + ajuda
-- (RD-95). A UI (emitir alerta no detalhe do incidente + bandeja "Alertas recebidos" com botão "Confirmar leitura")
-- entra na fatia 2. Aditiva e idempotente: tabelas/índices/funções/policies NOVOS; RLS por empresa (origem OU destino),
-- REVOKE anon/PUBLIC; escrita só por RPC guardada. RD-98: exclusão lógica com rastro. Dado de demonstração só nas
-- empresas DEMO (seed guardado por is_demo). Não altera/apaga dado de cliente real.
-- Code: auditor_pdca_1

-- 1) Alerta emitido a partir de um incidente (origem = unidade do incidente)
CREATE TABLE IF NOT EXISTS public.ehs_incidente_alerta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,                        -- unidade de ORIGEM (dona do incidente)
  incidente_id uuid NOT NULL REFERENCES public.ehs_incidente(id),
  titulo text NOT NULL,
  mensagem text NOT NULL,                          -- aprendizado / ação recomendada às outras unidades
  gravidade text NOT NULL DEFAULT 'grave' CHECK (gravidade IN ('sem_lesao','leve','moderada','grave','fatal')),
  emitido_por text,
  emitido_em timestamptz NOT NULL DEFAULT now(),
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz, excluido_por uuid, excluido_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_alerta_incidente
  ON public.ehs_incidente_alerta(company_id, incidente_id) WHERE ativo;

-- 2) Unidade-destino do alerta + confirmação de leitura (uma linha por unidade)
CREATE TABLE IF NOT EXISTS public.ehs_incidente_alerta_destino (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alerta_id uuid NOT NULL REFERENCES public.ehs_incidente_alerta(id),
  company_id_destino uuid NOT NULL,                -- unidade que RECEBE o alerta
  lido_em timestamptz,                             -- confirmação de leitura
  lido_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now(),
  UNIQUE (alerta_id, company_id_destino)
);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_alerta_destino_unidade
  ON public.ehs_incidente_alerta_destino(company_id_destino);

ALTER TABLE public.ehs_incidente_alerta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_incidente_alerta FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_incidente_alerta TO authenticated;
DROP POLICY IF EXISTS ehs_incidente_alerta_sel_origem_ou_destino ON public.ehs_incidente_alerta;
-- a unidade vê o alerta que EMITIU (origem) ou que RECEBEU (há destino para ela)
CREATE POLICY ehs_incidente_alerta_sel_origem_ou_destino ON public.ehs_incidente_alerta
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT get_user_company_ids())
    OR EXISTS (
      SELECT 1 FROM public.ehs_incidente_alerta_destino d
       WHERE d.alerta_id = ehs_incidente_alerta.id
         AND d.company_id_destino IN (SELECT get_user_company_ids())
    )
    OR is_admin()
  );

ALTER TABLE public.ehs_incidente_alerta_destino ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_incidente_alerta_destino FROM anon, PUBLIC;
GRANT SELECT ON public.ehs_incidente_alerta_destino TO authenticated;
DROP POLICY IF EXISTS ehs_incidente_alerta_destino_sel_por_empresa ON public.ehs_incidente_alerta_destino;
-- vê a linha-destino se é a unidade-destino, ou se é a unidade de origem do alerta (para acompanhar as leituras)
CREATE POLICY ehs_incidente_alerta_destino_sel_por_empresa ON public.ehs_incidente_alerta_destino
  FOR SELECT TO authenticated
  USING (
    company_id_destino IN (SELECT get_user_company_ids())
    OR EXISTS (
      SELECT 1 FROM public.ehs_incidente_alerta a
       WHERE a.id = ehs_incidente_alerta_destino.alerta_id
         AND a.company_id IN (SELECT get_user_company_ids())
    )
    OR is_admin()
  );

-- 3) Emitir alerta a partir de um incidente (SECURITY DEFINER guardada)
--    valida: empresa de origem é do usuário; o incidente é dessa empresa; cada destino é unidade do usuário (grupo).
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_alerta_emitir(p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_inc uuid := NULLIF(p_dados->>'incidente_id','')::uuid;
  v_tit text := NULLIF(btrim(coalesce(p_dados->>'titulo','')),'');
  v_msg text := NULLIF(btrim(coalesce(p_dados->>'mensagem','')),'');
  v_grav text := NULLIF(btrim(coalesce(p_dados->>'gravidade','')),'');
  v_destinos jsonb := coalesce(p_dados->'destinos','[]'::jsonb);
  v_dono uuid;
  v_id uuid;
  v_dest uuid;
  v_n int := 0;
  v_item jsonb;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_inc IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_obrigatorio'); END IF;
  SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = v_inc AND ativo;
  IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
  IF v_tit IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'titulo_obrigatorio'); END IF;
  IF v_msg IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'mensagem_obrigatoria'); END IF;
  IF v_grav IS NOT NULL AND v_grav NOT IN ('sem_lesao','leve','moderada','grave','fatal') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'gravidade_invalida'); END IF;
  IF jsonb_typeof(v_destinos) <> 'array' OR jsonb_array_length(v_destinos) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'destinos_obrigatorios'); END IF;

  INSERT INTO ehs_incidente_alerta (company_id, incidente_id, titulo, mensagem, gravidade, emitido_por, criado_por)
  VALUES (v_comp, v_inc, v_tit, v_msg, coalesce(v_grav,'grave'),
          NULLIF(btrim(coalesce(p_dados->>'emitido_por','')),''), auth.uid())
  RETURNING id INTO v_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_destinos)
  LOOP
    v_dest := NULLIF(btrim(v_item #>> '{}'),'')::uuid;
    IF v_dest IS NULL THEN CONTINUE; END IF;
    -- só permite alertar unidades que o emissor acessa (unidades do mesmo grupo) e não a própria origem
    IF v_dest = v_comp THEN CONTINUE; END IF;
    IF NOT (v_dest IN (SELECT get_user_company_ids()) OR is_admin()) THEN CONTINUE; END IF;
    INSERT INTO ehs_incidente_alerta_destino (alerta_id, company_id_destino)
    VALUES (v_id, v_dest)
    ON CONFLICT (alerta_id, company_id_destino) DO NOTHING;
    v_n := v_n + 1;
  END LOOP;

  IF v_n = 0 THEN
    -- nenhum destino válido: desfaz o alerta recém-criado (exclusão lógica) e avisa
    UPDATE ehs_incidente_alerta SET ativo = false, excluido_em = now(), excluido_por = auth.uid(),
      excluido_motivo = 'nenhum destino válido na emissão' WHERE id = v_id;
    RETURN jsonb_build_object('ok', false, 'erro', 'nenhum_destino_valido');
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'destinos', v_n);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_alerta_emitir(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_alerta_emitir(jsonb) TO authenticated;

-- 4) Listar alertas RECEBIDOS por uma unidade (bandeja), com estado de leitura — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_alerta_recebidos(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'destino_id', d.id, 'alerta_id', a.id, 'titulo', a.titulo, 'mensagem', a.mensagem,
      'gravidade', a.gravidade, 'emitido_por', a.emitido_por, 'emitido_em', a.emitido_em,
      'company_id_origem', a.company_id, 'incidente_id', a.incidente_id,
      'lido_em', d.lido_em
    ) ORDER BY a.emitido_em DESC), '[]'::jsonb)
    INTO v
    FROM ehs_incidente_alerta_destino d
    JOIN ehs_incidente_alerta a ON a.id = d.alerta_id AND a.ativo
   WHERE d.company_id_destino = p_company_id;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_alerta_recebidos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_alerta_recebidos(uuid) TO authenticated;

-- 5) Confirmar leitura de um alerta recebido — SECURITY DEFINER guardada (só a unidade-destino)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_alerta_confirmar_leitura(p_destino_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_dest uuid; v_lido timestamptz;
BEGIN
  SELECT company_id_destino, lido_em INTO v_dest, v_lido
    FROM ehs_incidente_alerta_destino WHERE id = p_destino_id;
  IF v_dest IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'alerta_nao_encontrado'); END IF;
  IF NOT (v_dest IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_lido IS NOT NULL THEN RETURN jsonb_build_object('ok', true, 'ja_lido', true, 'lido_em', v_lido); END IF;
  UPDATE ehs_incidente_alerta_destino
     SET lido_em = now(), lido_por = auth.uid()
   WHERE id = p_destino_id AND lido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'lido_em', now());
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_alerta_confirmar_leitura(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_alerta_confirmar_leitura(uuid) TO authenticated;

-- 6) Excluir alerta (lógico, rastro, motivo obrigatório — RD-98)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_alerta_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_incidente_alerta WHERE id = p_id AND ativo;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  -- só a unidade de ORIGEM (quem emitiu) pode excluir o alerta
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_incidente_alerta
     SET ativo = false, excluido_em = now(), excluido_por = auth.uid(), excluido_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_alerta_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_alerta_excluir(uuid, text) TO authenticated;

-- 7) "?" de ajuda (RD-95)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.incidente.alerta.titulo', '/dashboard/ehs/incidentes', 'Alerta entre unidades', 'Título do alerta',
   'Resuma em uma linha o aprendizado que as outras unidades precisam conhecer a partir deste incidente.',
   'Chama a atenção da unidade-destino para o risco e orienta a verificação local.',
   'Queda em escada sem corrimão — verifique as escadas da sua unidade.',
   'Repetir só o título do incidente sem dizer o que a outra unidade deve fazer.',
   'compliance', 80, 'publicado'),
  ('ehs.incidente.alerta.mensagem', '/dashboard/ehs/incidentes', 'Alerta entre unidades', 'Mensagem / ação recomendada',
   'Descreva a causa, o risco equivalente nas outras unidades e a ação que elas devem tomar.',
   'Transforma o incidente em aprendizado padronizado para todo o grupo.',
   'Instalar corrimão e inspecionar escadas; confirmar a leitura após a verificação.',
   'Enviar a mensagem sem uma ação clara, deixando a outra unidade sem saber o que fazer.',
   'compliance', 81, 'publicado'),
  ('ehs.incidente.alerta.destinos', '/dashboard/ehs/incidentes', 'Alerta entre unidades', 'Unidades-destino',
   'Escolha as outras unidades do grupo que devem receber o alerta (você só vê as unidades que acessa).',
   'Direciona o aprendizado às unidades com risco semelhante e cobra a confirmação de leitura de cada uma.',
   'Selecionar as filiais que também operam cortes ou escadas.',
   'Esquecer de incluir uma unidade exposta ao mesmo risco.',
   'compliance', 82, 'publicado'),
  ('ehs.incidente.alerta.confirmar_leitura', '/dashboard/ehs/incidentes', 'Alerta entre unidades', 'Confirmar leitura',
   'Depois de ler e verificar o risco na sua unidade, confirme a leitura do alerta.',
   'Registra quem leu e quando — prova de que o aprendizado chegou a cada unidade.',
   'Confirmar após inspecionar as escadas e tomar a ação recomendada.',
   'Confirmar a leitura sem de fato verificar o risco local.',
   'compliance', 83, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 8) SEED só na DEMO (guardado por is_demo; idempotente): alerta do incidente DEMO EHS para outra unidade DEMO
WITH alvo AS (
  SELECT i.id AS inc, i.company_id AS origem
    FROM ehs_incidente i
    JOIN companies c ON c.id = i.company_id
   WHERE c.is_demo = true AND i.ativo
     AND i.company_id = 'b0700000-0000-4000-a000-00000000000b'
   ORDER BY i.criado_em
   LIMIT 1
),
dest AS (
  SELECT (SELECT origem FROM alvo) AS origem,
         (SELECT id FROM companies c2
            WHERE c2.is_demo = true AND c2.id <> (SELECT origem FROM alvo)
            ORDER BY c2.id LIMIT 1) AS destino
),
ins AS (
  INSERT INTO public.ehs_incidente_alerta (company_id, incidente_id, titulo, mensagem, gravidade, emitido_por)
  SELECT a.origem, a.inc,
         'Aprenda com este incidente: verifique o risco equivalente na sua unidade',
         'Incidente grave registrado em outra unidade do grupo. Verifique os controles equivalentes no seu setor e confirme a leitura após a verificação.',
         'grave', 'Equipe SESMT'
    FROM alvo a
   WHERE NOT EXISTS (SELECT 1 FROM public.ehs_incidente_alerta x WHERE x.incidente_id = a.inc)
  RETURNING id, company_id
)
INSERT INTO public.ehs_incidente_alerta_destino (alerta_id, company_id_destino)
SELECT ins.id, coalesce(dest.destino, ins.company_id)
  FROM ins CROSS JOIN dest
ON CONFLICT (alerta_id, company_id_destino) DO NOTHING;

-- 9) PROVA RD-38
DO $$
DECLARE v_fn int; v_pol int; v_aj int; v_cols int; v_seed int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc WHERE proname IN
    ('fn_ehs_incidente_alerta_emitir','fn_ehs_incidente_alerta_recebidos',
     'fn_ehs_incidente_alerta_confirmar_leitura','fn_ehs_incidente_alerta_excluir');
  IF v_fn <> 4 THEN RAISE EXCEPTION 'RD-38: funcoes ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_incidente_alerta'
     AND column_name IN ('company_id','incidente_id','titulo','mensagem','gravidade','ativo');
  IF v_cols <> 6 THEN RAISE EXCEPTION 'RD-38: colunas ausentes em ehs_incidente_alerta (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_incidente_alerta_destino'
     AND column_name IN ('alerta_id','company_id_destino','lido_em','lido_por');
  IF v_cols <> 4 THEN RAISE EXCEPTION 'RD-38: colunas ausentes em ehs_incidente_alerta_destino (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies WHERE schemaname='public'
     AND tablename IN ('ehs_incidente_alerta','ehs_incidente_alerta_destino');
  IF v_pol < 2 THEN RAISE EXCEPTION 'RD-38: policies RLS ausentes (achou %)', v_pol; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo
   WHERE rota='/dashboard/ehs/incidentes' AND grupo='Alerta entre unidades';
  IF v_aj < 4 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  SELECT count(*) INTO v_seed FROM public.ehs_incidente_alerta a
   WHERE a.company_id='b0700000-0000-4000-a000-00000000000b';
  IF v_seed < 1 THEN RAISE EXCEPTION 'RD-38: seed DEMO nao gerou alerta'; END IF;

  RAISE NOTICE 'RD-38 OK: 4 RPCs + 2 tabelas + % policies + % ajudas; DEMO com % alerta(s)', v_pol, v_aj, v_seed;
END $$;
