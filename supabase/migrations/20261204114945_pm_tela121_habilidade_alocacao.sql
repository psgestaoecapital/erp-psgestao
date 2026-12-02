-- P&M · Tela 121 · Alocação por habilidade (com sugestão) · fatia 2 (banco)
-- Fecha a parte "alocação por habilidade, com sugestão" do requisito da tela 121 (/dashboard/pm/equipe):
-- a agência registra as habilidades de cada pessoa da equipe e a tela sugere quem alocar numa habilidade
-- olhando quem está MENOS carregado no período (horas lançadas no apontamento ÷ capacidade da jornada).
-- 100% ADITIVO: tabela NOVA + 4 RPCs NOVAS + chaves de ajuda NOVAS. Nada de UPDATE/DELETE/backfill em
-- linha existente; não toca em dado da Pdois (PRIORIDADE 00) — o registro só nasce depois do merge.
-- INDEPENDENTE da fatia 1 (#7337, agency_ausencia): a sugestão usa só apontamento (agency_timesheet) +
-- jornada (agency_equipe). Quando a ausência entrar na main, uma fatia seguinte pode descontar os dias fora.
-- Segurança: RLS por company_id, REVOKE anon/PUBLIC, guarda de empresa (fn_agency_assert), soft-delete (RD-98).
--            a sugestão expõe só HORAS alocadas e a capacidade — nunca custo/custo_hora (sem dado de salário).

-- 1) Habilidades por pessoa da equipe (agency_equipe)
CREATE TABLE IF NOT EXISTS public.agency_equipe_habilidade (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  equipe_id       uuid NOT NULL REFERENCES public.agency_equipe (id),
  habilidade      text NOT NULL,
  nivel           smallint NOT NULL DEFAULT 2 CHECK (nivel BETWEEN 1 AND 3),
  criado_em       timestamptz NOT NULL DEFAULT now(),
  criado_por      uuid,
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  excluido_por    uuid,
  excluido_motivo text,
  CONSTRAINT agency_equipe_habilidade_nome_ok CHECK (btrim(habilidade) <> '')
);

CREATE INDEX IF NOT EXISTS agency_equipe_habilidade_company_equipe
  ON public.agency_equipe_habilidade (company_id, equipe_id) WHERE excluido_em IS NULL;
-- busca por habilidade (case-insensitive) dentro da empresa
CREATE INDEX IF NOT EXISTS agency_equipe_habilidade_company_nome
  ON public.agency_equipe_habilidade (company_id, lower(habilidade)) WHERE excluido_em IS NULL;
-- não repetir a mesma habilidade viva para a mesma pessoa
CREATE UNIQUE INDEX IF NOT EXISTS agency_equipe_habilidade_unica_viva
  ON public.agency_equipe_habilidade (company_id, equipe_id, lower(habilidade)) WHERE excluido_em IS NULL;

-- RLS: leitura só da própria empresa; escrita só pelas RPCs SECURITY DEFINER (sem policy de escrita)
ALTER TABLE public.agency_equipe_habilidade ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_equipe_habilidade FROM anon;
REVOKE ALL ON public.agency_equipe_habilidade FROM PUBLIC;
GRANT SELECT ON public.agency_equipe_habilidade TO authenticated;
DROP POLICY IF EXISTS agency_equipe_habilidade_sel ON public.agency_equipe_habilidade;
CREATE POLICY agency_equipe_habilidade_sel ON public.agency_equipe_habilidade
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()));

-- 2) Salvar (incluir/editar) uma habilidade — avisos dizem POR QUE não salvou (CEO 01/12 + RD-95 'f')
CREATE OR REPLACE FUNCTION public.fn_agency_habilidade_salvar(
  p_company_id uuid,
  p_equipe_id  uuid,
  p_habilidade text,
  p_nivel      smallint DEFAULT 2,
  p_id         uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid   uuid := auth.uid();
  v_nome  text := NULLIF(btrim(p_habilidade), '');
  v_nivel smallint := COALESCE(p_nivel, 2);
  v_id    uuid;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  IF p_equipe_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'equipe_obrigatoria', 'campo', 'equipe_id'); END IF;
  IF v_nome IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'habilidade_obrigatoria', 'campo', 'habilidade'); END IF;
  IF char_length(v_nome) > 60 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'habilidade_muito_longa', 'campo', 'habilidade', 'limite', 60); END IF;
  IF v_nivel NOT BETWEEN 1 AND 3 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nivel_invalido', 'campo', 'nivel'); END IF;

  -- a pessoa precisa ser da equipe da PRÓPRIA empresa
  IF NOT EXISTS (SELECT 1 FROM public.agency_equipe e
                  WHERE e.id = p_equipe_id AND e.company_id = p_company_id AND e.excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'equipe_invalida', 'campo', 'equipe_id'); END IF;

  IF p_id IS NULL THEN
    -- a mesma habilidade viva não se repete para a mesma pessoa
    IF EXISTS (SELECT 1 FROM public.agency_equipe_habilidade h
                WHERE h.company_id = p_company_id AND h.equipe_id = p_equipe_id
                  AND lower(h.habilidade) = lower(v_nome) AND h.excluido_em IS NULL) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'habilidade_duplicada', 'campo', 'habilidade'); END IF;

    INSERT INTO public.agency_equipe_habilidade (company_id, equipe_id, habilidade, nivel, criado_por)
    VALUES (p_company_id, p_equipe_id, v_nome, v_nivel, v_uid)
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', true);
  END IF;

  -- edição: só registro vivo da própria empresa
  UPDATE public.agency_equipe_habilidade
     SET equipe_id = p_equipe_id, habilidade = v_nome, nivel = v_nivel, atualizado_em = now()
   WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'habilidade_nao_encontrada'); END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'criado', false);
