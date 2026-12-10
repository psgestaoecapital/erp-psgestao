-- RD-107 · EC 141 (Decreto 13.173/2026) — divisor do salário-hora no CÁLCULO (fatia de wiring, parte 1)
-- Norma: Decreto 13.173/2026 (DOU 19/11/2026 ed. 218-A extra) — https://legis.senado.leg.br/norma/44456556/publicacao/44457388
-- Fundação já na main (#8461): tabela erp_param_divisor_salario_hora (220 até 15/12/2026; 210 de 16/12/2026 a
-- 15/12/2027; 200 a partir de 16/12/2027) e fn_divisor_salario_hora(company, data) = o MENOR entre o legal
-- vigente e o override CONFIRMADO da empresa (parágrafo único: mais favorável ao empregado).
--
-- O QUE ESTA PR FAZ (aditiva, SEM mudar nenhum cálculo existente):
-- fn_mao_obra_custo_calcular passa a LER o divisor do salário-hora da própria ficha
-- (p_ficha->>'divisor_salario_hora'), com FALLBACK 220 quando a ficha não informa — exatamente o número de hoje.
-- Nenhum chamador passa esse campo ainda, então o resultado é IDÊNTICO ao atual (220) em todos os caminhos;
-- o teste de paridade lib×banco (check-mao-obra-horas-extras) segue verde. A lib de tela custoMaoObra.ts lê o
-- mesmo campo com o mesmo fallback (vai no mesmo PR), para as duas contas continuarem iguais.
--
-- PRÓXIMO (fatias seguintes, sensíveis — com prova por período e pró-rata dez/2026): a tela de Mão de obra e os
-- RPCs que montam ficha (fn_mao_obra_listar, fn_funcao_custo_hora, catálogo) buscam fn_divisor_salario_hora(company,
-- data) e injetam 'divisor_salario_hora' na ficha, aí o 220 fixo deixa de valer a partir de 16/12/2026.
-- Esta PR não altera dado de cliente nem calcula IOF/encargo novo; só parametriza o divisor (RD-107 §2: regra
-- legal é parâmetro, nunca número cravado).

