-- P&M · Datas comemorativas por segmento (PRIORIDADE 02/07 · fatia A — catálogo global de referência)
--
-- Base para o painel de contexto do briefing: as datas comemorativas do segmento do cliente no próximo trimestre.
-- Catálogo GLOBAL de referência (sem dono/company_id, como fiscal_codigo_catalogo): leitura para authenticated,
-- escrita só is_admin, nada para anônimo. Datas de dia/mês fixos (recorrência anual); datas móveis (ex.: Dia das
-- Mães, Black Friday) ficam de fora desta fatia para não cravar um dia errado — entram quando houver cálculo de
-- data móvel. Aditiva e idempotente.
-- segmento = NULL → vale para TODOS os segmentos (geral); senão casa com agency_clientes.segmento.

CREATE TABLE IF NOT EXISTS public.agency_datas_comemorativas (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  segmento   text,                                   -- NULL = geral (todos os segmentos)
  nome       text NOT NULL CHECK (length(btrim(nome)) > 0),
  dia        int  NOT NULL CHECK (dia BETWEEN 1 AND 31),
  mes        int  NOT NULL CHECK (mes BETWEEN 1 AND 12),
  observacao text,
  ativo      boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.agency_datas_comemorativas IS
  'P&M · Catálogo global de datas comemorativas por segmento (dia/mês fixos). segmento NULL = geral. Usado no contexto do briefing.';
CREATE UNIQUE INDEX IF NOT EXISTS agency_datas_comemorativas_uk
  ON public.agency_datas_comemorativas (COALESCE(lower(segmento), ''), lower(nome), dia, mes);

ALTER TABLE public.agency_datas_comemorativas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_datas_comemorativas FROM PUBLIC, anon;
DROP POLICY IF EXISTS agency_datas_comemorativas_read ON public.agency_datas_comemorativas;
CREATE POLICY agency_datas_comemorativas_read  ON public.agency_datas_comemorativas FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS agency_datas_comemorativas_write ON public.agency_datas_comemorativas;
CREATE POLICY agency_datas_comemorativas_write ON public.agency_datas_comemorativas FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT ON public.agency_datas_comemorativas TO authenticated;
GRANT ALL ON public.agency_datas_comemorativas TO service_role;

-- Listar as datas de um segmento (+ as gerais) que caem numa janela [p_de, p_ate]. Recorrência anual pelo dia/mês.
CREATE OR REPLACE FUNCTION public.fn_agency_datas_segmento(p_segmento text, p_de date, p_ate date)
RETURNS TABLE(data date, nome text, segmento text, observacao text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT d.data, c.nome, c.segmento, c.observacao
  FROM public.agency_datas_comemorativas c
  CROSS JOIN LATERAL generate_series(
    date_trunc('year', p_de)::date, date_trunc('year', p_ate)::date, interval '1 year'
  ) AS g(yr)
  CROSS JOIN LATERAL (
    SELECT make_date(extract(year FROM g.yr)::int, c.mes,
                     LEAST(c.dia, extract(day FROM (date_trunc('month', make_date(extract(year FROM g.yr)::int, c.mes, 1)) + interval '1 month - 1 day'))::int)) AS data
  ) AS d
  WHERE c.ativo
    AND (c.segmento IS NULL OR (p_segmento IS NOT NULL AND lower(c.segmento) = lower(p_segmento)))
    AND d.data BETWEEN p_de AND p_ate
  ORDER BY d.data, c.nome;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_datas_segmento(text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_agency_datas_segmento(text, date, date) TO authenticated, service_role;

-- ── conjunto inicial ────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.agency_datas_comemorativas (segmento, nome, dia, mes, observacao) VALUES
  (NULL, 'Confraternização Universal', 1, 1, 'Virada de ano'),
  (NULL, 'Dia Internacional da Mulher', 8, 3, NULL),
  (NULL, 'Dia do Consumidor', 15, 3, 'Semana do consumidor no varejo'),
  (NULL, 'Dia dos Namorados', 12, 6, NULL),
  (NULL, 'Dia do Cliente', 15, 9, 'Boa data para ação de relacionamento'),
  (NULL, 'Dia das Crianças', 12, 10, NULL),
  (NULL, 'Halloween', 31, 10, NULL),
  (NULL, 'Natal', 25, 12, NULL),
  ('Alimentação', 'Dia do Café', 24, 5, NULL),
  ('Alimentação', 'Dia do Hambúrguer', 28, 5, NULL),
  ('Alimentação', 'Dia da Pizza', 10, 7, NULL),
  ('Fitness', 'Dia Mundial da Atividade Física', 6, 4, NULL),
  ('Fitness', 'Dia do Educador Físico', 1, 9, NULL),
  ('Saúde', 'Dia Mundial da Saúde', 7, 4, NULL),
  ('Saúde', 'Outubro Rosa', 1, 10, 'Campanha o mês inteiro'),
  ('Saúde', 'Novembro Azul', 1, 11, 'Campanha o mês inteiro'),
  ('Educação', 'Dia do Estudante', 11, 8, NULL),
  ('Educação', 'Dia do Professor', 15, 10, NULL),
  ('Varejo', 'Dia do Consumidor', 15, 3, 'Semana do consumidor'),
  ('Varejo', 'Dia do Comércio', 16, 7, NULL),
  ('Pet', 'Dia Mundial dos Animais', 4, 10, NULL),
  ('Pet', 'Dia do Médico-Veterinário', 9, 9, NULL),
  ('Imóveis', 'Dia do Corretor de Imóveis', 27, 8, NULL),
  ('Construção', 'Dia do Engenheiro', 11, 12, NULL),
  ('Construção', 'Dia do Mestre de Obras', 25, 10, NULL)
ON CONFLICT (COALESCE(lower(segmento), ''), lower(nome), dia, mes) DO NOTHING;
