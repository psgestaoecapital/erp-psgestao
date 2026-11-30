-- Indústria › Logística · custo por km honesto + km retroativo (prova RD-38 de 28/11, FRIOESTE).
-- Prova: a 1ª cópia diária (28/11) trouxe 4 dias de km (24 a 27/11, 8.193,8 km; km oficial × soma das viagens bate
-- em ±1%), mas o painel dividia o custo de NOVEMBRO INTEIRO (R$ 159.096,28 em 192 títulos) por esses 4 dias:
-- R$ 19,42/km, uns 6× o real. E a cópia completa só volta 7 dias, então outubro e o começo de novembro nunca teriam km.
-- Esta migration:
--   (1) frota_km_retroativo: checkpoint por empresa × dia do km retroativo (só o km oficial, /api/device/mileage,
--       uma chamada por dia para todos os rastreadores — barato); a rota completa continua só nos últimos 7 dias.
--   (2) fn_frota_rastreio_km_faltando(): dias desde o 1º dia do mês anterior até 8 dias atrás sem checkpoint.
--   (3) fn_frota_rastreio_painel: custo por km SÓ com o km do mês completo (mês fechado = todos os dias; mês corrente
--       = até ontem); devolve dias_km / dias_mes / km_completo. O rateio por veículo segue a mesma regra.
-- ADITIVA: tabela e função novas; reescreve só o painel desta mesma frente. Não toca coleta ATAK, cofre nem erp_sync_log.

CREATE TABLE IF NOT EXISTS public.frota_km_retroativo (
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  dia         date NOT NULL,
  status      text NOT NULL CHECK (status IN ('ok', 'sem_dado', 'erro')),
  veiculos    integer NOT NULL DEFAULT 0,
  tentativas  integer NOT NULL DEFAULT 1,
  erro        text,
  em          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, dia)
);
COMMENT ON TABLE public.frota_km_retroativo IS
  'Checkpoint do km retroativo (só km oficial do rastreador, sem rota) por empresa e dia — para o custo por km do mês fechar.';
ALTER TABLE public.frota_km_retroativo ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS frota_km_retroativo_sel ON public.frota_km_retroativo;
CREATE POLICY frota_km_retroativo_sel ON public.frota_km_retroativo FOR SELECT TO authenticated
  USING (public.is_admin() OR company_id IN (SELECT public.get_user_company_ids()));
REVOKE ALL ON public.frota_km_retroativo FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.frota_km_retroativo FROM authenticated;
GRANT SELECT ON public.frota_km_retroativo TO authenticated;
GRANT ALL ON public.frota_km_retroativo TO service_role;

-- Dias que faltam: do 1º dia do mês anterior até 8 dias atrás (os últimos 7 vêm com a cópia completa).
CREATE OR REPLACE FUNCTION public.fn_frota_rastreio_km_faltando(p_limite integer DEFAULT 120)
RETURNS TABLE (company_id uuid, dia date, imeis text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  WITH emp AS (
    SELECT e.company_id FROM public.erp_credencial e
     WHERE e.provider = 'brasilsat' AND e.escopo = 'empresa' AND e.ativo AND e.chave IN ('account','senha') AND e.company_id IS NOT NULL
     GROUP BY e.company_id HAVING count(DISTINCT e.chave) = 2
  ), hoje AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d)
  SELECT f.company_id, g.dia::date,
         (SELECT array_agg(d.imei ORDER BY d.imei) FROM public.frota_rastreio_dispositivo d WHERE d.company_id = f.company_id)
    FROM emp
    JOIN public.frota_rastreio_config f ON f.company_id = emp.company_id AND f.ativo AND f.copia_diaria_habilitada
    CROSS JOIN hoje
    CROSS JOIN LATERAL generate_series((date_trunc('month', hoje.d) - interval '1 month')::date, hoje.d - 8, interval '1 day') g(dia)
    LEFT JOIN public.frota_km_retroativo r ON r.company_id = f.company_id AND r.dia = g.dia::date
   WHERE EXISTS (SELECT 1 FROM public.frota_rastreio_dispositivo d WHERE d.company_id = f.company_id)
     AND (r.dia IS NULL OR (r.status = 'erro' AND r.tentativas < 3 AND r.em < now() - interval '50 minutes'))
   ORDER BY g.dia DESC, f.company_id
   LIMIT p_limite;
