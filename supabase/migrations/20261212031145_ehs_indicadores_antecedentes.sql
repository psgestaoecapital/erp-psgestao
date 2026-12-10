-- PS EHS · M19 Cockpit SST · req 51b7484c (Indicadores antecedentes: quase-acidentes, inspeções, treinamentos, pausas)
-- Onda EHS (CEO 09/12). Painel READ-ONLY sobre dados que o ERP já registra hoje: quase-acidentes (ehs_incidente,
-- tipo = 'quase_acidente') e diálogos diários de segurança/DDS (ehs_dds + ehs_dds_presenca). Indicadores antecedentes
-- são as ações preventivas ANTES do acidente — quanto mais, menor a chance de o acidente acontecer.
-- NÃO há registro de EXECUÇÃO de inspeções (só modelos em ehs_inspecao_modelo), nem de treinamentos/pausas com data,
-- então esses três entram quando houver o registro — não inventamos número (RD-38). Por empresa (RLS da tabela +
-- guarda fn_compliance_assert na função). Aditiva: só CREATE OR REPLACE de função de LEITURA + texto de ajuda (RD-95).
-- NÃO toca estrutura, RLS, dado de cliente, dinheiro nem menu. REVOKE anon; GRANT só authenticated/service_role.

CREATE OR REPLACE FUNCTION public.fn_ehs_indicadores_antecedentes(
  p_company_id uuid,
  p_de date DEFAULT NULL,
  p_ate date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_de  date := coalesce(p_de,  (date_trunc('month', CURRENT_DATE) - interval '11 months')::date);
  v_ate date := coalesce(p_ate, CURRENT_DATE);
  v     jsonb;
BEGIN
  -- guarda de empresa: só quem é da empresa (ou admin PS) enxerga os números
  PERFORM public.fn_compliance_assert(p_company_id);

  WITH qa AS (  -- quase-acidentes
    SELECT date_trunc('month', i.ocorrido_em) AS mes, count(*) AS n
    FROM public.ehs_incidente i
    WHERE i.company_id = p_company_id
      AND coalesce(i.ativo, true)
      AND i.tipo = 'quase_acidente'
      AND i.ocorrido_em::date BETWEEN v_de AND v_ate
    GROUP BY 1
  ),
  dd AS (  -- diálogos diários de segurança (DDS): sessões e minutos
    SELECT date_trunc('month', d.data) AS mes,
           count(*) AS sessoes,
           coalesce(sum(d.duracao_min), 0) AS minutos
    FROM public.ehs_dds d
    WHERE d.company_id = p_company_id
      AND coalesce(d.ativo, true)
      AND d.data BETWEEN v_de AND v_ate
    GROUP BY 1
  ),
  ddp AS (  -- participantes presentes nos DDS, por mês
    SELECT date_trunc('month', d.data) AS mes,
           count(*) FILTER (WHERE p.presente) AS participantes
    FROM public.ehs_dds d
    JOIN public.ehs_dds_presenca p ON p.dds_id = d.id AND p.company_id = d.company_id
    WHERE d.company_id = p_company_id
      AND coalesce(d.ativo, true)
      AND d.data BETWEEN v_de AND v_ate
    GROUP BY 1
  ),
  meses AS (
    SELECT mes FROM qa UNION
    SELECT mes FROM dd UNION
    SELECT mes FROM ddp
  )
  SELECT jsonb_build_object(
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate),
    'totais', jsonb_build_object(
      'quase_acidentes',   (SELECT coalesce(sum(n), 0) FROM qa),
      'dds_sessoes',       (SELECT coalesce(sum(sessoes), 0) FROM dd),
      'dds_minutos',       (SELECT coalesce(sum(minutos), 0) FROM dd),
      'dds_participantes', (SELECT coalesce(sum(participantes), 0) FROM ddp)
    ),
    'por_mes', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'mes'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object(
        'mes', to_char(m.mes, 'YYYY-MM'),
        'quase_acidentes',   coalesce((SELECT n        FROM qa  WHERE qa.mes  = m.mes), 0),
        'dds_sessoes',       coalesce((SELECT sessoes  FROM dd  WHERE dd.mes  = m.mes), 0),
        'dds_participantes', coalesce((SELECT participantes FROM ddp WHERE ddp.mes = m.mes), 0)
      ) x FROM meses m
    ) q)
  ) INTO v;

  RETURN v;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_ehs_indicadores_antecedentes(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_indicadores_antecedentes(uuid, date, date) TO authenticated, service_role;

-- Ajuda (RD-95) dos indicadores/filtros do painel. Aditiva e idempotente; só texto.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'ehs', 'publicado'
FROM (VALUES
  ('ehs.ant.periodo', 'Indicadores antecedentes', 'Período',
   'Escolha a data inicial e final da análise. Em branco, o painel mostra os últimos 12 meses.',
   'Delimita quais quase-acidentes e diálogos de segurança entram na contagem.',
   'De 01/01/2026 a 31/12/2026 para ver o ano inteiro.',
   'Inverter as datas (início depois do fim) deixa o período vazio e os números zeram.',
   10, '/dashboard/ehs/cockpit'),
  ('ehs.ant.quase_acidentes', 'Indicadores antecedentes', 'Quase-acidentes',
   'Não se preenche: é quantas ocorrências do tipo quase-acidente foram registradas no período.',
   'Indicador antecedente: cada quase-acidente investigado a tempo é um acidente que deixou de acontecer.',
   '1 quase-acidente na expedição em novembro.',
   'Tratar quase-acidente como ruído e não investigar perde o aviso antes do acidente real.',
   20, '/dashboard/ehs/cockpit'),
  ('ehs.ant.dds_sessoes', 'Indicadores antecedentes', 'Diálogos de segurança (DDS)',
   'Não se preenche: é quantos diálogos diários de segurança foram realizados no período.',
   'Mede a constância da conversa de segurança com a equipe — mais DDS, mais prevenção no dia a dia.',
   '2 DDS realizados no mês.',
   'Registrar o DDS só às vezes faz o indicador parecer baixo mesmo quando a conversa acontece; registre toda sessão.',
   30, '/dashboard/ehs/cockpit'),
  ('ehs.ant.dds_participantes', 'Indicadores antecedentes', 'Participantes nos DDS',
   'Não se preenche: é a soma dos presentes marcados em todos os DDS do período.',
   'Mostra o alcance da prevenção — quantas pessoas a conversa de segurança atingiu.',
   '5 presenças somadas nos DDS do mês.',
   'Esquecer de marcar a presença deixa o alcance menor do que foi na prática.',
   40, '/dashboard/ehs/cockpit'),
  ('ehs.ant.dds_minutos', 'Indicadores antecedentes', 'Minutos de DDS',
   'Não se preenche: é a soma da duração (em minutos) dos DDS do período.',
   'Complementa a contagem de sessões mostrando o tempo total dedicado à conversa de segurança.',
   '18 minutos somados no mês.',
   'DDS sem duração preenchida não soma minutos; informe a duração ao registrar.',
   50, '/dashboard/ehs/cockpit'),
  ('ehs.ant.por_mes', 'Indicadores antecedentes', 'Evolução por mês',
   'Não se preenche: a evolução mês a mês de quase-acidentes e diálogos de segurança no período.',
   'Revela tendência — se a prevenção vem crescendo e se os quase-acidentes estão sendo captados.',
   'Novembro/2026 com 1 quase-acidente e 2 DDS.',
   'Períodos muito curtos mostram poucos meses; amplie o período para ver a tendência.',
   60, '/dashboard/ehs/cockpit')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
