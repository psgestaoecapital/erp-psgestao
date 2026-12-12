-- P&M · tela 122 (Portal do cliente) · req 06d27d3a — FATIA FINAL: metas e orçamento do cliente por mês.
-- O painel do cliente já mostra o contratado × entregue e o alerta de anomalia (desvio do ritmo do mês, #7997).
-- O que faltava para FECHAR o requisito: a agência poder DEFINIR, por cliente e por mês, uma META de entregas e um
-- ORÇAMENTO acordado, e acompanhar META × REALIZADO reaproveitando o mesmo alerta de ritmo já existente.
--
-- Disciplina (RD-52, segurança inegociável): ADITIVO e idempotente; tabela nova; RLS por empresa
-- (is_admin() OR company_id IN get_user_company_ids()); REVOKE anon/PUBLIC; funções SECURITY DEFINER com guarda de
-- empresa e de cada id recebido; NUNCA toca dado de cliente existente (agency_clientes/agency_jobs intocadas).
-- RD-100: nenhum nome de terceiro.

-- ── 1) Meta e orçamento do cliente, por empresa + cliente + mês ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agency_cliente_meta_mes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  cliente_id    uuid NOT NULL REFERENCES public.agency_clientes(id) ON DELETE CASCADE,
  mes           date NOT NULL CHECK (mes = date_trunc('month', mes)::date),
  meta_entregas integer CHECK (meta_entregas IS NULL OR meta_entregas >= 0),
  orcamento     numeric(14,2) CHECK (orcamento IS NULL OR orcamento >= 0),
  observacao    text,
  criado_por    uuid DEFAULT auth.uid(),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.agency_cliente_meta_mes IS
  'P&M tela 122: meta de entregas e orçamento acordado de um cliente da agência em um mês (um registro por cliente+mês).';
COMMENT ON COLUMN public.agency_cliente_meta_mes.mes IS 'Mês de referência (sempre o 1º dia, para casar com date_trunc(month)).';
COMMENT ON COLUMN public.agency_cliente_meta_mes.meta_entregas IS 'Meta de peças/entregas do cliente no mês (alvo definido pela agência).';
COMMENT ON COLUMN public.agency_cliente_meta_mes.orcamento IS 'Orçamento (R$) acordado com o cliente para o mês — alvo comercial, não é custo interno.';
CREATE UNIQUE INDEX IF NOT EXISTS agency_cliente_meta_mes_uk
  ON public.agency_cliente_meta_mes (company_id, cliente_id, mes);
CREATE INDEX IF NOT EXISTS agency_cliente_meta_mes_empresa_idx
  ON public.agency_cliente_meta_mes (company_id, mes);