END $$;

-- 3) Listar as habilidades vivas da empresa (todas, ou de uma pessoa)
CREATE OR REPLACE FUNCTION public.fn_agency_habilidade_listar(
  p_company_id uuid,
  p_equipe_id  uuid DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x.nome, x.habilidade), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT h.id, h.equipe_id, e.nome, e.cargo, h.habilidade, h.nivel
      FROM public.agency_equipe_habilidade h
      JOIN public.agency_equipe e ON e.id = h.equipe_id
     WHERE h.company_id = p_company_id
       AND h.excluido_em IS NULL
       AND (p_equipe_id IS NULL OR h.equipe_id = p_equipe_id)
  ) x;
  RETURN jsonb_build_object('ok', true, 'habilidades', v_rows);
END $$;

-- 4) Excluir (soft-delete rastreável, RD-98)
CREATE OR REPLACE FUNCTION public.fn_agency_habilidade_excluir(
  p_id     uuid,
  p_motivo text DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_uid     uuid := auth.uid();
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_equipe_habilidade
   WHERE id = p_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'habilidade_nao_encontrada'); END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_equipe_habilidade
     SET excluido_em = now(), excluido_por = v_uid, excluido_motivo = NULLIF(btrim(p_motivo), '')
   WHERE id = p_id AND excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'id', p_id);
END $$;

-- 5) Sugerir alocação por habilidade: quem tem a habilidade, ordenado por quem está MENOS carregado
--    no período (horas lançadas ÷ capacidade da jornada nos dias úteis). Nível maior desempata.
--    Só expõe horas/capacidade — NUNCA custo (sem salário).
CREATE OR REPLACE FUNCTION public.fn_agency_alocacao_sugerir(
  p_company_id uuid,
  p_habilidade text,
  p_de         date DEFAULT NULL,
  p_ate        date DEFAULT NULL
) RETURNS jsonb
  LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_nome text := NULLIF(btrim(p_habilidade), '');
  v_de   date := COALESCE(p_de, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_ate  date;
  v_dias_uteis int;
  v_rows jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);
  IF v_nome IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'habilidade_obrigatoria', 'campo', 'habilidade'); END IF;
  v_ate := COALESCE(p_ate, v_de + 6);
  IF v_ate < v_de THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodo_invalido', 'campo', 'ate'); END IF;

  -- dias úteis (seg–sex) no período, base da capacidade
  SELECT count(*) INTO v_dias_uteis
    FROM generate_series(v_de, v_ate, interval '1 day') g
   WHERE EXTRACT(isodow FROM g) < 6;

  SELECT COALESCE(jsonb_agg(x ORDER BY x.ocupacao_pct ASC NULLS FIRST, x.nivel DESC, x.nome), '[]'::jsonb)
    INTO v_rows
  FROM (
    SELECT e.id AS equipe_id,
           e.nome,
           e.cargo,
           max(h.nivel) AS nivel,
           round(COALESCE(ts.horas, 0), 2) AS horas_alocadas,
           round(COALESCE(e.jornada_horas_dia, 8) * v_dias_uteis, 2) AS capacidade_horas,
           CASE WHEN COALESCE(e.jornada_horas_dia, 8) * v_dias_uteis > 0
                THEN round(100 * COALESCE(ts.horas, 0) / (COALESCE(e.jornada_horas_dia, 8) * v_dias_uteis), 1)
                ELSE NULL END AS ocupacao_pct
      FROM public.agency_equipe e
      JOIN public.agency_equipe_habilidade h
        ON h.equipe_id = e.id AND h.company_id = e.company_id AND h.excluido_em IS NULL
       AND lower(h.habilidade) = lower(v_nome)
      LEFT JOIN LATERAL (
        SELECT sum(t.horas) AS horas
          FROM public.agency_timesheet t
         WHERE t.company_id = p_company_id
           AND t.user_id = e.user_id
           AND e.user_id IS NOT NULL
           AND t.excluido_em IS NULL
           AND t.data BETWEEN v_de AND v_ate
      ) ts ON true
     WHERE e.company_id = p_company_id
       AND e.excluido_em IS NULL
       AND COALESCE(e.ativo, true) = true
     GROUP BY e.id, e.nome, e.cargo, e.jornada_horas_dia, ts.horas
  ) x;

  RETURN jsonb_build_object(
    'ok', true, 'habilidade', v_nome, 'de', v_de, 'ate', v_ate,
    'dias_uteis', v_dias_uteis, 'sugestoes', v_rows
  );
