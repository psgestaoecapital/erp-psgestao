-- P&M · Tela 127 · Conhecimento e brainstorming · FUNDAÇÃO do QUADRO BRANCO (req 16ef3723)
-- Fecha a base do requisito literal do blueprint (tela 127, id 16ef3723-9a03-461c-92e7-ef2dc3101d57):
--   "ref. mercado: Quadro branco (whiteboard) infinito onde a ideia vira tarefa."
-- O time joga ideias no quadro (notas livres, cada uma numa posição x/y do canvas infinito), pode amarrar a
-- nota a um cliente e/ou job da PRÓPRIA agência, e transforma a ideia madura em TAREFA do job com um toque.
-- O front (/dashboard/pm/conhecimento) e o arrastar ao vivo entram na fatia seguinte; esta PR é só o banco.
-- 100% ADITIVO: tabela NOVA + 4 RPCs NOVAS + chaves de ajuda NOVAS. Nada de UPDATE/DELETE/backfill em linha
-- existente; não toca dado de cliente real — o registro só nasce depois do merge, pela mão do usuário.
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert), soft-delete (RD-98);
--            os vínculos (cliente/job) e o job do "virar tarefa" são validados contra a PRÓPRIA empresa.

-- 1) Nota do quadro branco (ideia) da agência, com posição no canvas e vínculos opcionais
CREATE TABLE IF NOT EXISTS public.agency_whiteboard_nota (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  texto           text NOT NULL,
  cor             text NOT NULL DEFAULT 'amarelo',
  pos_x           numeric NOT NULL DEFAULT 0,
  pos_y           numeric NOT NULL DEFAULT 0,
  cliente_id      uuid REFERENCES public.agency_clientes (id),
  job_id          uuid REFERENCES public.agency_jobs (id),
  tarefa_id       uuid REFERENCES public.agency_tarefas (id),
  criado_em       timestamptz NOT NULL DEFAULT now(),
  criado_por      uuid,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  atualizado_por  uuid,
  excluido_em     timestamptz,
  excluido_por    uuid,
  excluido_motivo text,
  CONSTRAINT agency_whiteboard_nota_texto_ok CHECK (btrim(texto) <> ''),
  CONSTRAINT agency_whiteboard_nota_cor_ok
    CHECK (cor IN ('amarelo','azul','verde','rosa','laranja','cinza'))
);

CREATE INDEX IF NOT EXISTS agency_whiteboard_nota_company
  ON public.agency_whiteboard_nota (company_id, atualizado_em DESC) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_whiteboard_nota_company_cliente
  ON public.agency_whiteboard_nota (company_id, cliente_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_whiteboard_nota_company_job
  ON public.agency_whiteboard_nota (company_id, job_id) WHERE excluido_em IS NULL;

-- RLS: leitura só da própria empresa; escrita só pelas RPCs SECURITY DEFINER (sem policy de escrita)
ALTER TABLE public.agency_whiteboard_nota ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_whiteboard_nota FROM anon;
REVOKE ALL ON public.agency_whiteboard_nota FROM PUBLIC;
GRANT SELECT ON public.agency_whiteboard_nota TO authenticated;
DROP POLICY IF EXISTS agency_whiteboard_nota_sel ON public.agency_whiteboard_nota;
CREATE POLICY agency_whiteboard_nota_sel ON public.agency_whiteboard_nota
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Salvar (incluir/editar/mover) — avisos dizem POR QUE não salvou (CEO 01/12 + RD-95 'f')
CREATE OR REPLACE FUNCTION public.fn_agency_whiteboard_salvar(
  p_company_id uuid,
  p_texto      text,
  p_pos_x      numeric DEFAULT 0,
  p_pos_y      numeric DEFAULT 0,
  p_cor        text    DEFAULT 'amarelo',
  p_cliente_id uuid    DEFAULT NULL,
  p_job_id     uuid    DEFAULT NULL,
  p_id         uuid    DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_texto text := NULLIF(btrim(p_texto), '');
  v_cor   text := COALESCE(NULLIF(btrim(p_cor), ''), 'amarelo');
  v_id    uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF v_texto IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_obrigatorio', 'campo', 'texto'); END IF;
  IF char_length(v_texto) > 2000 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'texto_muito_longo', 'campo', 'texto', 'limite', 2000); END IF;
  IF v_cor NOT IN ('amarelo','azul','verde','rosa','laranja','cinza') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cor_invalida', 'campo', 'cor'); END IF;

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
    INSERT INTO public.agency_whiteboard_nota
      (company_id, texto, cor, pos_x, pos_y, cliente_id, job_id, criado_por, atualizado_por)
    VALUES
      (p_company_id, v_texto, v_cor, COALESCE(p_pos_x, 0), COALESCE(p_pos_y, 0),
       p_cliente_id, p_job_id, v_uid, v_uid)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', true);
  END IF;

  -- edição/mover: só registro vivo da própria empresa
  UPDATE public.agency_whiteboard_nota
     SET texto = v_texto, cor = v_cor, pos_x = COALESCE(p_pos_x, 0), pos_y = COALESCE(p_pos_y, 0),
         cliente_id = p_cliente_id, job_id = p_job_id,
         atualizado_em = now(), atualizado_por = v_uid
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_encontrada'); END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', false);
END $$;

