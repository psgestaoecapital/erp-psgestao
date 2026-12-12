-- ============================================================
-- PS EHS · M4 Ergonomia (NR-17 e NR-36) · AEP — Avaliação Ergonômica Preliminar
-- Code: aud8claudeps
-- Blueprint (vertical 'ehs', tela 4):
--   8957f40b-9fad-493c-be54-44acda5052dc — "AEP: Checklist por posto".
-- FATIA DE BACKEND (foundation): cria o motor da AEP — o checklist por posto de
-- trabalho, com o resultado preliminar e se indica AET (estudo completo). A tela
-- premium (kit) e o item de menu entram na fatia 2 de UI; por isso esta fatia NÃO
-- declara "Atende: req" (requisito só fecha com a tela). O requisito é citado aqui
-- como referência, não como cobertura.
--
-- ADITIVA (RD-94.1 c): tabelas/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC/
-- authenticated (acesso só pelas RPCs SECURITY DEFINER com guarda por empresa via
-- fn_compliance_assert), sem UPDATE/DELETE em dado de cliente. Idempotente.
-- Seed SÓ na DEMO EHS (b0700000-0000-4000-a000-00000000000b), guardado por is_demo.
-- Genérico para toda vertical com SST/ergonomia (RD-108); nenhum nome de terceiro
-- (RD-100). Valor legal não confirmado entra como "a confirmar", nunca cravado
-- (RD-107): o resultado/risco começa em 'a_confirmar' até a avaliação humana.
-- ============================================================

-- ------------------------------------------------------------
-- 1) AEP (cabeçalho por posto) — Avaliação Ergonômica Preliminar
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_ergonomia_aep (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL,
  posto            text NOT NULL,                 -- posto de trabalho avaliado
  setor            text,                          -- setor / GHE do posto
  data_avaliacao   date NOT NULL DEFAULT current_date,
  avaliador        text,                          -- quem conduziu a avaliação
  situacao         text NOT NULL DEFAULT 'rascunho'
                     CHECK (situacao IN ('rascunho','concluida')),
  nivel_risco      text NOT NULL DEFAULT 'a_confirmar'
                     CHECK (nivel_risco IN ('baixo','medio','alto','a_confirmar')),
  recomenda_aet    boolean NOT NULL DEFAULT false, -- AEP indica necessidade de AET (estudo completo)
  observacoes      text,
  base_legal       text,                          -- NR-17 / NR-36, quando citada
  ativo            boolean NOT NULL DEFAULT true,  -- exclusão rastreável (RD-98): soft-delete
  criado_por       uuid,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  atualizado_em    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_ergonomia_aep_company
  ON public.ehs_ergonomia_aep (company_id, ativo, data_avaliacao DESC);

-- ------------------------------------------------------------
-- 2) Itens do checklist da AEP (uma linha por ponto verificado)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_ergonomia_aep_item (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  aep_id         uuid NOT NULL REFERENCES public.ehs_ergonomia_aep(id) ON DELETE CASCADE,
  ordem          integer NOT NULL DEFAULT 0,
  item           text NOT NULL,                   -- o ponto verificado (ex.: mobiliário, posturas, repetitividade)
  fator          text,                            -- fator ergonômico (mobiliário, ambiente, organização, biomecânico)
  resposta       text NOT NULL DEFAULT 'a_confirmar'
                   CHECK (resposta IN ('conforme','nao_conforme','nao_aplica','a_confirmar')),
  recomendacao   text,
  base_legal     text,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ehs_ergonomia_aep_item_aep
  ON public.ehs_ergonomia_aep_item (aep_id, ordem);
CREATE INDEX IF NOT EXISTS ix_ehs_ergonomia_aep_item_company
  ON public.ehs_ergonomia_aep_item (company_id);

-- ------------------------------------------------------------
-- 3) RLS por empresa + sem GRANT direto (acesso só pelas RPCs)
-- ------------------------------------------------------------
ALTER TABLE public.ehs_ergonomia_aep      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ehs_ergonomia_aep_item ENABLE ROW LEVEL SECURITY;

DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_ergonomia_aep'
                   AND policyname='p_ehs_ergonomia_aep_tenant') THEN
    CREATE POLICY p_ehs_ergonomia_aep_tenant ON public.ehs_ergonomia_aep
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_ergonomia_aep_item'
                   AND policyname='p_ehs_ergonomia_aep_item_tenant') THEN
    CREATE POLICY p_ehs_ergonomia_aep_item_tenant ON public.ehs_ergonomia_aep_item
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;

