-- P&M · tela 114/105 (Rentabilidade) · req 8693f086 · /dashboard/pm/rentabilidade
-- "margem por entrega SOMADA por serviço, cliente/fee, pessoa e MÊS." As dimensões serviço e cliente/fee já estão
-- na tela (roll-up da Receita por entrega). Esta fatia acrescenta a dimensão por MÊS: a receita por entrega do mês
-- consolidada ao longo dos últimos N meses, mostrando como a receita por entrega se moveu com o volume de entregas.
--
-- Backend (só leitura): fn_pm_receita_entrega_mensal REUSA a fn_pm_receita_por_entrega mês a mês (a mesma régua de
-- MRR e de contagem de entregas da tela), garantindo que o número do mês corrente aqui bate EXATAMENTE com o da
-- tabela "Receita por entrega" (RD-38). A P&M só LÊ (não grava financeiro). SECURITY DEFINER com a mesma guarda de
-- margem (fn_pm_pode_ver_margem); REVOKE anon/PUBLIC; GRANT só a authenticated/service_role.
--
-- Aditiva e idempotente: CREATE OR REPLACE da função + ajuda ON CONFLICT DO NOTHING. Não altera estrutura existente.

CREATE OR REPLACE FUNCTION public.fn_pm_receita_entrega_mensal(
  p_company_id uuid,
  p_meses      integer DEFAULT 6,
  p_periodo_ref date   DEFAULT (date_trunc('month', CURRENT_DATE))::date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_meses   integer := LEAST(GREATEST(COALESCE(p_meses, 6), 1), 12); -- 1..12 meses (UI; nunca varre além disso)
  v_ref     date    := date_trunc('month', COALESCE(p_periodo_ref, CURRENT_DATE))::date;
  v_mes_ini date;
  v_res     jsonb;
  v_linhas  jsonb := '[]'::jsonb;
  v_rec     numeric;
  v_ent     integer;
  v_recon   boolean;
  i         integer;
BEGIN
  IF NOT fn_pm_pode_ver_margem(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- Do mês mais antigo (ref - (N-1)) até o mês de referência, em ordem cronológica.
  FOR i IN REVERSE (v_meses - 1)..0 LOOP
    v_mes_ini := (v_ref - (i || ' month')::interval)::date;
    v_res := fn_pm_receita_por_entrega(p_company_id, v_mes_ini);
    IF COALESCE((v_res->>'ok')::boolean, false) THEN
      v_rec   := COALESCE((v_res->>'receita_total')::numeric, 0);
      v_ent   := COALESCE((v_res->>'n_entregas')::integer, 0);
      v_recon := COALESCE((v_res->>'reconcilia')::boolean, false);
    ELSE
      v_rec := 0; v_ent := 0; v_recon := false;
    END IF;
    v_linhas := v_linhas || jsonb_build_object(
      'mes',                 to_char(v_mes_ini, 'YYYY-MM'),
      'mes_ini',             v_mes_ini,
      'receita_total',       v_rec,
      'n_entregas',          v_ent,
      'receita_por_entrega', CASE WHEN v_ent > 0 THEN round(v_rec / v_ent, 2) ELSE NULL END,
      'reconcilia',          v_recon
    );
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'company_id', p_company_id,
    'meses', v_meses,
    'periodo_ref', v_ref,
    'linhas', v_linhas
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_receita_entrega_mensal(uuid, integer, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_receita_entrega_mensal(uuid, integer, date) TO authenticated, service_role;

-- RD-95: "?" do gráfico "Receita por entrega por mês".
INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT '/dashboard/pm/rentabilidade','pm.receita_entrega.por_mes','Receita por entrega','pm',10,'Receita por entrega por mês','publicado',1,
  'Não se preenche — é um gráfico de leitura. Cada mês mostra a receita recorrente (MRR) dividida pelo total de entregas (jobs não cancelados) daquele mês.',
  'Acrescenta a dimensão por MÊS à receita por entrega (que já aparece por serviço e por cliente/fee): mostra se cada entrega vem rendendo mais ou menos com o tempo. Receita por entrega alta num mês de poucas entregas e baixa num mês de muitas entregas é o esperado — o fee é fixo e se dilui no volume.',
  'Outubro: 29 entregas → R$ 603 por entrega. Novembro: 3 entregas → R$ 5.833 por entrega (menos volume, cada peça "custou" mais do fee).',
  'Ler a receita por entrega como preço: ela é o fee do mês repartido pelo volume, não o valor cobrado por peça. Mês sem entrega aparece como "—" (sem base), nunca zero.'
ON CONFLICT (chave) DO NOTHING;
