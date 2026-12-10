-- Hub · Gestão de Obras · tela 320 (Medição do empreiteiro) — CHECKLIST DOCUMENTAL da empreiteira
-- Requisitos blueprint (ambos 'ausente'): 6fa419bd (checklist com aprovado/não aprovado por documento:
-- CNDT; certidão conjunta federais+previdência; CND estadual; CND municipal; CRF do FGTS; GFIP/SEFIP;
-- folha assinada; GPS quitada; GRF quitada; folhas de ponto assinadas; ficha de EPI/EPC) e PARTE de
-- ed619a7d (o app mostra o que falta; alerta de validade). Esta fatia é a CAMADA DE DADOS (slice 1):
-- catálogo fixo dos documentos exigidos + tabela do estado por medição + RPCs guardadas de leitura/escrita.
-- NÃO entra aqui (fica para fatias separadas, sensíveis):
--   * gate de pagamento (req 9c72ad7d: liberar pagamento só com documentos completos) — SENSÍVEL, fora.
--   * reaproveitamento automático das certidões do cadastro do fornecedor (324) e integração EHS/RH.
-- Tudo ADITIVO e idempotente (CREATE ... IF NOT EXISTS / CREATE OR REPLACE / INSERT ... ON CONFLICT).
-- RLS por company_id (espelha obra_subempreiteiro_medicao) + REVOKE anon/PUBLIC. Soft-delete rastreável.
-- Nenhum dado de cliente real é tocado (só estrutura e catálogo de referência).
--
-- Plano de volta (reverter o estado anterior):
--   DROP FUNCTION IF EXISTS public.fn_obra_subempreiteiro_documento_excluir(uuid);
--   DROP FUNCTION IF EXISTS public.fn_obra_subempreiteiro_documento_salvar(uuid,text,text,date,text);
--   DROP FUNCTION IF EXISTS public.fn_obra_subempreiteiro_documento_listar(uuid);
--   DROP FUNCTION IF EXISTS public.fn_obra_subempreiteiro_documento_catalogo();
--   DROP TABLE IF EXISTS public.obra_subempreiteiro_documento;
--   DELETE FROM public.erp_ajuda_campo WHERE chave LIKE 'projetos.subempreiteiro.doc.%';

-- 1) Catálogo FIXO dos documentos exigidos (referência; não depende de empresa) -------------------------
--    exige_validade = true nas certidões com data de validade própria (vencem); false nas obrigações
--    mensais comprovadas por competência (folha, ponto, GPS, GRF, GFIP, EPI).
CREATE OR REPLACE FUNCTION public.fn_obra_subempreiteiro_documento_catalogo()
RETURNS TABLE (codigo text, rotulo text, exige_validade boolean, ordem integer)
LANGUAGE sql IMMUTABLE AS $f$
  SELECT * FROM (VALUES
    ('cndt',           'CNDT (Certidão Negativa de Débitos Trabalhistas)',               true,  1),
    ('cnd_federal',    'Certidão conjunta de tributos federais e previdência',           true,  2),
    ('cnd_estadual',   'CND estadual',                                                   true,  3),
    ('cnd_municipal',  'CND municipal',                                                  true,  4),
    ('crf_fgts',       'CRF do FGTS',                                                    true,  5),
    ('gfip_sefip',     'Comprovante GFIP/SEFIP',                                         false, 6),
    ('folha_assinada', 'Folha de pagamento assinada',                                    false, 7),
    ('gps_quitada',    'GPS quitada',                                                    false, 8),
    ('grf_quitada',    'GRF quitada',                                                    false, 9),
    ('ponto_assinado', 'Folhas de ponto assinadas',                                      false, 10),
    ('epi_epc',        'Ficha de entrega de EPI/EPC',                                    false, 11)
  ) AS c(codigo, rotulo, exige_validade, ordem);
$f$;

REVOKE ALL ON FUNCTION public.fn_obra_subempreiteiro_documento_catalogo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_subempreiteiro_documento_catalogo() TO authenticated, service_role;

