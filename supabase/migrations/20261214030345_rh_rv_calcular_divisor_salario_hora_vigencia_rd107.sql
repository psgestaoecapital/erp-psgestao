-- RD-107 · EC 141 / Decreto 13.173/2026 (art. 5º) — divisor do salário-hora na REMUNERAÇÃO VARIÁVEL (folha RV)
-- Norma: Decreto 13.173/2026 (DOU 19/11/2026 ed. 218-A extra) — https://legis.senado.leg.br/norma/44456556/publicacao/44457388
-- Trilha RADAR-e9b7b9923e (EC 141, fim da 6x1) · prazo_erp 15/12/2026.
--
-- CONTEXTO (fundação JÁ na main):
--   • #8461 (20261212140145): tabela erp_param_divisor_salario_hora (220 até 15/12/2026; 210 de 16/12/2026 a
--     15/12/2027; 200 a partir de 16/12/2027) e o helper interno fn__divisor_salario_hora_vigente(company, data)
--     = o MENOR entre o legal vigente e o override CONFIRMADO da empresa (parágrafo único do Decreto 13.173:
--     mais favorável ao empregado). Conferido no dado (RD-38): 3 faixas 220/210/200; 0 override confirmado hoje.
--   • #8508/#8812: a ficha de mão de obra (fn__mao_obra_ficha_json) já aplica o divisor por vigência.
--
-- O GAP QUE ESTA PR FECHA: fn_rh_rv_calcular (apuração da remuneração variável — folha) calculava o valor da
-- hora extra com o divisor 220 CRAVADO no código:
--     round((b.he_min_dia/60) * b.dias * (b.salario_base/220), 2)  -- 220 cravado
-- Isso ignora o Decreto 13.173: a partir de 16/12/2026 a hora extra da RV seguiria dividindo por 220 (número de
-- hoje), pagando a HE abaixo do devido e induzindo o cliente a erro (RD-107 item 2). A regra legal passa a ser
-- PARÂMETRO por vigência (RD-107 §2 — nunca número cravado).
--
-- O QUE MUDA (aditiva, CREATE OR REPLACE da função; sem DDL de estrutura, sem tocar dado de cliente):
--   • o divisor é lido UMA vez por competência do helper fn__divisor_salario_hora_vigente, pela data de
--     FECHAMENTO da competência (último dia do mês YYYY-MM). Convenção de folha: o divisor aplicável é o vigente
--     no fechamento; para a competência de transição isso devolve o divisor novo (mais favorável ao empregado,
--     coerente com o LEAST() já embutido no helper). Nada é cravado: o valor vem da tabela confirmada.
--   • a HE passa a usar esse divisor; o v_encargos e todos os totais derivam da HE, então acompanham.
--
-- EFEITO POR COMPETÊNCIA (conferido no dado — helper para a única empresa com HE de RV hoje):
--   • competências até 2026-11 → divisor 220 → resultado IDÊNTICO ao atual (nenhuma recomposição histórica);
--   • 2026-12 → 210;  a partir de 2027-12 → 200.
--   fn__divisor_salario_hora_vigente(company,'2026-11-30')=220, ('2026-12-31')=210, ('2027-12-31')=200.
--
-- fn_rh_rv_calcular e fn__divisor_salario_hora_vigente são SECURITY DEFINER owned=postgres: a chamada interna
-- funciona sem reimpor a guarda de acesso (a guarda de empresa já é feita no topo de fn_rh_rv_calcular).

