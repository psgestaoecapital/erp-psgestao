-- P&M · Telas 127 (Conhecimento) e 125 (Texto no tom da marca) · MENU + system_screens + prova na DEMO
-- Eng. Chefe (03/12): as rotas /dashboard/pm/conhecimento (#7480, req d4e7f691) e /dashboard/pm/texto-marca
-- (#7482, req 2d88b98a) existem no front mas o usuário NÃO as enxerga — faltam em module_catalog (menu, RD-98)
-- e em system_screens (auditável/selável, RD-98.3). Esta migration fecha isso e semeia 3 páginas de
-- Conhecimento na DEMO P&M como prova viva do requisito "documentos/wiki ligados ao cliente/job".
--
-- 100% ADITIVA e IDEMPOTENTE: só INSERT ... ON CONFLICT; nenhuma rota/tabela/RPC renomeada. A semente escreve
-- APENAS na empresa DEMO (companies.is_demo = true, id b0700000-…-0002) — nada de cliente real é tocado.
-- RLS/escrita da agency_wiki_pagina já vêm da #7475; aqui só se insere linha de prova na própria DEMO.

-- ============================================================================
-- 1) MENU (module_catalog) — RD-98: a tela aparece no menu do P&M, subgrupo Estúdio.
-- ============================================================================
INSERT INTO module_catalog (id, nome, rota, grupo, subgrupo, icone, layer, ordem, ativo, is_shared, so_ps, so_demo, legacy, diferencial, rbac_isento, vertical_specific, descricao)
VALUES
  (
    'pm_conhecimento',
    'Conhecimento',
    '/dashboard/pm/conhecimento',
    'pm',
    'pm_estudio',
    'BookOpen',
    NULL,
    422,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Base de conhecimento da agência: páginas de documentação e wiki colaborativos, cada uma podendo ser amarrada a um cliente e/ou a um job, para o time achar o contexto na hora de trabalhar.'
  ),
  (
    'pm_texto_marca',
    'Texto no tom da marca',
    '/dashboard/pm/texto-marca',
    'pm',
    'pm_estudio',
    'PenLine',
    NULL,
    423,
    true, false, false, false, false, false, false,
    ARRAY['pm']::text[],
    'Assistente de texto no tom da marca: gera e reescreve textos seguindo a voz do cliente, com a lista de palavras bloqueadas aplicada antes de entregar.'
  )
ON CONFLICT (id) DO UPDATE SET
  nome = EXCLUDED.nome,
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  subgrupo = EXCLUDED.subgrupo,
  icone = EXCLUDED.icone,
  layer = EXCLUDED.layer,
  ordem = EXCLUDED.ordem,
  ativo = EXCLUDED.ativo,
  is_shared = EXCLUDED.is_shared,
  vertical_specific = EXCLUDED.vertical_specific,
  descricao = EXCLUDED.descricao;

-- ============================================================================
-- 2) system_screens (RD-98.3) — aud8/Eng. Chefe passam a conseguir dar nota e selar as telas.
-- ============================================================================
INSERT INTO system_screens (id, rota, area, titulo, estado_real, auditavel_robo, auditada_ok, prioridade_monitoramento, descricao_funcional, rpcs_chamadas)
VALUES
  (
    'pm_conhecimento',
    '/dashboard/pm/conhecimento',
    'pm',
    'P&M · Conhecimento',
    'pronto',
    true, false, 'media',
    'Base de conhecimento da agência (tela 127, req d4e7f691): lista de páginas de documentação/wiki, criar/editar/excluir uma página, amarrar a página a um cliente e/ou a um job da própria empresa; colaboração pelo rastro de quem editou por último.',
    ARRAY['fn_agency_wiki_listar','fn_agency_wiki_salvar','fn_agency_wiki_excluir']::text[]
  ),
  (
    'pm_texto_marca',
    '/dashboard/pm/texto-marca',
    'pm',
    'P&M · Texto no tom da marca',
    'pronto',
    true, false, 'media',
    'Assistente de texto no tom da marca (tela 125, req 2d88b98a): gera e reescreve textos na voz do cliente e aplica a lista de palavras bloqueadas antes de entregar.',
    ARRAY['fn_agency_marca_ler']::text[]
  )
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota,
  area = EXCLUDED.area,
  titulo = EXCLUDED.titulo,
  estado_real = EXCLUDED.estado_real,
  auditavel_robo = EXCLUDED.auditavel_robo,
  descricao_funcional = EXCLUDED.descricao_funcional,
  rpcs_chamadas = EXCLUDED.rpcs_chamadas;

-- ============================================================================
-- 3) PROVA NA DEMO P&M — 3 páginas de Conhecimento (geral, ligada a cliente, ligada a job).
--    Escreve SÓ na empresa DEMO (is_demo = true). Ids fixos => ON CONFLICT reaplica sem duplicar.
--    cliente_id/job_id resolvidos por subconsulta na própria DEMO (NULL se não houver) => sem erro de FK.
-- ============================================================================
INSERT INTO public.agency_wiki_pagina (id, company_id, titulo, conteudo, cliente_id, job_id, criado_em, atualizado_em)
SELECT v.id, v.company_id, v.titulo, v.conteudo, v.cliente_id, v.job_id, now(), now()
FROM (
  VALUES
    (
      'd4e7f691-0000-4000-a000-000000000001'::uuid,
      'b0700000-0000-4000-a000-000000000002'::uuid,
      'Guia da marca — tom de voz e termos',
      E'Como a agência escreve para cada cliente.\n\n- Tom: direto, próximo e otimista; frases curtas.\n- Sempre falar com o cliente, não sobre ele.\n- Termos preferidos e palavras a evitar ficam no cadastro da marca de cada cliente.\n\nUse esta página como referência rápida antes de aprovar um texto.',
      NULL::uuid,
      NULL::uuid
    ),
    (
      'd4e7f691-0000-4000-a000-000000000002'::uuid,
      'b0700000-0000-4000-a000-000000000002'::uuid,
      'Briefing permanente do cliente',
      E'Contexto que vale para todos os jobs deste cliente.\n\n- Público-alvo e canais principais.\n- O que já funcionou e o que não repetir.\n- Contatos de aprovação e prazos típicos.\n\nAtualize sempre que o cliente mudar de direção.',
      (SELECT id FROM public.agency_clientes
         WHERE company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
           AND excluido_em IS NULL
         ORDER BY id LIMIT 1),
      NULL::uuid
    ),
    (
      'd4e7f691-0000-4000-a000-000000000003'::uuid,
      'b0700000-0000-4000-a000-000000000002'::uuid,
      'Checklist de produção do job',
      E'Passos para fechar a entrega sem retrabalho.\n\n1. Conferir o briefing e a aprovação do cliente.\n2. Revisar o texto no tom da marca e as palavras bloqueadas.\n3. Exportar nos formatos combinados.\n4. Registrar as horas no apontamento.\n\nAnexe aqui qualquer aprendizado específico deste job.',
      NULL::uuid,
      (SELECT id FROM public.agency_jobs
         WHERE company_id = 'b0700000-0000-4000-a000-000000000002'::uuid
         ORDER BY id LIMIT 1)
    )
) AS v(id, company_id, titulo, conteudo, cliente_id, job_id)
WHERE EXISTS (
  SELECT 1 FROM public.companies c
   WHERE c.id = v.company_id AND c.is_demo = true
)
ON CONFLICT (id) DO NOTHING;
