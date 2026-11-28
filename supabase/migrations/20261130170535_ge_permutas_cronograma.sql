-- GE › Financeiro › Permutas V2 — FATIA 3: CRONOGRAMA DE PARCELAS (CEO 28/11, spec 6b771fcf, tag permutas).
-- O contrato de permuta tem parcelas contratuais (entrada, mensais, balão e as CHAVES) com vencimento. Esta fatia
-- registra o cronograma e destaca o atraso (vencimento passado e ainda não baixada). A amortização automática por
-- NF/movimento e o "saldo das chaves vira título na GE" vêm nas fatias seguintes (4 e 8). Aqui a baixa da parcela é
-- manual/rastreável; o link com os movimentos é a fatia 4.
-- RD-26: evolui o modelo hub_permuta* (tabela nova, não recria). RD-38: auditado — nenhum cronograma existe hoje.
-- ADITIVO (tabela + funções novas), RLS por empresa, escrita só por RPC com guarda (fail-closed), REVOKE anon,
-- soft-delete (RD-98).
--
-- ## Base legal (RD-104)
-- Registro do cronograma de pagamento/entrega de contrato de permuta imobiliária (Lei 4.591/1964 — incorporação; a
-- entrega das chaves é marco contratual). O cronograma aqui é só o REGISTRO das parcelas e vencimentos do instrumento
-- contratual; não cria obrigação tributária nem lançamento fiscal. Confirmar com o contador/jurídico antes do merge.

-- ── 1) hub_permuta_parcela: as parcelas contratuais com vencimento ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hub_permuta_parcela (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  permuta_id    uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  tipo          text NOT NULL DEFAULT 'mensal'
                CHECK (tipo IN ('entrada','mensal','balao','chaves','outro')),
  numero        integer,                                                      -- nº/ordem da parcela (1,2,3…)
  descricao     text,
  vencimento    date NOT NULL,
  valor         numeric NOT NULL DEFAULT 0 CHECK (valor >= 0),                -- valor contratual da parcela (R$)
  baixada       boolean NOT NULL DEFAULT false,                              -- parcela quitada (baixa manual nesta fatia)
  data_baixa    date,
  baixa_obs     text,
  criado_por    uuid,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz,
  deleted_by    uuid,
  delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_permuta_parcela_permuta ON public.hub_permuta_parcela (permuta_id, vencimento) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_parcela_company ON public.hub_permuta_parcela (company_id) WHERE deleted_at IS NULL;

ALTER TABLE public.hub_permuta_parcela ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_permuta_parcela FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS permuta_parcela_sel ON public.hub_permuta_parcela;
CREATE POLICY permuta_parcela_sel ON public.hub_permuta_parcela FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
GRANT SELECT ON public.hub_permuta_parcela TO authenticated;
GRANT ALL ON public.hub_permuta_parcela TO service_role;

-- ── 2) fn_permuta_parcela_add: inclui uma parcela do cronograma ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_parcela_add(
  p_permuta_id uuid, p_tipo text, p_vencimento date, p_valor numeric,
  p_numero integer DEFAULT NULL, p_descricao text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_tipo text; v_id uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  IF p_vencimento IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'vencimento_obrigatorio'); END IF;
  v_tipo := lower(btrim(COALESCE(p_tipo,'mensal')));
  IF v_tipo NOT IN ('entrada','mensal','balao','chaves','outro') THEN v_tipo := 'outro'; END IF;
  INSERT INTO public.hub_permuta_parcela (permuta_id, company_id, tipo, numero, descricao, vencimento, valor, criado_por)
  VALUES (p_permuta_id, v_company, v_tipo, p_numero, NULLIF(btrim(p_descricao),''), p_vencimento, COALESCE(p_valor,0), auth.uid())
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_parcela_add(uuid, text, date, numeric, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_parcela_add(uuid, text, date, numeric, integer, text) TO authenticated, service_role;

-- ── 3) fn_permuta_parcela_baixar: marca/desmarca a parcela como quitada (baixa manual rastreável) ──────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_parcela_baixar(
  p_id uuid, p_baixada boolean, p_data_baixa date DEFAULT NULL, p_obs text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta_parcela WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta_parcela SET
    baixada = COALESCE(p_baixada, false),
    data_baixa = CASE WHEN COALESCE(p_baixada,false) THEN COALESCE(p_data_baixa, CURRENT_DATE) ELSE NULL END,
    baixa_obs = CASE WHEN COALESCE(p_baixada,false) THEN NULLIF(btrim(p_obs),'') ELSE NULL END,
    atualizado_em = now()
  WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_parcela_baixar(uuid, boolean, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_parcela_baixar(uuid, boolean, date, text) TO authenticated, service_role;

-- ── 4) fn_permuta_parcela_excluir: soft-delete rastreável (RD-98) ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_parcela_excluir(p_id uuid, p_motivo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta_parcela WHERE id = p_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);
  UPDATE public.hub_permuta_parcela
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = NULLIF(btrim(p_motivo),''), atualizado_em = now()
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_parcela_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_parcela_excluir(uuid, text) TO authenticated, service_role;

-- ── 5) fn_permuta_cronograma_listar: parcelas ordenadas + flag de atraso + totais (sempre calculados) ──────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_cronograma_listar(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_parcelas jsonb; v_tot numeric; v_baixado numeric; v_atraso_v numeric; v_atraso_n integer;
BEGIN
  SELECT company_id INTO v_company FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'permuta_nao_encontrada'); END IF;
  IF NOT (public.is_admin() OR v_company IN (SELECT public.get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso_empresa'); END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'tipo', tipo, 'numero', numero, 'descricao', descricao,
           'vencimento', vencimento, 'valor', valor, 'baixada', baixada, 'data_baixa', data_baixa,
           'baixa_obs', baixa_obs,
           'em_atraso', (NOT baixada AND vencimento < CURRENT_DATE)
         ) ORDER BY vencimento, numero NULLS LAST, criado_em), '[]'::jsonb),
         COALESCE(sum(valor),0),
         COALESCE(sum(valor) FILTER (WHERE baixada),0),
         COALESCE(sum(valor) FILTER (WHERE NOT baixada AND vencimento < CURRENT_DATE),0),
         COALESCE(count(*) FILTER (WHERE NOT baixada AND vencimento < CURRENT_DATE),0)
    INTO v_parcelas, v_tot, v_baixado, v_atraso_v, v_atraso_n
  FROM public.hub_permuta_parcela
  WHERE permuta_id = p_permuta_id AND deleted_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'parcelas', v_parcelas,
    'totais', jsonb_build_object('total', v_tot, 'baixado', v_baixado, 'a_vencer', v_tot - v_baixado,
      'em_atraso_valor', v_atraso_v, 'em_atraso_qtd', v_atraso_n));
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_cronograma_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_cronograma_listar(uuid) TO authenticated, service_role;

