-- P&M · tela 134 (req 06426fda) parte 2 · Produtividade 5× — contar peças com IA × sem IA
--
-- Complementa a marca por peça (feita_com_ia) com o agregado no painel de Produtividade 5×:
-- quantas peças finais do período foram feitas COM IA e quantas SEM. RPC aditiva e só-leitura,
-- guardada por fn_agency_assert; conta por created_at da peça final dentro do período.
-- ADITIVA (RD-52): não altera estrutura/RLS/grant existentes nem escreve dado.
-- Code: desenvolvedor_5_g

CREATE OR REPLACE FUNCTION public.fn_pm_pecas_ia_resumo(
  p_company_id uuid,
  p_desde date,
  p_ate date
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_com   integer;
  v_sem   integer;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT
    count(*) FILTER (WHERE COALESCE(feita_com_ia, false)),
    count(*) FILTER (WHERE NOT COALESCE(feita_com_ia, false))
  INTO v_com, v_sem
  FROM public.agency_job_peca_final
  WHERE company_id = p_company_id
    AND created_at::date >= p_desde
    AND created_at::date <= p_ate;

  RETURN jsonb_build_object(
    'ok', true,
    'com_ia', COALESCE(v_com, 0),
    'sem_ia', COALESCE(v_sem, 0),
    'total', COALESCE(v_com, 0) + COALESCE(v_sem, 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) TO authenticated;

-- Ajuda ("?") do indicador (RD-95) — idempotente por chave.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.prod5x.pecas_ia',
  '/dashboard/pm/produtividade-5x', 'Produtividade 5×', 'Peças com IA',
  'Indicador de leitura (não se preenche aqui): quantas peças finais do período foram marcadas como "feita com IA", e quantas sem. A marca por peça é feita no bloco "Peças finais" do job, na Pauta.',
  'Mostra quanto da produção de peças finais já é apoiada por inteligência artificial — a meta de produtividade 5× conta com a IA ampliando a entrega da equipe.',
  '12 peças com IA de 20 no mês (60%).',
  'Esperar 100% com IA logo de início: a marca depende de a equipe marcar cada peça na Pauta.',
  'pm', 35, 1, 'publicado')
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
