-- ============================================================
-- PS EHS · M17 Conformidade e sistema de gestão · onda E9
-- Biblioteca de requisitos legais por NR, com evidência e situação.
-- Code: auditor_pdca_1
-- ============================================================
-- Requisito do blueprint_tela_requisito (vertical 'ehs', M17, rota
-- /dashboard/ehs/validacao-automatica):
--   • 6708ce60  "Biblioteca de requisitos: Cada NR em requisitos com evidência" (ausente)
--
-- ADITIVA (RD-94.1 c): tabela/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC,
-- sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b, guarda is_demo). Nenhum nome de
-- terceiro (RD-100). Backend (fatia 1): tabela + RPCs + ajuda de campo; a tela
-- (lista por NR com situação e evidência) entra na fatia 2.
--
-- RD-107: cada linha guarda a BASE LEGAL citada (norma + item). A situação é
-- avaliação do cliente — nenhum número legal é cravado no código. A tabela não
-- tem coluna de custo/salário; mesmo assim segue o padrão RPC-only (SECURITY
-- DEFINER com guarda por empresa) e REVOKE anon/PUBLIC. "Tabela nova nasce
-- protegida": RLS ligada + REVOKE anon/PUBLIC/authenticated.
-- Vale para: EHS (todas as verticais que seguem NR — construção, indústria,
-- agro, oficina, revenda); a biblioteca é por empresa, sem id cravado.

-- ------------------------------------------------------------
-- 1) Tabela: requisitos legais por NR, por empresa
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_requisito_nr (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  norma         text NOT NULL,                 -- ex.: 'NR-06', 'NR-23', 'NR-07'
  item          text,                          -- ex.: '6.3', '7.4.3.1'
  exigencia     text NOT NULL,                 -- o que a norma exige (texto do requisito)
  base_legal    text,                          -- citação da base legal (RD-107)
  aplicavel     boolean NOT NULL DEFAULT true,  -- o requisito se aplica a esta empresa?
  situacao      text NOT NULL DEFAULT 'nao_avaliado'
                  CHECK (situacao IN ('atende','parcial','nao_atende','nao_aplicavel','nao_avaliado')),
  evidencia     text,                          -- prova de atendimento (link/descrição)
  responsavel   text,                          -- quem responde pelo requisito
  revisado_em   date,                          -- última revisão da situação
  observacao    text,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  ativo         boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ix_ehs_requisito_nr_company
  ON public.ehs_requisito_nr (company_id, ativo, norma, item);

ALTER TABLE public.ehs_requisito_nr ENABLE ROW LEVEL SECURITY;
DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_requisito_nr'
                   AND policyname='p_ehs_requisito_nr_tenant') THEN
    CREATE POLICY p_ehs_requisito_nr_tenant ON public.ehs_requisito_nr
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;
REVOKE ALL ON public.ehs_requisito_nr FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_requisito_nr FROM authenticated;

