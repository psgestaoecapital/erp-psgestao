-- PGDAS-D · Módulo "Receitas Anteriores à Opção" (RADAR / RD-107)
--
-- Norma: RFB — módulo "Receitas Anteriores à Opção" do PGDAS-D em produção 03/12/2026.
--   Empresas que entram no Simples em 01/01/2027 (não optantes em 2026, optantes parte do ano
--   ou desenquadradas do Simei) devem CONFERIR, mês a mês, a receita bruta e a folha pré-preenchidas
--   pela RFB; se não revisarem, os valores da RFB valem e definem a alíquota efetiva usada pelos
--   emissores de documentos fiscais. Prazos: dez/2025–nov/2026 até 20/12/2026; dez/2026 até 20/01/2027.
--   Link oficial: https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2026/dezembro/modulo-de-receitas-anteriores-do-pgdas-d-entra-em-producao
--
-- O QUE ESTA FATIA ENTREGA (backend, fatia 1):
--   fn_fiscal_pgdas_receitas_anteriores(company, mes_fim) → base de conferência do contador:
--   13 competências terminando em mes_fim (padrão: mês corrente), com, por mês:
--     · receita bruta emitida pelo PRÓPRIO ERP (NF-e/NFC-e autorizadas + NFS-e autorizadas),
--       já LÍQUIDA de canceladas (status<>'autorizada' e cancelado_em são excluídos);
--     · folha de salários registrada (total de vencimentos, base de INSS e FGTS do mês);
--     · RBT12 (receita bruta acumulada dos 12 meses até a competência) e
--       FS12 (folha acumulada dos 12 meses) — insumos do Fator R;
--     · fator_r = FS12 / RBT12 quando RBT12 > 0.
--
-- RD-107 — NÃO INDUZIR O CLIENTE A ERRO:
--   · Este relatório mostra o que o ERP tem emitido/registrado. Ele NÃO substitui o pré-preenchido
--     da RFB: serve para o contador CONFERIR contra o PGDAS-D. Campo `fonte`='ERP (emitido)'.
--   · "Líquida de devoluções": nesta fatia a receita exclui documentos CANCELADOS/não autorizados.
--     O abatimento de NF-e de DEVOLUÇÃO (entrada, finalidade=4) é refinamento de fatia seguinte e
--     está sinalizado em `observacao` — nada é estimado/cravado aqui.
--   · Encargos patronais (INSS 20%) não são cravados: expomos base_inss e fgts do próprio registro.
--
-- SEGURANÇA: STABLE SECURITY DEFINER, search_path fixo, guarda de empresa fail-closed
--   (mesmo padrão de fn_pm_produtividade_ponderada), REVOKE anon/PUBLIC, GRANT só authenticated/service_role.
--   Leitura pura — nenhuma escrita, nenhum dado de cliente alterado. Aditiva e idempotente (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.fn_fiscal_pgdas_receitas_anteriores(
  p_company_id uuid,
  p_mes_fim    date DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_eu      uuid  := auth.uid();
  v_mes_fim date  := date_trunc('month', COALESCE(p_mes_fim, current_date))::date;
  v_mes_ini date  := (date_trunc('month', COALESCE(p_mes_fim, current_date)) - interval '12 months')::date; -- 13 competências
  v_meses   jsonb;
  v_rec13   numeric;
  v_folha13 numeric;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Informe a empresa (company_id).' USING ERRCODE = '22023';
  END IF;

  -- Guarda de empresa (fail-closed): usuário logado só vê a própria empresa.
  IF v_eu IS NOT NULL AND NOT public.is_admin()
     AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  WITH comp AS (  -- as 13 competências do relatório (1º dia de cada mês)
    SELECT generate_series(v_mes_ini, v_mes_fim, interval '1 month')::date AS m
  ),
  rec AS (        -- receita bruta emitida por competência (NF-e/NFC-e + NFS-e autorizadas, não canceladas)
    SELECT m,
           sum(nfe)  AS receita_nfe,
           sum(nfse) AS receita_nfse
    FROM (
      SELECT date_trunc('month', e.data_emissao)::date AS m,
             coalesce(e.valor_total, 0) AS nfe, 0::numeric AS nfse
        FROM public.erp_nfe_emitidas e
       WHERE e.company_id = p_company_id
         AND e.status = 'autorizada' AND e.cancelado_em IS NULL
         AND e.data_emissao >= v_mes_ini
         AND e.data_emissao < (v_mes_fim + interval '1 month')
      UNION ALL
      SELECT date_trunc('month', coalesce(s.data_competencia, s.data_emissao::date))::date AS m,
             0::numeric AS nfe,
             coalesce(s.valor_bruto, s.valor_servicos, 0) AS nfse
        FROM public.erp_nfse_emitidas s
       WHERE s.company_id = p_company_id
         AND s.status = 'autorizada' AND s.cancelado_em IS NULL
         AND coalesce(s.data_competencia, s.data_emissao::date) >= v_mes_ini
         AND coalesce(s.data_competencia, s.data_emissao::date) < (v_mes_fim + interval '1 month')
    ) u
    GROUP BY m
  ),
  fol AS (        -- folha por competência
    SELECT date_trunc('month', f.competencia)::date AS m,
           sum(coalesce(f.total_vencimentos, f.remuneracao, 0)) AS folha_venc,
           sum(coalesce(f.base_inss, 0))                        AS folha_base_inss,
           sum(coalesce(f.fgts_mes, 0))                         AS folha_fgts
      FROM public.folha_competencia f
     WHERE f.company_id = p_company_id
       AND f.competencia >= v_mes_ini
       AND f.competencia < (v_mes_fim + interval '1 month')
    GROUP BY date_trunc('month', f.competencia)::date
  ),
  base AS (
    SELECT c.m,
           coalesce(rec.receita_nfe, 0)                               AS receita_nfe,
           coalesce(rec.receita_nfse, 0)                              AS receita_nfse,
           coalesce(rec.receita_nfe, 0) + coalesce(rec.receita_nfse,0) AS receita_bruta,
           coalesce(fol.folha_venc, 0)                                AS folha_venc,
           coalesce(fol.folha_base_inss, 0)                           AS folha_base_inss,
           coalesce(fol.folha_fgts, 0)                                AS folha_fgts
      FROM comp c
      LEFT JOIN rec ON rec.m = c.m
      LEFT JOIN fol ON fol.m = c.m
  ),
  roll AS (       -- RBT12 e FS12: janela móvel de 12 meses até cada competência
    SELECT b.*,
           sum(b.receita_bruta) OVER (ORDER BY b.m ROWS BETWEEN 11 PRECEDING AND CURRENT ROW) AS rbt12,
           sum(b.folha_venc + b.folha_fgts) OVER (ORDER BY b.m ROWS BETWEEN 11 PRECEDING AND CURRENT ROW) AS fs12
      FROM base b
  )
  SELECT jsonb_agg(
           jsonb_build_object(
             'competencia',     to_char(r.m, 'YYYY-MM'),
             'receita_nfe',     round(r.receita_nfe, 2),
             'receita_nfse',    round(r.receita_nfse, 2),
             'receita_bruta',   round(r.receita_bruta, 2),
             'folha_vencimentos', round(r.folha_venc, 2),
             'folha_base_inss', round(r.folha_base_inss, 2),
             'folha_fgts',      round(r.folha_fgts, 2),
             'rbt12',           round(r.rbt12, 2),
             'fs12',            round(r.fs12, 2),
             'fator_r',         CASE WHEN r.rbt12 > 0 THEN round(r.fs12 / r.rbt12, 4) ELSE NULL END
           ) ORDER BY r.m
         ),
         sum(r.receita_bruta),
         sum(r.folha_venc + r.folha_fgts)
    INTO v_meses, v_rec13, v_folha13
    FROM roll r;

  RETURN jsonb_build_object(
    'company_id',  p_company_id,
    'mes_inicio',  to_char(v_mes_ini, 'YYYY-MM'),
    'mes_fim',     to_char(v_mes_fim, 'YYYY-MM'),
    'fonte',       'ERP (documentos emitidos e folha registrada)',
    'meses',       coalesce(v_meses, '[]'::jsonb),
    'totais',      jsonb_build_object(
                     'receita_bruta_13m', round(coalesce(v_rec13, 0), 2),
                     'folha_13m',         round(coalesce(v_folha13, 0), 2)
                   ),
    'observacao',  'Base de conferência do contador contra o pré-preenchido da RFB (PGDAS-D). '
                || 'Receita exclui documentos cancelados/não autorizados; o abatimento de NF-e de '
                || 'devolução (entrada) e os encargos patronais (INSS 20%) não estão cravados nesta fatia. '
                || 'RFB: módulo Receitas Anteriores à Opção (03/12/2026).'
  );
END;
$function$;

-- Guarda estática (check-fn-guards): SECURITY DEFINER exige REVOKE explícito de anon/PUBLIC.
REVOKE ALL ON FUNCTION public.fn_fiscal_pgdas_receitas_anteriores(uuid, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_pgdas_receitas_anteriores(uuid, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_fiscal_pgdas_receitas_anteriores(uuid, date) IS
  'PGDAS-D Receitas Anteriores à Opção (RFB 03/12/2026, RD-107): 13 competências com receita bruta '
  'emitida (NF-e/NFC-e+NFS-e autorizadas), folha, RBT12/FS12 e Fator R. Base de conferência do contador.';