-- 3) Listar as notas vivas da empresa (todas, ou filtradas por cliente e/ou job)
CREATE OR REPLACE FUNCTION public.fn_agency_whiteboard_listar(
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
    SELECT n.id, n.texto, n.cor, n.pos_x, n.pos_y,
           n.cliente_id, c.nome   AS cliente_nome,
           n.job_id,     j.titulo AS job_titulo,
           n.tarefa_id,  (n.tarefa_id IS NOT NULL) AS virou_tarefa,
           n.atualizado_em, n.atualizado_por
      FROM public.agency_whiteboard_nota n
      LEFT JOIN public.agency_clientes c ON c.id = n.cliente_id
      LEFT JOIN public.agency_jobs     j ON j.id = n.job_id
     WHERE n.company_id = p_company_id
       AND n.excluido_em IS NULL
       AND (p_cliente_id IS NULL OR n.cliente_id = p_cliente_id)
       AND (p_job_id     IS NULL OR n.job_id     = p_job_id)
  ) x;
  RETURN jsonb_build_object('ok', true, 'notas', v_rows);
END $$;

-- 4) A IDEIA VIRA TAREFA: cria uma tarefa do job a partir da nota (o coração do requisito)
--    A tarefa SEMPRE pertence a um job (agency_tarefas.job_id é obrigatório): usa o job da nota ou um informado.
CREATE OR REPLACE FUNCTION public.fn_agency_whiteboard_virar_tarefa(
  p_nota_id uuid,
  p_job_id  uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_company uuid;
  v_texto   text;
  v_nota_job uuid;
  v_tarefa_atual uuid;
  v_job     uuid;
  v_tarefa  uuid;
BEGIN
  SELECT company_id, texto, job_id, tarefa_id
    INTO v_company, v_texto, v_nota_job, v_tarefa_atual
    FROM public.agency_whiteboard_nota
   WHERE id = p_nota_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);

  IF v_tarefa_atual IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'tarefa_id', v_tarefa_atual, 'ja_era_tarefa', true); END IF;

  v_job := COALESCE(p_job_id, v_nota_job);
  IF v_job IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_obrigatorio', 'campo', 'job_id'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agency_jobs j
                  WHERE j.id = v_job AND j.company_id = v_company) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido', 'campo', 'job_id'); END IF;

  INSERT INTO public.agency_tarefas (company_id, job_id, titulo, descricao, status)
  VALUES (v_company, v_job, left(v_texto, 200), v_texto, 'pendente')
  RETURNING id INTO v_tarefa;

  UPDATE public.agency_whiteboard_nota
     SET tarefa_id = v_tarefa, job_id = v_job, atualizado_em = now(), atualizado_por = v_uid
   WHERE id = p_nota_id;

  RETURN jsonb_build_object('ok', true, 'tarefa_id', v_tarefa, 'job_id', v_job, 'ja_era_tarefa', false);
END $$;