-- ------------------------------------------------------------
-- 2) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_requisito_nr_listar(
  p_company_id uuid, p_norma text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'norma'), (x->>'item') NULLS FIRST), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', a.id,
      'norma', a.norma,
      'item', a.item,
      'exigencia', a.exigencia,
      'base_legal', a.base_legal,
      'aplicavel', a.aplicavel,
      'situacao', a.situacao,
      'evidencia', a.evidencia,
      'responsavel', a.responsavel,
      'revisado_em', a.revisado_em,
      'observacao', a.observacao
    ) AS x
    FROM public.ehs_requisito_nr a
    WHERE a.company_id = p_company_id AND a.ativo
      AND (p_norma IS NULL OR a.norma = p_norma)
  ) q;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_requisito_nr_salvar(
  p_company_id uuid, p_id uuid, p_norma text, p_exigencia text,
  p_item text DEFAULT NULL, p_base_legal text DEFAULT NULL, p_aplicavel boolean DEFAULT true,
  p_situacao text DEFAULT 'nao_avaliado', p_evidencia text DEFAULT NULL,
  p_responsavel text DEFAULT NULL, p_revisado_em date DEFAULT NULL, p_observacao text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; v_sit text;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_norma),'') = '' THEN RAISE EXCEPTION 'Informe a norma (ex.: NR-06).'; END IF;
  IF COALESCE(btrim(p_exigencia),'') = '' THEN RAISE EXCEPTION 'Informe a exigência do requisito.'; END IF;
  v_sit := COALESCE(NULLIF(btrim(p_situacao),''),'nao_avaliado');
  IF v_sit NOT IN ('atende','parcial','nao_atende','nao_aplicavel','nao_avaliado') THEN
    RAISE EXCEPTION 'Situação inválida: use atende, parcial, não atende, não aplicável ou não avaliado.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.ehs_requisito_nr(
      company_id, norma, item, exigencia, base_legal, aplicavel, situacao, evidencia, responsavel, revisado_em, observacao, criado_por)
    VALUES (p_company_id, btrim(p_norma), NULLIF(btrim(p_item),''), btrim(p_exigencia),
      NULLIF(btrim(p_base_legal),''), COALESCE(p_aplicavel,true), v_sit, NULLIF(btrim(p_evidencia),''),
      NULLIF(btrim(p_responsavel),''), p_revisado_em, NULLIF(btrim(p_observacao),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_requisito_nr SET
      norma = btrim(p_norma),
      item = NULLIF(btrim(p_item),''),
      exigencia = btrim(p_exigencia),
      base_legal = NULLIF(btrim(p_base_legal),''),
      aplicavel = COALESCE(p_aplicavel,true),
      situacao = v_sit,
      evidencia = NULLIF(btrim(p_evidencia),''),
      responsavel = NULLIF(btrim(p_responsavel),''),
      revisado_em = p_revisado_em,
      observacao = NULLIF(btrim(p_observacao),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Requisito não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_requisito_nr_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.ehs_requisito_nr SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Requisito não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_requisito_nr_listar(uuid,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_requisito_nr_salvar(uuid,uuid,text,text,text,text,boolean,text,text,text,date,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_requisito_nr_inativar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_requisito_nr_listar(uuid,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_requisito_nr_salvar(uuid,uuid,text,text,text,text,boolean,text,text,text,date,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_requisito_nr_inativar(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 3) Ajuda de campo (RD-95)
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.requisito_nr.norma', '/dashboard/ehs/validacao-automatica', 'Norma',
   'Qual norma regulamentadora (NR) ou norma legal este requisito vem.',
   'Organiza a biblioteca de requisitos por norma.',
   'NR-06', 'Escrever o nome por extenso em vez do código da NR.', 'ehs', 0),
  ('ehs.requisito_nr.item', '/dashboard/ehs/validacao-automatica', 'Item',
   'Número do item da norma a que o requisito se refere (quando houver).',
   'Permite achar o trecho exato da norma.',
   '6.3', 'Confundir o número do item com a data da norma.', 'ehs', 1),
  ('ehs.requisito_nr.exigencia', '/dashboard/ehs/validacao-automatica', 'Exigência',
   'O que a norma exige, em uma frase objetiva.',
   'É o requisito em si; sem ele a linha não é salva.',
   'Fornecer gratuitamente EPI adequado ao risco, em perfeito estado.',
   'Copiar a norma inteira em vez do requisito objetivo.', 'ehs', 2),
  ('ehs.requisito_nr.base_legal', '/dashboard/ehs/validacao-automatica', 'Base legal',
   'A referência legal citada (norma, item, portaria). Nunca um número cravado sem base.',
   'Dá rastreabilidade legal ao requisito (RD-107).',
   'NR-06, item 6.3 (Portaria MTP 672/2021)', 'Pôr a exigência sem citar de onde ela vem.', 'ehs', 3),
  ('ehs.requisito_nr.aplicavel', '/dashboard/ehs/validacao-automatica', 'Aplicável?',
   'Marque se este requisito se aplica à sua empresa. Desmarque para requisitos que não valem no seu caso.',
   'Separa o que precisa ser cumprido do que não se aplica.',
   'Sim', 'Deixar aplicável um requisito que não vale para a atividade da empresa.', 'ehs', 4),
  ('ehs.requisito_nr.situacao', '/dashboard/ehs/validacao-automatica', 'Situação',
   'Como está o atendimento: atende, parcial, não atende, não aplicável ou não avaliado.',
   'Mostra o grau de conformidade com a norma.',
   'Parcial', 'Marcar "atende" sem registrar a evidência.', 'ehs', 5),
  ('ehs.requisito_nr.evidencia', '/dashboard/ehs/validacao-automatica', 'Evidência',
   'Link ou descrição da prova de atendimento (ficha de EPI, laudo, ordem de serviço, foto).',
   'Comprova o atendimento para auditoria e fiscalização.',
   'Fichas de EPI assinadas de 2026 e CA dos equipamentos.',
   'Marcar "atende" sem anexar nenhuma prova.', 'ehs', 6),
  ('ehs.requisito_nr.responsavel', '/dashboard/ehs/validacao-automatica', 'Responsável',
   'Quem responde pelo atendimento deste requisito (nome ou função).',
   'Deixa claro quem mantém o requisito em dia.',
   'Técnico de segurança do trabalho', 'Não indicar responsável pelo requisito.', 'ehs', 7),
  ('ehs.requisito_nr.revisado_em', '/dashboard/ehs/validacao-automatica', 'Revisado em',
   'Data da última vez que você conferiu a situação deste requisito.',
   'Ajuda a saber quais requisitos precisam de nova conferência.',
   '01/12/2026', 'Deixar a revisão antiga sem atualizar quando a situação mudou.', 'ehs', 8),
  ('ehs.requisito_nr.observacao', '/dashboard/ehs/validacao-automatica', 'Observação',
   'Qualquer anotação sobre o requisito (plano para atender, exceção, prazo).',
   'Guarda o contexto da avaliação.',
   'EPI em compra; previsão de entrega em 15/12.',
   'Usar a observação para o que deveria estar na evidência.', 'ehs', 9)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 4) Seed SÓ na DEMO EHS (idempotente por company_id + norma + exigencia)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN RETURN; END IF;

  INSERT INTO public.ehs_requisito_nr(company_id, norma, item, exigencia, base_legal, aplicavel, situacao, evidencia, responsavel, revisado_em)
  SELECT v_demo, x.norma, x.item, x.exigencia, x.base_legal, true, x.situacao, x.evidencia, x.responsavel, x.revisado_em
  FROM (VALUES
    ('NR-06','6.3','Fornecer gratuitamente EPI adequado ao risco, em perfeito estado.',
     'NR-06, item 6.3 (Portaria MTP 672/2021)','atende','Fichas de EPI assinadas e CA conferidos na entrega.','Técnico de segurança', DATE '2026-11-30'),
    ('NR-07','7.5.1','Manter o PCMSO e realizar os exames (ASO) nos prazos por função/GHE.',
     'NR-07 (Portaria SEPRT 6.734/2020)','parcial','PCMSO vigente; alguns ASOs periódicos pendentes.','Médico do trabalho', DATE '2026-11-30'),
    ('NR-23','23.1','Dispor de proteção e combate a incêndios adequados (extintores, saídas).',
     'NR-23 (Portaria MTb 221/2011)','nao_avaliado',NULL,'Brigada de incêndio', NULL)
  ) AS x(norma, item, exigencia, base_legal, situacao, evidencia, responsavel, revisado_em)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.ehs_requisito_nr r
     WHERE r.company_id = v_demo AND r.norma = x.norma AND r.exigencia = x.exigencia);
END $seed$;
