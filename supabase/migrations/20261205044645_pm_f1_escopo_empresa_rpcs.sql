-- P&M · P0 escopo/LGPD (Eng. Chefe 02/12, auditoria tela a tela · F1)
--
-- SINTOMA: com a DEMO P&M selecionada, /dashboard/pm/contratado-realizado e a Biblioteca de peças
--   listavam contratos/peças da agência piloto (clientes reais). As RPCs de LISTA somavam TODAS as
--   empresas do usuário (public.get_user_company_ids()) por não receberem a empresa selecionada.
--
-- CORREÇÃO: as duas RPCs passam a EXIGIR p_company_id, validado por fn__guarda_empresa, e escopam
--   tudo a essa empresa (nunca mais get_user_company_ids). O DROP da assinatura antiga é obrigatório:
--   só CREATE OR REPLACE deixaria a versão SEM empresa como overload ainda chamável pelo PostgREST
--   (o vazamento continuaria). O front passa a empresa selecionada (ps_empresa_sel).
--
-- Aditiva no sentido de DADO (não cria/altera tabela; só a definição das funções). Idempotente.
-- Sem p_company_id → erro em português (não vaza nada). REVOKE anon/PUBLIC; guarda de empresa.

-- ── fn_pm_contratado_realizado ───────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.fn_pm_contratado_realizado(date, uuid);
CREATE OR REPLACE FUNCTION public.fn_pm_contratado_realizado(
  p_company_id uuid, p_mes date DEFAULT NULL, p_cliente_id uuid DEFAULT NULL)
 RETURNS TABLE(contrato_id uuid, item_id uuid, cliente_id uuid, cliente_nome text, tipo_servico text, servico_id uuid, servico_nome text, unidade text, periodicidade text, contratado numeric, realizado bigint, saldo numeric, pct numeric, status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Selecione uma empresa para ver o contratado × realizado.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);

  RETURN QUERY
  WITH esc AS (SELECT COALESCE(p_mes, date_trunc('month', current_date)::date) AS mes),
  itens AS (
    SELECT ci.id item_id, ci.contrato_id, ct.cliente_id,
           COALESCE(cli.nome_fantasia, cli.nome, 'Cliente') cliente_nome,
           ci.tipo_servico, ci.servico_id, sv.nome servico_nome,
           ci.unidade, ci.periodicidade, ci.quantidade_contratada
    FROM agency_contrato_itens ci
    JOIN agency_contratos ct ON ct.id = ci.contrato_id
    LEFT JOIN agency_clientes cli ON cli.id = ct.cliente_id
    LEFT JOIN agency_servico sv ON sv.id = ci.servico_id
    WHERE ci.company_id = p_company_id
      AND (p_cliente_id IS NULL OR ct.cliente_id = p_cliente_id)),
  real AS (
    SELECT i.item_id, count(j.id) qtd
    FROM itens i
    LEFT JOIN agency_jobs j
      ON j.contrato_id = i.contrato_id
     AND j.company_id = p_company_id
     AND j.excluido_em IS NULL
     AND ((i.servico_id IS NOT NULL AND j.servico_id = i.servico_id)
       OR (i.servico_id IS NULL AND j.tipo = i.tipo_servico))
     AND (lower(COALESCE(i.periodicidade, 'mensal')) IN ('unico', 'único', 'projeto', 'sob_demanda', 'sob demanda')
       OR date_trunc('month', COALESCE(j.data_entrega, j.data_prazo, j.data_inicio))
            = (SELECT mes FROM esc))
    GROUP BY i.item_id)
  SELECT i.contrato_id, i.item_id, i.cliente_id, i.cliente_nome, i.tipo_servico, i.servico_id, i.servico_nome,
         i.unidade, i.periodicidade,
         i.quantidade_contratada, COALESCE(r.qtd, 0)::bigint,
         (i.quantidade_contratada - COALESCE(r.qtd, 0))::numeric,
         CASE WHEN COALESCE(i.quantidade_contratada, 0) > 0
              THEN round(COALESCE(r.qtd, 0) * 100.0 / i.quantidade_contratada, 0) ELSE NULL END,
         CASE WHEN COALESCE(r.qtd, 0) > COALESCE(i.quantidade_contratada, 0) THEN 'estourado'
              WHEN COALESCE(i.quantidade_contratada, 0) > 0
                   AND COALESCE(r.qtd, 0) >= 0.8 * i.quantidade_contratada THEN 'atencao'
              ELSE 'ok' END
  FROM itens i LEFT JOIN real r ON r.item_id = i.item_id
  ORDER BY i.cliente_nome, i.servico_nome NULLS LAST, i.tipo_servico;
END $function$;
REVOKE ALL ON FUNCTION public.fn_pm_contratado_realizado(uuid, date, uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_contratado_realizado(uuid, date, uuid) TO authenticated;

-- ── fn_agency_biblioteca_pecas_listar ────────────────────────────────────────
DROP FUNCTION IF EXISTS public.fn_agency_biblioteca_pecas_listar(uuid);
CREATE OR REPLACE FUNCTION public.fn_agency_biblioteca_pecas_listar(
  p_company_id uuid, p_cliente_id uuid DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pecas    jsonb;
  v_clientes jsonb;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Selecione uma empresa para ver a biblioteca de peças.' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fn__guarda_empresa(p_company_id);

  -- peças finais dos jobs DESTA empresa (histórico vivo: todas as versões), opcionalmente de um cliente
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', pf.id,
           'job_id', pf.job_id,
           'job_titulo', COALESCE(NULLIF(btrim(j.titulo), ''), j.numero, 'Job'),
           'cliente_id', j.cliente_id,
           'cliente_nome', COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), 'Sem cliente'),
           'versao', pf.versao,
           'titulo', pf.titulo,
           'descricao', COALESCE(pf.descricao, ''),
           'link_nuvem', pf.link_nuvem,
           'arquivo_nome', COALESCE(pf.arquivo_nome, ''),
           'aprovado_por', COALESCE(pf.aprovado_por, ''),
           'aprovado_em', pf.aprovado_em
         ) ORDER BY c.nome NULLS LAST, j.titulo NULLS LAST, pf.versao DESC), '[]'::jsonb)
    INTO v_pecas
    FROM public.agency_job_peca_final pf
    JOIN public.agency_jobs j   ON j.id = pf.job_id AND j.excluido_em IS NULL
    LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.excluido_em IS NULL
   WHERE pf.company_id = p_company_id
     AND (p_cliente_id IS NULL OR j.cliente_id = p_cliente_id);

  -- clientes que têm pelo menos uma peça final (monta o filtro sem outra chamada)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.cliente_id, 'nome', t.nome) ORDER BY t.nome), '[]'::jsonb)
    INTO v_clientes
    FROM (
      SELECT DISTINCT j.cliente_id,
             COALESCE(NULLIF(btrim(c.nome), ''), NULLIF(btrim(c.nome_fantasia), ''), 'Sem cliente') AS nome
        FROM public.agency_job_peca_final pf
        JOIN public.agency_jobs j   ON j.id = pf.job_id AND j.excluido_em IS NULL
        LEFT JOIN public.agency_clientes c ON c.id = j.cliente_id AND c.excluido_em IS NULL
       WHERE pf.company_id = p_company_id
         AND j.cliente_id IS NOT NULL
    ) t;

  RETURN jsonb_build_object('ok', true, 'pecas', v_pecas, 'clientes', v_clientes);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid, uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_biblioteca_pecas_listar(uuid, uuid) TO authenticated;
