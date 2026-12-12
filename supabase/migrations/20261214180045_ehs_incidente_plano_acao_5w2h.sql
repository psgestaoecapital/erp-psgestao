-- ============================================================
-- PS EHS · M12 Incidentes e investigação · onda E7
-- Plano de ação do incidente (CAPA): 5W2H + verificação de eficácia.
-- Code: auditor_pdca_1
-- ============================================================
-- Requisito do blueprint_tela_requisito (vertical 'ehs', M12):
--   • ba239cc7  "Plano de ação: 5W2H e eficácia" (ausente)
--
-- ADITIVA (RD-94.1 c): tabela/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC,
-- sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b, guarda is_demo). Nenhum nome de
-- terceiro (RD-100). Vincula-se a um incidente já existente (public.ehs_incidente).
-- Backend (fatia 1): tabela + RPCs + ajuda de campo; a tela (editor 5W2H +
-- verificação de eficácia no detalhe do incidente) entra na fatia 2.
--
-- SEGURANÇA: a tabela guarda CUSTO (quanto_estimado). Para não expor coluna de
-- custo por acesso direto, a tabela NÃO recebe GRANT direto para authenticated:
-- todo acesso passa pelas RPCs SECURITY DEFINER (guarda por empresa via
-- fn_compliance_assert + validação de que o incidente é da MESMA empresa).
-- anon/PUBLIC sem nenhum privilégio.
-- Vale para: EHS (incidentes/investigação); o mesmo padrão 5W2H serve a planos
-- de ação de inspeção, auditoria e não conformidade (M10/M17) em fatias futuras.

-- ------------------------------------------------------------
-- 1) Tabela: itens do plano de ação (5W2H) por incidente
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ehs_incidente_plano_acao (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             uuid NOT NULL,
  incidente_id           uuid NOT NULL REFERENCES public.ehs_incidente(id) ON DELETE CASCADE,
  -- 5W2H
  o_que                  text NOT NULL,                 -- What  : ação a executar
  por_que                text,                          -- Why   : justificativa (o que evita)
  onde                   text,                          -- Where : local da ação
  quem                   text,                          -- Who   : responsável (nome ou função)
  quando                 date,                          -- When  : prazo da ação
  como                   text,                          -- How   : como será feita
  quanto_estimado        numeric(14,2),                 -- How much : custo previsto (R$)
  status                 text NOT NULL DEFAULT 'pendente'
                           CHECK (status IN ('pendente','em_andamento','concluida','cancelada')),
  concluida_em           date,                          -- data real de conclusão da ação
  evidencia              text,                          -- prova de execução (link/descrição)
  -- Verificação de eficácia (a ação resolveu de fato a causa?)
  eficacia_verificada_em date,
  eficacia_responsavel   text,
  eficaz                 boolean,                       -- NULL = ainda não verificado
  eficacia_observacao    text,
  criado_por             uuid,
  criado_em              timestamptz NOT NULL DEFAULT now(),
  atualizado_em          timestamptz NOT NULL DEFAULT now(),
  ativo                  boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_plano_acao_company
  ON public.ehs_incidente_plano_acao (company_id, ativo, status);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_plano_acao_incidente
  ON public.ehs_incidente_plano_acao (incidente_id);

ALTER TABLE public.ehs_incidente_plano_acao ENABLE ROW LEVEL SECURITY;
DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='ehs_incidente_plano_acao'
                   AND policyname='p_ehs_incidente_plano_acao_tenant') THEN
    CREATE POLICY p_ehs_incidente_plano_acao_tenant ON public.ehs_incidente_plano_acao
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;
-- Sem GRANT direto (coluna de custo): acesso só pelas RPCs SECURITY DEFINER.
REVOKE ALL ON public.ehs_incidente_plano_acao FROM anon, PUBLIC;
REVOKE ALL ON public.ehs_incidente_plano_acao FROM authenticated;