-- 2) Estado do checklist por medição do subempreiteiro -------------------------------------------------
--    Uma linha por (medicao_id, tipo). A ausência de linha = documento 'pendente' (default do catálogo).
CREATE TABLE IF NOT EXISTS public.obra_subempreiteiro_documento (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  medicao_id     uuid NOT NULL REFERENCES public.obra_subempreiteiro_medicao(id) ON DELETE CASCADE,
  obra_id        uuid NOT NULL REFERENCES public.projetos_obras(id) ON DELETE CASCADE,
  tipo           text NOT NULL,                         -- código do catálogo (fn_..._catalogo)
  situacao       text NOT NULL DEFAULT 'pendente'
                   CHECK (situacao IN ('pendente','aprovado','nao_aprovado')),
  validade       date,                                  -- validade da certidão (quando exige_validade)
  observacao     text,
  anexo_url      text,                                  -- link do arquivo no Storage (fatia futura)
  excluido_em     timestamptz,
  excluido_por    uuid,
  atualizado_por  uuid,
  criado_por     uuid,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

-- Um registro vivo por tipo por medição (parcial: ignora linhas soft-deletadas).
CREATE UNIQUE INDEX IF NOT EXISTS uq_sub_doc_medicao_tipo
  ON public.obra_subempreiteiro_documento(medicao_id, tipo) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_sub_doc_medicao
  ON public.obra_subempreiteiro_documento(medicao_id) WHERE excluido_em IS NULL;

-- 3) RLS por company_id (espelha obra_subempreiteiro_medicao) + REVOKE anon/PUBLIC ---------------------
ALTER TABLE public.obra_subempreiteiro_documento ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS obra_subempreiteiro_documento_rw ON public.obra_subempreiteiro_documento;
CREATE POLICY obra_subempreiteiro_documento_rw ON public.obra_subempreiteiro_documento
  FOR ALL USING (company_id IN (SELECT public.get_user_company_ids()))
  WITH CHECK (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.obra_subempreiteiro_documento FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.obra_subempreiteiro_documento TO authenticated, service_role;

-- 4) Leitura: checklist completo de uma medição (catálogo LEFT JOIN estado), com alerta de validade ----
--    alerta: 'vencido' (validade < hoje), 'a_vencer' (validade <= hoje+15), senão null.
--    resumo: contagem por situação + exigidos/aprovados + se o checklist está completo (só leitura; o
--    gate de pagamento NÃO vive aqui — é só um indicador de completude).
CREATE OR REPLACE FUNCTION public.fn_obra_subempreiteiro_documento_listar(p_medicao_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE
  v_company uuid;
  v_rows    jsonb;
  v_total   int;
  v_aprov   int;
  v_reprov  int;
  v_pend    int;
  v_vencido int;
BEGIN
  SELECT company_id INTO v_company FROM public.obra_subempreiteiro_medicao
   WHERE id = p_medicao_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Medição não encontrada');
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH base AS (
    SELECT cat.codigo, cat.rotulo, cat.exige_validade, cat.ordem,
           COALESCE(d.situacao, 'pendente') AS situacao,
           d.validade, d.observacao, d.anexo_url, d.atualizado_em,
           CASE
             WHEN d.validade IS NULL THEN NULL
             WHEN d.validade < CURRENT_DATE THEN 'vencido'
             WHEN d.validade <= CURRENT_DATE + 15 THEN 'a_vencer'
             ELSE NULL
           END AS alerta
      FROM public.fn_obra_subempreiteiro_documento_catalogo() cat
      LEFT JOIN public.obra_subempreiteiro_documento d
        ON d.medicao_id = p_medicao_id AND d.tipo = cat.codigo AND d.excluido_em IS NULL
  )
  SELECT jsonb_agg(jsonb_build_object(
           'tipo', codigo, 'rotulo', rotulo, 'exige_validade', exige_validade,
           'situacao', situacao, 'validade', validade, 'observacao', observacao,
           'anexo_url', anexo_url, 'alerta', alerta, 'atualizado_em', atualizado_em
         ) ORDER BY ordem),
         count(*),
         count(*) FILTER (WHERE situacao = 'aprovado'),
         count(*) FILTER (WHERE situacao = 'nao_aprovado'),
         count(*) FILTER (WHERE situacao = 'pendente'),
         count(*) FILTER (WHERE alerta = 'vencido')
    INTO v_rows, v_total, v_aprov, v_reprov, v_pend, v_vencido
  FROM base;

  RETURN jsonb_build_object(
    'ok', true,
    'medicao_id', p_medicao_id,
    'documentos', COALESCE(v_rows, '[]'::jsonb),
    'resumo', jsonb_build_object(
      'total', v_total, 'aprovados', v_aprov, 'nao_aprovados', v_reprov,
      'pendentes', v_pend, 'vencidos', v_vencido,
      -- completo = todos aprovados e nenhuma validade vencida (indicador de leitura, não trava pagamento)
      'completo', (v_aprov = v_total AND v_vencido = 0)
    )
  );
END; $f$;

REVOKE ALL ON FUNCTION public.fn_obra_subempreiteiro_documento_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_subempreiteiro_documento_listar(uuid) TO authenticated, service_role;

-- 5) Escrita: registra/atualiza a situação de UM documento do checklist (upsert por tipo) -------------
CREATE OR REPLACE FUNCTION public.fn_obra_subempreiteiro_documento_salvar(
  p_medicao_id uuid, p_tipo text, p_situacao text, p_validade date DEFAULT NULL, p_observacao text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE
  v_company uuid;
  v_obra    uuid;
  v_id      uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fn_obra_subempreiteiro_documento_catalogo() WHERE codigo = p_tipo) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Tipo de documento inválido');
  END IF;
  IF COALESCE(p_situacao,'') NOT IN ('pendente','aprovado','nao_aprovado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Situação inválida');
  END IF;

  SELECT company_id, obra_id INTO v_company, v_obra FROM public.obra_subempreiteiro_medicao
   WHERE id = p_medicao_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Medição não encontrada');
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.obra_subempreiteiro_documento
    (company_id, medicao_id, obra_id, tipo, situacao, validade, observacao, criado_por, atualizado_por)
  VALUES
    (v_company, p_medicao_id, v_obra, p_tipo, p_situacao, p_validade, NULLIF(btrim(COALESCE(p_observacao,'')),''),
     auth.uid(), auth.uid())
  ON CONFLICT (medicao_id, tipo) WHERE excluido_em IS NULL
  DO UPDATE SET situacao = EXCLUDED.situacao, validade = EXCLUDED.validade,
                observacao = EXCLUDED.observacao, atualizado_por = auth.uid(), atualizado_em = now()
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'tipo', p_tipo, 'situacao', p_situacao);
END; $f$;