CREATE OR REPLACE FUNCTION public.fn_mao_obra_custo_calcular(p_ficha jsonb, p_encargos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  vinc text := COALESCE(p_ficha->>'vinculo', 'clt'); forma text := COALESCE(p_ficha->>'forma_pagamento', 'mensal');
  pad jsonb := COALESCE(p_encargos->'padroes', '{}'::jsonb);
  horas numeric := NULLIF(COALESCE((p_ficha->>'horas_produtivas_mes')::numeric, 176), 0);
  ben numeric := COALESCE((p_ficha->>'beneficio_vt')::numeric, 0) + COALESCE((p_ficha->>'beneficio_alimentacao')::numeric, 0) + COALESCE((p_ficha->>'beneficio_saude')::numeric, 0) + COALESCE((p_ficha->>'beneficio_seguro')::numeric, 0) + COALESCE((p_ficha->>'beneficio_epi')::numeric, 0);
  p13 numeric := COALESCE((p_ficha->>'prov_13_pct_ajuste')::numeric, (p_encargos->>'prov_13_pct')::numeric, 8.33);
  pfer numeric := COALESCE((p_ficha->>'prov_ferias_pct_ajuste')::numeric, (p_encargos->>'prov_ferias_pct')::numeric, 11.11);
  presc numeric := COALESCE((p_ficha->>'prov_rescisao_pct_ajuste')::numeric, (p_encargos->>'prov_rescisao_pct')::numeric, 4);
  encp numeric := COALESCE((p_ficha->>'encargos_folha_pct_ajuste')::numeric, (p_encargos->>'encargos_folha_pct')::numeric, 36.5);
  dsrf numeric := COALESCE((p_ficha->>'dsr_fator_ajuste')::numeric, (pad->>'dsr_fator')::numeric, 1.0 / 6);
  rpa numeric := COALESCE((pad->>'rpa_inss_pct')::numeric, 20);
  -- RD-107: base da insalubridade = a do padrão da empresa (fn_mao_obra_encargos_vigentes já resolve convenção × nacional);
  -- sem padrão, o mínimo nacional vigente; sem nenhum, NULL ("a confirmar": a insalubridade não é calculada)
  sm numeric := COALESCE(NULLIF(pad->>'salario_minimo', '')::numeric, (public.fn_salario_minimo_vigente(current_date)->>'valor')::numeric);
  -- RD-107/EC 141: divisor do salário-hora vem da ficha (parâmetro legal por vigência); fallback 220 = número de hoje.
  divisor_sh numeric := COALESCE(NULLIF(p_ficha->>'divisor_salario_hora', '')::numeric, 220);
  sem_sm boolean := false;
  comps jsonb := COALESCE(p_ficha->'componentes', '[]'::jsonb);
  c jsonb; v numeric; tipo text; sub text; integ boolean;
  fixo_mes numeric := 0; hora_fixa numeric := 0; hora_base numeric;
  a numeric := 0; s_dsr numeric := 0; s_13 numeric := 0; s_enc numeric := 0; s_int numeric := 0;
  d numeric := 0; p numeric := 0; e numeric := 0; r numeric := 0; mensal numeric;
  he_h numeric := 0; he_v numeric := 0; sem jsonb; mensal_sem numeric; vol numeric := 0; uni text; val_prod numeric; dias_diaria numeric := 0; estimado boolean := false; alertas jsonb := '[]'::jsonb;
BEGIN
  IF divisor_sh IS NULL OR divisor_sh <= 0 THEN divisor_sh := 220; END IF;  -- guarda: nunca divide por zero/negativo
  -- ficha antiga (sem componentes): vira componentes equivalentes (mesmo resultado de antes)
  IF jsonb_typeof(comps) <> 'array' OR jsonb_array_length(comps) = 0 THEN
    comps := '[]'::jsonb;
    IF vinc = 'diarista' THEN
      comps := comps || jsonb_build_object('tipo', 'diaria', 'valor', COALESCE((p_ficha->>'valor_unidade')::numeric, 0), 'quantidade', COALESCE((p_ficha->>'dias_mes')::numeric, 22));
    ELSIF vinc = 'pj' AND forma = 'hora' THEN
      comps := comps || jsonb_build_object('tipo', 'fixo', 'subtipo', 'hora', 'valor', COALESCE((p_ficha->>'valor_unidade')::numeric, 0), 'quantidade', COALESCE(horas, 0));
    ELSIF vinc = 'pj' AND forma IN ('m2', 'producao') THEN
      comps := comps || jsonb_build_object('tipo', 'producao', 'valor', COALESCE((p_ficha->>'valor_unidade')::numeric, 0), 'quantidade', 0, 'unidade', 'm2');
    ELSE
      comps := comps || (jsonb_build_object('tipo', 'fixo', 'subtipo', 'mensal', 'valor', COALESCE((p_ficha->>'salario')::numeric, 0)) || public.fn_mao_obra_chaves_padrao(vinc, 'fixo', 'mensal'));
      IF vinc IN ('clt', 'clt_intermitente') THEN
        comps := comps || (jsonb_build_object('tipo', 'adicional', 'subtipo', 'outro', 'valor', COALESCE((p_ficha->>'adicional_insalubridade')::numeric, 0) + COALESCE((p_ficha->>'adicional_periculosidade')::numeric, 0) + COALESCE((p_ficha->>'adicional_outros')::numeric, 0)) || public.fn_mao_obra_chaves_padrao(vinc, 'adicional', 'outro'));
      END IF;
    END IF;
  END IF;
  -- 1ª passada: o fixo (base da hora, da periculosidade e da hora extra)
  FOR c IN SELECT * FROM jsonb_array_elements(comps) LOOP
    IF c->>'tipo' = 'fixo' THEN
      IF COALESCE(c->>'subtipo', 'mensal') = 'hora' THEN hora_fixa := hora_fixa + COALESCE((c->>'valor')::numeric, 0);
      ELSE fixo_mes := fixo_mes + COALESCE((c->>'valor')::numeric, 0); END IF;
    END IF;
  END LOOP;
  hora_base := fixo_mes / divisor_sh + hora_fixa;
  -- 2ª passada: valor do mês de cada componente e as somas por chave
  FOR c IN SELECT * FROM jsonb_array_elements(comps) LOOP
    tipo := c->>'tipo'; sub := c->>'subtipo';
    v := CASE tipo
      WHEN 'fixo' THEN CASE WHEN COALESCE(sub, 'mensal') = 'hora' THEN COALESCE((c->>'valor')::numeric, 0) * COALESCE((c->>'quantidade')::numeric, 0) ELSE COALESCE((c->>'valor')::numeric, 0) END
      WHEN 'producao' THEN COALESCE((c->>'valor')::numeric, 0) * COALESCE((c->>'quantidade')::numeric, 0)
      WHEN 'empreitada' THEN COALESCE((c->>'valor')::numeric, 0) * 30 / GREATEST(COALESCE((c->>'quantidade')::numeric, 0), 1)
      WHEN 'diaria' THEN COALESCE((c->>'valor')::numeric, 0) * COALESCE((c->>'quantidade')::numeric, 0)
      WHEN 'comissao' THEN COALESCE((c->>'percentual')::numeric, 0) / 100 * COALESCE((c->>'quantidade')::numeric, 0)
      WHEN 'bonus' THEN COALESCE((c->>'valor')::numeric, 0)
      WHEN 'hora_extra' THEN COALESCE((c->>'quantidade')::numeric, 0) * COALESCE(NULLIF((c->>'valor')::numeric, 0), hora_base) * (1 + COALESCE((c->>'percentual')::numeric, 50) / 100)
      WHEN 'adicional' THEN CASE COALESCE(sub, 'outro')
        WHEN 'insalubridade' THEN COALESCE((c->>'percentual')::numeric, 20) / 100 * COALESCE(sm, 0)
        WHEN 'periculosidade' THEN COALESCE((c->>'percentual')::numeric, 30) / 100 * fixo_mes
        WHEN 'noturno' THEN COALESCE((c->>'quantidade')::numeric, 0) * hora_base * COALESCE((c->>'percentual')::numeric, 20) / 100
        ELSE COALESCE((c->>'valor')::numeric, 0) END
      ELSE 0 END;
    a := a + v;
    IF tipo = 'adicional' AND sub = 'insalubridade' AND sm IS NULL THEN sem_sm := true; END IF;
    IF tipo = 'hora_extra' THEN he_h := he_h + COALESCE((c->>'quantidade')::numeric, 0); he_v := he_v + v; END IF;
    integ := COALESCE((c->>'integra_remuneracao')::boolean, false);
    IF integ THEN
      s_int := s_int + v;
      IF COALESCE((c->>'gera_dsr')::boolean, false) THEN s_dsr := s_dsr + v; END IF;
      IF COALESCE((c->>'integra_13_ferias')::boolean, false) THEN s_13 := s_13 + v; END IF;
      IF COALESCE((c->>'incide_encargos')::boolean, false) THEN s_enc := s_enc + v; END IF;
    END IF;
    IF tipo = 'producao' THEN
      vol := vol + COALESCE((c->>'quantidade')::numeric, 0);
      uni := COALESCE(uni, NULLIF(c->>'unidade', ''), 'm2'); val_prod := COALESCE(val_prod, (c->>'valor')::numeric);
    END IF;
    IF tipo = 'diaria' THEN dias_diaria := dias_diaria + COALESCE((c->>'quantidade')::numeric, 0); END IF;
    IF COALESCE((c->>'estimado')::boolean, false) THEN estimado := true; END IF;
  END LOOP;

  IF vinc IN ('clt', 'clt_intermitente') THEN
    d := s_dsr * dsrf;
    p := (s_13 + d) * (p13 + pfer) / 100;
    e := (s_enc + d + p) * encp / 100;
    r := (s_int + d) * presc / 100;
  ELSIF vinc IN ('rpa', 'diarista') THEN
    e := a * rpa / 100;                          -- diarista: calculado como autônomo (CEO 01/10)
  ELSIF vinc = 'pj' AND COALESCE((p_ficha->>'mei_servico_obra')::boolean, false) THEN
    e := a * 20 / 100;                           -- MEI em serviço de obra: contratante paga 20% de INSS (LC 123)
  END IF;
  mensal := a + d + p + e + r + ben;
  IF a = 0 AND val_prod IS NOT NULL THEN mensal := NULL; END IF;   -- só produção, sem volume: não inventa custo mensal
  -- custo SEM horas extras: a mesma conta sem os componentes de hora extra (DSR, 13º, férias, encargos e rescisão saem junto)
  mensal_sem := mensal;
  IF he_v > 0 AND mensal IS NOT NULL THEN
    sem := public.fn_mao_obra_custo_calcular(p_ficha || jsonb_build_object('componentes', (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(comps) x WHERE x->>'tipo' <> 'hora_extra')), p_encargos);
    mensal_sem := (sem->>'custo_mensal')::numeric;
  END IF;
  IF vinc = 'diarista' AND dias_diaria > 8 THEN alertas := alertas || '"diarista_mais_8_dias"'::jsonb; END IF;
  IF estimado THEN alertas := alertas || '"volume_estimado"'::jsonb; END IF;
  IF sem_sm THEN alertas := alertas || '"salario_minimo_a_confirmar"'::jsonb; END IF;
  RETURN jsonb_build_object('base', round(a, 2), 'dsr', round(d, 2), 'provisoes', round(p, 2), 'remuneracao', round(a + d + p, 2),
    'encargos', round(e, 2), 'rescisao', round(r, 2), 'beneficios', round(ben, 2),
    'custo_mensal', round(mensal, 2), 'custo_hora', round(CASE WHEN mensal IS NULL OR horas IS NULL THEN NULL ELSE mensal / horas END, 2),
    'custo_unidade', round(CASE WHEN vol > 0 THEN mensal / vol WHEN val_prod IS NOT NULL THEN val_prod END, 2), 'unidade', uni,
    'custo_m2', round(CASE WHEN vol > 0 AND COALESCE(uni, 'm2') = 'm2' THEN mensal / vol WHEN val_prod IS NOT NULL AND COALESCE(uni, 'm2') = 'm2' AND vol = 0 THEN val_prod END, 2),
    'encargos_folha_pct', encp, 'prov_13_pct', p13, 'prov_ferias_pct', pfer, 'prov_rescisao_pct', presc, 'dsr_fator', dsrf, 'rpa_inss_pct', rpa,
    'horas_extras', round(he_h, 2), 'custo_he', round(CASE WHEN mensal IS NULL THEN NULL ELSE mensal - mensal_sem END, 2),
    'custo_mensal_sem_he', round(mensal_sem, 2),
    'custo_hora_sem_he', round(CASE WHEN mensal_sem IS NULL OR horas IS NULL THEN NULL ELSE mensal_sem / horas END, 2),
    'custo_hora_com_he', round(CASE WHEN mensal IS NULL OR horas IS NULL THEN NULL ELSE mensal / (horas + he_h) END, 2),
    'salario_minimo', sm,
    'alertas', alertas);
END $function$;

REVOKE ALL ON FUNCTION public.fn_mao_obra_custo_calcular(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_mao_obra_custo_calcular(jsonb, jsonb) TO authenticated, service_role;
