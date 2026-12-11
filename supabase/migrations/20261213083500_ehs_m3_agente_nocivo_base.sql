-- ============================================================
-- PS EHS · M3 Higiene ocupacional, laudos e aposentadoria especial · onda E8
-- Base de agentes nocivos: limites, nível de ação, Anexo IV do Decreto 3.048,
-- tabela do eSocial, atualização legal.
-- Code: aud8claudeps
-- ============================================================
-- Requisito do blueprint_tela_requisito (vertical 'ehs', tela_num 3):
--   • 62faae02-53dc-474d-8b27-e85a37ea8bdf
--     "Base de agentes nocivos: Limites, nível de ação, Anexo IV do Decreto 3.048,
--      tabela do eSocial, atualização legal" (sem cobertura / ausente)
--
-- ADITIVA (RD-94.1 c): tabela/RPCs NOVOS, RLS por empresa, REVOKE anon, sem
-- UPDATE/DELETE em dado de cliente. Idempotente. Seed SÓ na DEMO EHS
-- (b0700000-0000-4000-a000-00000000000b). Nenhum nome de terceiro (RD-100).
-- RD-104 / RD-107 item 2 (não induzir a erro): valor legal só é aplicado quando
-- CONFIRMADO (limite_a_confirmar=false) e sempre com a fonte citada (RD-72);
-- enquanto não confirmado, o número fica marcado "a confirmar" e não vale.
-- Backend (fatia 1): tabela + RPCs + ajuda de campo. A tela entra na fatia 2.

-- ------------------------------------------------------------
-- 1) Tabela: base de agentes nocivos por empresa
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.compliance_agente_nocivo (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           uuid NOT NULL,
  grupo                text NOT NULL DEFAULT 'quimico'
                         CHECK (grupo IN ('fisico','quimico','biologico','ergonomico','acidente')),
  nome                 text NOT NULL,
  descricao            text,
  unidade_medida       text,                 -- ex.: dB(A), ppm, mg/m³, °C IBUTG
  limite_tolerancia    numeric,              -- NR-15 (limite de tolerância)
  nivel_acao           numeric,              -- NR-01/NR-09 (nível de ação)
  limite_fonte         text,                 -- citação legal do limite (RD-72)
  limite_a_confirmar   boolean NOT NULL DEFAULT true,  -- RD-104: número só vale quando confirmado
  anexo_iv_codigo      text,                 -- código do Anexo IV do Decreto 3.048/1999
  esocial_codigo       text,                 -- código da tabela 24 do eSocial (fatores de risco)
  observacao_legal     text,                 -- notas de atualização legal / vigência
  criado_por           uuid,
  criado_em            timestamptz NOT NULL DEFAULT now(),
  atualizado_em        timestamptz NOT NULL DEFAULT now(),
  ativo                boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ix_compliance_agente_nocivo_company
  ON public.compliance_agente_nocivo (company_id, ativo, grupo);

ALTER TABLE public.compliance_agente_nocivo ENABLE ROW LEVEL SECURITY;
DO $mig$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies
                 WHERE tablename='compliance_agente_nocivo'
                   AND policyname='p_compliance_agente_nocivo_tenant') THEN
    CREATE POLICY p_compliance_agente_nocivo_tenant ON public.compliance_agente_nocivo
      FOR ALL TO authenticated
      USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
      WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
  END IF;
END $mig$;
REVOKE ALL ON public.compliance_agente_nocivo FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_agente_nocivo TO authenticated;