END $$;

-- grants das RPCs: sem anon/PUBLIC; só usuário logado
REVOKE ALL ON FUNCTION public.fn_agency_habilidade_salvar(uuid, uuid, text, smallint, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_habilidade_listar(uuid, uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_habilidade_excluir(uuid, text) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn_agency_alocacao_sugerir(uuid, text, date, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_habilidade_salvar(uuid, uuid, text, smallint, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_habilidade_listar(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_habilidade_excluir(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_agency_alocacao_sugerir(uuid, text, date, date) TO authenticated;

-- 6) Ajuda "?" (RD-95) dos campos/ações da fatia de UI (tela 121), semeada aqui para a PR da tela usar
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.equipe.habilidade_nome', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Habilidade',
  'O nome da habilidade que a pessoa domina (um por linha).',
  'Permite que a tela sugira quem alocar numa habilidade, olhando quem está mais livre no período.',
  'Design, Social Media, Redação, Tráfego pago, Edição de vídeo.',
  'Deixar em branco ou repetir a mesma habilidade da pessoa: cada habilidade entra uma vez por pessoa.', 'pm', 50, 1, 'publicado'),
 ('pm.equipe.habilidade_nivel', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Nível',
  'O quanto a pessoa domina a habilidade: 1 aprende, 2 faz sozinha, 3 referência.',
  'Desempata a sugestão: entre pessoas igualmente livres, a de nível maior aparece primeiro.',
  'Designer sênior em "Design" = nível 3.',
  'Usar um número fora de 1 a 3: o nível vai de 1 (aprende) a 3 (referência).', 'pm', 51, 1, 'publicado'),
 ('pm.equipe.habilidade_acao_salvar', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Salvar habilidade',
  'Registra ou atualiza a habilidade da pessoa.',
  'Passa a considerar a pessoa quando você pedir uma sugestão de alocação para essa habilidade.',
  'Escolhe a pessoa, digita "Design", nível 3 e clica em "Salvar habilidade".',
  'Sem escolher a pessoa ou sem o nome da habilidade: os dois são obrigatórios.', 'pm', 52, 1, 'publicado'),
 ('pm.equipe.habilidade_lista', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Habilidades da equipe',
  'A lista das habilidades registradas de cada pessoa da equipe.',
  'Mostra quem sabe fazer o quê, base para a sugestão de alocação.',
  'Cada linha traz a pessoa, a habilidade e o nível.',
  'A lista só mostra a equipe da sua própria agência.', 'pm', 53, 1, 'publicado'),
 ('pm.equipe.habilidade_acao_excluir', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Excluir habilidade',
  'Remove a habilidade da pessoa, mantendo o histórico (livro rastreável, RD-98).',
  'Use quando a pessoa deixou de atuar naquela habilidade ou houve engano no cadastro.',
  'Excluir "Tráfego pago" de quem não cuida mais disso.',
  'A exclusão guarda quem removeu e o motivo; ela não apaga o histórico.', 'pm', 54, 1, 'publicado'),
 ('pm.equipe.alocacao_sugerir', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Sugerir alocação',
  'Escolha uma habilidade e um período; a tela lista quem a domina, do mais livre ao mais cheio.',
  'Ajuda a decidir para quem passar um novo trabalho sem sobrecarregar ninguém.',
  'Habilidade "Design", próximos 7 dias: aparece primeiro quem tem menos horas lançadas.',
  'A ocupação usa as horas já lançadas no apontamento; quem não lança horas aparece como 0%.', 'pm', 55, 1, 'publicado'),
 ('pm.equipe.alocacao_periodo', '/dashboard/pm/equipe', 'Alocação por habilidade', 'Período da sugestão',
  'O intervalo de datas considerado para calcular a ocupação de cada pessoa.',
  'Define sobre quais dias as horas lançadas são somadas e comparadas com a capacidade da jornada.',
  'De hoje até daqui a 7 dias.',
  'A capacidade conta só os dias úteis (segunda a sexta) do período.', 'pm', 56, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
