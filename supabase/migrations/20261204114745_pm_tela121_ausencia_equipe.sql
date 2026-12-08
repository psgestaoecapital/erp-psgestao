-- P&M · Tela 121 · Ausências, férias e feriados da equipe (capacidade da equipe) · fatia 1 (banco)
-- Base para a visão "Carga × capacidade" de /dashboard/pm/equipe descontar os dias indisponíveis.
-- 100% ADITIVO: tabela NOVA + 3 RPCs NOVAS + chaves de ajuda NOVAS. Nada de UPDATE/DELETE/backfill em
-- linha existente; não toca em dado da Pdois (o registro só nasce depois do merge — PRIORIDADE 00).
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert), soft-delete (RD-98).
-- LGPD: dado operacional da PRÓPRIA agência sobre a sua PRÓPRIA equipe (um calendário de férias/folgas);
--       o campo "motivo" é livre e OPCIONAL — não registra dado sensível de saúde.

-- 1) Livro das ausências por pessoa da equipe (agency_equipe)
CREATE TABLE IF NOT EXISTS public.agency_ausencia (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  equipe_id       uuid NOT NULL REFERENCES public.agency_equipe (id),
  tipo            text NOT NULL DEFAULT 'ferias'
                    CHECK (tipo IN ('ferias','folga','feriado','afastamento','outro')),
  data_inicio     date NOT NULL,
  data_fim        date NOT NULL,
  motivo          text,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  criado_por      uuid,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  excluido_por    uuid,
  excluido_motivo text,
  CONSTRAINT agency_ausencia_periodo_ok CHECK (data_fim >= data_inicio)
);

CREATE INDEX IF NOT EXISTS agency_ausencia_company_equipe
  ON public.agency_ausencia (company_id, equipe_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_ausencia_company_periodo
  ON public.agency_ausencia (company_id, data_inicio, data_fim) WHERE excluido_em IS NULL;

-- RLS: leitura só da própria empresa; escrita só pelas RPCs SECURITY DEFINER (sem policy de escrita)
ALTER TABLE public.agency_ausencia ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_ausencia FROM anon;
REVOKE ALL ON public.agency_ausencia FROM PUBLIC;
GRANT SELECT ON public.agency_ausencia TO authenticated;
DROP POLICY IF EXISTS agency_ausencia_sel ON public.agency_ausencia;
CREATE POLICY agency_ausencia_sel ON public.agency_ausencia
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Salvar (incluir/editar) uma ausência — avisos dizem POR QUE não salvou (CEO 01/12 + RD-95 'f')
CREATE OR REPLACE FUNCTION public.fn_agency_ausencia_salvar(
  p_company_id  uuid,
  p_equipe_id   uuid,
  p_tipo        text,
  p_data_inicio date,
  p_data_fim    date,
  p_motivo      text DEFAULT NULL,
  p_id          uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_tipo  text := COALESCE(NULLIF(btrim(p_tipo), ''), 'ferias');
  v_mot   text := NULLIF(btrim(p_motivo), '');
  v_id    uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  -- validações amigáveis
  IF p_equipe_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'equipe_obrigatoria', 'campo', 'equipe_id'); END IF;
  IF p_data_inicio IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_inicio_obrigatoria', 'campo', 'data_inicio'); END IF;
  IF p_data_fim IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_fim_obrigatoria', 'campo', 'data_fim'); END IF;
  IF p_data_fim < p_data_inicio THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido', 'campo', 'data_fim'); END IF;
  IF v_tipo NOT IN ('ferias','folga','feriado','afastamento','outro') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido', 'campo', 'tipo'); END IF;

  -- a pessoa precisa ser da equipe da PRÓPRIA empresa
  IF NOT EXISTS (SELECT 1 FROM public.agency_equipe e
                  WHERE e.id = p_equipe_id AND e.company_id = p_company_id AND e.excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'equipe_invalida', 'campo', 'equipe_id'); END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.agency_ausencia (company_id, equipe_id, tipo, data_inicio, data_fim, motivo, criado_por)
    VALUES (p_company_id, p_equipe_id, v_tipo, p_data_inicio, p_data_fim, v_mot, v_uid)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', true);
  END IF;

  -- edição: só registro vivo da própria empresa
  UPDATE public.agency_ausencia
     SET equipe_id = p_equipe_id, tipo = v_tipo, data_inicio = p_data_inicio,
         data_fim = p_data_fim, motivo = v_mot, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ausencia_nao_encontrada'); END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', false);
END $$;

