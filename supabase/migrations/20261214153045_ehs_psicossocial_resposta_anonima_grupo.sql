-- ============================================================
-- PS EHS · EHS-L1 · M5 Riscos psicossociais no PGR (NR-1 cap. 1.5) · RD-107
-- Code: aud8claudeps
-- Requisito do blueprint (vertical 'ehs', tela 5):
--   42027c90 — "Questionário validado e anônimo: resultado só por grupo".
-- Norma: NR-1 cap. 1.5 (fatores psicossociais) · STF ADPF 1316.
-- ============================================================
-- FATIA 2 (COLETA ANÔNIMA + LEITURA SÓ POR GRUPO):
-- continuação da FATIA 1a (#8961, config do questionário). Aqui entram:
--   (1) a COLETA da resposta do trabalhador SEM NENHUMA IDENTIDADE
--       (regra do CEO 12/12: nenhum user_id, e-mail, matrícula, nome ou IP);
--   (2) a LEITURA do resultado SÓ AGREGADA POR GRUPO (setor/GHE) e SÓ quando
--       o grupo atingir o mínimo de respostas (anonimato por grupo · LGPD).
--
-- ANONIMATO PROVÁVEL (RD-38, prova negativa): as tabelas de resposta NÃO têm
-- coluna de pessoa. A única RPC de leitura (resultado_por_grupo) devolve o
-- grupo MASCARADO quando n_respostas < minimo_respostas_grupo do questionário
-- (piso >= 5, definido na FATIA 1a). Não há RPC que devolva resposta individual.
--
-- INDEPENDENTE da #8961 (migração aditiva, ordem-independente): NÃO cria FK
-- para ehs_psicossocial_questionario/pergunta (validação é feita em tempo de
-- execução nas RPCs). O seed de EXEMPLO só roda se a tabela de config já
-- existir (to_regclass) E a empresa for DEMO (is_demo) — por isso o preview da
-- PR (sem a #8961) aplica a migração sem erro e apenas pula o seed.
--
-- ADITIVA (RD-94.1 c): tabelas/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC/
-- authenticated (acesso só pelas RPCs SECURITY DEFINER com guarda por empresa),
-- sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b). Nenhum nome de terceiro (RD-100);
-- genérico para toda vertical que tenha PGR (RD-108).

-- ------------------------------------------------------------
-- 1) Resposta ANÔNIMA (envelope, SEM IDENTIDADE) — dado do trabalhador
-- ------------------------------------------------------------
-- IMPORTANTE: esta tabela NÃO guarda user_id, e-mail, matrícula, nome nem IP.
-- A única dimensão é o GRUPO (setor/GHE), que é a unidade de anonimato — nunca
-- um identificador de pessoa. O "grupo" vem da tela, escolhido pelo próprio
-- respondente dentre os grupos da empresa.
CREATE TABLE IF NOT EXISTS public.ehs_psicossocial_resposta (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL,
  questionario_id  uuid NOT NULL,          -- valida em runtime na RPC (sem FK: ordem-independente)
  grupo            text NOT NULL,          -- setor/GHE — NUNCA pessoa
  respondido_em    timestamptz NOT NULL DEFAULT now()
  -- sem coluna de identidade por decisão de projeto (anonimato por grupo · LGPD)
);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_resposta_q_grupo
  ON public.ehs_psicossocial_resposta (company_id, questionario_id, grupo);

-- ------------------------------------------------------------
-- 2) Itens da resposta (valor por pergunta) — sem identidade
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_psicossocial_resposta_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  resposta_id   uuid NOT NULL REFERENCES public.ehs_psicossocial_resposta(id) ON DELETE CASCADE,
  pergunta_id   uuid NOT NULL,             -- valida em runtime na RPC (sem FK: ordem-independente)
  valor         integer NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_resposta_item_resposta
  ON public.ehs_psicossocial_resposta_item (resposta_id);
CREATE INDEX IF NOT EXISTS ix_ehs_psicossocial_resposta_item_pergunta
  ON public.ehs_psicossocial_resposta_item (company_id, pergunta_id);

-- ------------------------------------------------------------
-- 3) RLS por empresa + sem GRANT direto (acesso só pelas RPCs)
-- ------------------------------------------------------------
ALTER TABLE public.ehs_psicossocial_resposta      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ehs_psicossocial_resposta_item ENABLE ROW LEVEL SECURITY;

DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_psicossocial_resposta'
                   AND policyname='p_ehs_psicossocial_resposta_tenant') THEN
    CREATE POLICY p_ehs_psicossocial_resposta_tenant ON public.ehs_psicossocial_resposta
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_psicossocial_resposta_item'
                   AND policyname='p_ehs_psicossocial_resposta_item_tenant') THEN
    CREATE POLICY p_ehs_psicossocial_resposta_item_tenant ON public.ehs_psicossocial_resposta_item
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;

REVOKE ALL ON public.ehs_psicossocial_resposta      FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_psicossocial_resposta      FROM authenticated;
REVOKE ALL ON public.ehs_psicossocial_resposta_item FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_psicossocial_resposta_item FROM authenticated;

-- ------------------------------------------------------------
-- 4) RPC de COLETA — registra resposta anônima (sem identidade)
-- ------------------------------------------------------------
-- p_respostas: [{"pergunta_id":"<uuid>","valor":<int>}, ...]
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_responder(
  p_company_id uuid, p_questionario_id uuid, p_grupo text, p_respostas jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_resposta_id uuid;
  v_min  integer;
  v_item jsonb;
  v_perg uuid;
  v_val  integer;
  v_n    integer := 0;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);

  IF COALESCE(btrim(p_grupo),'') = '' THEN
    RAISE EXCEPTION 'Informe o grupo (setor) ao responder — o resultado é lido por grupo.'; END IF;

  -- o questionário tem de ser da MESMA empresa e estar ativo
  SELECT q.minimo_respostas_grupo INTO v_min
    FROM public.ehs_psicossocial_questionario q
   WHERE q.id = p_questionario_id AND q.company_id = p_company_id AND q.ativo;
  IF v_min IS NULL THEN
    RAISE EXCEPTION 'Questionário não encontrado (ou inativo) nesta empresa.'; END IF;

  IF p_respostas IS NULL OR jsonb_typeof(p_respostas) <> 'array'
     OR jsonb_array_length(p_respostas) = 0 THEN
    RAISE EXCEPTION 'Envie ao menos uma resposta.'; END IF;

  INSERT INTO public.ehs_psicossocial_resposta(company_id, questionario_id, grupo)
  VALUES (p_company_id, p_questionario_id, btrim(p_grupo))
  RETURNING id INTO v_resposta_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_respostas) LOOP
    v_perg := NULLIF(v_item->>'pergunta_id','')::uuid;
    v_val  := NULLIF(v_item->>'valor','')::integer;
    IF v_perg IS NULL OR v_val IS NULL THEN
      RAISE EXCEPTION 'Cada resposta precisa de pergunta_id e valor.'; END IF;
    -- a pergunta tem de ser do questionário e da empresa
    IF NOT EXISTS (SELECT 1 FROM public.ehs_psicossocial_pergunta p
                   WHERE p.id = v_perg AND p.company_id = p_company_id
                     AND p.questionario_id = p_questionario_id) THEN
      RAISE EXCEPTION 'Pergunta % não pertence a este questionário.', v_perg; END IF;
    INSERT INTO public.ehs_psicossocial_resposta_item(company_id, resposta_id, pergunta_id, valor)
    VALUES (p_company_id, v_resposta_id, v_perg, v_val);
    v_n := v_n + 1;
  END LOOP;

  IF v_n = 0 THEN
    RAISE EXCEPTION 'Nenhuma resposta válida foi enviada.'; END IF;

  RETURN v_resposta_id;
END $fn$;

