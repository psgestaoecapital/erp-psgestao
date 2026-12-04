-- P&M · Tela 127 · Conhecimento e brainstorming · FUNDAÇÃO do banco (req d4e7f691)
-- Fecha a base do requisito literal do blueprint (tela 127, id d4e7f691-acbc-4c9a-8323-2537f7fd19b9):
--   "ref. mercado: Documentos e wiki colaborativos ligados ao cliente/job."
-- A agência escreve páginas de conhecimento (doc/wiki) e pode AMARRAR cada página a um cliente e/ou a um
-- job da própria agência, para o time achar o contexto na hora de trabalhar. A colaboração vem pelo rastro
-- de quem criou/editou por último (atualizado_por); a edição ao vivo e o front (/dashboard/pm/conhecimento)
-- entram em fatias seguintes, quando houver app para a prova RD-38 de tela interativa.
-- 100% ADITIVO: tabela NOVA + 3 RPCs NOVAS + chaves de ajuda NOVAS. Nada de UPDATE/DELETE/backfill em linha
-- existente; não toca em dado da Pdois (PRIORIDADE 00) — o registro só nasce depois do merge.
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert), soft-delete (RD-98),
--            os vínculos (cliente/job) são validados contra a PRÓPRIA empresa.

-- 1) Página de conhecimento (doc/wiki) da agência, opcionalmente ligada a cliente e/ou job
CREATE TABLE IF NOT EXISTS public.agency_wiki_pagina (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  titulo          text NOT NULL,
  conteudo        text NOT NULL DEFAULT '',
  cliente_id      uuid REFERENCES public.agency_clientes (id),
  job_id          uuid REFERENCES public.agency_jobs (id),
  criado_em       timestamptz NOT NULL DEFAULT now(),
  criado_por      uuid,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  atualizado_por  uuid,
  excluido_em     timestamptz,
  excluido_por    uuid,
  excluido_motivo text,
  CONSTRAINT agency_wiki_pagina_titulo_ok CHECK (btrim(titulo) <> '')
);

CREATE INDEX IF NOT EXISTS agency_wiki_pagina_company
  ON public.agency_wiki_pagina (company_id, atualizado_em DESC) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_wiki_pagina_company_cliente
  ON public.agency_wiki_pagina (company_id, cliente_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_wiki_pagina_company_job
  ON public.agency_wiki_pagina (company_id, job_id) WHERE excluido_em IS NULL;

-- RLS: leitura só da própria empresa; escrita só pelas RPCs SECURITY DEFINER (sem policy de escrita)
ALTER TABLE public.agency_wiki_pagina ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_wiki_pagina FROM anon;
REVOKE ALL ON public.agency_wiki_pagina FROM PUBLIC;
GRANT SELECT ON public.agency_wiki_pagina TO authenticated;
DROP POLICY IF EXISTS agency_wiki_pagina_sel ON public.agency_wiki_pagina;
CREATE POLICY agency_wiki_pagina_sel ON public.agency_wiki_pagina
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Salvar (incluir/editar) — avisos dizem POR QUE não salvou (CEO 01/12 + RD-95 'f')
CREATE OR REPLACE FUNCTION public.fn_agency_wiki_salvar(
  p_company_id uuid,
  p_titulo     text,
  p_conteudo   text DEFAULT '',
  p_cliente_id uuid DEFAULT NULL,
  p_job_id     uuid DEFAULT NULL,
  p_id         uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_titulo   text := NULLIF(btrim(p_titulo), '');
  v_conteudo text := COALESCE(p_conteudo, '');
  v_id       uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_titulo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_obrigatorio', 'campo', 'titulo'); END IF;
  IF char_length(v_titulo) > 160 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'titulo_muito_longo', 'campo', 'titulo', 'limite', 160); END IF;
  IF char_length(v_conteudo) > 200000 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'conteudo_muito_longo', 'campo', 'conteudo', 'limite', 200000); END IF;

  -- o vínculo precisa ser de cliente/job da PRÓPRIA empresa
  IF p_cliente_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.agency_clientes c
         WHERE c.id = p_cliente_id AND c.company_id = p_company_id AND c.excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_invalido', 'campo', 'cliente_id'); END IF;
  IF p_job_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.agency_jobs j
         WHERE j.id = p_job_id AND j.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido', 'campo', 'job_id'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_wiki_pagina (company_id, titulo, conteudo, cliente_id, job_id, criado_por, atualizado_por)
    VALUES (p_company_id, v_titulo, v_conteudo, p_cliente_id, p_job_id, v_uid, v_uid)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', true);
  END IF;

  -- edição: só registro vivo da própria empresa
  UPDATE public.agency_wiki_pagina
     SET titulo = v_titulo, conteudo = v_conteudo, cliente_id = p_cliente_id, job_id = p_job_id,
         atualizado_em = now(), atualizado_por = v_uid
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pagina_nao_encontrada'); END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', false);
END $$;

