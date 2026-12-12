-- PS EHS · M18 Documentos e guarda — req 163f6985 (GED: Versões, vigência)
-- Tela nova /dashboard/ehs/documentos: lista central de documentos de compliance com a VERSÃO de cada
-- documento (cadeia por documento_anterior_id) e a VIGÊNCIA (emissão, validade, situação, dias para vencer).
-- Só LEITURA sobre compliance_documentos (dado EHS da vertical). Aditiva: cria RPC + ajuda + system_screens.
-- SECURITY DEFINER valida a empresa (get_user_company_ids/is_admin), REVOKE anon/PUBLIC, GRANT authenticated.
-- Code: desenvolvedor_5_g
--
-- Também atende req 46ba9408 (Guarda legal: Por tipo de documento): a guarda legal vira PARÂMETRO
-- por tipo de documento (RD-107: nº de meses + base legal citada; tipo sem período legal confirmado
-- fica "a confirmar", nunca número cravado no código). A tela mostra a guarda legal de cada documento.

-- 0) Guarda legal por tipo de documento (parâmetro, RD-107) --------------------------------------
ALTER TABLE public.compliance_tipos_documento
  ADD COLUMN IF NOT EXISTS guarda_legal_meses       integer,
  ADD COLUMN IF NOT EXISTS guarda_legal_base_legal  text,
  ADD COLUMN IF NOT EXISTS guarda_legal_referencia  text;   -- 'desligamento' | 'emissao' | 'validade'

COMMENT ON COLUMN public.compliance_tipos_documento.guarda_legal_meses IS
  'Guarda legal mínima do documento em meses (RD-107). NULL = período legal ainda a confirmar — não aplicar.';

-- Guarda de 20 anos (240 meses) — saúde ocupacional e previdenciário, contada a partir do desligamento.
-- Base: NR-7 item 7.4.5.3 (prontuário/registros do PCMSO) + Lei 8.213/91 (prazo previdenciário).
UPDATE public.compliance_tipos_documento SET
  guarda_legal_meses = 240,
  guarda_legal_base_legal = 'NR-7 item 7.4.5.3 (registros do PCMSO) + Lei 8.213/91 (previdenciário): guarda mínima de 20 anos após o desligamento.',
  guarda_legal_referencia = 'desligamento'
WHERE slug IN ('aso','aso_prestador','audiometria_nr7','pcmso','ltcat',
               'esocial_s2220_exames','esocial_s2240_mensal','esocial_s2210_cat','comprovante_esocial');

-- PGR / inventário de riscos — histórico por no mínimo 20 anos (NR-1 item 1.5.7.3.2).
UPDATE public.compliance_tipos_documento SET
  guarda_legal_meses = 240,
  guarda_legal_base_legal = 'NR-1 item 1.5.7.3.2: histórico do inventário de riscos (PGR/GRO) mantido por no mínimo 20 anos.',
  guarda_legal_referencia = 'emissao'
WHERE slug IN ('pgr');

-- Ficha de EPI e Ordem de Serviço — prova de entrega/ciência ligada à exposição; guarda alinhada a 20 anos.
UPDATE public.compliance_tipos_documento SET
  guarda_legal_meses = 240,
  guarda_legal_base_legal = 'NR-6 item 6.6.1 (ficha de EPI) / NR-1 item 1.7 (OS) + Lei 8.213/91: guarda alinhada à prova de exposição (20 anos).',
  guarda_legal_referencia = 'desligamento'
WHERE slug IN ('ficha_epi','os_funcionario');

-- FGTS — prazo prescricional reduzido a 5 anos (60 meses) pelo STF RE 709.212.
UPDATE public.compliance_tipos_documento SET
  guarda_legal_meses = 60,
  guarda_legal_base_legal = 'STF RE 709.212 (Tema 608): prazo prescricional do FGTS reduzido para 5 anos.',
  guarda_legal_referencia = 'emissao'
WHERE slug IN ('guia_fgts','negativa_fgts','relatorio_fgts');

