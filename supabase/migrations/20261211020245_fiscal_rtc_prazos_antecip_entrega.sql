-- RD-107 · Fiscal RTC · Decreto 13.194/2026 art. 11 + Res. CGIBS 23/2026 (vigentes 02/12/2026).
-- Dois prazos legais viram PARÂMETRO (CEO: "regra legal é parâmetro com base legal citada, nunca
-- número cravado no código"), com fonte_url + conferido_em, e passam a alimentar as regras:
--   §5º-B  — recebimento de pagamento ANTECIPADO (sinal/entrada/adiantamento) antes de faturar gera a
--            obrigação de emitir a nota em até 5 dias, limitada ao 3º dia do período de apuração seguinte.
--            (Já existe o cálculo em fn_fiscal_nota_adiantamento_pendencias com 5/3 cravados — aqui os
--             valores saem do parâmetro.)
--   §10   — a PREVISÃO DE ENTREGA informada na nota não pode passar de 90 dias da emissão. Nova função
--            de validação fn_fiscal_entrega_previsao_validar devolve o veredito citando o artigo (a trava
--            na tela de emissão vem na PR de tela — CEO 29/11: banco numa PR, tela em outra).
--
-- Fonte primária lida pelo Eng. Chefe em 08/12 (Res. CGIBS 23/2026): o par de prazos.
-- ADITIVA e IDEMPOTENTE. Tabela de REFERÊNCIA NACIONAL (sem company_id). Nenhum dado de cliente é tocado.
-- RD-100: nenhum nome de sistema de terceiro.
--
-- PROVA (RD-38, lida no banco antes): fn_fiscal_nota_adiantamento_pendencias usa '+ 5' e '+ 2' cravados;
--   não existe fiscal_rtc_prazo_parametro nem fn_fiscal_entrega_previsao_validar; a norma §10 (entrega 90
--   dias) não está em erp_conformidade_legal (só a §5º-B / nota de adiantamento, id 7a52916e, auditada).

-- ── Tabela de parâmetros legais (referência nacional) ─────────────────────────
CREATE TABLE IF NOT EXISTS public.fiscal_rtc_prazo_parametro (
  chave         text PRIMARY KEY,
  valor         numeric NOT NULL,
  unidade       text    NOT NULL,
  descricao     text,
  artigo        text,
  norma         text,
  fonte_url     text,
  conferido_em  date,
  conferido_por text,
  vigencia      date,
  a_confirmar   boolean NOT NULL DEFAULT false,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.fiscal_rtc_prazo_parametro ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fiscal_rtc_prazo_parametro_ro ON public.fiscal_rtc_prazo_parametro;
CREATE POLICY fiscal_rtc_prazo_parametro_ro ON public.fiscal_rtc_prazo_parametro
  FOR SELECT USING (true);
DROP POLICY IF EXISTS fiscal_rtc_prazo_parametro_rw ON public.fiscal_rtc_prazo_parametro;
CREATE POLICY fiscal_rtc_prazo_parametro_rw ON public.fiscal_rtc_prazo_parametro
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

REVOKE ALL ON TABLE public.fiscal_rtc_prazo_parametro FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.fiscal_rtc_prazo_parametro FROM authenticated;
GRANT SELECT ON TABLE public.fiscal_rtc_prazo_parametro TO authenticated;

-- ── Seed dos prazos (base legal citada) ───────────────────────────────────────
INSERT INTO public.fiscal_rtc_prazo_parametro (chave, valor, unidade, descricao, artigo, norma, fonte_url, conferido_em, conferido_por, vigencia)
VALUES
  ('antecipacao_nota_prazo_dias', 5, 'dias',
   'Prazo para emitir a nota após receber pagamento antecipado (sinal/entrada/adiantamento) antes do faturamento.',
   'art. 11, §5º-B', 'Decreto 13.194/2026 + Res. CGIBS 23/2026',
   'https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/dezembro/mf-e-cgibs-aperfeicoam-regulamento-da-cbs-e-do-ibs-para-ampliar-seguranca-juridica-e-facilitar-implementacao-da-reforma-tributaria',
   '2026-12-08', 'eng_chefe', '2026-12-02'),
  ('antecipacao_nota_dia_limite_periodo', 3, 'dia_do_mes',
   'Dia-limite do período de apuração seguinte para a nota de adiantamento (o prazo de 5 dias é limitado a este dia).',
   'art. 11, §5º-B', 'Decreto 13.194/2026 + Res. CGIBS 23/2026',
   'https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/dezembro/mf-e-cgibs-aperfeicoam-regulamento-da-cbs-e-do-ibs-para-ampliar-seguranca-juridica-e-facilitar-implementacao-da-reforma-tributaria',
   '2026-12-08', 'eng_chefe', '2026-12-02'),
  ('entrega_previsao_max_dias', 90, 'dias',
   'Prazo máximo, em dias a partir da emissão, para a previsão de entrega informada na nota.',
   'art. 11, §10', 'Decreto 13.194/2026 + Res. CGIBS 23/2026',
   'https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/dezembro/mf-e-cgibs-aperfeicoam-regulamento-da-cbs-e-do-ibs-para-ampliar-seguranca-juridica-e-facilitar-implementacao-da-reforma-tributaria',
   '2026-12-08', 'eng_chefe', '2026-12-02')
ON CONFLICT (chave) DO NOTHING;

-- ── §5º-B: a nota de adiantamento passa a ler o prazo do parâmetro ────────────
CREATE OR REPLACE FUNCTION public.fn_fiscal_nota_adiantamento_pendencias(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_lista jsonb; v_resumo jsonb;
  v_prazo_dias int;
  v_dia_limite int;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- prazos legais vêm do parâmetro (fonte_url/conferido_em); fallback = valor vigente lido na fonte.
  SELECT valor::int INTO v_prazo_dias FROM public.fiscal_rtc_prazo_parametro WHERE chave = 'antecipacao_nota_prazo_dias';
  SELECT valor::int INTO v_dia_limite FROM public.fiscal_rtc_prazo_parametro WHERE chave = 'antecipacao_nota_dia_limite_periodo';
  v_prazo_dias := COALESCE(v_prazo_dias, 5);
  v_dia_limite := COALESCE(v_dia_limite, 3);

  WITH cand AS (
    SELECT r.id, r.cliente_nome, r.descricao, r.valor, r.valor_pago,
           r.data_pagamento, r.data_competencia,
           (r.pedido_id IS NOT NULL) AS tem_pedido,
           (r.contrato_id IS NOT NULL) AS tem_contrato,
           -- prazo = recebimento + N dias, limitado ao Nº-ésimo dia do período (mês) seguinte
           LEAST(
             r.data_pagamento + v_prazo_dias,
             (date_trunc('month', r.data_pagamento) + interval '1 month')::date + (v_dia_limite - 1)
           ) AS prazo
      FROM public.erp_receber r
     WHERE r.company_id = p_company_id
       AND r.deleted_at IS NULL
       AND r.cancelado_em IS NULL
       AND r.data_pagamento IS NOT NULL
       AND COALESCE(r.valor_pago, 0) > 0
       AND r.status IN ('pago','parcial')
       AND (r.pedido_id IS NOT NULL OR r.contrato_id IS NOT NULL)
       AND r.nfse_id IS NULL
       AND (r.numero_nf IS NULL OR r.numero_nf = '')
  ),
  calc AS (
    SELECT c.*,
           (c.prazo - current_date) AS dias_restantes,
           CASE WHEN current_date > c.prazo THEN 'vencido' ELSE 'no_prazo' END AS situacao
      FROM cand c
  )
  SELECT jsonb_agg(jsonb_build_object(
           'receber_id', id,
           'cliente', cliente_nome,
           'descricao', COALESCE(descricao, '(sem descrição)'),
           'valor_recebido', valor_pago,
           'data_recebimento', data_pagamento,
           'vinculo', CASE WHEN tem_pedido THEN 'pedido' WHEN tem_contrato THEN 'contrato' END,
           'prazo_nota', prazo,
           'dias_restantes', dias_restantes,
           'situacao', situacao,
           'rota', '/dashboard/financeiro/receber')
           ORDER BY (situacao = 'vencido') DESC, prazo ASC)
    INTO v_lista
    FROM calc;

  v_lista := COALESCE(v_lista, '[]'::jsonb);

  SELECT jsonb_build_object(
           'gerado_para', current_date,
           'prazo_dias', v_prazo_dias,
           'dia_limite_periodo', v_dia_limite,
           'total', jsonb_array_length(v_lista),
           'vencidos', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'vencido'),
           'no_prazo', (SELECT count(*) FROM jsonb_array_elements(v_lista) e WHERE e->>'situacao' = 'no_prazo'),
           'valor_total', COALESCE((SELECT sum((e->>'valor_recebido')::numeric) FROM jsonb_array_elements(v_lista) e), 0))
    INTO v_resumo;

  RETURN jsonb_build_object('ok', true, 'gerado_em', now(), 'resumo', v_resumo, 'pendencias', v_lista);
END $function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_nota_adiantamento_pendencias(uuid) FROM anon, public;

-- ── §10: validação da previsão de entrega (≤ limite de dias da emissão) ───────
CREATE OR REPLACE FUNCTION public.fn_fiscal_entrega_previsao_validar(p_dt_emissao date, p_dt_previsao date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_max int; v_dias int; v_emissao date;
BEGIN
  -- sem previsão informada → nada a validar (campo é opcional)
  IF p_dt_previsao IS NULL THEN RETURN jsonb_build_object('ok', true); END IF;

  SELECT valor::int INTO v_max FROM public.fiscal_rtc_prazo_parametro WHERE chave = 'entrega_previsao_max_dias';
  v_max := COALESCE(v_max, 90);
  v_emissao := COALESCE(p_dt_emissao, current_date);

  IF p_dt_previsao < v_emissao THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'previsao_antes_emissao',
      'mensagem', 'A previsão de entrega não pode ser anterior à data de emissão da nota.');
  END IF;

  v_dias := p_dt_previsao - v_emissao;
  IF v_dias > v_max THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'previsao_acima_limite', 'limite_dias', v_max, 'dias', v_dias,
      'mensagem', format('A previsão de entrega (%s dias após a emissão) passa do limite de %s dias do art. 11, §10 do Decreto 13.194/2026. Reduza a previsão para no máximo %s dias ou emita a nota mais perto da entrega.', v_dias, v_max, v_max));
  END IF;

  RETURN jsonb_build_object('ok', true, 'dias', v_dias, 'limite_dias', v_max);
END $function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_entrega_previsao_validar(date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_entrega_previsao_validar(date, date) TO authenticated, service_role;

-- ── §10: registra a norma no painel legal (ainda não havia linha) ─────────────
INSERT INTO public.erp_conformidade_legal
  (codigo, titulo, tipo, tema, publicado_em, vigencia, prazo_erp, fonte_url, resumo, modulos, prioridade, situacao)
SELECT
  'RTC-DEC13194-ART11-P10-ENTREGA90',
  'Decreto 13.194/2026 art. 11, §10 + Res. CGIBS 23/2026 — previsão de entrega na nota ≤ 90 dias — 02/12/2026',
  'decreto', 'fiscal', '2026-12-02', '2026-12-02', '2026-12-02',
  'https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/dezembro/mf-e-cgibs-aperfeicoam-regulamento-da-cbs-e-do-ibs-para-ampliar-seguranca-juridica-e-facilitar-implementacao-da-reforma-tributaria',
  'A previsão de entrega informada na nota não pode exceder 90 dias da emissão. O ERP valida (fn_fiscal_entrega_previsao_validar) e bloqueia acima do limite citando o artigo; prorrogação só antes da data prevista e dentro do limite. Valor em parâmetro (fiscal_rtc_prazo_parametro).',
  ARRAY['fiscal NF-e']::text[], 'media', 'em_desenvolvimento'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_conformidade_legal WHERE codigo = 'RTC-DEC13194-ART11-P10-ENTREGA90'
);
