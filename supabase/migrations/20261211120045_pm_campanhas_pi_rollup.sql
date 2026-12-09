-- P&M · tela 118 Campanhas · req c454ac85 (fatia 2a): PIs de mídia entram no resultado da campanha.
-- Hoje o rollup da campanha soma só os jobs. Os PIs de mídia (agency_pi) já podem ser ligados à
-- campanha (coluna agency_pi.campanha_id, seletor na tela de Mídia), mas a comissão de agência deles
-- não aparecia no custo/resultado da campanha. Esta migration:
--   1) recria fn_agency_campanhas_rollup para somar a COMISSÃO DE AGÊNCIA dos PIs ligados à receita
--      (o valor líquido é repasse ao veículo, não é receita da agência — RD-38) e expõe n_pis/pi_comissao;
--   2) atualiza a ajuda "?" (RD-95) das colunas/indicadores afetados e cria a chave da coluna de PIs;
--   3) SEMENTE SÓ-DEMO (guardada por companies.is_demo): liga 1 PI à campanha "Verão 2026" da DEMO P&M
--      para a tela provar o número de ponta a ponta (não toca nenhum dado de cliente real).
-- Aditiva: nenhuma coluna removida, nenhuma estrutura alterada; só CREATE OR REPLACE da função + ajuda + seed demo.
-- SUPERSET da #7893/contato-herdado (migration 20261211070045): preserva contato, responsavel_id e
-- responsavel_nome que o rollup da main já devolve (edição vem preenchida) — esta migration recria a MESMA
-- função e aplica DEPOIS na ordem do ledger, então precisa manter todas as colunas vivas e só ACRESCENTAR
-- n_pis/pi_comissao e a comissão do PI na receita/resultado.

-- 1) Rollup agora soma a comissão de agência dos PIs ligados (mantendo contato/responsável) ------------
CREATE OR REPLACE FUNCTION public.fn_agency_campanhas_rollup(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.inicio DESC NULLS LAST, t.nome), '[]'::jsonb)
    INTO v_arr
  FROM (
    SELECT c.id, c.nome, c.cliente_id, c.inicio, c.fim, c.status, c.objetivo, c.contato, c.responsavel_id,
           COALESCE(NULLIF(btrim(ru.full_name), ''), ru.email)        AS responsavel_nome,
           COALESCE(c.orcamento, 0)                                   AS orcamento,
           cl.nome                                                    AS cliente_nome,
           COALESCE(j.n_jobs, 0)                                      AS n_jobs,
           COALESCE(pi.n_pis, 0)                                      AS n_pis,
           COALESCE(pi.pi_comissao, 0)                                AS pi_comissao,
           COALESCE(j.receita, 0) + COALESCE(pi.pi_comissao, 0)       AS receita,
           COALESCE(j.custo, 0)                                       AS custo,
           (COALESCE(j.receita, 0) + COALESCE(pi.pi_comissao, 0))
             - COALESCE(j.custo, 0)                                   AS resultado,
           COALESCE(j.horas_estimadas, 0)                             AS horas_estimadas,
           COALESCE(j.horas_realizadas, 0)                            AS horas_realizadas
    FROM agency_campanhas c
    LEFT JOIN agency_clientes cl ON cl.id = c.cliente_id
    LEFT JOIN users ru ON ru.id = c.responsavel_id
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_jobs,
             sum(COALESCE(jb.valor_job, 0))                        AS receita,
             sum(COALESCE(jb.custo_real, jb.custo_estimado, 0))    AS custo,
             sum(COALESCE(jb.horas_estimadas, 0))                  AS horas_estimadas,
             sum(COALESCE(jb.horas_realizadas, 0))                 AS horas_realizadas
      FROM agency_jobs jb
      WHERE jb.campanha_id = c.id AND jb.company_id = c.company_id AND jb.excluido_em IS NULL
    ) j ON true
    LEFT JOIN LATERAL (
      SELECT count(*)                                              AS n_pis,
             sum(COALESCE(p.valor_comissao, 0))                    AS pi_comissao
      FROM agency_pi p
      WHERE p.campanha_id = c.id AND p.company_id = c.company_id AND p.excluido_em IS NULL
    ) pi ON true
    WHERE c.company_id = p_company_id AND c.excluido_em IS NULL
  ) t;

  RETURN jsonb_build_object('ok', true, 'campanhas', v_arr);
END $function$;

-- 2) Ajuda "?" (RD-95): coluna de PIs nova + textos que agora citam a comissão dos PIs ----------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, vertical, status)
SELECT v.chave, '/dashboard/pm/campanhas', 'Campanhas', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, 'pm', 'publicado'
FROM (VALUES
  ('pm.campanhas.col_pis', 'PIs de mídia', 'Número calculado; não se preenche.',
   'Quantos pedidos de inserção (PI) de mídia estão ligados à campanha. A comissão de agência deles entra na receita.',
   '2 PIs', 'Ligue o PI à campanha na tela de Mídia para ele contar aqui.', 9)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO UPDATE
   SET rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
       para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo,
       erro_comum = EXCLUDED.erro_comum, status = 'publicado';

UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Soma do valor dos jobs mais a comissão de agência dos PIs de mídia ligados.'
 WHERE chave = 'pm.campanhas.kpi_receita';
UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Receita (jobs + comissão dos PIs) menos o custo dos jobs ligados — o lucro das campanhas.'
 WHERE chave = 'pm.campanhas.kpi_resultado';
UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Soma do valor dos jobs mais a comissão de agência dos PIs de mídia ligados.'
 WHERE chave = 'pm.campanhas.col_receita';
UPDATE public.erp_ajuda_campo
   SET para_que_serve = 'Receita (jobs + comissão dos PIs) menos o custo dos jobs da campanha.'
 WHERE chave = 'pm.campanhas.col_resultado';

-- 3) Semente SÓ-DEMO: 1 PI ligado à campanha "Verão 2026" da Agência (P&M) - DEMO ---------------------
--    Guardada por companies.is_demo = true; id fixo + ON CONFLICT torna idempotente. Nunca toca cliente real.
INSERT INTO public.agency_pi
  (id, company_id, numero, veiculo, praca, formato, periodo_inicio, periodo_fim,
   valor_bruto, valor_desconto, valor_comissao, valor_liquido, cliente_id, campanha_id, observacao)
SELECT
  'b0cafe00-0000-4000-a000-00000000c181'::uuid,
  c.company_id, 'PI-DEMO-0001', 'Portal Demonstração', 'Nacional', 'Banner display',
  c.inicio, c.fim,
  10000, 0, 2000, 8000, c.cliente_id, c.id,
  'PI de exemplo (DEMO) ligado à campanha para demonstrar a comissão de agência no resultado.'
FROM public.agency_campanhas c
JOIN public.companies co ON co.id = c.company_id AND co.is_demo = true
WHERE c.id = 'b0cafe00-0000-4000-a000-000000000c18'::uuid
ON CONFLICT (id) DO NOTHING;

-- Guarda de segurança (check_fn_guards): a função é SECURITY DEFINER; fecha o acesso direto por anon
-- e garante o EXECUTE só a authenticated (RLS/guarda interna já confere empresa e admin).
REVOKE ALL ON FUNCTION public.fn_agency_campanhas_rollup(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_agency_campanhas_rollup(uuid) TO authenticated;