-- 1) RPC de leitura do GED (versões + vigência + guarda legal) -----------------------------------
CREATE OR REPLACE FUNCTION public.fn_ehs_documentos_ged_listar(
  p_company_id uuid,
  p_status     text DEFAULT NULL,   -- vigente | a_vencer | vencido | sem_validade | NULL (todos)
  p_grupo      text DEFAULT NULL    -- categoria/grupo do tipo de documento | NULL (todos)
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_docs    jsonb;
  v_resumo  jsonb;
  v_grupos  jsonb;
  k_avencer int := 30;  -- "a vencer" = válido faltando até 30 dias (base: alerta padrão de vencimento)
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria');
  END IF;
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- raiz da cadeia de versões de cada documento (sobe por documento_anterior_id até o sem anterior)
  WITH RECURSIVE base AS (
    SELECT d.* FROM compliance_documentos d WHERE d.company_id = p_company_id
  ),
  subida AS (
    SELECT b.id AS doc_id, b.id AS node, b.documento_anterior_id AS parent
    FROM base b
    UNION ALL
    SELECT s.doc_id, a.id, a.documento_anterior_id
    FROM subida s JOIN base a ON a.id = s.parent
  ),
  raiz AS (  -- um registro por documento: a raiz da sua cadeia (quando parent é NULL)
    SELECT DISTINCT ON (doc_id) doc_id, node AS lineage_root
    FROM subida WHERE parent IS NULL
    ORDER BY doc_id, node
  ),
  tam AS (   -- quantas versões há em cada cadeia
    SELECT lineage_root, count(*) AS n FROM raiz GROUP BY lineage_root
  ),
  sucessor AS ( -- ids que são "anterior" de outro (logo, NÃO são a versão atual)
    SELECT DISTINCT documento_anterior_id AS id FROM base WHERE documento_anterior_id IS NOT NULL
  ),
  calc AS (
    SELECT
      b.id,
      t.nome                                     AS tipo,
      coalesce(t.categoria, t.grupo)             AS grupo,
      t.base_legal,
      b.numero_documento,
      t.guarda_legal_meses,
      t.guarda_legal_base_legal,
      t.guarda_legal_referencia,
      coalesce(b.versao, 1)                      AS versao,
      coalesce(tm.n, 1)                          AS versoes_total,
      r.lineage_root,
      (s.id IS NULL)                             AS eh_versao_atual,
      b.data_emissao,
      b.data_validade,
      b.status_validade,
      b.dias_para_vencer,
      coalesce(b.sem_validade, false)            AS sem_validade,
      b.emissor,
      CASE
        WHEN b.funcionario_id IS NOT NULL THEN 'Funcionário'
        WHEN b.prestador_id   IS NOT NULL THEN 'Prestador'
        WHEN b.empresa_alvo_id IS NOT NULL THEN 'Empresa'
        ELSE '—'
      END                                        AS vinculo,
      CASE
        WHEN b.funcionario_id IS NOT NULL THEN (SELECT f.nome_completo FROM compliance_funcionarios f WHERE f.id = b.funcionario_id)
        WHEN b.prestador_id   IS NOT NULL THEN (SELECT coalesce(pr.nome_fantasia, pr.razao_social) FROM compliance_prestadores pr WHERE pr.id = b.prestador_id)
        ELSE NULL
      END                                        AS vinculo_nome,
      -- situação derivada para o semáforo e o filtro
      CASE
        WHEN coalesce(b.sem_validade,false) OR b.status_validade = 'sem_validade' THEN 'sem_validade'
        WHEN b.status_validade = 'vencido' THEN 'vencido'
        WHEN b.status_validade = 'valido' AND b.dias_para_vencer IS NOT NULL AND b.dias_para_vencer <= k_avencer THEN 'a_vencer'
        WHEN b.status_validade = 'valido' THEN 'vigente'
        ELSE coalesce(b.status_validade, 'sem_validade')
      END                                        AS situacao
    FROM base b
    LEFT JOIN compliance_tipos_documento t ON t.id = b.tipo_documento_id
    LEFT JOIN raiz r ON r.doc_id = b.id
    LEFT JOIN tam  tm ON tm.lineage_root = r.lineage_root
    LEFT JOIN sucessor s ON s.id = b.id
  ),
  filtrado AS (
    SELECT * FROM calc c
    WHERE (p_status IS NULL OR c.situacao = p_status)
      AND (p_grupo  IS NULL OR c.grupo   = p_grupo)
  )
  SELECT
    coalesce(jsonb_agg(to_jsonb(f.*) ORDER BY f.situacao, f.data_validade NULLS LAST, f.tipo), '[]'::jsonb)
  INTO v_docs
  FROM filtrado f;

  -- resumo (sobre TODOS os documentos da empresa, não só o filtro)
  SELECT jsonb_build_object(
    'total',        count(*),
    'vigente',      count(*) FILTER (WHERE situacao = 'vigente'),
    'a_vencer',     count(*) FILTER (WHERE situacao = 'a_vencer'),
    'vencido',      count(*) FILTER (WHERE situacao = 'vencido'),
    'sem_validade', count(*) FILTER (WHERE situacao = 'sem_validade')
  )
  INTO v_resumo
  FROM (
    SELECT CASE
      WHEN coalesce(b.sem_validade,false) OR b.status_validade = 'sem_validade' THEN 'sem_validade'
      WHEN b.status_validade = 'vencido' THEN 'vencido'
      WHEN b.status_validade = 'valido' AND b.dias_para_vencer IS NOT NULL AND b.dias_para_vencer <= k_avencer THEN 'a_vencer'
      WHEN b.status_validade = 'valido' THEN 'vigente'
      ELSE coalesce(b.status_validade, 'sem_validade')
    END AS situacao
    FROM compliance_documentos b WHERE b.company_id = p_company_id
  ) z;

  -- grupos distintos para o filtro
  SELECT coalesce(jsonb_agg(g ORDER BY g), '[]'::jsonb) INTO v_grupos
  FROM (
    SELECT DISTINCT coalesce(t.categoria, t.grupo) AS g
    FROM compliance_documentos d
    LEFT JOIN compliance_tipos_documento t ON t.id = d.tipo_documento_id
    WHERE d.company_id = p_company_id AND coalesce(t.categoria, t.grupo) IS NOT NULL
  ) gg;

  RETURN jsonb_build_object(
    'ok', true,
    'resumo', v_resumo,
    'grupos', v_grupos,
    'documentos', v_docs
  );
END $function$;

REVOKE ALL ON FUNCTION public.fn_ehs_documentos_ged_listar(uuid, text, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_ehs_documentos_ged_listar(uuid, text, text) TO authenticated;

-- 2) "?" (RD-95) de cada campo/filtro/coluna/ação da tela ----------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('ehs.documentos.painel', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Documentos e guarda',
  'A lista central de todos os documentos de compliance da empresa — de funcionários, prestadores e da própria empresa.',
  'Ver num só lugar a versão de cada documento e a situação da validade (vigente, a vencer, vencido ou sem validade), para agir antes de vencer.',
  'ASO do João — v1, válido até 07/11/2027.', 'Procurar documento ficha por ficha: aqui você vê todos juntos.', 'compliance', 1, 'publicado'),
 ('ehs.documentos.tipo', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Tipo de documento',
  'O tipo do documento no catálogo (ASO, PGR, ficha de EPI, certidão…).',
  'Agrupar e filtrar os documentos pela sua natureza legal.', 'ASO - Atestado de Saúde Ocupacional.', 'Confundir o tipo com o número do documento.', 'compliance', 2, 'publicado'),
 ('ehs.documentos.vinculo', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Vínculo',
  'A quem o documento pertence: um funcionário, um prestador/terceiro ou a empresa.',
  'Saber de quem é o documento e abrir a pessoa certa quando precisar renovar.', 'Funcionário — João da Silva.', 'Lançar um ASO sem vincular à pessoa.', 'compliance', 3, 'publicado'),
 ('ehs.documentos.versao', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Versão',
  'A versão atual do documento e quantas versões já existiram na sua história (cada renovação cria uma nova versão, mantendo as anteriores).',
  'Garantir rastro: a versão vigente fica em destaque e o histórico não se perde.', 'v2 (2 versões) — a v1 foi substituída na última renovação.', 'Apagar a versão antiga ao renovar: a guarda legal exige manter o histórico.', 'compliance', 4, 'publicado'),
 ('ehs.documentos.vigencia', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Vigência',
  'A data de emissão, a data de validade e a situação do documento (vigente, a vencer em até 30 dias, vencido ou sem validade).',
  'Enxergar o que está perto de vencer e o que já venceu, para renovar a tempo.', 'Válido até 07/11/2027 — faltam 230 dias.', 'Deixar passar um ASO vencido e o trabalhador seguir exposto.', 'compliance', 5, 'publicado'),
 ('ehs.documentos.emissor', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Emissor',
  'Quem emitiu o documento (clínica, laboratório, órgão, responsável técnico).',
  'Saber a origem do documento para auditoria e contato na renovação.', 'Clínica Demo Saúde Ocupacional.', 'Deixar o emissor em branco em laudo que exige responsável técnico.', 'compliance', 6, 'publicado'),
 ('ehs.documentos.filtro_status', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Situação',
  'Filtra a lista pela situação da validade do documento.',
  'Focar só no que precisa de ação (a vencer / vencido) sem o ruído do resto.', 'Mostrar só "A vencer".', 'Achar que a empresa está em dia olhando só o total.', 'compliance', 7, 'publicado'),
 ('ehs.documentos.filtro_grupo', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Grupo',
  'Filtra a lista pelo grupo/categoria do tipo de documento.',
  'Separar, por exemplo, documentos de saúde dos de segurança.', 'Mostrar só "Saúde ocupacional".', 'Misturar grupos quando a auditoria pede um recorte.', 'compliance', 8, 'publicado'),
 ('ehs.documentos.historico', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Histórico de versões',
  'A lista de todas as versões já existentes deste documento, da mais antiga à atual.',
  'Provar a guarda legal: toda renovação fica registrada, nada é perdido.', 'v1 (emitida 2025) → v2 (renovada 2026, vigente).', 'Supor que só a versão atual conta para a fiscalização.', 'compliance', 9, 'publicado'),
 ('ehs.documentos.guarda_legal', '/dashboard/ehs/documentos', 'Documentos e guarda', 'Guarda legal',
  'Por quanto tempo a lei exige manter o documento (mesmo depois de vencido), por tipo de documento, com a base legal.',
  'Saber o que não pode ser descartado e por quanto tempo, para a fiscalização e a defesa em processos.', 'ASO: guardar por 20 anos após o desligamento (NR-7 + Lei 8.213/91).', 'Descartar um ASO vencido: a guarda legal vai muito além da validade.', 'compliance', 10, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 3) catálogo de telas (RD-96: a tela existe em system_screens) -----------------------------------
INSERT INTO public.system_screens (id, rota, area, titulo, descricao_funcional, estado_real, prioridade_monitoramento, auditavel_robo)
VALUES (
  'dashboard.ehs_documentos_ged', '/dashboard/ehs/documentos', 'ehs',
  'Documentos e guarda',
  'M18: lista central dos documentos de compliance (funcionários, prestadores e empresa) com a versão de cada documento (histórico por cadeia) e a vigência (emissão, validade, situação e dias para vencer). Filtros por situação e por grupo.',
  'parcial', 'alta', true
)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, area = EXCLUDED.area, titulo = EXCLUDED.titulo,
  descricao_funcional = EXCLUDED.descricao_funcional, atualizado_em = now();