$$;
REVOKE ALL ON FUNCTION public.fn_frota_rastreio_km_faltando(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_frota_rastreio_km_faltando(integer) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_frota_rastreio_painel(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_cfg public.frota_rastreio_config;
  v_cred boolean;
  v_hoje date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_mes date := date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')::date)::date;
  v_mes_ant date := (date_trunc('month', (now() AT TIME ZONE 'America/Sao_Paulo')::date) - interval '1 month')::date;
  v_veic jsonb; v_kpi jsonb; v_custo jsonb; v_div jsonb; v_alarme jsonb; v_ontem jsonb;
BEGIN
  IF auth.uid() IS NULL AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Entre com o seu usuário' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.is_admin() OR auth.role() = 'service_role' OR p_company_id IN (SELECT public.get_user_company_ids())) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  v_cred := public.fn_frota_rastreio_tem_credencial(p_company_id);
  SELECT * INTO v_cfg FROM public.frota_rastreio_config WHERE company_id = p_company_id;

  -- custo do ERP de origem por mês (mês corrente parcial e mês anterior) × km oficial do mesmo mês
  WITH meses AS (SELECT unnest(ARRAY[v_mes, v_mes_ant]) AS mes),
  cm AS (SELECT m.mes, c.categoria, c.valor, c.titulos FROM meses m CROSS JOIN LATERAL public.fn_frota_custo_mes(p_company_id, m.mes) c),
  km AS (SELECT date_trunc('month', k.dia)::date AS mes, sum(k.km) AS km, count(DISTINCT k.dia) AS dias_km
           FROM public.frota_km_dia k
          WHERE k.company_id = p_company_id AND k.dia >= v_mes_ant AND k.dia < v_hoje GROUP BY 1),
  -- dias que o mês precisa ter de km para o custo por km valer: mês fechado = todos; mês corrente = até ontem
  dm AS (SELECT m.mes, CASE WHEN m.mes = v_mes THEN v_hoje - v_mes
                            ELSE ((m.mes + interval '1 month')::date - m.mes) END AS dias_mes FROM meses m)
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'mes', m.mes, 'km', round(coalesce(km.km, 0), 1),
           'combustivel', coalesce((SELECT valor FROM cm WHERE cm.mes = m.mes AND categoria = 'combustivel'), 0),
           'manutencao',  coalesce((SELECT valor FROM cm WHERE cm.mes = m.mes AND categoria = 'manutencao'), 0),
           'pneus',       coalesce((SELECT valor FROM cm WHERE cm.mes = m.mes AND categoria = 'pneus'), 0),
           'total',       coalesce((SELECT sum(valor) FROM cm WHERE cm.mes = m.mes), 0),
           'titulos',     coalesce((SELECT sum(titulos) FROM cm WHERE cm.mes = m.mes), 0),
           -- RD-38 (prova 28/11): custo do mês inteiro ÷ km de poucos dias dava R$ 19,42/km. Só divide com o km completo.
           'custo_km',    CASE WHEN coalesce(km.km, 0) > 0 AND coalesce(km.dias_km, 0) >= dm.dias_mes
                               THEN round(coalesce((SELECT sum(valor) FROM cm WHERE cm.mes = m.mes), 0) / km.km, 2) END,
           'dias_km',     coalesce(km.dias_km, 0),
           'dias_mes',    dm.dias_mes,
           'km_completo', coalesce(km.dias_km, 0) >= dm.dias_mes,
           'parcial',     m.mes = v_mes
         ) ORDER BY m.mes DESC), '[]'::jsonb)
    INTO v_custo
    FROM meses m JOIN dm ON dm.mes = m.mes LEFT JOIN km ON km.mes = m.mes;

  WITH ult AS (
    SELECT DISTINCT ON (p.imei) p.*
      FROM public.frota_rastreio_posicao p
     WHERE p.company_id = p_company_id AND p.gps_em > now() - interval '30 days'
     ORDER BY p.imei, p.gps_em DESC
  ), km30 AS (
    SELECT k.imei, sum(k.km) AS km_30d, sum(k.km) FILTER (WHERE k.dia >= v_mes) AS km_mes,
           sum(k.km) FILTER (WHERE k.dia >= v_mes_ant AND k.dia < v_mes) AS km_mes_ant
      FROM public.frota_km_dia k WHERE k.company_id = p_company_id AND k.dia >= least(v_hoje - 30, v_mes_ant) GROUP BY 1
  ), kmfrota AS (                -- o rateio só vale com o km do mês anterior completo (todos os dias copiados)
    SELECT CASE WHEN (SELECT count(DISTINCT k.dia) FROM public.frota_km_dia k
                       WHERE k.company_id = p_company_id AND k.dia >= v_mes_ant AND k.dia < v_mes) >= (v_mes - v_mes_ant)
                THEN coalesce(sum(km_mes_ant), 0) ELSE 0 END AS km_ant FROM km30),
  custo_ant AS (SELECT coalesce(sum(valor), 0) AS v FROM public.fn_frota_custo_mes(p_company_id, v_mes_ant)),
  casa AS (SELECT * FROM public.fn_frota_rastreio_casamento(p_company_id)),
  cad AS (SELECT v.id, v.placa, v.modelo, v.marca, v.ano, v.tipo FROM public.erp_hub_frota_veiculo v WHERE v.company_id = p_company_id),
  custo_lanc AS (
    SELECT c.veiculo_id, sum(c.valor) AS v FROM public.erp_hub_frota_custo c
     WHERE c.company_id = p_company_id AND c.excluido_em IS NULL AND c.data_custo > v_hoje - 30 GROUP BY 1
  ), linhas AS (
    SELECT d.imei, coalesce(cs.placa_cadastro, cs.placa_rastreador, nullif(d.placa, ''), d.nome, d.imei) AS rotulo,
           d.placa, d.nome, cs.metodo, cs.placa_rastreador,
           u.gps_em, u.latitude, u.longitude, u.velocidade_kmh, u.curso, u.ignicao, u.km_hoje, u.odometro, u.motorista,
           CASE WHEN u.gps_em IS NULL OR u.gps_em < now() - interval '1 hour' THEN 'sem_sinal'
                WHEN coalesce(u.velocidade_kmh, 0) > 3 THEN 'em_movimento'
                WHEN u.ignicao THEN 'ligado_parado'
                ELSE 'parado' END AS situacao,
           k.km_30d, k.km_mes_ant, cs.veiculo_id, c.modelo, c.marca, c.ano, c.tipo,
           -- rateio do custo do mês anterior (títulos do ERP) pelo km do veículo no mês + o que foi lançado no veículo
           CASE WHEN kf.km_ant > 0 AND coalesce(k.km_mes_ant, 0) > 0 THEN round(ca.v * k.km_mes_ant / kf.km_ant, 2) END AS custo_rateado_mes_ant,
           cl.v AS custo_lancado_30d
      FROM public.frota_rastreio_dispositivo d
      LEFT JOIN casa cs ON cs.imei = d.imei
      LEFT JOIN ult u ON u.imei = d.imei
      LEFT JOIN km30 k ON k.imei = d.imei
      LEFT JOIN cad c ON c.id = cs.veiculo_id
      LEFT JOIN custo_lanc cl ON cl.veiculo_id = cs.veiculo_id
      CROSS JOIN kmfrota kf CROSS JOIN custo_ant ca
     WHERE d.company_id = p_company_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'imei', imei, 'rotulo', rotulo, 'placa', placa, 'nome', nome, 'metodo', metodo, 'placa_rastreador', placa_rastreador,
           'gps_em', gps_em, 'latitude', latitude, 'longitude', longitude, 'velocidade_kmh', velocidade_kmh,
           'curso', curso, 'ignicao', ignicao, 'km_hoje', km_hoje, 'odometro', odometro, 'motorista', motorista,
           'situacao', situacao, 'km_30d', km_30d, 'km_mes_ant', km_mes_ant,
           'cadastrado', veiculo_id IS NOT NULL, 'veiculo_id', veiculo_id, 'modelo', modelo, 'marca', marca, 'ano', ano, 'tipo', tipo,
           'custo_rateado_mes_ant', custo_rateado_mes_ant, 'custo_lancado_30d', custo_lancado_30d,
           'custo_30d', coalesce(custo_lancado_30d, 0) + coalesce(custo_rateado_mes_ant, 0),
           'custo_km_30d', CASE WHEN coalesce(km_mes_ant, 0) > 0 AND custo_rateado_mes_ant IS NOT NULL THEN round(custo_rateado_mes_ant / km_mes_ant, 2) END
         ) ORDER BY CASE situacao WHEN 'em_movimento' THEN 1 WHEN 'ligado_parado' THEN 2 WHEN 'parado' THEN 3 ELSE 4 END, rotulo), '[]'::jsonb),
         jsonb_build_object(
           'total', count(*),
           'em_movimento', count(*) FILTER (WHERE situacao = 'em_movimento'),
           'ligado_parado', count(*) FILTER (WHERE situacao = 'ligado_parado'),
           'parado', count(*) FILTER (WHERE situacao = 'parado'),
           'sem_sinal', count(*) FILTER (WHERE situacao = 'sem_sinal'),
           'km_hoje', round(coalesce(sum(km_hoje) FILTER (WHERE gps_em >= (v_hoje::timestamp AT TIME ZONE 'America/Sao_Paulo')), 0), 1),
           'km_30d', round(coalesce(sum(km_30d), 0), 1),
           'cadastrados', count(*) FILTER (WHERE veiculo_id IS NOT NULL),
           'custo_30d', round(coalesce(sum(coalesce(custo_lancado_30d, 0) + coalesce(custo_rateado_mes_ant, 0)), 0), 2))
    INTO v_veic, v_kpi
    FROM linhas;

  -- divergências: rastreador sem par (com sugestão) e veículo ativo sem rastreador
  WITH casa AS (SELECT * FROM public.fn_frota_rastreio_casamento(p_company_id)),
  cad AS (SELECT v.id, v.placa, v.tipo FROM public.erp_hub_frota_veiculo v
           WHERE v.company_id = p_company_id AND v.excluido_em IS NULL AND coalesce(v.ativo, true))
  SELECT jsonb_build_object(
    'rastreador_sem_par', coalesce((SELECT jsonb_agg(jsonb_build_object('imei', imei, 'nome', nome, 'placa_rastreador', placa_rastreador,
                              'sugestao_veiculo_id', sugestao_veiculo_id, 'sugestao_placa', sugestao_placa) ORDER BY nome)
                            FROM casa WHERE metodo = 'sem_par'), '[]'::jsonb),
    'veiculo_sem_rastreador', coalesce((SELECT jsonb_agg(jsonb_build_object('veiculo_id', c.id, 'placa', c.placa, 'tipo', c.tipo) ORDER BY c.placa)
                            FROM cad c WHERE NOT EXISTS (SELECT 1 FROM casa WHERE casa.veiculo_id = c.id)), '[]'::jsonb),
    'casados', (SELECT count(*) FROM casa WHERE veiculo_id IS NOT NULL),
    'fora_da_frota', (SELECT count(*) FROM casa WHERE metodo = 'fora_da_frota'))
    INTO v_div;

  SELECT jsonb_build_object(
    'ultimas_24h', (SELECT count(*) FROM public.frota_alarme a WHERE a.company_id = p_company_id AND a.sistema_em > now() - interval '24 hours'),
    'por_tipo', coalesce((SELECT jsonb_agg(jsonb_build_object('tipo', tipo_nome, 'n', n) ORDER BY n DESC)
                  FROM (SELECT tipo_nome, count(*) n FROM public.frota_alarme a
                         WHERE a.company_id = p_company_id AND a.sistema_em > now() - interval '7 days' GROUP BY 1) x), '[]'::jsonb),
    'recentes', coalesce((SELECT jsonb_agg(r) FROM (
                  SELECT jsonb_build_object('imei', a.imei, 'tipo', a.tipo_nome, 'em', a.sistema_em, 'cerca', a.cerca_nome,
                                            'velocidade_kmh', a.velocidade_kmh) AS r
                    FROM public.frota_alarme a WHERE a.company_id = p_company_id ORDER BY a.sistema_em DESC LIMIT 15) y), '[]'::jsonb))
    INTO v_alarme;

  SELECT jsonb_build_object(
    'dia', v_hoje - 1,
    'km', (SELECT round(coalesce(sum(km), 0), 1) FROM public.frota_km_dia WHERE company_id = p_company_id AND dia = v_hoje - 1),
    'viagens', (SELECT count(*) FROM public.frota_viagem WHERE company_id = p_company_id AND dia = v_hoje - 1),
    'paradas', (SELECT count(*) FROM public.frota_parada WHERE company_id = p_company_id AND dia = v_hoje - 1),
    'horas_rodando', (SELECT round(coalesce(sum(duracao_min), 0) / 60.0, 1) FROM public.frota_viagem WHERE company_id = p_company_id AND dia = v_hoje - 1),
    'copiados', (SELECT count(*) FROM public.frota_copia_dia WHERE company_id = p_company_id AND dia = v_hoje - 1 AND status IN ('ok','sem_dado')),
    'cercas', (SELECT count(*) FROM public.frota_cerca WHERE company_id = p_company_id))
    INTO v_ontem;

  RETURN jsonb_build_object(
    'tem_credencial', v_cred,
    'config', jsonb_build_object(
      'cadencia_min', coalesce(v_cfg.cadencia_min, 10),
      'playback_habilitado', coalesce(v_cfg.playback_habilitado, false),
      'copia_diaria_habilitada', coalesce(v_cfg.copia_diaria_habilitada, true),
      'ultima_sync_em', v_cfg.ultima_sync_em,
      'ultima_sync_ok_em', v_cfg.ultima_sync_ok_em,
      'ultima_copia_em', v_cfg.ultima_copia_em,
      'ultimo_status', v_cfg.ultimo_status,
      'ultimo_erro', v_cfg.ultimo_erro),
    'frota_cadastrada', (SELECT count(*) FROM public.erp_hub_frota_veiculo v
                          WHERE v.company_id = p_company_id AND v.excluido_em IS NULL AND coalesce(v.ativo, true)),
    'kpis', v_kpi,
    'custo_mes', v_custo,
    'divergencias', v_div,
    'alarmes', v_alarme,
    'ontem', v_ontem,
    'veiculos', v_veic);
END $$;
REVOKE ALL ON FUNCTION public.fn_frota_rastreio_painel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_rastreio_painel(uuid) TO authenticated, service_role;

-- Ajuda (RD-95): o "?" do custo por km explica quando o número aparece.
UPDATE public.erp_ajuda_campo
   SET para_que_serve = para_que_serve || ' O custo por km só aparece quando o km do mês está completo: no mês fechado, todos os dias; no mês corrente, até ontem. Os dias antigos são buscados aos poucos na cópia da madrugada.'
 WHERE chave = 'log.bi.custo_mes' AND position('só aparece quando o km do mês está completo' IN para_que_serve) = 0;
