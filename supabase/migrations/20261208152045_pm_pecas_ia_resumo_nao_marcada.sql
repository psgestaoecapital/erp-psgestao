-- P&M · tela 134 (req 06426fda) · Produtividade 5× — separar "não marcada" de "sem IA"
--
-- Problema (auditoria rodada 37): fn_pm_pecas_ia_resumo contava a peça SEM marca (feita_com_ia IS NULL)
-- como "sem IA" (COALESCE(feita_com_ia,false)). Isso distorce o ganho real: uma peça que ninguém marcou
-- ainda não é prova de que foi feita sem IA.
--
-- Correção: três baldes honestos — com IA (IS TRUE), sem IA (IS FALSE) e NÃO MARCADA (IS NULL).
-- O indicador do painel passa a medir o % com IA só sobre as peças MARCADAS (com + sem), e a não marcada
-- aparece à parte para a agência saber quanto ainda falta marcar.
--
-- ADITIVA (RD-52): CREATE OR REPLACE da mesma função (mesma assinatura, SECURITY DEFINER, guarda
-- fn_agency_assert); acrescenta o campo nao_marcada ao JSON sem remover com_ia/sem_ia/total. Sem DDL de
-- estrutura, sem RLS/grant novos (CREATE OR REPLACE preserva privilégios; REVOKE/GRANT reafirmados abaixo).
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
  v_com integer;
  v_sem integer;
  v_nm  integer;
BEGIN
  PERFORM public.fn_agency_assert(p_company_id);

  SELECT
    count(*) FILTER (WHERE feita_com_ia IS TRUE),
    count(*) FILTER (WHERE feita_com_ia IS FALSE),
    count(*) FILTER (WHERE feita_com_ia IS NULL)
  INTO v_com, v_sem, v_nm
  FROM public.agency_job_peca_final
  WHERE company_id = p_company_id
    AND created_at::date >= p_desde
    AND created_at::date <= p_ate;

  v_com := COALESCE(v_com, 0);
  v_sem := COALESCE(v_sem, 0);
  v_nm  := COALESCE(v_nm, 0);

  RETURN jsonb_build_object(
    'ok', true,
    'com_ia', v_com,
    'sem_ia', v_sem,          -- agora SÓ feita_com_ia IS FALSE (não inclui mais a não marcada)
    'nao_marcada', v_nm,      -- feita_com_ia IS NULL — peça ainda sem marca
    'marcadas', v_com + v_sem,-- base para o % de ganho (exclui a não marcada)
    'total', v_com + v_sem + v_nm
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_pm_pecas_ia_resumo(uuid, date, date) TO authenticated;

-- Ajuda ("?") do indicador — texto atualizado para a peça não marcada (idempotente por chave).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.prod5x.pecas_ia',
  '/dashboard/pm/produtividade-5x', 'Produtividade 5×', 'Peças com IA',
  'Indicador de leitura (não se preenche aqui): das peças finais do período, quantas foram marcadas "feita com IA", quantas "sem IA" e quantas ainda estão SEM marca. A marca por peça é feita no bloco "Peças finais" do job, na Pauta.',
  'Mostra quanto da produção já é apoiada por IA — o % é sobre as peças MARCADAS (com + sem), para a peça ainda sem marca não distorcer o ganho. A meta de produtividade 5× conta com a IA ampliando a entrega da equipe.',
  '12 peças com IA de 18 marcadas (67%); 5 peças ainda sem marca.',
  'Achar que a peça sem marca é "sem IA": ela só não foi marcada ainda. Marque cada peça na Pauta para o indicador ficar fiel.',
  'pm', 35, 2, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota            = EXCLUDED.rota,
  grupo           = EXCLUDED.grupo,
  rotulo          = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve  = EXCLUDED.para_que_serve,
  exemplo         = EXCLUDED.exemplo,
  erro_comum      = EXCLUDED.erro_comum,
  vertical        = EXCLUDED.vertical,
  versao          = EXCLUDED.versao,
  status          = EXCLUDED.status,
  atualizado_em   = now();
