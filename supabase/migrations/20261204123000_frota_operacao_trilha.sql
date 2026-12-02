-- Logística Frioeste · PR-L1 (operação ao vivo). Única RPC de banco desta PR: a TRILHA do dia de um veículo para o
-- mapa Leaflet (rastro + paradas numeradas + cercas da empresa). Leitura, por empresa, fuso America/Sao_Paulo.
-- Tudo o mais do L1 (posições atuais, KPIs) já vem da fn_frota_rastreio_painel; o motor de custo e a carga do dia
-- (viagem automática do ATAK) são o PR-C1. RD-42 custo zero (OSM/Leaflet no cliente). RD-38: prova por SELECT.

CREATE OR REPLACE FUNCTION public.fn_frota_operacao_trilha(p_company_id uuid, p_imei text, p_dia date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_dia date := COALESCE(p_dia, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
  v_pontos jsonb; v_paradas jsonb; v_cercas jsonb;
BEGIN
  IF auth.uid() IS NULL AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Entre com o seu usuário' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.is_admin() OR auth.role() = 'service_role' OR p_company_id IN (SELECT public.get_user_company_ids())) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  -- rastro do dia (fuso SP), em ordem de tempo
  SELECT COALESCE(jsonb_agg(jsonb_build_object('lat', latitude, 'lng', longitude, 'em', gps_em, 'v', velocidade_kmh) ORDER BY gps_em), '[]'::jsonb)
    INTO v_pontos
    FROM public.frota_rastreio_ponto
   WHERE company_id = p_company_id AND imei = p_imei
     AND latitude IS NOT NULL AND longitude IS NOT NULL
     AND (gps_em AT TIME ZONE 'America/Sao_Paulo')::date = v_dia;

  -- paradas numeradas (da cópia D-1)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('ordem', ord, 'lat', latitude, 'lng', longitude, 'inicio', inicio, 'fim', fim, 'min', duracao_min, 'cerca', cerca) ORDER BY ord), '[]'::jsonb)
    INTO v_paradas
    FROM (
      SELECT latitude, longitude, inicio, fim, duracao_min, cerca, row_number() OVER (ORDER BY inicio) AS ord
        FROM public.frota_parada
       WHERE company_id = p_company_id AND imei = p_imei AND dia = v_dia AND latitude IS NOT NULL
    ) p;

  -- cercas desenhadas da empresa (frigorífico, clientes…)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('nome', nome, 'tipo', tipo, 'lat', centro_lat, 'lng', centro_lng, 'raio', raio_m)), '[]'::jsonb)
    INTO v_cercas
    FROM public.frota_cerca
   WHERE company_id = p_company_id AND centro_lat IS NOT NULL AND centro_lng IS NOT NULL;

  RETURN jsonb_build_object('ok', true, 'dia', v_dia, 'imei', p_imei,
    'pontos', v_pontos, 'paradas', v_paradas, 'cercas', v_cercas);
END $function$;
REVOKE ALL ON FUNCTION public.fn_frota_operacao_trilha(uuid,text,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_operacao_trilha(uuid,text,date) TO authenticated, service_role;

-- Ajuda "?" (RD-95) dos campos/ações novos da aba Operação.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('log.op.periodo', '/dashboard/inteligencia/logistica', 'Operação', 'Período',
   'Escolha o intervalo (Hoje, 7 dias, 30 dias, este mês, mês anterior, ano) ou um De–até.',
   'Define o dia do rastro no mapa e a janela comparada com o período anterior. O mapa ao vivo mostra sempre a posição mais recente.',
   'Hoje', 'Um De–até invertido (fim antes do início) não traz dados.', 'industria', 10),
  ('log.op.aba', '/dashboard/inteligencia/logistica', 'Operação', 'Operação / BI Logística',
   'Alterne entre a operação ao vivo (mapa, alertas, hoje) e o BI de logística (indicadores).',
   'Mantém a operação e o BI na mesma tela. O BI chega no próximo passo (motor de custo).',
   'Operação', 'O BI ainda está em construção.', 'industria', 11),
  ('log.op.seguir', '/dashboard/inteligencia/logistica', 'Operação', 'Seguir veículo / rastro do dia',
   'Toque num veículo para ver o rastro do dia no mapa, com as paradas numeradas e as cercas.',
   'Mostra por onde o caminhão passou e onde parou, para entender a rota e as demoras.',
   'Caminhão QIT0630', 'Sem rastro no dia: o caminhão pode não ter rodado ou não ter sinal.', 'industria', 12),
  ('log.op.alertas', '/dashboard/inteligencia/logistica', 'Operação', 'Alertas do dia',
   'Leia os alertas em ordem de prioridade (ligado parado, sem sinal, excesso de velocidade…).',
   'Mostra o que precisa de atenção agora na operação.',
   'Ligado parado há 25 min', 'Alerta não é falha do sistema: é um aviso para conferir o veículo.', 'industria', 13),
  ('log.op.hoje', '/dashboard/inteligencia/logistica', 'Operação', 'Hoje',
   'Veja o resumo do dia: veículos em movimento, parados e sem sinal.',
   'Dá o retrato rápido da operação de hoje. Cargas, saída/retorno e entregas feitas × previstas chegam no motor de custo.',
   '7 em movimento', 'O número muda ao longo do dia conforme os caminhões saem e voltam.', 'industria', 14),
  ('log.op.apresentar', '/dashboard/inteligencia/logistica', 'Operação', 'Apresentar / Ocultar nomes',
   'Ligue o modo Apresentar para a TV da reunião; "Ocultar nomes" esconde o motorista.',
   'Deixa a tela limpa para mostrar no telão sem expor nomes (LGPD).',
   'Apresentar', 'Lembre de ligar "Ocultar nomes" antes de projetar.', 'industria', 15)
ON CONFLICT (chave) DO UPDATE SET rota = EXCLUDED.rota, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, atualizado_em = now();
