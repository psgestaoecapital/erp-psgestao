-- ============================================================
-- PS EHS · M2 Gerenciamento de riscos ocupacionais (GRO e PGR, NR-1) · onda E2
-- Plano de ação do PGR: medida, responsável, prazo, custo, evidência.
-- Code: aud8claudeps
-- ============================================================
-- Requisito do blueprint_tela_requisito (vertical 'ehs', tela_num 2):
--   • 421a73f6-4b1d-4021-86a4-ac13db2c12fa
--     "Plano de ação do PGR: Medida, responsável, prazo, custo, evidência" (ausente)
--
-- ADITIVA (RD-94.1 c): tabela/RPCs NOVOS, RLS por empresa, REVOKE anon/PUBLIC,
-- sem UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b). Nenhum nome de terceiro (RD-100).
-- Vincula-se (opcional) a um risco do inventário já existente em produção
-- (public.prod_setor_risco). Backend (fatia 1): tabela + RPCs + ajuda de campo;
-- a tela do plano de ação entra na fatia 2.
--
-- SEGURANÇA: a tabela guarda CUSTO (custo_estimado). Para não expor coluna de
-- custo por acesso direto, a tabela NÃO recebe GRANT direto para authenticated:
-- todo acesso passa pelas RPCs SECURITY DEFINER (guarda por empresa via
-- fn_compliance_assert). anon/PUBLIC sem nenhum privilégio.

-- ------------------------------------------------------------
-- 1) Tabela: itens do plano de ação do PGR por empresa
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.compliance_pgr_plano_acao (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        uuid NOT NULL,
  risco_id          uuid REFERENCES public.prod_setor_risco(id) ON DELETE SET NULL,
  medida            text NOT NULL,                       -- o que será feito (ação de controle)
  responsavel       text,                                -- quem responde pela ação
  prazo             date,                                -- data-limite da ação
  custo_estimado    numeric(14,2),                       -- custo previsto da medida
  status            text NOT NULL DEFAULT 'pendente'
                      CHECK (status IN ('pendente','em_andamento','concluida','cancelada')),
  evidencia         text,                                -- link/descrição da prova de execução
  criado_por        uuid,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  ativo             boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ix_compliance_pgr_plano_acao_company
  ON public.compliance_pgr_plano_acao (company_id, ativo, status);
CREATE INDEX IF NOT EXISTS ix_compliance_pgr_plano_acao_risco
  ON public.compliance_pgr_plano_acao (risco_id);

ALTER TABLE public.compliance_pgr_plano_acao ENABLE ROW LEVEL SECURITY;
DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='compliance_pgr_plano_acao'
                   AND policyname='p_compliance_pgr_plano_acao_tenant') THEN
    CREATE POLICY p_compliance_pgr_plano_acao_tenant ON public.compliance_pgr_plano_acao
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;
-- Sem GRANT direto (coluna de custo): acesso só pelas RPCs SECURITY DEFINER.
REVOKE ALL ON public.compliance_pgr_plano_acao FROM anon, PUBLIC;
REVOKE ALL ON public.compliance_pgr_plano_acao FROM authenticated;