-- ------------------------------------------------------------
-- 5) RPC de LEITURA — resultado SÓ por grupo, MASCARADO abaixo do mínimo
-- ------------------------------------------------------------
-- Devolve, por grupo: n_respostas; e, só quando n_respostas >= minimo do
-- questionário, as médias por FATOR. Abaixo do mínimo, exibivel=false e as
-- médias vêm nulas (anonimato por grupo · LGPD). Não existe leitura individual.
CREATE OR REPLACE FUNCTION public.fn_ehs_psicossocial_resultado_por_grupo(
  p_company_id uuid, p_questionario_id uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_min integer;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);

  SELECT q.minimo_respostas_grupo INTO v_min
    FROM public.ehs_psicossocial_questionario q
   WHERE q.id = p_questionario_id AND q.company_id = p_company_id;
  IF v_min IS NULL THEN
    RAISE EXCEPTION 'Questionário não encontrado nesta empresa.'; END IF;

  WITH grupos AS (
    SELECT r.grupo, count(*)::int AS n_respostas
      FROM public.ehs_psicossocial_resposta r
     WHERE r.company_id = p_company_id AND r.questionario_id = p_questionario_id
     GROUP BY r.grupo
  ),
  fatores AS (
    SELECT r.grupo,
           COALESCE(NULLIF(btrim(p.fator),''),'(sem fator)') AS fator,
           round(avg(i.valor)::numeric, 2) AS media
      FROM public.ehs_psicossocial_resposta r
      JOIN public.ehs_psicossocial_resposta_item i ON i.resposta_id = r.id
      JOIN public.ehs_psicossocial_pergunta p ON p.id = i.pergunta_id
     WHERE r.company_id = p_company_id AND r.questionario_id = p_questionario_id
     GROUP BY r.grupo, COALESCE(NULLIF(btrim(p.fator),''),'(sem fator)')
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'grupo', g.grupo,
           'n_respostas', g.n_respostas,
           'exibivel', (g.n_respostas >= v_min),
           'minimo', v_min,
           'fatores', CASE WHEN g.n_respostas >= v_min THEN COALESCE((
               SELECT jsonb_agg(jsonb_build_object('fator', f.fator, 'media', f.media) ORDER BY f.fator)
                 FROM fatores f WHERE f.grupo = g.grupo
             ), '[]'::jsonb) ELSE NULL END,
           'mensagem', CASE WHEN g.n_respostas >= v_min THEN NULL
                            ELSE 'Grupo com menos de '||v_min||' respostas — resultado oculto para proteger o anonimato.' END
         ) ORDER BY g.grupo), '[]'::jsonb)
    INTO v
  FROM grupos g;

  RETURN jsonb_build_object('minimo_respostas_grupo', v_min, 'grupos', v);
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_responder(uuid,uuid,text,jsonb) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_psicossocial_resultado_por_grupo(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_responder(uuid,uuid,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_psicossocial_resultado_por_grupo(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 6) Seed de EXEMPLO SÓ na DEMO EHS (idempotente; prova o piso de anonimato)
--    Produção (depois da #8961): grupo "Produção" com 6 respostas (exibível)
--    e "Administrativo" com 3 (mascarado). Guardado por to_regclass + is_demo,
--    por isso o preview da PR (sem a #8961) pula sem erro.
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
  v_q uuid;
  v_perg uuid[];
  v_r uuid;
  g RECORD;
  k int;
BEGIN
  IF to_regclass('public.ehs_psicossocial_questionario') IS NULL
     OR to_regclass('public.ehs_psicossocial_pergunta') IS NULL THEN
    RETURN;  -- #8961 ainda não aplicada (preview da PR): não semeia
  END IF;

  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- guarda is_demo
  END IF;

  SELECT id INTO v_q FROM public.ehs_psicossocial_questionario
   WHERE company_id = v_demo AND titulo = 'Avaliação de fatores psicossociais (exemplo)'
   ORDER BY criado_em LIMIT 1;
  IF v_q IS NULL THEN RETURN; END IF;  -- sem o questionário de exemplo da #8961

  -- idempotente: não re-semeia se já houver resposta para este questionário na DEMO
  IF EXISTS (SELECT 1 FROM public.ehs_psicossocial_resposta
             WHERE company_id = v_demo AND questionario_id = v_q) THEN
    RETURN;
  END IF;

  SELECT array_agg(id ORDER BY ordem) INTO v_perg
    FROM public.ehs_psicossocial_pergunta
   WHERE company_id = v_demo AND questionario_id = v_q AND ativo;
  IF v_perg IS NULL OR array_length(v_perg,1) = 0 THEN RETURN; END IF;

  -- 6 respostas no grupo "Produção" (>=5: exibível) e 3 em "Administrativo" (<5: mascarado)
  FOR g IN SELECT * FROM (VALUES ('Produção',6),('Administrativo',3)) AS t(grupo,qtd) LOOP
    FOR k IN 1..g.qtd LOOP
      INSERT INTO public.ehs_psicossocial_resposta(company_id, questionario_id, grupo)
      VALUES (v_demo, v_q, g.grupo) RETURNING id INTO v_r;
      INSERT INTO public.ehs_psicossocial_resposta_item(company_id, resposta_id, pergunta_id, valor)
      SELECT v_demo, v_r, p, ((k + idx) % 5) + 1
        FROM unnest(v_perg) WITH ORDINALITY AS u(p, idx);
    END LOOP;
  END LOOP;
END $seed$;