CREATE OR REPLACE FUNCTION public.fn_rh_rv_calcular(p_company_id uuid, p_competencia text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_pode_salario boolean; v_lista jsonb; v_kpis jsonb; v_divisor numeric;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF p_competencia !~ '^\d{4}-\d{2}$' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'competencia_invalida (use YYYY-MM)'); END IF;

  v_pode_salario := is_admin() OR EXISTS (SELECT 1 FROM user_companies uc
     WHERE uc.company_id = p_company_id AND uc.user_id = auth.uid() AND uc.role IN ('rh_industrial','socio'));

  -- RD-107/EC 141 (Decreto 13.173 art. 5º): divisor do salário-hora por VIGÊNCIA, pela data de fechamento da
  -- competência. Parâmetro legal confirmado (erp_param_divisor_salario_hora), nunca número cravado.
  v_divisor := public.fn__divisor_salario_hora_vigente(
                 p_company_id,
                 (to_date(p_competencia || '-01', 'YYYY-MM-DD') + INTERVAL '1 month - 1 day')::date);

  WITH base AS (
    SELECT
      part.funcionario_id, f.cargo, pl.perfil, pl.faixa,
      COALESCE(part.salario_base, pl.salario_base, 0) AS salario_base,
      COALESCE(part.encargos_pct, 0)                  AS encargos_pct,
      pl.premio_util,
      -- RV-F8: diária/dia individual do participante tem prioridade sobre o plano.
      COALESCE(part.diaria_valor, pl.diaria_valor)    AS diaria_valor,
      part.diaria_total_override                      AS diaria_total_override,
      pl.he_min_dia, pl.valor_entrega,
      pl.bonus_sem_infracao, pl.infracoes_zera, pl.inss_pct, pl.calcula_inss,
      COALESCE((SELECT count(DISTINCT d.data) FROM ind_ponto_dia d
                WHERE d.company_id = p_company_id
                  AND regexp_replace(COALESCE(d.cpf,''),'\D','','g') = regexp_replace(COALESCE(f.cpf,''),'\D','','g')
                  AND to_char(d.data,'YYYY-MM') = p_competencia AND COALESCE(d.worked_seconds,0) > 0), 0) AS dias,
      COALESCE(
        (SELECT em.entregas_qtd FROM rh_rv_entregas_mes em
          WHERE em.company_id=p_company_id AND em.funcionario_id=part.funcionario_id AND em.competencia=p_competencia),
        (SELECT sum(l.entregas_qtd) FROM rh_rv_lancamento_dia l
          WHERE l.company_id=p_company_id AND l.funcionario_id=part.funcionario_id AND to_char(l.data,'YYYY-MM')=p_competencia),
        0) AS entregas,
      CASE WHEN EXISTS (SELECT 1 FROM rh_rv_entregas_mes em
             WHERE em.company_id=p_company_id AND em.funcionario_id=part.funcionario_id AND em.competencia=p_competencia)
           THEN 'mensal' ELSE 'diario' END AS entregas_origem,
      COALESCE((SELECT count(*) FROM rh_rv_lancamento_dia l
                WHERE l.company_id = p_company_id AND l.funcionario_id = part.funcionario_id
                  AND to_char(l.data,'YYYY-MM') = p_competencia
                  AND l.infracao = true AND l.infracao_tipo = 'registrada'), 0) AS infr_reg,
      COALESCE((SELECT sum(CASE WHEN aj.tipo='adicional' THEN aj.valor ELSE -aj.valor END)
                FROM rh_rv_ajuste_manual aj
                WHERE aj.company_id = p_company_id AND aj.ativo
                  AND aj.funcionario_id = part.funcionario_id AND aj.competencia = p_competencia), 0) AS v_ajuste
    FROM rh_rv_participante part
    JOIN rh_rv_plano pl ON pl.id = part.plano_id
    JOIN compliance_funcionarios f ON f.id = part.funcionario_id
    WHERE part.company_id = p_company_id AND part.ativo AND pl.ativo
  ),
  calc AS (
    SELECT b.*,
      round(COALESCE(b.diaria_total_override, COALESCE(b.diaria_valor,0) * b.dias), 2) AS v_diaria,
      round((b.he_min_dia::numeric/60) * b.dias * (b.salario_base/v_divisor), 2) AS v_he,
      round(b.valor_entrega * b.entregas, 2) AS v_entregas,
      CASE WHEN b.infr_reg < b.infracoes_zera THEN b.bonus_sem_infracao ELSE 0 END AS v_bonus,
      CASE WHEN b.calcula_inss THEN round(b.salario_base * b.inss_pct/100, 2) ELSE NULL END AS v_inss
    FROM base b
  ),
  custo AS (
    SELECT c.*, round((c.salario_base + c.v_he) * c.encargos_pct/100, 2) AS v_encargos FROM calc c
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'funcionario_id', c.funcionario_id, 'cargo', c.cargo, 'perfil', c.perfil, 'faixa', c.faixa,
      'dias', c.dias, 'entregas', c.entregas, 'entregas_origem', c.entregas_origem, 'infracoes_registradas', c.infr_reg,
      'sem_infracao', (c.infr_reg < c.infracoes_zera),
      'salario_base',  CASE WHEN v_pode_salario THEN c.salario_base ELSE NULL END,
      'encargos_pct',  CASE WHEN v_pode_salario THEN c.encargos_pct ELSE NULL END,
      'encargos_valor',CASE WHEN v_pode_salario THEN c.v_encargos ELSE NULL END,
      'premio_util',   CASE WHEN v_pode_salario THEN c.premio_util ELSE NULL END,
      'diaria',        CASE WHEN v_pode_salario THEN c.v_diaria ELSE NULL END,
      'diaria_valor_dia', CASE WHEN v_pode_salario THEN c.diaria_valor ELSE NULL END,
      'diaria_origem', CASE WHEN c.diaria_total_override IS NOT NULL THEN 'manual' ELSE 'calculada' END,
      'hora_extra',    CASE WHEN v_pode_salario THEN c.v_he ELSE NULL END,
      'por_entrega',   CASE WHEN v_pode_salario THEN c.v_entregas ELSE NULL END,
      'bonus',         CASE WHEN v_pode_salario THEN c.v_bonus ELSE NULL END,
      'ajuste_manual', CASE WHEN v_pode_salario THEN c.v_ajuste ELSE NULL END,
      'inss',          CASE WHEN v_pode_salario THEN c.v_inss ELSE NULL END,
      'variavel_total', CASE WHEN v_pode_salario THEN round(c.v_diaria + c.v_he + c.v_entregas + c.v_bonus + c.v_ajuste, 2) ELSE NULL END,
      'bruto_total',    CASE WHEN v_pode_salario THEN round(c.salario_base + c.premio_util + c.v_diaria + c.v_he + c.v_entregas + c.v_bonus + c.v_ajuste, 2) ELSE NULL END,
      'custo_total',    CASE WHEN v_pode_salario THEN round(c.salario_base + c.premio_util + c.v_diaria + c.v_he + c.v_entregas + c.v_bonus + c.v_ajuste + c.v_encargos, 2) ELSE NULL END
    ) ORDER BY c.cargo, c.funcionario_id), '[]'::jsonb),
    jsonb_build_object(
      'no_plano', count(*),
      'dias_apurados', COALESCE(sum(c.dias), 0),
      'sem_infracao', count(*) FILTER (WHERE c.infr_reg < c.infracoes_zera),
      'variavel_mes', CASE WHEN v_pode_salario THEN COALESCE(round(sum(c.v_diaria + c.v_he + c.v_entregas + c.v_bonus + c.v_ajuste), 2), 0) ELSE NULL END,
      'custo_total_mes', CASE WHEN v_pode_salario THEN COALESCE(round(sum(c.salario_base + c.premio_util + c.v_diaria + c.v_he + c.v_entregas + c.v_bonus + c.v_ajuste + c.v_encargos), 2), 0) ELSE NULL END)
  INTO v_lista, v_kpis
  FROM custo c;

  RETURN jsonb_build_object('ok', true, 'competencia', p_competencia, 'pode_salario', v_pode_salario,
    'inss_pela_folha', true, 'divisor_salario_hora', v_divisor, 'kpis', v_kpis, 'lista', v_lista);
END; $function$;

REVOKE ALL ON FUNCTION public.fn_rh_rv_calcular(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rh_rv_calcular(uuid, text) TO authenticated, service_role;