-- ------------------------------------------------------------
-- 2) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_pgr_plano_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'prazo') NULLS LAST, (x->>'medida')), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', a.id,
      'risco_id', a.risco_id,
      'risco_descricao', r.descricao,
      'medida', a.medida,
      'responsavel', a.responsavel,
      'prazo', a.prazo,
      'custo_estimado', a.custo_estimado,
      'status', a.status,
      'evidencia', a.evidencia
    ) AS x
    FROM public.compliance_pgr_plano_acao a
    LEFT JOIN public.prod_setor_risco r
      ON r.id = a.risco_id AND r.company_id = a.company_id
    WHERE a.company_id = p_company_id AND a.ativo
  ) q;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_pgr_plano_salvar(
  p_company_id uuid, p_id uuid, p_medida text,
  p_risco_id uuid DEFAULT NULL, p_responsavel text DEFAULT NULL,
  p_prazo date DEFAULT NULL, p_custo_estimado numeric DEFAULT NULL,
  p_status text DEFAULT 'pendente', p_evidencia text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; v_status text;
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_medida),'') = '' THEN
    RAISE EXCEPTION 'Informe a medida (o que será feito) do plano de ação.'; END IF;
  v_status := COALESCE(NULLIF(btrim(p_status),''),'pendente');
  IF v_status NOT IN ('pendente','em_andamento','concluida','cancelada') THEN
    RAISE EXCEPTION 'Situação inválida: use pendente, em andamento, concluída ou cancelada.'; END IF;
  IF p_custo_estimado IS NOT NULL AND p_custo_estimado < 0 THEN
    RAISE EXCEPTION 'O custo estimado não pode ser negativo.'; END IF;
  -- O risco vinculado, quando informado, tem de ser da MESMA empresa.
  IF p_risco_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.prod_setor_risco r
         WHERE r.id = p_risco_id AND r.company_id = p_company_id) THEN
    RAISE EXCEPTION 'Risco vinculado não encontrado nesta empresa.'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.compliance_pgr_plano_acao(
      company_id, risco_id, medida, responsavel, prazo, custo_estimado, status, evidencia, criado_por)
    VALUES (p_company_id, p_risco_id, btrim(p_medida), NULLIF(btrim(p_responsavel),''),
      p_prazo, p_custo_estimado, v_status, NULLIF(btrim(p_evidencia),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.compliance_pgr_plano_acao SET
      risco_id = p_risco_id,
      medida = btrim(p_medida),
      responsavel = NULLIF(btrim(p_responsavel),''),
      prazo = p_prazo,
      custo_estimado = p_custo_estimado,
      status = v_status,
      evidencia = NULLIF(btrim(p_evidencia),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Item do plano de ação não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_pgr_plano_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.compliance_pgr_plano_acao SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item do plano de ação não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_pgr_plano_listar(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_pgr_plano_salvar(uuid,uuid,text,uuid,text,date,numeric,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_pgr_plano_inativar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pgr_plano_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pgr_plano_salvar(uuid,uuid,text,uuid,text,date,numeric,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_pgr_plano_inativar(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 3) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.pgr_plano.empresa_alvo', '/dashboard/ehs/matriz', 'Empresa',
   'Quando você administra um grupo, escolha a empresa cujo plano de ação do PGR quer ver e manter.',
   'Garante que o plano de ação é da empresa certa.',
   'EHS Modelo', 'Lançar uma ação na empresa errada do grupo.', 'ehs', 0),
  ('ehs.pgr_plano.risco_vinculado', '/dashboard/ehs/matriz', 'Risco vinculado',
   'Opcional: escolha o risco do inventário a que esta ação responde. Deixe em branco para uma ação geral do PGR.',
   'Liga a medida de controle ao risco que ela trata, para a rastreabilidade do GRO (NR-1).',
   'Ruído contínuo das serras acima de 85 dB(A)', 'Vincular a um risco de outra empresa (não aparece na lista).', 'ehs', 1),
  ('ehs.pgr_plano.medida', '/dashboard/ehs/matriz', 'Medida',
   'Descreva o que será feito para eliminar, reduzir ou controlar o risco (medida de controle).',
   'É a ação do plano; sem ela o item não é salvo.',
   'Instalar proteção acústica e exigir protetor auricular na linha de corte', 'Deixar a medida em branco ou genérica demais ("melhorar segurança").', 'ehs', 2),
  ('ehs.pgr_plano.responsavel', '/dashboard/ehs/matriz', 'Responsável',
   'Quem responde pela execução da ação (nome ou função).',
   'Deixa claro quem deve cumprir o prazo da medida.',
   'Encarregado de produção', 'Não indicar responsável — ninguém cobra o prazo.', 'ehs', 3),
  ('ehs.pgr_plano.prazo', '/dashboard/ehs/matriz', 'Prazo',
   'Data-limite para concluir a ação.',
   'Permite acompanhar ações vencidas e priorizar o plano.',
   '31/03/2027', 'Pôr um prazo já vencido sem revisar a ação.', 'ehs', 4),
  ('ehs.pgr_plano.custo_estimado', '/dashboard/ehs/matriz', 'Custo estimado',
   'Valor previsto para executar a medida, em reais. Deixe em branco se ainda não houver estimativa.',
   'Ajuda a orçar o PGR e priorizar as ações pelo custo.',
   '4.500,00', 'Informar custo negativo ou misturar com outra moeda.', 'ehs', 5),
  ('ehs.pgr_plano.status', '/dashboard/ehs/matriz', 'Situação',
   'Em que ponto a ação está: pendente, em andamento, concluída ou cancelada.',
   'Mostra o avanço do plano de ação do PGR.',
   'Em andamento', 'Deixar como concluída sem anexar a evidência.', 'ehs', 6),
  ('ehs.pgr_plano.evidencia', '/dashboard/ehs/matriz', 'Evidência',
   'Link ou descrição da prova de que a ação foi feita (nota fiscal, foto, laudo, ordem de serviço).',
   'Comprova a execução da medida para auditoria e fiscalização.',
   'Laudo acústico pós-instalação de 10/03/2027', 'Marcar como concluída sem registrar a evidência.', 'ehs', 7)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 4) Seed SÓ na DEMO EHS (idempotente por company_id + medida)
-- ------------------------------------------------------------
DO $seed$
DECLARE
  v_demo uuid := 'b0700000-0000-4000-a000-00000000000b';
  v_is_demo boolean;
  v_risco_ruido uuid;
  v_risco_frio  uuid;
BEGIN
  SELECT is_demo INTO v_is_demo FROM public.companies WHERE id = v_demo;
  IF COALESCE(v_is_demo,false) IS DISTINCT FROM true THEN
    RETURN;  -- só semeia se a empresa alvo for DEMO (guarda is_demo)
  END IF;

  SELECT id INTO v_risco_ruido FROM public.prod_setor_risco
    WHERE company_id = v_demo AND excluido_em IS NULL AND descricao ILIKE '%ruído%' LIMIT 1;
  SELECT id INTO v_risco_frio FROM public.prod_setor_risco
    WHERE company_id = v_demo AND excluido_em IS NULL AND descricao ILIKE '%frio%' LIMIT 1;

  INSERT INTO public.compliance_pgr_plano_acao(company_id, risco_id, medida, responsavel, prazo, custo_estimado, status, evidencia)
  SELECT v_demo, v_risco_ruido,
         'Instalar enclausuramento acústico nas serras e fornecer protetor auricular classificado',
         'Encarregado de produção', DATE '2027-03-31', 12000.00, 'em_andamento',
         'Projeto acústico aprovado em 02/2027'
  WHERE NOT EXISTS (SELECT 1 FROM public.compliance_pgr_plano_acao
                    WHERE company_id = v_demo AND medida ILIKE 'Instalar enclausuramento acústico%');

  INSERT INTO public.compliance_pgr_plano_acao(company_id, risco_id, medida, responsavel, prazo, custo_estimado, status, evidencia)
  SELECT v_demo, v_risco_frio,
         'Fornecer vestimenta térmica e revezamento na área de abate',
         'Técnico de segurança', DATE '2027-02-15', 3500.00, 'pendente', NULL
  WHERE NOT EXISTS (SELECT 1 FROM public.compliance_pgr_plano_acao
                    WHERE company_id = v_demo AND medida ILIKE 'Fornecer vestimenta térmica%');
END $seed$;