-- 3) Listar as ausências vivas da empresa numa janela (período que se cruza com [de, ate])
CREATE OR REPLACE FUNCTION public.fn_agency_ausencia_listar(
  p_company_id uuid,
  p_de         date DEFAULT NULL,
  p_ate        date DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_de  date := COALESCE(p_de, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_ate date := COALESCE(p_ate, v_de + 30);
  v_rows jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x.data_inicio, x.nome), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT a.id, a.equipe_id, e.nome, a.tipo, a.data_inicio, a.data_fim, a.motivo,
           GREATEST((a.data_fim - a.data_inicio) + 1, 1) AS dias
      FROM public.agency_ausencia a
      JOIN public.agency_equipe e ON e.id = a.equipe_id
     WHERE a.company_id = p_company_id
       AND a.excluido_em IS NULL
       AND a.data_inicio <= v_ate
       AND a.data_fim    >= v_de
  ) x;
  RETURN jsonb_build_object('ok', true, 'de', v_de, 'ate', v_ate, 'ausencias', v_rows);
END $$;

-- 4) Excluir (soft-delete rastreável, RD-98)
CREATE OR REPLACE FUNCTION public.fn_agency_ausencia_excluir(
  p_id     uuid,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_ausencia
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ausencia_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_ausencia
     SET excluido_em = now(), excluido_por = v_uid, excluido_motivo = NULLIF(btrim(p_motivo), '')
   WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- grants das RPCs: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_agency_ausencia_salvar(uuid, uuid, text, date, date, text, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_ausencia_listar(uuid, date, date) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_ausencia_excluir(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_ausencia_salvar(uuid, uuid, text, date, date, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_ausencia_listar(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_ausencia_excluir(uuid, text) TO authenticated;

-- 5) Ajuda "?" (RD-95) dos campos/ações da fatia de UI (tela 121), semeada aqui para a PR da tela usar
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.equipe.ausencia_tipo', '/dashboard/pm/equipe', 'Ausências e férias', 'Tipo da ausência',
  'Escolha o tipo: férias, folga, feriado, afastamento ou outro.',
  'Marca os dias em que a pessoa não está disponível, para a visão Carga × capacidade descontar essas horas.',
  'Férias de 15 dias da designer em janeiro.',
  'Deixar sem tipo: o tipo é usado para separar férias de folgas e feriados nos relatórios.', 'pm', 40, 1, 'publicado'),
 ('pm.equipe.ausencia_periodo', '/dashboard/pm/equipe', 'Ausências e férias', 'Período (início e fim)',
  'A data de início e a data de fim da ausência (podem ser o mesmo dia).',
  'Define quantos dias a pessoa fica indisponível na capacidade da equipe.',
  'De 05/01/2027 a 19/01/2027.',
  'Colocar o fim antes do início: a data final precisa ser igual ou posterior à inicial.', 'pm', 41, 1, 'publicado'),
 ('pm.equipe.ausencia_motivo', '/dashboard/pm/equipe', 'Ausências e férias', 'Motivo (opcional)',
  'Um texto curto para lembrar o porquê da ausência. É opcional.',
  'Ajuda a equipe a entender o registro — não precisa, e não deve, conter dado de saúde.',
  'Férias programadas; recesso de fim de ano.',
  'Não escreva informação sensível de saúde aqui; o campo é apenas uma nota livre.', 'pm', 42, 1, 'publicado'),
 ('pm.equipe.ausencia_acao_salvar', '/dashboard/pm/equipe', 'Ausências e férias', 'Salvar ausência',
  'Registra ou atualiza a ausência da pessoa no período informado.',
  'Passa a descontar esses dias da capacidade da pessoa na visão Carga × capacidade.',
  'Preenche pessoa, tipo e período e clica em "Salvar ausência".',
  'Sem escolher a pessoa, o tipo ou o período: todos são obrigatórios para salvar.', 'pm', 43, 1, 'publicado'),
 ('pm.equipe.ausencia_lista', '/dashboard/pm/equipe', 'Ausências e férias', 'Ausências da equipe',
  'A lista das ausências registradas da equipe na janela mostrada.',
  'Mostra quem está ou estará fora e por quantos dias, para planejar a alocação.',
  'Cada linha traz a pessoa, o tipo, o período e os dias.',
  'A lista só mostra a equipe da sua própria agência.', 'pm', 44, 1, 'publicado'),
 ('pm.equipe.ausencia_acao_excluir', '/dashboard/pm/equipe', 'Ausências e férias', 'Excluir ausência',
  'Remove o registro de ausência, mantendo o histórico (livro rastreável, RD-98).',
  'Use quando a ausência foi lançada por engano ou cancelada.',
  'Férias canceladas: excluir informando o motivo.',
  'A exclusão guarda quem removeu e o motivo; ela não apaga o histórico.', 'pm', 45, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
