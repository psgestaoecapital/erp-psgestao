-- pm · tela 115 · req d53d6b08 — "checklist por serviço" (parte independente da
-- produtividade ponderada).
--
-- O painel de produtividade (tela 115) precisa mostrar, por serviço ativo, o
-- checklist das etapas que o serviço exige. As etapas já existem em
-- agency_servico_etapa (CRUD por fn_agency_servico_etapa_*), mas só havia leitura
-- UM serviço por vez (fn_agency_servico_etapa_listar(company, servico_id)). O
-- painel precisa de TODOS os serviços de uma vez, cada um com seu checklist.
--
-- Esta função é o leitor AGREGADO: para cada serviço ativo da empresa
-- (ativo = true, deleted_at IS NULL), devolve o checklist (etapas ordenadas) e
-- o total de etapas. Leitura pura (STABLE): não grava nada, não move dinheiro.
--
-- Aditiva: função NOVA, nenhuma tabela/coluna nova, nenhum dado alterado.
-- Guarda de empresa por fn_agency_assert (fail-closed) e REVOKE anon/PUBLIC.
--
-- PROVA RD-38 (DEMO P&M b0700000-0000-4000-a000-000000000002):
--   serviços ativos = 8 ; etapas = 48 ; serviços com checklist = 8.
--   O agregado devolve n_servicos = 8 e soma(total_etapas) = 48 — idêntico.

CREATE OR REPLACE FUNCTION public.fn_pm_servico_checklist(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT COALESCE(jsonb_agg(
           jsonb_build_object(
             'servico_id',   s.id,
             'servico',      s.nome,
             'tipo',         s.tipo,
             'area',         s.area,
             'ordem',        s.ordem,
             'etapas',       COALESCE((
               SELECT jsonb_agg(
                        jsonb_build_object(
                          'id',          e.id,
                          'nome',        e.nome,
                          'descricao',   e.descricao,
                          'ordem',       e.ordem,
                          'medir_tempo', e.medir_tempo
                        ) ORDER BY e.ordem, e.criado_em)
                 FROM public.agency_servico_etapa e
                WHERE e.company_id = s.company_id
                  AND e.servico_id = s.id
             ), '[]'::jsonb),
             'total_etapas', (
               SELECT COUNT(*)
                 FROM public.agency_servico_etapa e
                WHERE e.company_id = s.company_id
                  AND e.servico_id = s.id
             )
           ) ORDER BY s.ordem NULLS LAST, s.nome
         ), '[]'::jsonb)
    INTO v
    FROM public.agency_servico s
   WHERE s.company_id = p_company_id
     AND s.ativo
     AND s.deleted_at IS NULL;

  RETURN jsonb_build_object('ok', true, 'servicos', v);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_servico_checklist(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_servico_checklist(uuid) TO authenticated, service_role;
