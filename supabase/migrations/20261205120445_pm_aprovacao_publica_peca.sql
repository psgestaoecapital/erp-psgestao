-- P&M · F4 (auditoria P&M 02/12) · página pública de aprovação mostra a PEÇA
-- A /p/aprovacao/[token] deixava o cliente aprovar SEM ver a arte/arquivo/versão: a RPC de leitura por token
-- (anon, SECURITY DEFINER) não devolvia a peça final. Esta migration só REESCREVE a função de LEITURA para,
-- além do que já devolvia, trazer a ÚLTIMA peça final do job (versão, título, descrição, link e arquivo).
-- Aditiva no comportamento (nenhum campo some), sem DDL de estrutura, sem tocar dado de empresa. O token continua
-- sendo a única chave e só expõe a peça do PRÓPRIO job (filtro por job_id + company_id).
-- ci-allow-anon: fn_pm_job_aprovacao_por_token — leitura PÚBLICA da aprovação por token (>=20 chars), SECURITY DEFINER
-- na lista ANON_APROVADAS (CEO); o token é a única chave e só expõe a peça do PRÓPRIO job (job_id + company_id).
CREATE OR REPLACE FUNCTION public.fn_pm_job_aprovacao_por_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id       uuid;
  v_comp     uuid;
  v_cli      uuid;
  v_titulo   text;
  v_numero   text;
  v_descr    text;
  v_valor    numeric;
  v_prazo    date;
  v_status   text;
  v_origem   text;
  v_por      text;
  v_em       timestamptz;
  v_aj_em    timestamptz;
  v_agencia  text;
  v_cliente  text;
  v_peca     jsonb;
BEGIN
  IF p_token IS NULL OR length(btrim(p_token)) < 20 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;
  SELECT id, company_id, cliente_id, titulo, numero, descricao, valor_job, data_prazo, status,
         aprovacao_origem, aprovado_por_cliente, aprovado_em_cliente, aprovacao_ajustes_em
    INTO v_id, v_comp, v_cli, v_titulo, v_numero, v_descr, v_valor, v_prazo, v_status,
         v_origem, v_por, v_em, v_aj_em
    FROM agency_jobs WHERE aprovacao_token = p_token AND excluido_em IS NULL;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'não encontrado');
  END IF;

  SELECT coalesce(nome_fantasia, razao_social, 'Agência') INTO v_agencia FROM companies WHERE id = v_comp;
  IF v_cli IS NOT NULL THEN
    SELECT coalesce(nome_fantasia, nome) INTO v_cliente FROM agency_clientes WHERE id = v_cli;
  END IF;

  -- F4: a ÚLTIMA peça final do job (maior versão) — só do próprio job, nunca de outro.
  SELECT jsonb_build_object(
           'versao', p.versao, 'titulo', p.titulo, 'descricao', p.descricao,
           'link_nuvem', p.link_nuvem, 'arquivo_nome', p.arquivo_nome)
    INTO v_peca
    FROM agency_job_peca_final p
   WHERE p.job_id = v_id AND p.company_id = v_comp
   ORDER BY p.versao DESC NULLS LAST, p.created_at DESC
   LIMIT 1;

  RETURN jsonb_build_object('ok', true,
    'agencia', v_agencia, 'cliente', coalesce(v_cliente, ''),
    'titulo', v_titulo, 'numero', v_numero, 'descricao', v_descr,
    'valor', v_valor, 'prazo', v_prazo, 'status', v_status,
    'origem', v_origem, 'aprovado_por', v_por, 'aprovado_em', v_em, 'ajustes_em', v_aj_em,
    'peca', v_peca,
    'disponivel', (v_status = 'em_aprovacao'),
    'ja_aprovado', (v_status = 'publicado' AND v_origem = 'cliente'));
END;
$function$;