-- 3) Listar as páginas vivas da empresa (todas, ou filtradas por cliente e/ou job)
CREATE OR REPLACE FUNCTION public.fn_agency_wiki_listar(
  p_company_id uuid,
  p_cliente_id uuid DEFAULT NULL,
  p_job_id     uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x.atualizado_em DESC), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT w.id, w.titulo, w.cliente_id, c.nome AS cliente_nome,
           w.job_id, j.titulo AS job_titulo, w.atualizado_em, w.atualizado_por
      FROM public.agency_wiki_pagina w
      LEFT JOIN public.agency_clientes c ON c.id = w.cliente_id
      LEFT JOIN public.agency_jobs    j ON j.id = w.job_id
     WHERE w.company_id = p_company_id
       AND w.excluido_em IS NULL
       AND (p_cliente_id IS NULL OR w.cliente_id = p_cliente_id)
       AND (p_job_id     IS NULL OR w.job_id     = p_job_id)
  ) x;
  RETURN jsonb_build_object('ok', true, 'paginas', v_rows);
END $$;

-- 4) Excluir (soft-delete rastreável, RD-98)
CREATE OR REPLACE FUNCTION public.fn_agency_wiki_excluir(
  p_id     uuid,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_wiki_pagina
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'pagina_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_wiki_pagina
     SET excluido_em = now(), excluido_por = v_uid, excluido_motivo = NULLIF(btrim(p_motivo), '')
   WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- grants das RPCs: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_agency_wiki_salvar(uuid, text, text, uuid, uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_wiki_listar(uuid, uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_wiki_excluir(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_wiki_salvar(uuid, text, text, uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_wiki_listar(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_wiki_excluir(uuid, text) TO authenticated;

-- 5) Ajuda "?" (RD-95) dos campos/ações da fatia de UI (tela 127), semeada aqui para a PR da tela usar
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.conhecimento.titulo', '/dashboard/pm/conhecimento', 'Conhecimento', 'Título da página',
  'O nome da página de conhecimento ou wiki (ex.: um guia, um padrão da marca, um resumo de reunião).',
  'É por ele que o time acha a página na lista; escolha um nome que diga o assunto.',
  'Guia de tom de voz da Marca X; Padrões de entrega de social.',
  'Deixar em branco: o título é obrigatório (máx. 160 caracteres).', 'pm', 1, 1, 'publicado'),
 ('pm.conhecimento.conteudo', '/dashboard/pm/conhecimento', 'Conhecimento', 'Conteúdo',
  'O texto da página: anotações, decisões, padrões, links e tudo que o time precisa saber.',
  'Guarda o conhecimento num lugar só, ligado ao cliente ou ao job, para não se perder em conversas.',
  'Regras de hashtag, paleta de cores aprovada, checklist de aprovação do cliente.',
  'Nenhum: o conteúdo pode começar vazio e ser preenchido aos poucos.', 'pm', 2, 1, 'publicado'),
 ('pm.conhecimento.cliente', '/dashboard/pm/conhecimento', 'Conhecimento', 'Cliente',
  'O cliente ao qual esta página se refere (opcional).',
  'Amarra a página ao cliente, para quem abre o cliente achar o contexto na hora.',
  'Página "Tom de voz" ligada ao cliente Marca X.',
  'A lista só mostra clientes da sua própria agência.', 'pm', 3, 1, 'publicado'),
 ('pm.conhecimento.job', '/dashboard/pm/conhecimento', 'Conhecimento', 'Job',
  'O job (trabalho) ao qual esta página se refere (opcional).',
  'Amarra a página ao job, para o time achar o briefing e as decisões direto do trabalho.',
  'Página "Decisões da campanha de maio" ligada ao job da campanha.',
  'A lista só mostra jobs da sua própria agência.', 'pm', 4, 1, 'publicado'),
 ('pm.conhecimento.acao_salvar', '/dashboard/pm/conhecimento', 'Conhecimento', 'Salvar página',
  'Cria ou atualiza a página de conhecimento.',
  'Guarda o que você escreveu e registra quem editou por último.',
  'Escreve o guia, escolhe o cliente e clica em "Salvar página".',
  'Sem o título a página não salva; o aviso diz qual campo falta.', 'pm', 5, 1, 'publicado'),
 ('pm.conhecimento.acao_excluir', '/dashboard/pm/conhecimento', 'Conhecimento', 'Excluir página',
  'Remove a página, mantendo o histórico (livro rastreável, RD-98).',
  'Use quando a página ficou obsoleta ou foi criada por engano.',
  'Excluir um rascunho duplicado.',
  'A exclusão guarda quem removeu e o motivo; ela não apaga o histórico.', 'pm', 6, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
