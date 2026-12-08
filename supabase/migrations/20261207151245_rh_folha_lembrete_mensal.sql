-- RH · Folha do mês: lembrete "a folha do mês passado ainda não foi enviada" (passo 8 do manual Domínio).
-- Objetivo: quando a competência anterior (o mês já fechado) não foi importada, o RH recebe um aviso para
-- subir o PDF + a planilha do Domínio. Esta migration entrega SÓ a leitura (a função de estado); o disparo
-- no sino/cron fica para depois e desligado — "Cron só com autorização do CEO" (manual folha-pdf, CEO 02/12).
--
-- Só leitura, aditiva: nenhuma tabela/coluna alterada, nenhum dado de cliente escrito. A função lê apenas as
-- DATAS de competência de folha_competencia (nunca salário/verba), então não há exposição de folha e basta a
-- guarda de empresa (fn__guarda_empresa: valida auth.uid() e que a empresa é do usuário). REVOKE anon/PUBLIC.
--
-- Semântica (determinística, não depende do dia do mês para o estado):
--   competencia_esperada = o mês já FECHADO mais recente = 1º dia do mês anterior ao atual.
--   pendente             = não há competência importada >= competencia_esperada.
--   apos_dia_5           = já passou do dia 5 (a partir de quando o lembrete deve aparecer de fato; o front/cron
--                          só mostra/dispara quando pendente E apos_dia_5 — antes disso o RH ainda está no prazo).
-- Assim o estado (pendente) é estável no mês inteiro e o "dia 5" é só o gatilho de cobrança.

CREATE OR REPLACE FUNCTION public.fn_rh_folha_lembrete_pendente(p_company_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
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
    v_mensagem := 'Folha de ' || v_mes_pt || ' ainda não foi enviada: suba o PDF e a planilha do Domínio.';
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

REVOKE ALL ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_rh_folha_lembrete_pendente(uuid) IS
  'RH folha-pdf (passo 8): estado do lembrete mensal — a competência do mês fechado anterior foi importada? Só leitura (datas de competência), guarda de empresa, sem exposição de salário.';