-- ------------------------------------------------------------
-- 2) RPCs (SECURITY DEFINER, guarda por empresa via fn_compliance_assert)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_agente_nocivo_listar(p_company_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'grupo'), (x->>'nome')), '[]'::jsonb) INTO v
  FROM (
    SELECT jsonb_build_object(
      'id', a.id, 'grupo', a.grupo, 'nome', a.nome, 'descricao', a.descricao,
      'unidade_medida', a.unidade_medida,
      'limite_tolerancia', a.limite_tolerancia, 'nivel_acao', a.nivel_acao,
      'limite_fonte', a.limite_fonte, 'limite_a_confirmar', a.limite_a_confirmar,
      'anexo_iv_codigo', a.anexo_iv_codigo, 'esocial_codigo', a.esocial_codigo,
      'observacao_legal', a.observacao_legal
    ) AS x
    FROM public.compliance_agente_nocivo a
    WHERE a.company_id = p_company_id AND a.ativo
  ) q;
  RETURN v;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_agente_nocivo_salvar(
  p_company_id uuid, p_id uuid, p_grupo text, p_nome text,
  p_descricao text DEFAULT NULL, p_unidade_medida text DEFAULT NULL,
  p_limite_tolerancia numeric DEFAULT NULL, p_nivel_acao numeric DEFAULT NULL,
  p_limite_fonte text DEFAULT NULL, p_limite_a_confirmar boolean DEFAULT true,
  p_anexo_iv_codigo text DEFAULT NULL, p_esocial_codigo text DEFAULT NULL,
  p_observacao_legal text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_id uuid; BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  IF COALESCE(btrim(p_nome),'') = '' THEN
    RAISE EXCEPTION 'Informe o nome do agente nocivo.'; END IF;
  IF COALESCE(p_grupo,'') NOT IN ('fisico','quimico','biologico','ergonomico','acidente') THEN
    RAISE EXCEPTION 'Grupo inválido: use físico, químico, biológico, ergonômico ou acidente.'; END IF;
  -- RD-104: um limite numérico só pode valer com a fonte legal citada
  IF p_limite_tolerancia IS NOT NULL AND COALESCE(btrim(p_limite_fonte),'') = ''
     AND COALESCE(p_limite_a_confirmar,true) = false THEN
    RAISE EXCEPTION 'Para confirmar o limite de tolerância, cite a fonte legal (ex.: NR-15, Anexo 1).'; END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.compliance_agente_nocivo(
      company_id, grupo, nome, descricao, unidade_medida,
      limite_tolerancia, nivel_acao, limite_fonte, limite_a_confirmar,
      anexo_iv_codigo, esocial_codigo, observacao_legal, criado_por)
    VALUES (p_company_id, p_grupo, btrim(p_nome), NULLIF(btrim(p_descricao),''),
      NULLIF(btrim(p_unidade_medida),''), p_limite_tolerancia, p_nivel_acao,
      NULLIF(btrim(p_limite_fonte),''), COALESCE(p_limite_a_confirmar,true),
      NULLIF(btrim(p_anexo_iv_codigo),''), NULLIF(btrim(p_esocial_codigo),''),
      NULLIF(btrim(p_observacao_legal),''), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.compliance_agente_nocivo SET
      grupo = p_grupo, nome = btrim(p_nome), descricao = NULLIF(btrim(p_descricao),''),
      unidade_medida = NULLIF(btrim(p_unidade_medida),''),
      limite_tolerancia = p_limite_tolerancia, nivel_acao = p_nivel_acao,
      limite_fonte = NULLIF(btrim(p_limite_fonte),''),
      limite_a_confirmar = COALESCE(p_limite_a_confirmar,true),
      anexo_iv_codigo = NULLIF(btrim(p_anexo_iv_codigo),''),
      esocial_codigo = NULLIF(btrim(p_esocial_codigo),''),
      observacao_legal = NULLIF(btrim(p_observacao_legal),''),
      atualizado_em = now()
    WHERE id = p_id AND company_id = p_company_id
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Agente nocivo não encontrado nesta empresa.'; END IF;
  END IF;
  RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION public.fn_ehs_agente_nocivo_inativar(p_company_id uuid, p_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
BEGIN
  PERFORM public.fn_compliance_assert(p_company_id);
  UPDATE public.compliance_agente_nocivo SET ativo = false, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agente nocivo não encontrado nesta empresa.'; END IF;
END $fn$;

REVOKE ALL ON FUNCTION public.fn_ehs_agente_nocivo_listar(uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_agente_nocivo_salvar(uuid,uuid,text,text,text,text,numeric,numeric,text,boolean,text,text,text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_ehs_agente_nocivo_inativar(uuid,uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_agente_nocivo_listar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_agente_nocivo_salvar(uuid,uuid,text,text,text,text,numeric,numeric,text,boolean,text,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_ehs_agente_nocivo_inativar(uuid,uuid) TO authenticated;

-- ------------------------------------------------------------
-- 3) Ajuda de campo (RD-95) — "?" em todo campo da futura tela
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ehs.agentes_nocivos.empresa_alvo', '/dashboard/ehs/agentes-nocivos', 'Empresa',
   'Quando você administra um grupo, escolha a empresa cuja base de agentes quer ver e manter.',
   'Garante que a base de agentes nocivos é da empresa certa.',
   'EHS Modelo', 'Cadastrar um agente na empresa errada do grupo.',
   'ehs', 0, 1, 'publicado'),
  ('ehs.agentes_nocivos.grupo', '/dashboard/ehs/agentes-nocivos', 'Grupo do agente',
   'Classifique o agente: físico, químico, biológico, ergonômico ou de acidente.',
   'Organiza a base e ajuda a ligar o agente ao risco do PGR e à avaliação de higiene.',
   'Físico', 'Classificar ruído como químico — o grupo muda o tipo de avaliação.',
   'ehs', 1, 1, 'publicado'),
  ('ehs.agentes_nocivos.nome', '/dashboard/ehs/agentes-nocivos', 'Nome do agente',
   'O nome do agente nocivo como a equipe o reconhece.',
   'Identifica o agente na base, nas avaliações e nos laudos.',
   'Ruído contínuo', 'Usar só a sigla, que ninguém reconhece na operação.',
   'ehs', 2, 1, 'publicado'),
  ('ehs.agentes_nocivos.descricao', '/dashboard/ehs/agentes-nocivos', 'Descrição',
   'Detalhe o agente: forma de exposição, origem ou particularidades.',
   'Dá contexto para quem avalia e para o laudo.',
   'Ruído gerado por prensas na linha de montagem.', 'Deixar vazio quando o agente precisa de contexto.',
   'ehs', 3, 1, 'publicado'),
  ('ehs.agentes_nocivos.unidade_medida', '/dashboard/ehs/agentes-nocivos', 'Unidade de medida',
   'A unidade em que o agente é medido.',
   'Dá sentido ao limite de tolerância e ao nível de ação.',
   'dB(A), ppm, mg/m³, °C IBUTG', 'Informar o limite sem a unidade — o número fica ambíguo.',
   'ehs', 4, 1, 'publicado'),
  ('ehs.agentes_nocivos.limite_tolerancia', '/dashboard/ehs/agentes-nocivos', 'Limite de tolerância',
   'O limite legal de exposição para o agente, na unidade escolhida.',
   'É a referência da NR-15 para comparar com o resultado medido.',
   '85 (para ruído contínuo em dB(A))', 'Lançar o limite sem confirmar a fonte legal vigente.',
   'ehs', 5, 1, 'publicado'),
  ('ehs.agentes_nocivos.nivel_acao', '/dashboard/ehs/agentes-nocivos', 'Nível de ação',
   'O valor a partir do qual já é preciso agir (em geral metade do limite de tolerância).',
   'Antecipa a prevenção antes de chegar ao limite legal (NR-01/NR-09).',
   '80 (para ruído contínuo em dB(A))', 'Confundir nível de ação com limite de tolerância.',
   'ehs', 6, 1, 'publicado'),
  ('ehs.agentes_nocivos.limite_fonte', '/dashboard/ehs/agentes-nocivos', 'Fonte do limite',
   'Cite a norma e o anexo de onde vem o limite (obrigatório para confirmar o número).',
   'Mantém o valor rastreável e evita aplicar número sem base legal.',
   'NR-15, Anexo 1', 'Confirmar um limite sem citar de qual norma ele veio.',
   'ehs', 7, 1, 'publicado'),
  ('ehs.agentes_nocivos.limite_a_confirmar', '/dashboard/ehs/agentes-nocivos', 'Limite a confirmar',
   'Deixe marcado enquanto o limite ainda não foi conferido contra a norma vigente.',
   'Evita que o sistema aplique um número ainda não confirmado e induza a erro.',
   'Marcado até o responsável conferir na NR vigente.', 'Desmarcar sem conferir a norma atual.',
   'ehs', 8, 1, 'publicado'),
  ('ehs.agentes_nocivos.anexo_iv_codigo', '/dashboard/ehs/agentes-nocivos', 'Código Anexo IV',
   'O código do agente no Anexo IV do Decreto 3.048/1999 (aposentadoria especial), quando houver.',
   'Liga o agente ao enquadramento de aposentadoria especial.',
   '2.0.1', 'Preencher um código que não existe no Anexo IV.',
   'ehs', 9, 1, 'publicado'),
  ('ehs.agentes_nocivos.esocial_codigo', '/dashboard/ehs/agentes-nocivos', 'Código eSocial',
   'O código do fator de risco na tabela 24 do eSocial, quando houver.',
   'Alinha a base ao que será enviado no eSocial (S-2240).',
   '02.01.001', 'Usar um código fora da tabela 24 do eSocial.',
   'ehs', 10, 1, 'publicado'),
  ('ehs.agentes_nocivos.observacao_legal', '/dashboard/ehs/agentes-nocivos', 'Observação legal',
   'Notas sobre vigência, revisão ou particularidades legais do limite.',
   'Registra o histórico de atualização legal do agente.',
   'Limite revisado conforme a norma vigente em 2026.', 'Deixar sem nota quando o limite depende da atividade.',
   'ehs', 11, 1, 'publicado'),
  ('ehs.agentes_nocivos.acao_incluir', '/dashboard/ehs/agentes-nocivos', 'Incluir agente',
   'Abre o formulário para cadastrar um novo agente nocivo na base da empresa.',
   'Permite montar e manter a base de agentes.',
   'Incluir "Calor (IBUTG)".', 'Cadastrar o mesmo agente duas vezes.',
   'ehs', 12, 1, 'publicado'),
  ('ehs.agentes_nocivos.acao_editar', '/dashboard/ehs/agentes-nocivos', 'Editar agente',
   'Abre o agente para ajustar limites, fonte, códigos e observações.',
   'Mantém a base atualizada conforme a norma vigente.',
   'Atualizar a fonte do limite após revisão da NR.', 'Editar o agente de outra empresa do grupo.',
   'ehs', 13, 1, 'publicado'),
  ('ehs.agentes_nocivos.acao_excluir', '/dashboard/ehs/agentes-nocivos', 'Excluir agente',
   'Arquiva o agente (ele some da base, mas o histórico é preservado).',
   'Remove da lista ativa sem perder o rastro (RD-98).',
   'Arquivar um agente que não é mais usado.', 'Arquivar um agente ainda ligado a avaliações ativas.',
   'ehs', 14, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- ------------------------------------------------------------
-- 4) Seed SÓ na DEMO EHS — base inicial de agentes (casos positivos e "a confirmar")
--    Valores legais: só o ruído contínuo (NR-15 Anexo 1 / NR-01) entra confirmado;
--    os demais entram com limite "a confirmar" para não induzir a erro (RD-104/RD-107).
-- ------------------------------------------------------------
INSERT INTO public.compliance_agente_nocivo
  (company_id, grupo, nome, descricao, unidade_medida, limite_tolerancia, nivel_acao,
   limite_fonte, limite_a_confirmar, anexo_iv_codigo, esocial_codigo, observacao_legal)
SELECT 'b0700000-0000-4000-a000-00000000000b'::uuid, v.grupo, v.nome, v.descricao, v.unidade_medida,
       v.limite_tolerancia, v.nivel_acao, v.limite_fonte, v.limite_a_confirmar,
       v.anexo_iv_codigo, v.esocial_codigo, v.observacao_legal
FROM (VALUES
  ('fisico','Ruído contínuo ou intermitente',
   'Pressão sonora contínua/intermitente na jornada.','dB(A)',
   85::numeric, 80::numeric, 'NR-15, Anexo 1 (limite para 8h) / nível de ação NR-01', false,
   '2.0.1', '02.01.001', 'Limite para exposição de 8 horas; doses maiores reduzem o tempo permitido.'),
  ('fisico','Calor (sobrecarga térmica)',
   'Exposição ao calor avaliada por IBUTG, conforme a atividade.','°C IBUTG',
   NULL::numeric, NULL::numeric, 'NR-15, Anexo 3', true,
   NULL, '02.01.014', 'O limite depende da taxa metabólica da atividade — confirmar no anexo.'),
  ('quimico','Sílica livre cristalizada (poeira respirável)',
   'Poeira respirável contendo sílica cristalizada.','mg/m³',
   NULL::numeric, NULL::numeric, 'NR-15, Anexo 12', true,
   NULL, '02.01.021', 'Limite depende do percentual de sílica — confirmar na norma vigente.'),
  ('quimico','Benzeno',
   'Vapor de benzeno; agente cancerígeno de controle específico.','ppm',
   NULL::numeric, NULL::numeric, 'NR-15, Anexo 13-A', true,
   NULL, '02.01.002', 'Controle por VRT/exposição — confirmar os valores vigentes.'),
  ('biologico','Agentes biológicos',
   'Exposição a vírus, bactérias, fungos e parasitas.',NULL,
   NULL::numeric, NULL::numeric, 'NR-15, Anexo 14', true,
   NULL, '03.01.001', 'Avaliação qualitativa (sem limite numérico) conforme a atividade.')
) AS v(grupo,nome,descricao,unidade_medida,limite_tolerancia,nivel_acao,limite_fonte,limite_a_confirmar,anexo_iv_codigo,esocial_codigo,observacao_legal)
WHERE NOT EXISTS (
  SELECT 1 FROM public.compliance_agente_nocivo e
  WHERE e.company_id='b0700000-0000-4000-a000-00000000000b'::uuid AND e.nome = v.nome
);
