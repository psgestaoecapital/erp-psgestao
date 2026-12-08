-- P&M · tela 128 (Briefings) · req t128 "Contexto do cliente sempre puxado no briefing:
--  kit da marca, histórico de jobs aprovados e entregues" (status PARCIAL → fatia 1: banco).
--
-- Hoje o editor de briefing já traz o escopo do fee (fn_pm_briefing_disponiveis), mas NÃO
-- mostra o CONTEXTO do cliente — quem vai escrever o briefing não vê o tom de voz, as cores,
-- os termos da marca nem o que já foi entregue para aquele cliente. Esta RPC entrega esse
-- contexto numa só chamada (padrão BI: nunca por linha), para o editor de briefing pré-carregar.
--
-- Aditiva (RD-55): função NOVA, nenhum consumidor existente alterado → zero regressão. O WIRING
-- da tela vem na fatia 2 (front). Reusa a FONTE ÚNICA do kit (fn_agency_marca_ler) e os status
-- finais reais do job no P&M (concluida/publicado = entregue/aprovado; não existe status
-- "aprovado" em agency_jobs — provado no dado da DEMO P&M).
--
-- SECURITY DEFINER com guarda multitenant fail-closed (mesma régua de fn_agency_marca_ler:
-- resolve a empresa pelo cliente e exige que o usuário seja da empresa ou admin), search_path
-- fixo, STABLE (só leitura), REVOKE anon/PUBLIC.
--
-- RD-38 (prova no dado real, DEMO P&M b0700000-...-a000-...0002):
--   • cliente "Café Serra Azul" (9c62b44a-...): tem_kit=true (tom de voz + 3 cores) e
--     1 entrega ("Stories — enquete do sabor da semana", publicado, data_entrega 2026-11-28).
--   • cliente sem kit (ex.: "Pet Amigo"): tem_kit=false, kit com defaults vazios, entregas=[].

CREATE OR REPLACE FUNCTION public.fn_pm_briefing_contexto(
  p_cliente_id uuid,
  p_limite     integer DEFAULT 8
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_kit     jsonb;
  v_hist    jsonb;
BEGIN
  IF p_cliente_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Informe o cliente para carregar o contexto do briefing.');
  END IF;

  -- mesma régua de fn_agency_marca_ler: empresa vem do cliente, acesso fail-closed
  SELECT company_id INTO v_company
    FROM public.agency_clientes
   WHERE id = p_cliente_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Cliente não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este cliente.');
  END IF;

  -- 1) kit da marca: FONTE ÚNICA (não reimplementa o shape; delega ao leitor do kit)
  v_kit := public.fn_agency_marca_ler(p_cliente_id);

  -- 2) histórico de trabalhos entregues/aprovados do cliente (status final real: concluida/publicado)
  SELECT COALESCE(jsonb_agg(h ORDER BY h_ord DESC), '[]'::jsonb)
    INTO v_hist
  FROM (
    SELECT jsonb_build_object(
             'job_id',       j.id,
             'titulo',       j.titulo,
             'tipo',         j.tipo,
             'status',       j.status,
             'data_entrega', j.data_entrega
           ) AS h,
           COALESCE(j.data_entrega, j.updated_at::date) AS h_ord
      FROM public.agency_jobs j
     WHERE j.cliente_id = p_cliente_id
       AND j.excluido_em IS NULL
       AND j.status IN ('concluida','publicado')
     ORDER BY COALESCE(j.data_entrega, j.updated_at::date) DESC
     LIMIT GREATEST(COALESCE(p_limite, 8), 1)
  ) s;

  RETURN jsonb_build_object(
    'ok',                 true,
    'cliente_id',         p_cliente_id,
    'kit',                v_kit,
    'tem_kit',            COALESCE((v_kit->>'existe')::boolean, false),
    'entregas_aprovadas', v_hist,
    'n_entregas',         jsonb_array_length(v_hist)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_briefing_contexto(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_briefing_contexto(uuid, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_pm_briefing_contexto(uuid, integer) IS
  'P&M tela 128 (Briefings): contexto do cliente para pré-carregar o briefing — kit da marca (fn_agency_marca_ler) + histórico de entregas aprovadas/publicadas (concluida/publicado). Uma chamada por cliente (padrão BI). Guarda multitenant fail-closed.';

-- RD-95: "?" do bloco "Contexto do cliente" do editor de briefing (/dashboard/pm/briefings).
-- Texto no banco; a UI (fatia 2) reusa esta chave.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/briefings', 'pm', 'publicado'
FROM (VALUES
 ('pm.briefing.contexto_cliente', 'Briefing · Contexto do cliente', 'Contexto do cliente',
  'Não é um campo de digitar: é o que o sistema já sabe do cliente e traz pronto — o kit da marca (tom de voz, cores, fontes, termos obrigatórios e proibidos) e as últimas entregas aprovadas.',
  'Dá ao redator o contexto da marca sem procurar em outro lugar: escrever e aprovar a peça no tom certo e aproveitando o que já funcionou com aquele cliente.',
  'Café Serra Azul: tom "acolhedor e caloroso", 3 cores da marca e a última entrega "Stories — enquete do sabor da semana".',
  'Começar o briefing sem olhar o contexto e fugir do tom de voz ou repetir uma peça já entregue.',
  5)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