-- ------------------------------------------------------------
-- 2) RPCs (SECURITY DEFINER, guarda por empresa + incidente da empresa)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_plano_listar(
  p_company_id uuid, p_incidente_id uuid DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'quando') NULLS LAST, (x->>'o_que')), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', a.id,
      'incidente_id', a.incidente_id,
      'incidente_titulo', i.titulo,
      'o_que', a.o_que,
      'por_que', a.por_que,
      'onde', a.onde,
      'quem', a.quem,
      'quando', a.quando,
      'como', a.como,
      'quanto_estimado', a.quanto_estimado,
      'status', a.status,
      'concluida_em', a.concluida_em,
      'evidencia', a.evidencia,
      'eficacia_verificada_em', a.eficacia_verificada_em,
      'eficacia_responsavel', a.eficacia_responsavel,
      'eficaz', a.eficaz,
      'eficacia_observacao', a.eficacia_observacao,
      'vencida', (a.quando IS NOT NULL AND a.quando < CURRENT_DATE AND a.status IN ('pendente','em_andamento'))
    ) AS x
    FROM public.ehs_incidente_plano_acao a
    JOIN public.ehs_incidente i
      ON i.id = a.incidente_id AND i.company_id = a.company_id
    WHERE a.company_id = p_company_id AND a.ativo
      AND (p_incidente_id IS NULL OR a.incidente_id = p_incidente_id)
  ) q;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_plano_salvar(
  p_company_id uuid, p_id uuid, p_incidente_id uuid, p_o_que text,
  p_por_que text DEFAULT NULL, p_onde text DEFAULT NULL, p_quem text DEFAULT NULL,
  p_quando date DEFAULT NULL, p_como text DEFAULT NULL, p_quanto_estimado numeric DEFAULT NULL,
  p_status text DEFAULT 'pendente', p_concluida_em date DEFAULT NULL, p_evidencia text DEFAULT NULL,
  p_eficacia_verificada_em date DEFAULT NULL, p_eficacia_responsavel text DEFAULT NULL,
  p_eficaz boolean DEFAULT NULL, p_eficacia_observacao text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; v_status text;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_o_que),'') = '' THEN
    RAISE EXCEPTION 'Informe o que será feito (ação) no plano de ação do incidente.'; END IF;
  v_status := COALESCE(NULLIF(btrim(p_status),''),'pendente');
  IF v_status NOT IN ('pendente','em_andamento','concluida','cancelada') THEN
    RAISE EXCEPTION 'Situação inválida: use pendente, em andamento, concluída ou cancelada.'; END IF;
  IF p_quanto_estimado IS NOT NULL AND p_quanto_estimado < 0 THEN
    RAISE EXCEPTION 'O custo estimado não pode ser negativo.'; END IF;
  IF p_eficaz IS NOT NULL AND p_eficacia_verificada_em IS NULL THEN
    RAISE EXCEPTION 'Para registrar a eficácia, informe a data da verificação de eficácia.'; END IF;
  -- O incidente vinculado tem de ser da MESMA empresa.
  IF NOT EXISTS (SELECT 1 FROM public.ehs_incidente i
                  WHERE i.id = p_incidente_id AND i.company_id = p_company_id) THEN
    RAISE EXCEPTION 'Incidente vinculado não encontrado nesta empresa.'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.ehs_incidente_plano_acao(
      company_id, incidente_id, o_que, por_que, onde, quem, quando, como, quanto_estimado,
      status, concluida_em, evidencia, eficacia_verificada_em, eficacia_responsavel,
      eficaz, eficacia_observacao, criado_por)
    VALUES (p_company_id, p_incidente_id, btrim(p_o_que), NULLIF(btrim(p_por_que),''),
      NULLIF(btrim(p_onde),''), NULLIF(btrim(p_quem),''), p_quando, NULLIF(btrim(p_como),''),
      p_quanto_estimado, v_status, p_concluida_em, NULLIF(btrim(p_evidencia),''),
      p_eficacia_verificada_em, NULLIF(btrim(p_eficacia_responsavel),''), p_eficaz,
      NULLIF(btrim(p_eficacia_observacao),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.ehs_incidente_plano_acao SET
      incidente_id = p_incidente_id,
      o_que = btrim(p_o_que),
      por_que = NULLIF(btrim(p_por_que),''),
      onde = NULLIF(btrim(p_onde),''),
      quem = NULLIF(btrim(p_quem),''),
      quando = p_quando,
      como = NULLIF(btrim(p_como),''),
      quanto_estimado = p_quanto_estimado,
      status = v_status,
      concluida_em = p_concluida_em,
      evidencia = NULLIF(btrim(p_evidencia),''),
      eficacia_verificada_em = p_eficacia_verificada_em,
      eficacia_responsavel = NULLIF(btrim(p_eficacia_responsavel),''),
      eficaz = p_eficaz,
      eficacia_observacao = NULLIF(btrim(p_eficacia_observacao),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Item do plano de ação não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_plano_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.ehs_incidente_plano_acao SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item do plano de ação não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_incidente_plano_listar(uuid,uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_plano_salvar(uuid,uuid,uuid,text,text,text,text,date,text,numeric,text,date,text,date,text,boolean,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_plano_inativar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_plano_listar(uuid,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_plano_salvar(uuid,uuid,uuid,text,text,text,text,date,text,numeric,text,date,text,date,text,boolean,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_plano_inativar(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 3) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.incidente_plano.o_que', '/dashboard/ehs/incidentes', 'O quê (ação)',
   'Descreva a ação que será feita para eliminar a causa do incidente e evitar que ele volte.',
   'É a ação do plano (o "O quê" do 5W2H); sem ela o item não é salvo.',
   'Instalar luva de malha de aço na operação de desossa', 'Deixar a ação em branco ou vaga demais ("ter mais cuidado").', 'ehs', 0),
  ('ehs.incidente_plano.por_que', '/dashboard/ehs/incidentes', 'Por quê',
   'Explique por que esta ação é necessária — qual causa ela trata ou o que ela evita.',
   'Liga a ação à causa raiz investigada (o "Por quê" do 5W2H).',
   'A ausência de proteção na mão permitiu o corte com a faca', 'Repetir o título do incidente em vez da causa.', 'ehs', 1),
  ('ehs.incidente_plano.onde', '/dashboard/ehs/incidentes', 'Onde',
   'Local onde a ação será executada (setor, posto, máquina).',
   'O "Onde" do 5W2H: situa a ação no chão de fábrica.',
   'Sala de desossa — bancada 3', 'Pôr a empresa inteira quando a ação é de um posto só.', 'ehs', 2),
  ('ehs.incidente_plano.quem', '/dashboard/ehs/incidentes', 'Quem (responsável)',
   'Quem responde pela execução da ação (nome ou função).',
   'O "Quem" do 5W2H: deixa claro quem cumpre o prazo.',
   'Técnico de segurança do trabalho', 'Não indicar responsável — ninguém cobra o prazo.', 'ehs', 3),
  ('ehs.incidente_plano.quando', '/dashboard/ehs/incidentes', 'Quando (prazo)',
   'Data-limite para concluir a ação.',
   'O "Quando" do 5W2H: permite acompanhar ações vencidas.',
   '31/01/2027', 'Pôr um prazo já vencido sem revisar a ação.', 'ehs', 4),
  ('ehs.incidente_plano.como', '/dashboard/ehs/incidentes', 'Como',
   'Como a ação será feita — método, etapas ou recurso usado.',
   'O "Como" do 5W2H: descreve a forma de execução.',
   'Compra de EPI certificado e treinamento de uso na troca de turno', 'Confundir o "Como" com o "O quê" (a própria ação).', 'ehs', 5),
  ('ehs.incidente_plano.quanto_estimado', '/dashboard/ehs/incidentes', 'Quanto (custo estimado)',
   'Valor previsto para executar a ação, em reais. Deixe em branco se ainda não houver estimativa.',
   'O "Quanto" do 5W2H: ajuda a orçar e priorizar as ações.',
   '1.800,00', 'Informar custo negativo ou misturar com outra moeda.', 'ehs', 6),
  ('ehs.incidente_plano.status', '/dashboard/ehs/incidentes', 'Situação',
   'Em que ponto a ação está: pendente, em andamento, concluída ou cancelada.',
   'Mostra o avanço do plano de ação do incidente.',
   'Em andamento', 'Marcar como concluída sem anexar a evidência.', 'ehs', 7),
  ('ehs.incidente_plano.evidencia', '/dashboard/ehs/incidentes', 'Evidência',
   'Link ou descrição da prova de que a ação foi feita (nota fiscal, foto, laudo, ordem de serviço).',
   'Comprova a execução da ação para auditoria e fiscalização.',
   'Foto da luva entregue e ficha de EPI assinada', 'Marcar como concluída sem registrar a evidência.', 'ehs', 8),
  ('ehs.incidente_plano.eficacia_verificada_em', '/dashboard/ehs/incidentes', 'Verificação de eficácia — data',
   'Data em que você conferiu se a ação realmente resolveu a causa do incidente.',
   'Fecha o ciclo PDCA: só verificando dá para dizer se a ação foi eficaz.',
   '28/02/2027', 'Verificar a eficácia no mesmo dia em que a ação foi concluída, sem dar tempo de observar.', 'ehs', 9),
  ('ehs.incidente_plano.eficacia_responsavel', '/dashboard/ehs/incidentes', 'Verificação de eficácia — responsável',
   'Quem verificou se a ação foi eficaz (nome ou função).',
   'Registra quem assinou a verificação de eficácia.',
   'Coordenador de SST', 'Deixar sem responsável a verificação de eficácia.', 'ehs', 10),
  ('ehs.incidente_plano.eficaz', '/dashboard/ehs/incidentes', 'A ação foi eficaz?',
   'Marque se a ação resolveu de fato a causa (não houve recorrência). Deixe em branco enquanto não verificar.',
   'Indica se o plano fechou o problema ou se precisa de nova ação.',
   'Sim', 'Marcar como eficaz sem informar a data da verificação.', 'ehs', 11),
  ('ehs.incidente_plano.eficacia_observacao', '/dashboard/ehs/incidentes', 'Verificação de eficácia — observação',
   'Anote o que foi observado na verificação (sem recorrência, nova ação necessária, etc.).',
   'Guarda o contexto da decisão de eficácia.',
   'Sem novos cortes na desossa em 60 dias de acompanhamento', 'Deixar em branco quando a ação não foi eficaz.', 'ehs', 12)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 4) Seed SÓ na DEMO EHS (idempotente por company_id + o_que)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
  v_inc_corte uuid;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- só semeia se a empresa alvo for DEMO (guarda is_demo)
  END IF;

  SELECT id INTO v_inc_corte FROM public.ehs_incidente
    WHERE company_id = v_demo AND excluido_em IS NULL AND titulo ILIKE '%corte na mão%' LIMIT 1;
  IF v_inc_corte IS NULL THEN RETURN; END IF;  -- sem incidente base, não semeia

  INSERT INTO public.ehs_incidente_plano_acao(
    company_id, incidente_id, o_que, por_que, onde, quem, quando, como, quanto_estimado,
    status, evidencia, eficacia_verificada_em, eficacia_responsavel, eficaz, eficacia_observacao)
  SELECT v_demo, v_inc_corte,
    'Fornecer luva de malha de aço e exigir o uso na desossa',
    'A mão ficou exposta à faca por falta de proteção adequada',
    'Sala de desossa', 'Técnico de segurança do trabalho', DATE '2027-01-31',
    'Compra de EPI certificado e treinamento de uso na troca de turno', 1800.00,
    'concluida', 'Ficha de EPI assinada e foto da entrega',
    DATE '2027-03-15', 'Coordenador de SST', true,
    'Sem novos cortes na desossa em 60 dias de acompanhamento'
  WHERE NOT EXISTS (SELECT 1 FROM public.ehs_incidente_plano_acao
                    WHERE company_id = v_demo AND o_que ILIKE 'Fornecer luva de malha de aço%');

  INSERT INTO public.ehs_incidente_plano_acao(
    company_id, incidente_id, o_que, por_que, onde, quem, quando, como, quanto_estimado, status, evidencia)
  SELECT v_demo, v_inc_corte,
    'Revisar o procedimento de afiação e guarda das facas',
    'Faca sem bainha aumenta o risco de corte no manuseio',
    'Sala de desossa', 'Encarregado de produção', DATE '2027-02-20',
    'Padronizar a guarda em bainha individual e revisar na auditoria interna', 500.00,
    'em_andamento', NULL
  WHERE NOT EXISTS (SELECT 1 FROM public.ehs_incidente_plano_acao
                    WHERE company_id = v_demo AND o_que ILIKE 'Revisar o procedimento de afiação%');
END $seed$;
