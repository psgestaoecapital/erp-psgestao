-- PS EHS · M19 Cockpit SST · req 4bdd7eb0 (Nota de maturidade: Reativo -> preventivo)
-- Onda EHS (CEO 09/12). Painel READ-ONLY sobre dados que o ERP JÁ registra hoje: cobertura da matriz SST
-- (v_ehs_cockpit_resumo), incidentes (ehs_incidente) e diálogos diários de segurança (ehs_dds). A nota de maturidade
-- é um índice TRANSPARENTE de 0 a 100 que posiciona a empresa no eixo Reativo -> Preventivo. Cada pilar sai de um
-- número real do banco; pilar sem base de dados é "não avaliável" e sai do cálculo (os pesos são renormalizados sobre
-- os pilares com base) — não inventamos número nem forçamos "0" onde não há o que medir (RD-38).
-- Por empresa (guarda fn_compliance_assert na função). Aditiva: só CREATE OR REPLACE de função de LEITURA + ajuda
-- (RD-95). NÃO toca estrutura, RLS, dado de cliente, dinheiro nem menu. REVOKE anon; GRANT só authenticated/service_role.

CREATE OR REPLACE FUNCTION public.fn_ehs_nota_maturidade(
  p_company_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  r              record;  -- cobertura da matriz (1 linha/empresa)
  v_quase_12m    integer := 0;
  v_acid_lesao   integer := 0;
  v_acid_12m     integer := 0;
  v_meses_dds    integer := 0;
  -- pilar: score 0..100 (null = sem base), peso fixo, base booleana
  a_base boolean; a_score numeric; a_peso integer := 30;  -- riscos mapeados
  b_base boolean; b_score numeric; b_peso integer := 30;  -- proteção (EPI + treinamento)
  c_base boolean; c_score numeric; c_peso integer := 25;  -- cultura de reporte (quase-acidentes x acidentes com lesão)
  d_base boolean; d_score numeric; d_peso integer := 15;  -- diálogos de segurança (DDS) regulares
  v_soma_peso    numeric := 0;
  v_soma_pond    numeric := 0;
  v_nota         integer;
  v_nivel        text;
  v_nivel_rotulo text;
BEGIN
  -- guarda de empresa: só quem é da empresa (ou admin PS) enxerga a nota
  PERFORM public.fn_compliance_assert(p_company_id);

  -- Cobertura da matriz (reuso da view já existente do cockpit)
  SELECT coalesce(n_setores,0) AS n_setores, coalesce(setores_com_risco,0) AS setores_com_risco,
         coalesce(n_postos,0) AS n_postos, coalesce(postos_com_epi,0) AS postos_com_epi,
         coalesce(postos_com_treino,0) AS postos_com_treino, coalesce(n_pessoas,0) AS n_pessoas,
         coalesce(epis_ca_vencido,0) AS epis_ca_vencido
    INTO r
    FROM public.v_ehs_cockpit_resumo
   WHERE company_id = p_company_id;
  IF r IS NULL THEN
    r := ROW(0,0,0,0,0,0,0);
  END IF;

  -- Incidentes nos últimos 12 meses
  SELECT
    count(*) FILTER (WHERE tipo = 'quase_acidente'),
    count(*) FILTER (WHERE tipo <> 'quase_acidente' AND coalesce(com_lesao, false)),
    count(*) FILTER (WHERE tipo <> 'quase_acidente')
    INTO v_quase_12m, v_acid_lesao, v_acid_12m
    FROM public.ehs_incidente
   WHERE company_id = p_company_id
     AND coalesce(ativo, true)
     AND ocorrido_em >= (CURRENT_DATE - interval '12 months');

  -- Meses distintos com DDS nos últimos 6 meses (regularidade da conversa de segurança)
  SELECT count(DISTINCT date_trunc('month', data))
    INTO v_meses_dds
    FROM public.ehs_dds
   WHERE company_id = p_company_id
     AND coalesce(ativo, true)
     AND data >= (date_trunc('month', CURRENT_DATE) - interval '5 months')::date;

  -- Pilar A · Riscos mapeados
  a_base := r.n_setores > 0;
  a_score := CASE WHEN a_base THEN round(100.0 * r.setores_com_risco / r.n_setores) END;

  -- Pilar B · Proteção (EPI + treinamento por posto)
  b_base := r.n_postos > 0;
  b_score := CASE WHEN b_base THEN round(100.0 * (r.postos_com_epi + r.postos_com_treino) / (2 * r.n_postos)) END;

  -- Pilar C · Cultura de reporte: quanto mais quase-acidentes captados por acidente com lesão, mais preventiva a cultura
  c_base := (v_quase_12m + v_acid_lesao) > 0;
  c_score := CASE WHEN c_base THEN round(100.0 * v_quase_12m / (v_quase_12m + v_acid_lesao)) END;

  -- Pilar D · DDS regulares: meses com diálogo de segurança nos últimos 6 meses
  d_base := (r.n_setores > 0 OR r.n_pessoas > 0);
  d_score := CASE WHEN d_base THEN least(100, round(100.0 * v_meses_dds / 6)) END;

  -- Nota ponderada só sobre os pilares COM base (renormaliza os pesos)
  IF a_base THEN v_soma_peso := v_soma_peso + a_peso; v_soma_pond := v_soma_pond + a_score * a_peso; END IF;
  IF b_base THEN v_soma_peso := v_soma_peso + b_peso; v_soma_pond := v_soma_pond + b_score * b_peso; END IF;
  IF c_base THEN v_soma_peso := v_soma_peso + c_peso; v_soma_pond := v_soma_pond + c_score * c_peso; END IF;
  IF d_base THEN v_soma_peso := v_soma_peso + d_peso; v_soma_pond := v_soma_pond + d_score * d_peso; END IF;

  IF v_soma_peso = 0 THEN
    v_nota := NULL; v_nivel := 'sem_base'; v_nivel_rotulo := 'Sem base para avaliar';
  ELSE
    v_nota := round(v_soma_pond / v_soma_peso);
    IF    v_nota < 40 THEN v_nivel := 'reativo';     v_nivel_rotulo := 'Reativo';
    ELSIF v_nota < 60 THEN v_nivel := 'em_formacao'; v_nivel_rotulo := 'Em formação';
    ELSIF v_nota < 80 THEN v_nivel := 'preventivo';  v_nivel_rotulo := 'Preventivo';
    ELSE                   v_nivel := 'proativo';    v_nivel_rotulo := 'Proativo';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'nota', v_nota,
    'nivel', v_nivel,
    'nivel_rotulo', v_nivel_rotulo,
    'periodo_meses', 12,
    'pilares', jsonb_build_array(
      jsonb_build_object('chave','riscos','rotulo','Riscos mapeados','peso',a_peso,'base',a_base,'score',a_score,
        'detalhe', jsonb_build_object('setores_com_risco', r.setores_com_risco, 'n_setores', r.n_setores)),
      jsonb_build_object('chave','protecao','rotulo','Proteção (EPI e treinamento)','peso',b_peso,'base',b_base,'score',b_score,
        'detalhe', jsonb_build_object('postos_com_epi', r.postos_com_epi, 'postos_com_treino', r.postos_com_treino, 'n_postos', r.n_postos)),
      jsonb_build_object('chave','cultura','rotulo','Cultura de reporte','peso',c_peso,'base',c_base,'score',c_score,
        'detalhe', jsonb_build_object('quase_acidentes', v_quase_12m, 'acidentes_com_lesao', v_acid_lesao)),
      jsonb_build_object('chave','dds','rotulo','Diálogos de segurança (DDS)','peso',d_peso,'base',d_base,'score',d_score,
        'detalhe', jsonb_build_object('meses_com_dds', v_meses_dds, 'de_meses', 6))
    ),
    'reativos', jsonb_build_object(
      'epis_ca_vencido', r.epis_ca_vencido,
      'acidentes_12m', v_acid_12m,
      'acidentes_com_lesao_12m', v_acid_lesao
    )
  );
