-- P&M · tela 134 (req 06426fda) · peça final "feita com IA / sem IA"
--
-- A coluna agency_job_peca_final.feita_com_ia já existe (banco, entregue antes), mas nenhuma tela a usa.
-- Esta fatia a torna visível e editável na peça final (bloco "Peças finais" do job, na Pauta):
--   1) fn_agency_pecas_job_listar passa a devolver feita_com_ia (CREATE OR REPLACE — sem outra mudança);
--   2) RPC guardada fn_agency_peca_final_marcar_ia para marcar/desmarcar a peça;
--   3) ajuda ("?") do novo controle (RD-95).
--
-- ADITIVA/IDEMPOTENTE no efeito (RD-52): não cria/altera estrutura, RLS nem grant; não escreve em dado de cliente
-- (a marcação é feita pelo usuário em tempo real, pela RPC guardada). CREATE OR REPLACE preserva os privilégios.
-- Code: desenvolvedor_5_g

-- 1) Listagem das peças finais passa a incluir feita_com_ia (mesma guarda e ordenação de antes).
CREATE OR REPLACE FUNCTION public.fn_agency_pecas_job_listar(p_job_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_itens jsonb;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_jobs WHERE id = p_job_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Job não encontrado.');
  END IF;
  IF NOT public.is_admin() AND v_company NOT IN (SELECT public.get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a este job.');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', id, 'versao', versao, 'titulo', titulo, 'descricao', COALESCE(descricao, ''),
           'link_nuvem', link_nuvem, 'arquivo_nome', COALESCE(arquivo_nome, ''),
           'aprovado_por', COALESCE(aprovado_por, ''), 'aprovado_em', aprovado_em,
           'feita_com_ia', COALESCE(feita_com_ia, false)
         ) ORDER BY versao DESC), '[]'::jsonb)
    INTO v_itens
    FROM public.agency_job_peca_final WHERE job_id = p_job_id;

  RETURN jsonb_build_object('ok', true, 'job_id', p_job_id, 'pecas', v_itens);
END;
$function$;

-- Reafirma a guarda de acesso da função recriada (SECURITY DEFINER nunca aberta ao anon — check-fn-guards).
REVOKE ALL ON FUNCTION public.fn_agency_pecas_job_listar(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_pecas_job_listar(uuid) TO authenticated;

-- 2) Marca/desmarca a peça como "feita com IA". Valida a empresa da peça por fn_agency_assert.
CREATE OR REPLACE FUNCTION public.fn_agency_peca_final_marcar_ia(
  p_peca_id uuid,
  p_feita_com_ia boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM public.agency_job_peca_final WHERE id = p_peca_id;
  IF v_company IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Peça final não encontrada (recarregue o job).');
  END IF;
  PERFORM public.fn_agency_assert(v_company);

  UPDATE public.agency_job_peca_final
     SET feita_com_ia = COALESCE(p_feita_com_ia, false)
   WHERE id = p_peca_id AND company_id = v_company;

  RETURN jsonb_build_object('ok', true, 'id', p_peca_id, 'feita_com_ia', COALESCE(p_feita_com_ia, false));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_agency_peca_final_marcar_ia(uuid, boolean) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_agency_peca_final_marcar_ia(uuid, boolean) TO authenticated;

-- 3) Ajuda ("?") do marcador (RD-95) — idempotente por chave.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.pauta.peca_feita_ia',
  '/dashboard/pm/pauta', 'Pauta · Peças finais', 'Feita com IA',
  'Marque quando a peça final foi produzida com apoio de inteligência artificial (geração de imagem, texto, vídeo etc.). Desmarque se foi feita sem IA.',
  'Registra, por peça, se houve uso de IA. Serve para a agência medir quanto da produção já é apoiada por IA (aparece no painel de Produtividade: com IA × sem IA).',
  'Marcar "feita com IA" num banner gerado por IA de imagem; deixar sem marca numa arte feita só no editor.',
  'Marcar por engano a peça inteira quando só parte usou IA — use o critério da agência; a marca é por peça final.',
  'pm', 34, 1, 'publicado')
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