-- ── 2) RLS por empresa + grants (nada para anônimo) ─────────────────────────────────────────────────────────────
ALTER TABLE public.agency_cliente_meta_mes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agency_cliente_meta_mes FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS agency_cliente_meta_mes_empresa ON public.agency_cliente_meta_mes;
CREATE POLICY agency_cliente_meta_mes_empresa ON public.agency_cliente_meta_mes FOR ALL TO authenticated
  USING (is_admin() OR company_id IN (SELECT get_user_company_ids()))
  WITH CHECK (is_admin() OR company_id IN (SELECT get_user_company_ids()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.agency_cliente_meta_mes TO authenticated;
GRANT ALL ON public.agency_cliente_meta_mes TO service_role;

-- ── 3) Funções (SECURITY DEFINER, guarda de empresa e de cada id) ───────────────────────────────────────────────

-- Lista as metas/orçamentos definidos pela empresa no mês. Leitura pura; só a própria empresa.
CREATE OR REPLACE FUNCTION public.fn_pm_cliente_meta_listar(p_company_id uuid, p_mes date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_mes date := date_trunc('month', COALESCE(p_mes, now()))::date; v_itens jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'company_id é obrigatório');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'cliente_id', m.cliente_id, 'mes', to_char(m.mes, 'YYYY-MM-DD'),
           'meta_entregas', m.meta_entregas, 'orcamento', m.orcamento, 'observacao', m.observacao
         ) ORDER BY m.atualizado_em DESC), '[]'::jsonb) INTO v_itens
  FROM public.agency_cliente_meta_mes m
  WHERE m.company_id = p_company_id AND m.mes = v_mes;
  RETURN jsonb_build_object('ok', true, 'mes', to_char(v_mes, 'YYYY-MM-DD'), 'itens', v_itens);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_pm_cliente_meta_listar(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_cliente_meta_listar(uuid, date) TO authenticated, service_role;

-- Cria/atualiza a meta e o orçamento de um cliente num mês. Sem meta e sem orçamento e sem observação → remove a linha.
-- Valida a empresa, que o cliente pertence a ela e os valores não-negativos.
CREATE OR REPLACE FUNCTION public.fn_pm_cliente_meta_salvar(
  p_company_id uuid, p_cliente_id uuid, p_mes date,
  p_meta_entregas integer DEFAULT NULL, p_orcamento numeric DEFAULT NULL, p_observacao text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_mes date := date_trunc('month', COALESCE(p_mes, now()))::date;
  v_obs text := NULLIF(btrim(p_observacao), '');
BEGIN
  IF p_company_id IS NULL OR p_cliente_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'empresa e cliente são obrigatórios');
  END IF;
  IF NOT is_admin() AND p_company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.agency_clientes c WHERE c.id = p_cliente_id AND c.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente não pertence a esta empresa');
  END IF;
  IF p_meta_entregas IS NOT NULL AND p_meta_entregas < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'a meta de entregas não pode ser negativa');
  END IF;
  IF p_orcamento IS NOT NULL AND p_orcamento < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'o orçamento não pode ser negativo');
  END IF;

  -- nada definido → limpa a linha do mês (RD-98: excluir visível)
  IF p_meta_entregas IS NULL AND p_orcamento IS NULL AND v_obs IS NULL THEN
    DELETE FROM public.agency_cliente_meta_mes
     WHERE company_id = p_company_id AND cliente_id = p_cliente_id AND mes = v_mes;
    RETURN jsonb_build_object('ok', true, 'limpo', true);
  END IF;

  INSERT INTO public.agency_cliente_meta_mes
    (company_id, cliente_id, mes, meta_entregas, orcamento, observacao, criado_por, atualizado_em)
  VALUES (p_company_id, p_cliente_id, v_mes, p_meta_entregas, p_orcamento, v_obs, auth.uid(), now())
  ON CONFLICT (company_id, cliente_id, mes) DO UPDATE
    SET meta_entregas = EXCLUDED.meta_entregas, orcamento = EXCLUDED.orcamento,
        observacao = EXCLUDED.observacao, atualizado_em = now();
  RETURN jsonb_build_object('ok', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_pm_cliente_meta_salvar(uuid, uuid, date, integer, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_cliente_meta_salvar(uuid, uuid, date, integer, numeric, text) TO authenticated, service_role;

-- ── 4) Ajuda "?" dos campos e indicadores novos (RD-95) ─────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.portal.meta_cliente',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Cliente da meta',
  'Escolha o cliente para o qual você vai definir a meta de entregas e o orçamento deste mês. A meta vale para o mês que está selecionado no Relatório mensal, acima.',
  'Amarra a meta e o orçamento ao cliente certo, para o acompanhamento meta × realizado mostrar cada cliente na sua linha.',
  'Padaria do Bairro.',
  'Definir a meta no mês errado: confira o mês selecionado no Relatório mensal antes de salvar.',
  'pm', 60, 1, 'publicado'),
 ('pm.portal.meta_entregas',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Meta de entregas (mês)',
  'Quantas peças/entregas você combinou de entregar para este cliente neste mês. Deixe em branco se não há meta de quantidade.',
  'É o alvo comparado com o realizado (peças já entregues no mês). O sistema marca se o cliente está atrás do ritmo, atingiu ou está no caminho.',
  '12 peças no mês.',
  'Confundir com o contratado do fee: a meta é o alvo que você define; o contratado vem do escopo do fee recorrente.',
  'pm', 61, 1, 'publicado'),
 ('pm.portal.meta_orcamento',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Orçamento do mês (R$)',
  'O orçamento (em reais) acordado com o cliente para o mês. É um alvo comercial que você registra; deixe em branco se não se aplica.',
  'Deixa o orçamento do cliente visível no painel, ao lado da meta de entregas, para a reunião e o acompanhamento do mês.',
  'R$ 8.000,00.',
  'Lançar aqui um custo interno: este campo é o orçamento combinado com o cliente, não o custo da agência.',
  'pm', 62, 1, 'publicado'),
 ('pm.portal.meta_observacao',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Observação da meta',
  'Uma nota curta e opcional sobre a meta/orçamento do mês (ex.: campanha específica, mês atípico).',
  'Guarda o contexto do combinado para quem abrir o painel depois entender a meta.',
  'Mês com campanha de fim de ano; meta maior que o habitual.',
  'Escrever dado pessoal sensível aqui: use só o contexto do combinado comercial.',
  'pm', 63, 1, 'publicado'),
 ('pm.portal.meta_salvar',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Salvar meta e orçamento',
  'Ação (não se preenche): grava a meta de entregas e o orçamento do cliente para o mês selecionado. Salvar tudo em branco remove a meta do mês.',
  'Registra o alvo do cliente para o acompanhamento meta × realizado aparecer no painel.',
  'Clicar após escolher o cliente e informar a meta.',
  'Esquecer de salvar: o acompanhamento só mostra a meta depois de gravada.',
  'pm', 64, 1, 'publicado'),
 ('pm.portal.meta_realizado',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Realizado (entregue)',
  'Indicador de leitura (não se preenche aqui): quantas peças do cliente já foram publicadas/concluídas no mês — o mesmo "entregue" do Relatório mensal.',
  'É o lado "realizado" do acompanhamento: comparado com a meta, mostra o quanto do alvo já foi cumprido.',
  'Meta 12 · Realizado 3.',
  'Esperar aqui um número de contrato: o realizado conta as entregas feitas, não o escopo contratado.',
  'pm', 65, 1, 'publicado'),
 ('pm.portal.meta_cumprimento',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Cumprimento da meta',
  'Indicador de leitura (não se preenche aqui): realizado ÷ meta, em %. Só aparece quando há meta de entregas definida.',
  'Mede, em uma porcentagem, o quanto da meta do mês já foi entregue.',
  'Realizado 3 de meta 12 = 25%.',
  'Ler o % sem meta definida: sem meta não há cumprimento — defina a meta de entregas primeiro.',
  'pm', 66, 1, 'publicado'),
 ('pm.portal.meta_alerta',
  '/dashboard/pm/portal-cliente', 'Metas e orçamento do cliente', 'Situação da meta',
  'Indicador de leitura (não se preenche aqui): o mesmo alerta de ritmo do relatório. "Meta atingida" quando o realizado alcança a meta; "Atrás do ritmo" quando está bem abaixo do esperado por hoje; "No ritmo" nos demais casos do mês corrente.',
  'Pega cedo o cliente que está abaixo do alvo do mês, com o mesmo critério do alerta de anomalia já usado no relatório.',
  'Meta 12, realizado 1 no dia 7 → Atrás do ritmo.',
  'Achar que "No ritmo" garante a meta: indica só que, por hoje, a entrega acompanha o esperado do mês.',
  'pm', 67, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  versao          = EXCLUDED.versao,
  status          = EXCLUDED.status,
  atualizado_em   = now();