-- ── 6) Ajuda "?" (RD-95) dos campos do cronograma ──────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.cronograma.abrir','/dashboard/gestao-empresarial/permutas','Cronograma','Cronograma',
   'Abre o cronograma de parcelas do contrato (entrada, mensais, balão e as chaves).',
   'Mostra o que vence quando e o que está em atraso, parcela a parcela.',
   'Abrir para lançar a entrada e as 36 mensais de um contrato.',
   'Procurar a parcela no extrato de movimentos — o cronograma é uma aba própria.',
   'gestao_empresarial',200,1,'publicado'),
  ('ge.permutas.cronograma.tipo','/dashboard/gestao-empresarial/permutas','Cronograma','Tipo da parcela',
   'O tipo da parcela: entrada, mensal, balão (reforço) ou chaves (na entrega).',
   'Organiza o cronograma e destaca a parcela das chaves, que vira título na GE (fatia seguinte).',
   'Entrada para o sinal; Chaves para a parcela da entrega.',
   'Marcar tudo como "mensal" e perder a parcela das chaves.',
   'gestao_empresarial',210,1,'publicado'),
  ('ge.permutas.cronograma.numero','/dashboard/gestao-empresarial/permutas','Cronograma','Número da parcela',
   'O número/ordem da parcela (1, 2, 3…). Opcional, ajuda a ordenar as mensais.',
   'Mantém o cronograma na ordem certa quando há muitas parcelas no mesmo mês.',
   '1 para a primeira mensal, 2 para a segunda…',
   'Repetir o mesmo número em parcelas diferentes.',
   'gestao_empresarial',220,1,'publicado'),
  ('ge.permutas.cronograma.vencimento','/dashboard/gestao-empresarial/permutas','Cronograma','Vencimento',
   'A data de vencimento da parcela.',
   'É a base do alerta de atraso: parcela vencida e não baixada aparece em destaque.',
   '10/03/2027.',
   'Deixar o vencimento em branco — a parcela precisa de uma data.',
   'gestao_empresarial',230,1,'publicado'),
  ('ge.permutas.cronograma.valor','/dashboard/gestao-empresarial/permutas','Cronograma','Valor da parcela (R$)',
   'O valor contratual da parcela em reais.',
   'Soma o cronograma e permite comparar com o valor total do contrato.',
   'R$ 5.000,00 por mensal.',
   'Digitar o valor total do contrato numa única parcela por engano.',
   'gestao_empresarial',240,1,'publicado'),
  ('ge.permutas.cronograma.baixar','/dashboard/gestao-empresarial/permutas','Cronograma','Baixar parcela',
   'Marca a parcela como quitada (baixa). Desmarque para reabrir se foi baixada por engano.',
   'Tira a parcela do atraso e atualiza o total já pago do cronograma.',
   'Baixar a entrada assim que o pagamento cair.',
   'Baixar a parcela errada — confira o vencimento e o valor antes.',
   'gestao_empresarial',250,1,'publicado'),
  ('ge.permutas.cronograma.excluir','/dashboard/gestao-empresarial/permutas','Cronograma','Excluir parcela',
   'Remove uma parcela lançada errada do cronograma. O histórico fica registrado (exclusão rastreável).',
   'Corrige o cronograma sem apagar o rastro.',
   'Excluir uma mensal duplicada.',
   'Excluir a parcela certa por engano.',
   'gestao_empresarial',260,1,'publicado'),
  ('ge.permutas.cronograma.atraso','/dashboard/gestao-empresarial/permutas','Cronograma','Em atraso',
   'Mostra as parcelas vencidas e ainda não baixadas, somando o valor em atraso.',
   'Dá visibilidade do que está atrasado para cobrança/acompanhamento.',
   '2 parcelas vencidas somando R$ 10.000,00.',
   'Ignorar o destaque de atraso e perder o prazo de cobrança.',
   'gestao_empresarial',270,1,'publicado'),
  ('ge.permutas.cronograma.descricao','/dashboard/gestao-empresarial/permutas','Cronograma','Descrição da parcela',
   'Um texto curto para identificar a parcela (ex.: "1ª mensal", "balão de dezembro").',
   'Ajuda a reconhecer a parcela na lista quando há muitas no cronograma.',
   '"Entrada — sinal" ou "36ª mensal".',
   'Escrever o valor da parcela aqui em vez do campo Valor.',
   'gestao_empresarial',280,1,'publicado')
ON CONFLICT DO NOTHING;