REVOKE ALL ON public.ehs_ergonomia_aep      FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_ergonomia_aep      FROM authenticated;
REVOKE ALL ON public.ehs_ergonomia_aep_item FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_ergonomia_aep_item FROM authenticated;

-- ------------------------------------------------------------
-- 4) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_aep_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'data_avaliacao') DESC), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', a.id,
      'posto', a.posto,
      'setor', a.setor,
      'data_avaliacao', a.data_avaliacao,
      'avaliador', a.avaliador,
      'situacao', a.situacao,
      'nivel_risco', a.nivel_risco,
      'recomenda_aet', a.recomenda_aet,
      'observacoes', a.observacoes,
      'base_legal', a.base_legal,
      'itens', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', i.id, 'ordem', i.ordem, 'item', i.item, 'fator', i.fator,
          'resposta', i.resposta, 'recomendacao', i.recomendacao, 'base_legal', i.base_legal
        ) ORDER BY i.ordem, i.criado_em)
        FROM public.ehs_ergonomia_aep_item i
        WHERE i.aep_id = a.id AND i.company_id = p_company_id
      ), '[]'::jsonb)
    ) AS x
    FROM public.ehs_ergonomia_aep a
    WHERE a.company_id = p_company_id AND a.ativo
  ) s;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_aep_salvar(
  p_company_id uuid, p_id uuid, p_posto text,
  p_setor text DEFAULT NULL, p_data_avaliacao date DEFAULT NULL,
  p_avaliador text DEFAULT NULL, p_situacao text DEFAULT 'rascunho',
  p_nivel_risco text DEFAULT 'a_confirmar', p_recomenda_aet boolean DEFAULT false,
  p_observacoes text DEFAULT NULL, p_base_legal text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_posto),'') = '' THEN
    RAISE EXCEPTION 'Informe o posto de trabalho avaliado.'; END IF;
  IF COALESCE(p_situacao,'rascunho') NOT IN ('rascunho','concluida') THEN
    RAISE EXCEPTION 'Situação inválida (use rascunho ou concluida).'; END IF;
  IF COALESCE(p_nivel_risco,'a_confirmar') NOT IN ('baixo','medio','alto','a_confirmar') THEN
    RAISE EXCEPTION 'Nível de risco inválido.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_ergonomia_aep(
      company_id, posto, setor, data_avaliacao, avaliador, situacao,
      nivel_risco, recomenda_aet, observacoes, base_legal, criado_por)
    VALUES (p_company_id, btrim(p_posto), NULLIF(btrim(p_setor),''),
      COALESCE(p_data_avaliacao, current_date), NULLIF(btrim(p_avaliador),''),
      COALESCE(p_situacao,'rascunho'), COALESCE(p_nivel_risco,'a_confirmar'),
      COALESCE(p_recomenda_aet,false), NULLIF(btrim(p_observacoes),''),
      NULLIF(btrim(p_base_legal),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_ergonomia_aep SET
      posto = btrim(p_posto),
      setor = NULLIF(btrim(p_setor),''),
      data_avaliacao = COALESCE(p_data_avaliacao, data_avaliacao),
      avaliador = NULLIF(btrim(p_avaliador),''),
      situacao = COALESCE(p_situacao, situacao),
      nivel_risco = COALESCE(p_nivel_risco, nivel_risco),
      recomenda_aet = COALESCE(p_recomenda_aet, recomenda_aet),
      observacoes = NULLIF(btrim(p_observacoes),''),
      base_legal = NULLIF(btrim(p_base_legal),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id AND ativo
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'AEP não encontrada nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_aep_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.ehs_ergonomia_aep SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'AEP não encontrada nesta empresa.'; END IF;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_aep_item_salvar(
  p_company_id uuid, p_id uuid, p_aep_id uuid, p_item text,
  p_ordem integer DEFAULT 0, p_fator text DEFAULT NULL,
  p_resposta text DEFAULT 'a_confirmar', p_recomendacao text DEFAULT NULL,
  p_base_legal text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_item),'') = '' THEN
    RAISE EXCEPTION 'Informe o ponto verificado do checklist.'; END IF;
  IF COALESCE(p_resposta,'a_confirmar') NOT IN ('conforme','nao_conforme','nao_aplica','a_confirmar') THEN
    RAISE EXCEPTION 'Resposta inválida.'; END IF;
  -- a AEP tem de ser da MESMA empresa e estar ativa
  IF NOT EXISTS (SELECT 1 FROM public.ehs_ergonomia_aep a
                 WHERE a.id = p_aep_id AND a.company_id = p_company_id AND a.ativo) THEN
    RAISE EXCEPTION 'AEP não encontrada nesta empresa.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_ergonomia_aep_item(
      company_id, aep_id, ordem, item, fator, resposta, recomendacao, base_legal)
    VALUES (p_company_id, p_aep_id, COALESCE(p_ordem,0), btrim(p_item),
      NULLIF(btrim(p_fator),''), COALESCE(p_resposta,'a_confirmar'),
      NULLIF(btrim(p_recomendacao),''), NULLIF(btrim(p_base_legal),''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_ergonomia_aep_item SET
      aep_id = p_aep_id,
      ordem = COALESCE(p_ordem,0),
      item = btrim(p_item),
      fator = NULLIF(btrim(p_fator),''),
      resposta = COALESCE(p_resposta, resposta),
      recomendacao = NULLIF(btrim(p_recomendacao),''),
      base_legal = NULLIF(btrim(p_base_legal),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Item da AEP não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_ergonomia_aep_item_excluir(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  DELETE FROM public.ehs_ergonomia_aep_item
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item da AEP não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_aep_listar(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_aep_salvar(uuid,uuid,text,text,date,text,text,text,boolean,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_aep_inativar(uuid,uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_aep_item_salvar(uuid,uuid,uuid,text,integer,text,text,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_ergonomia_aep_item_excluir(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_aep_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_aep_salvar(uuid,uuid,text,text,date,text,text,text,boolean,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_aep_inativar(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_aep_item_salvar(uuid,uuid,uuid,text,integer,text,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ergonomia_aep_item_excluir(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 5) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.ergonomia.aep.posto', '/dashboard/ehs/ergonomia', 'Posto de trabalho',
   'Informe o posto (função/estação) que está sendo avaliado.',
   'Identifica de qual posto é a avaliação ergonômica preliminar.',
   'Montagem — esteira 2', 'Avaliar vários postos diferentes numa mesma AEP.', 'ehs', 0),
  ('ehs.ergonomia.aep.setor', '/dashboard/ehs/ergonomia', 'Setor / GHE',
   'Setor ou grupo homogêneo de exposição (GHE) a que o posto pertence.',
   'Agrupa as avaliações por setor para o inventário de riscos do PGR.',
   'Produção', 'Deixar sem setor — o resultado não agrupa por área.', 'ehs', 1),
  ('ehs.ergonomia.aep.data_avaliacao', '/dashboard/ehs/ergonomia', 'Data da avaliação',
   'Data em que a avaliação preliminar foi feita no posto.',
   'Mostra a vigência da AEP e quando reavaliar.',
   '10/03/2027', 'Usar a data de hoje para uma avaliação feita antes.', 'ehs', 2),
  ('ehs.ergonomia.aep.avaliador', '/dashboard/ehs/ergonomia', 'Avaliador',
   'Quem conduziu a avaliação (profissional responsável).',
   'Registra a autoria da AEP para rastreabilidade.',
   'Responsável de SST', 'Deixar sem o responsável pela avaliação.', 'ehs', 3),
  ('ehs.ergonomia.aep.situacao', '/dashboard/ehs/ergonomia', 'Situação',
   'Se a AEP ainda está em rascunho ou já foi concluída.',
   'Separa o que ainda está em elaboração do que está pronto para o PGR.',
   'Concluída', 'Marcar concluída sem preencher o checklist.', 'ehs', 4),
  ('ehs.ergonomia.aep.nivel_risco', '/dashboard/ehs/ergonomia', 'Nível de risco preliminar',
   'Resultado preliminar da AEP (baixo, médio, alto). Fica "a confirmar" até a avaliação humana.',
   'Prioriza quais postos precisam de estudo ergonômico completo (AET).',
   'Médio', 'Cravar o nível antes de concluir a avaliação.', 'ehs', 5),
  ('ehs.ergonomia.aep.recomenda_aet', '/dashboard/ehs/ergonomia', 'Indica AET',
   'Marque se a AEP concluiu que o posto precisa de uma Análise Ergonômica do Trabalho (estudo completo).',
   'Encaminha o posto para o AET quando a avaliação preliminar não é suficiente (NR-17).',
   'Sim', 'Não encaminhar para AET um posto com risco alto.', 'ehs', 6),
  ('ehs.ergonomia.aep.observacoes', '/dashboard/ehs/ergonomia', 'Observações',
   'Anote o contexto do posto e o que mais chamou atenção na avaliação.',
   'Dá contexto para quem lê a AEP e para o AET posterior.',
   'Posto com repetitividade alta no turno da tarde.', 'Repetir o que já está no checklist.', 'ehs', 7),
  ('ehs.ergonomia.aep.base_legal', '/dashboard/ehs/ergonomia', 'Base legal',
   'Cite a norma que embasa a avaliação. Valor legal não confirmado fica como "a confirmar".',
   'Garante a rastreabilidade legal (RD-107) da AEP.',
   'NR-17 (ergonomia) · NR-36 (frigoríficos)', 'Avaliar sem citar a base legal.', 'ehs', 8),
  ('ehs.ergonomia.aep.item', '/dashboard/ehs/ergonomia', 'Ponto verificado',
   'O ponto do posto que está sendo verificado no checklist.',
   'É o item avaliado; sem texto o item não é salvo.',
   'Mobiliário permite postura adequada?', 'Item vago que não diz o que verificar.', 'ehs', 9),
  ('ehs.ergonomia.aep.item_fator', '/dashboard/ehs/ergonomia', 'Fator ergonômico',
   'A que fator o ponto se refere (mobiliário, ambiente, organização do trabalho, biomecânico).',
   'Agrupa os pontos por fator para o resultado da AEP.',
   'Biomecânico', 'Deixar o ponto sem fator — o resultado não agrupa.', 'ehs', 10),
  ('ehs.ergonomia.aep.item_resposta', '/dashboard/ehs/ergonomia', 'Resposta',
   'Se o ponto está conforme, não conforme, não se aplica, ou ainda a confirmar.',
   'Define o que precisa de ação no posto.',
   'Não conforme', 'Marcar conforme sem ter verificado no posto.', 'ehs', 11),
  ('ehs.ergonomia.aep.item_recomendacao', '/dashboard/ehs/ergonomia', 'Recomendação',
   'O que fazer para corrigir o ponto não conforme.',
   'Vira a ação do plano do PGR quando o ponto é não conforme.',
   'Ajustar altura da bancada e incluir apoio para os pés.', 'Recomendação genérica que não resolve o ponto.', 'ehs', 12)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 6) Seed SÓ na DEMO EHS (idempotente; AEP de exemplo por posto)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
  v_a uuid;
  v_base text := 'NR-17 (ergonomia) · NR-36 (frigoríficos)';
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- só semeia se a empresa alvo for DEMO (guarda is_demo)
  END IF;

  SELECT id INTO v_a FROM public.ehs_ergonomia_aep
   WHERE company_id = v_demo AND posto = 'Montagem — esteira 2 (exemplo)';
  IF v_a IS NULL THEN
    INSERT INTO public.ehs_ergonomia_aep(
      company_id, posto, setor, avaliador, situacao, nivel_risco, recomenda_aet, observacoes, base_legal)
    VALUES (v_demo, 'Montagem — esteira 2 (exemplo)', 'Produção', 'Responsável de SST',
      'rascunho', 'a_confirmar', false,
      'Exemplo na DEMO — revise os pontos com o profissional responsável antes de concluir.', v_base)
    RETURNING id INTO v_a;

    INSERT INTO public.ehs_ergonomia_aep_item(company_id, aep_id, ordem, item, fator, resposta, recomendacao, base_legal)
    VALUES
      (v_demo, v_a, 1, 'Mobiliário permite postura adequada ao trabalhador?', 'Mobiliário', 'a_confirmar', NULL, v_base),
      (v_demo, v_a, 2, 'As pausas e o rodízio do posto estão sendo cumpridos?', 'Organização do trabalho', 'a_confirmar', NULL, v_base),
      (v_demo, v_a, 3, 'Há movimentos repetitivos ou esforço acima do recomendado?', 'Biomecânico', 'a_confirmar', NULL, v_base),
      (v_demo, v_a, 4, 'Iluminação, ruído e temperatura do posto são adequados?', 'Ambiente', 'a_confirmar', NULL, v_base);
  END IF;
END $seed$;