END
$function$;

REVOKE ALL ON FUNCTION public.fn_ehs_nota_maturidade(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_nota_maturidade(uuid) TO authenticated, service_role;

-- Ajuda (RD-95) da nota de maturidade e dos seus pilares. Aditiva e idempotente; só texto.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'ehs', 'publicado'
FROM (VALUES
  ('ehs_mat_nota', 'Nota de maturidade', 'Nota de maturidade (0 a 100)',
   'Não se preenche: é calculada a partir do que o ERP já registra (matriz de risco, EPIs e treinamentos, incidentes e diálogos de segurança).',
   'Posiciona a empresa no caminho de Reativo (só age depois do acidente) até Preventivo/Proativo (age antes). Quanto maior, mais madura a gestão de segurança.',
   'Nota 68 em 100 = nível Preventivo.',
   'Ler a nota como meta de auditoria e não como retrato da prática: ela mede o que está registrado no sistema; registre os dados para que reflita a realidade.',
   10, '/dashboard/ehs/cockpit'),
  ('ehs_mat_nivel', 'Nota de maturidade', 'Nível (Reativo → Proativo)',
   'Não se preenche: é a faixa da nota — Reativo (até 39), Em formação (40 a 59), Preventivo (60 a 79) e Proativo (80 a 100).',
   'Dá um nome claro ao estágio da cultura de segurança e aponta a direção da evolução.',
   'Nota 68 cai na faixa Preventivo.',
   'Comparar níveis entre empresas de portes muito diferentes sem olhar os pilares que compõem a nota.',
   20, '/dashboard/ehs/cockpit'),
  ('ehs_mat_riscos', 'Nota de maturidade', 'Pilar · Riscos mapeados',
   'Não se preenche: proporção de setores com risco inventariado na matriz.',
   'Mapear o risco é o primeiro passo preventivo — não dá para proteger do que não se conhece.',
   '3 de 4 setores com risco mapeado = 75.',
   'Deixar setores sem inventário de risco baixa este pilar mesmo que o restante esteja em dia.',
   30, '/dashboard/ehs/cockpit'),
  ('ehs_mat_protecao', 'Nota de maturidade', 'Pilar · Proteção (EPI e treinamento)',
   'Não se preenche: média da cobertura de EPI e de treinamento entre os postos.',
   'Mede se a proteção planejada chegou de fato aos postos de trabalho.',
   '11 de 11 postos com EPI e treinamento = 100.',
   'Cadastrar o posto e esquecer de vincular EPI ou treinamento reduz o pilar.',
   40, '/dashboard/ehs/cockpit'),
  ('ehs_mat_cultura', 'Nota de maturidade', 'Pilar · Cultura de reporte',
   'Não se preenche: dos incidentes dos últimos 12 meses, quanto foram quase-acidentes captados em vez de acidentes com lesão.',
   'Uma cultura madura capta o quase-acidente antes do acidente; mais quase-acidentes reportados por lesão indica vigilância ativa.',
   '1 quase-acidente e 1 acidente com lesão = 50.',
   'Não registrar os quase-acidentes faz a empresa parecer mais reativa do que é; registre toda ocorrência.',
   50, '/dashboard/ehs/cockpit'),
  ('ehs_mat_dds', 'Nota de maturidade', 'Pilar · Diálogos de segurança (DDS)',
   'Não se preenche: em quantos dos últimos 6 meses houve pelo menos um diálogo diário de segurança.',
   'Mede a constância da conversa de prevenção — hábito regular é sinal de cultura preventiva.',
   'DDS em 3 dos últimos 6 meses = 50.',
   'Concentrar vários DDS num mês só e passar meses sem nenhum reduz a regularidade medida.',
   60, '/dashboard/ehs/cockpit'),
  ('ehs_mat_reativos', 'Nota de maturidade', 'Pontos de atenção (reativos)',
   'Não se preenche: sinais de postura reativa no período — EPIs com CA vencido e acidentes com lesão registrados.',
   'Destaca o que puxa a cultura para o lado reativo e merece ação imediata.',
   '6 EPIs com CA vencido e 1 acidente com lesão em 12 meses.',
   'Tratar o CA vencido como burocracia: EPI com certificado vencido não garante proteção legal nem real.',
   70, '/dashboard/ehs/cockpit')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
