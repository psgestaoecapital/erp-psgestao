-- P&M · tela 126 (req 4313d344 · fatia 2 · banco) · Planejamento de campanha por objetivo (SÓ LEITURA).
--
-- Complementa o lead scoring (#8066) com o lado de planejamento: para cada campanha (agency_campanhas), um
-- resumo determinístico — objetivo, período, orçamento, dias restantes e quantos leads entraram na janela da
-- campanha (agency_leads por criado_em), mais o custo por lead estimado. Nenhuma IA paga (RD-42), nenhum
-- envio. É base para o painel de automação de marketing da P&M.
--
-- ADITIVA (RD-52): cria apenas uma função SÓ-LEITURA guardada por fn_agency_assert e a chave de ajuda "?"
-- (RD-95). Não altera estrutura/RLS/grant existentes nem escreve em dado de cliente.
-- Code: desenvolvedor_5_g

CREATE OR REPLACE FUNCTION public.fn_pm_campanha_planejamento(
  p_company_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_campanhas jsonb;
  v_n          integer;
  v_orc_total  numeric;
  v_leads_tot  integer;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  WITH c AS (
    SELECT
      ac.id,
      ac.nome,
      NULLIF(btrim(COALESCE(ac.objetivo, '')), '') AS objetivo,
      ac.status,
      ac.inicio,
      ac.fim,
      COALESCE(ac.orcamento, 0)::numeric AS orcamento,
      CASE WHEN ac.inicio IS NOT NULL AND ac.fim IS NOT NULL AND ac.fim >= ac.inicio
           THEN (ac.fim - ac.inicio + 1) ELSE NULL END AS dias_total,
      CASE WHEN ac.fim IS NOT NULL THEN GREATEST(0, (ac.fim - CURRENT_DATE)) ELSE NULL END AS dias_restantes,
      (
        SELECT count(*)::int
        FROM public.agency_leads l
        WHERE l.company_id = p_company_id
          AND l.deleted_at IS NULL
          AND ac.inicio IS NOT NULL AND ac.fim IS NOT NULL
          AND l.criado_em::date BETWEEN ac.inicio AND ac.fim
      ) AS leads_janela
    FROM public.agency_campanhas ac
    WHERE ac.company_id = p_company_id
      AND ac.excluido_em IS NULL
  )
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'nome', c.nome,
        'objetivo', c.objetivo,
        'status', c.status,
        'inicio', c.inicio,
        'fim', c.fim,
        'orcamento', c.orcamento,
        'dias_total', c.dias_total,
        'dias_restantes', c.dias_restantes,
        'leads_janela', c.leads_janela,
        'custo_por_lead', CASE WHEN c.leads_janela > 0
                               THEN round(c.orcamento / c.leads_janela, 2)
                               ELSE NULL END
      )
      ORDER BY c.inicio NULLS LAST, c.nome
    ), '[]'::jsonb),
    count(*)::int,
    COALESCE(sum(c.orcamento), 0)::numeric,
    COALESCE(sum(c.leads_janela), 0)::int
  INTO v_campanhas, v_n, v_orc_total, v_leads_tot
  FROM c;

  RETURN jsonb_build_object(
    'ok', true,
    'campanhas', v_campanhas,
    'totais', jsonb_build_object(
      'n_campanhas', v_n,
      'orcamento_total', v_orc_total,
      'leads_total', v_leads_tot
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_campanha_planejamento(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_campanha_planejamento(uuid) TO authenticated;

-- Ajuda ("?") do indicador de planejamento (RD-95) — idempotente por chave.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.campanha.planejamento',
  '/dashboard/pm/leads', 'Campanhas · Planejamento', 'Planejamento por objetivo',
  'Você não preenche nada aqui: é um resumo que o sistema monta a partir das suas campanhas (objetivo, período e orçamento) e dos leads que entraram na janela de cada uma.',
  'Mostra, para cada campanha, o objetivo, quanto tempo ainda resta, o orçamento e quantos leads chegaram no período — e o custo por lead estimado. Serve para planejar onde investir por objetivo, sem depender de IA paga.',
  'Campanha de 50 dias, R$ 35.000, 13 dias restantes, 1 lead na janela → custo por lead R$ 35.000: sinal para revisar a captação antes de a campanha terminar.',
  'Ler o custo por lead como número final: ele só conta leads cadastrados no funil dentro das datas da campanha; leads sem data na janela ou ainda não cadastrados não entram.',
  'pm', 8, 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  status          = EXCLUDED.status,
  atualizado_em   = now();
