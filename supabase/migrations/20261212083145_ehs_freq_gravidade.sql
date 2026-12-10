-- PS EHS · M19 Cockpit SST · req 321af978? NÃO — req e0c30220 (Frequência e gravidade: Por setor, planta e período)
-- Onda EHS (CEO 09/12). Painel de indicadores READ-ONLY sobre ehs_incidente, por company_id (RLS da tabela + guarda
-- fn_compliance_assert na função). Frequência = contagem de incidentes/quase-acidentes; Gravidade = dias perdidos
-- (afastamento). NÃO calcula taxa normalizada por HHT (horas-homem) porque o ERP ainda não registra HHT — fatia futura.
-- Aditiva: só CREATE OR REPLACE de função de LEITURA + texto de ajuda (RD-95). NÃO toca estrutura, RLS, dado de
-- cliente, dinheiro nem menu. Guarda de empresa obrigatória; REVOKE anon; GRANT só authenticated/service_role.

CREATE OR REPLACE FUNCTION public.fn_ehs_freq_gravidade(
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

  WITH base AS (
    SELECT
      coalesce(nullif(trim(i.setor), ''), '(sem setor)')        AS setor,
      coalesce(nullif(trim(i.local_texto), ''), '(sem local)')  AS local_texto,
      date_trunc('month', i.ocorrido_em)                        AS mes,
      i.tipo, i.com_lesao, i.com_afastamento,
      coalesce(i.dias_afastamento, 0)                           AS dias
    FROM public.ehs_incidente i
    WHERE i.company_id = p_company_id
      AND coalesce(i.ativo, true)
      AND i.ocorrido_em::date BETWEEN v_de AND v_ate
  )
  SELECT jsonb_build_object(
    'periodo', jsonb_build_object('de', v_de, 'ate', v_ate),
    'totais', jsonb_build_object(
      'incidentes',       (SELECT count(*) FROM base),
      'com_lesao',        (SELECT count(*) FILTER (WHERE com_lesao) FROM base),
      'com_afastamento',  (SELECT count(*) FILTER (WHERE com_afastamento) FROM base),
      'quase_acidentes',  (SELECT count(*) FILTER (WHERE tipo = 'quase_acidente') FROM base),
      'dias_perdidos',    (SELECT coalesce(sum(dias), 0) FROM base)
    ),
    'por_setor', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'incidentes')::int DESC, x->>'setor'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object(
        'setor', setor,
        'incidentes', count(*),
        'com_afastamento', count(*) FILTER (WHERE com_afastamento),
        'dias_perdidos', coalesce(sum(dias), 0)
      ) x FROM base GROUP BY setor
    ) q),
    'por_local', (SELECT coalesce(jsonb_agg(x ORDER BY (x->>'incidentes')::int DESC, x->>'local'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object(
        'local', local_texto,
        'incidentes', count(*),
        'com_afastamento', count(*) FILTER (WHERE com_afastamento),
        'dias_perdidos', coalesce(sum(dias), 0)
      ) x FROM base GROUP BY local_texto
    ) q),
    'por_mes', (SELECT coalesce(jsonb_agg(x ORDER BY x->>'mes'), '[]'::jsonb) FROM (
      SELECT jsonb_build_object(
        'mes', to_char(mes, 'YYYY-MM'),
        'incidentes', count(*),
        'com_afastamento', count(*) FILTER (WHERE com_afastamento),
        'dias_perdidos', coalesce(sum(dias), 0)
      ) x FROM base GROUP BY mes
    ) q)
  ) INTO v;

  RETURN v;
END
$function$;

REVOKE ALL ON FUNCTION public.fn_ehs_freq_gravidade(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_freq_gravidade(uuid, date, date) TO authenticated, service_role;

-- Ajuda (RD-95) dos indicadores/filtros do painel. Aditiva e idempotente; só texto.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'ehs', 'publicado'
FROM (VALUES
  ('ehs.fg_periodo', 'Frequência e gravidade', 'Período',
   'Escolha a data inicial e final da análise. Em branco, o painel mostra os últimos 12 meses.',
   'Delimita quais incidentes entram na contagem de frequência e no total de dias perdidos.',
   'De 01/01/2026 a 31/12/2026 para ver o ano inteiro.',
   'Inverter as datas (início depois do fim) deixa o período vazio e os números zeram.',
   10, '/dashboard/ehs/cockpit'),
  ('ehs.fg_incidentes', 'Frequência e gravidade', 'Incidentes no período',
   'Não se preenche: é a quantidade de incidentes registrados no período e empresa selecionados.',
   'Mede a frequência de ocorrências — quanto maior, mais eventos aconteceram.',
   '2 incidentes em novembro.',
   'Confundir com acidentes com afastamento: aqui entram todos os registros, inclusive quase-acidentes.',
   20, '/dashboard/ehs/cockpit'),
  ('ehs.fg_com_afastamento', 'Frequência e gravidade', 'Com afastamento',
   'Não se preenche: é quantos incidentes tiraram o trabalhador do serviço (com dias de afastamento).',
   'Separa o que gerou perda de dias do que foi registro sem afastamento.',
   '0 de 2 incidentes tiveram afastamento.',
   'Esquecer de marcar o afastamento no registro do incidente deixa este número menor que a realidade.',
   30, '/dashboard/ehs/cockpit'),
  ('ehs.fg_dias_perdidos', 'Frequência e gravidade', 'Dias perdidos',
   'Não se preenche: é a soma dos dias de afastamento de todos os incidentes do período.',
   'Mede a gravidade — quanto mais dias perdidos, mais sérias foram as ocorrências.',
   '15 dias perdidos no trimestre.',
   'A taxa de gravidade padrão (por milhão de horas trabalhadas) depende das horas-homem, que o sistema ainda não registra; por isso aqui mostramos o total de dias.',
   40, '/dashboard/ehs/cockpit'),
  ('ehs.fg_quase_acidentes', 'Frequência e gravidade', 'Quase-acidentes',
   'Não se preenche: é quantos registros foram do tipo quase-acidente no período.',
   'Indicador antecedente: quase-acidentes tratados a tempo evitam acidentes reais.',
   '1 quase-acidente na expedição.',
   'Tratar quase-acidente como ruído e não investigar perde o aviso antes do acidente.',
   50, '/dashboard/ehs/cockpit'),
  ('ehs.fg_por_setor', 'Frequência e gravidade', 'Por setor',
   'Não se preenche: lista cada setor com seus incidentes, afastamentos e dias perdidos.',
   'Mostra onde concentrar a prevenção — o setor com mais ocorrências ou mais dias perdidos.',
   'Abate 1 · Expedição 1.',
   'Setor em branco no incidente cai em "(sem setor)"; preencha o setor no registro para a leitura ficar útil.',
   60, '/dashboard/ehs/cockpit'),
  ('ehs.fg_por_mes', 'Frequência e gravidade', 'Por mês',
   'Não se preenche: a evolução dos incidentes e dias perdidos mês a mês dentro do período.',
   'Revela tendência — se os números sobem, descem ou têm pico sazonal.',
   'Novembro/2026 com 2 incidentes.',
   'Períodos muito curtos mostram poucos meses; amplie o período para ver a tendência.',
   70, '/dashboard/ehs/cockpit')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
