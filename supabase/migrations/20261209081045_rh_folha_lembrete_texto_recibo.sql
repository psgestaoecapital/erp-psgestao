-- P0 Frioeste (Eng. Chefe 07/12 12:46, item 3): o aviso amarelo do lembrete de
-- folha dizia "suba o PDF e a planilha do Domínio", mas o campo de upload só
-- aceita Excel (.xls/.xlsx) — o PDF confunde o usuário. Troca o texto para o que
-- o campo realmente aceita: o Recibo de Pagamento e o Encargos (Excel) do Domínio.
-- CREATE OR REPLACE sem mudar assinatura nem comportamento; só a mensagem.

CREATE OR REPLACE FUNCTION public.fn_rh_folha_lembrete_pendente(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ultima       date;
  v_esperada     date := (date_trunc('month', current_date) - interval '1 month')::date;
  v_pendente     boolean;
  v_apos_dia_5   boolean := extract(day FROM current_date)::int >= 5;
  v_mes_pt       text;
  v_meses        text[] := ARRAY['janeiro','fevereiro','março','abril','maio','junho',
                                  'julho','agosto','setembro','outubro','novembro','dezembro'];
  v_mensagem     text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);

  SELECT max(competencia) INTO v_ultima
  FROM public.folha_competencia
  WHERE company_id = p_company_id;

  v_pendente := (v_ultima IS NULL OR v_ultima < v_esperada);
  v_mes_pt   := v_meses[extract(month FROM v_esperada)::int];

  IF v_pendente THEN
    v_mensagem := 'Folha de ' || v_mes_pt || ' ainda não foi enviada: suba o Recibo de Pagamento e o Encargos (Excel) do Domínio.';
  ELSE
    v_mensagem := NULL;
  END IF;

  RETURN jsonb_build_object(
    'pendente',             v_pendente,
    'apos_dia_5',           v_apos_dia_5,
    'exibir',               (v_pendente AND v_apos_dia_5),
    'competencia_esperada', v_esperada,
    'competencia_esperada_rotulo', v_mes_pt,
    'ultima_importada',     v_ultima,
    'mensagem',             v_mensagem
  );
END
$function$;

-- RD-52/guarda de funções: CREATE OR REPLACE de função SECURITY DEFINER revalida o acesso nesta migration.
-- A função só pode ser chamada por usuário logado; o anon não enxerga lembrete de folha (custo/pessoal).
REVOKE ALL ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) TO authenticated;