REVOKE ALL ON FUNCTION public.fn_obra_subempreiteiro_documento_salvar(uuid,text,text,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_subempreiteiro_documento_salvar(uuid,text,text,date,text) TO authenticated, service_role;

-- 6) Exclusão rastreável (soft-delete) de UM documento — volta o tipo ao estado 'pendente' ------------
CREATE OR REPLACE FUNCTION public.fn_obra_subempreiteiro_documento_excluir(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.obra_subempreiteiro_documento
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Documento não encontrado ou já excluído');
  END IF;
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  UPDATE public.obra_subempreiteiro_documento
     SET excluido_em = now(), excluido_por = auth.uid()
   WHERE id = p_id AND excluido_em IS NULL;

  RETURN jsonb_build_object('ok', true, 'id', p_id);
END; $f$;

REVOKE ALL ON FUNCTION public.fn_obra_subempreiteiro_documento_excluir(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_obra_subempreiteiro_documento_excluir(uuid) TO authenticated, service_role;

-- 7) Ajuda "?" (RD-95) dos campos do futuro bloco de checklist na tela (slice de UI) -------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.subempreiteiro.doc.tipo', '/dashboard/projetos/obras/[id]/subempreiteiros', 'Checklist documental', 'Documento',
  'Documento exigido da empreiteira para liberar a medição (CNDT, certidões federais/estadual/municipal, CRF do FGTS, GFIP/SEFIP, folha assinada, GPS/GRF quitadas, folhas de ponto assinadas, ficha de EPI/EPC).',
  'Organizar a conferência da documentação trabalhista e fiscal da empreiteira antes do pagamento, sem planilha paralela.',
  'CND estadual', 'Confundir CRF do FGTS (regularidade) com a GRF quitada (recolhimento do mês).', 'hub_projetos', 1, 1, 'publicado'),
 ('projetos.subempreiteiro.doc.situacao', '/dashboard/projetos/obras/[id]/subempreiteiros', 'Checklist documental', 'Situação',
  'Situação de cada documento: pendente (ainda não entregue/conferido), aprovado (conferido e válido) ou não aprovado (entregue mas reprovado).',
  'Mostrar de forma objetiva o que já está aprovado e o que falta para a documentação ficar completa.',
  'Aprovado', 'Deixar como pendente um documento já conferido — o checklist nunca fecha como completo.', 'hub_projetos', 2, 1, 'publicado'),
 ('projetos.subempreiteiro.doc.validade', '/dashboard/projetos/obras/[id]/subempreiteiros', 'Checklist documental', 'Validade',
  'Data de validade da certidão (quando o documento tem validade própria). Documentos sem validade (folha, ponto, GPS, GRF, GFIP, EPI) deixam este campo em branco.',
  'Avisar com antecedência quando uma certidão está vencida ou perto de vencer (alerta a partir de 15 dias).',
  '31/12/2026', 'Esquecer a validade: sem a data, o sistema não consegue avisar o vencimento.', 'hub_projetos', 3, 1, 'publicado'),
 ('projetos.subempreiteiro.doc.resumo', '/dashboard/projetos/obras/[id]/subempreiteiros', 'Checklist documental', 'Documentação',
  'Resumo do checklist da medição: quantos documentos estão aprovados, pendentes ou vencidos, e se a documentação está completa.',
  'Ver de relance se a empreiteira já entregou tudo — é só indicador de leitura; a trava de pagamento é uma etapa separada.',
  '9 de 11 aprovados · 1 vencido', 'Achar que "completo" libera o pagamento sozinho: a liberação é uma etapa à parte.', 'hub_projetos', 4, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