-- 5) Excluir (soft-delete rastreável, RD-98)
CREATE OR REPLACE FUNCTION public.fn_agency_whiteboard_excluir(
  p_id     uuid,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_whiteboard_nota
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nota_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_whiteboard_nota
     SET excluido_em = now(), excluido_por = v_uid, excluido_motivo = NULLIF(btrim(p_motivo), '')
   WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- grants das RPCs: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_agency_whiteboard_salvar(uuid, text, numeric, numeric, text, uuid, uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_whiteboard_listar(uuid, uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_whiteboard_virar_tarefa(uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_whiteboard_excluir(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_whiteboard_salvar(uuid, text, numeric, numeric, text, uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_whiteboard_listar(uuid, uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_whiteboard_virar_tarefa(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_whiteboard_excluir(uuid, text) TO authenticated;

-- 6) Ajuda "?" (RD-95) dos campos/ações da fatia de UI (tela 127 · quadro branco), semeada para a PR da tela usar
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.quadro.texto', '/dashboard/pm/conhecimento', 'Quadro branco', 'Texto da ideia',
  'A ideia, insight ou anotação que você quer jogar no quadro, em poucas palavras.',
  'Guarda a ideia no quadro do time, de onde ela pode virar uma tarefa do job com um toque.',
  'Testar carrossel no formato 4x5; Pedir aprovação do roteiro até sexta.',
  'Deixar em branco: o texto da ideia é obrigatório (máx. 2000 caracteres).', 'pm', 1, 1, 'publicado'),
 ('pm.quadro.cor', '/dashboard/pm/conhecimento', 'Quadro branco', 'Cor da nota',
  'A cor da nota adesiva, para agrupar ideias por tema no olho.',
  'Ajuda a organizar o quadro: cada cor pode ser um assunto, um cliente ou um estágio.',
  'Amarelo para ideias novas, verde para já decididas.',
  'A cor é escolhida de uma paleta fixa; não dá para digitar um código de cor.', 'pm', 2, 1, 'publicado'),
 ('pm.quadro.cliente', '/dashboard/pm/conhecimento', 'Quadro branco', 'Cliente',
  'O cliente ao qual esta ideia se refere (opcional).',
  'Amarra a ideia ao cliente, para o time achar o brainstorm na hora de trabalhar nele.',
  'Nota "Campanha de verão" ligada ao cliente Marca X.',
  'A lista só mostra clientes da sua própria agência.', 'pm', 3, 1, 'publicado'),
 ('pm.quadro.job', '/dashboard/pm/conhecimento', 'Quadro branco', 'Job',
  'O job (trabalho) ao qual esta ideia se refere (opcional).',
  'Amarra a ideia ao job; se virar tarefa, a tarefa já nasce dentro desse job.',
  'Nota "Refazer thumbnail" ligada ao job do vídeo de lançamento.',
  'A lista só mostra jobs da sua própria agência.', 'pm', 4, 1, 'publicado'),
 ('pm.quadro.acao_salvar', '/dashboard/pm/conhecimento', 'Quadro branco', 'Salvar nota',
  'Cria a nota no quadro ou guarda a edição e a nova posição.',
  'Guarda a ideia e onde ela está no quadro, e registra quem mexeu por último.',
  'Escreve a ideia, escolhe a cor e solta a nota no lugar do quadro.',
  'Sem o texto a nota não salva; o aviso diz qual campo falta.', 'pm', 5, 1, 'publicado'),
 ('pm.quadro.acao_virar_tarefa', '/dashboard/pm/conhecimento', 'Quadro branco', 'Virar tarefa',
  'Transforma a ideia numa tarefa do job, com o texto da nota como título.',
  'Leva a ideia madura do quadro direto para o trabalho, sem redigitar.',
  'A nota "Gravar depoimento" vira uma tarefa do job da campanha.',
  'A ideia precisa estar ligada a um job (ou escolha um) para virar tarefa.', 'pm', 6, 1, 'publicado'),
 ('pm.quadro.acao_excluir', '/dashboard/pm/conhecimento', 'Quadro branco', 'Excluir nota',
  'Remove a nota do quadro, mantendo o histórico (livro rastreável, RD-98).',
  'Use quando a ideia foi descartada ou criada por engano.',
  'Excluir uma nota duplicada.',
  'A exclusão guarda quem removeu e o motivo; ela não apaga o histórico.', 'pm', 7, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
