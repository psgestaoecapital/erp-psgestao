-- P&M · tela 123 · req 2100bc4f (ref. mercado · aprovação multi-etapa com aprovador externo sem licença)
-- O cliente externo (sem login) abre o job pelo link e hoje SÓ consegue APROVAR
-- (fn_pm_job_aprovar_publico). Falta o outro lado da aprovação multi-etapa: PEDIR AJUSTES.
-- A versão interna (fn_pm_job_pedir_ajuste) exige auth.uid()/fn__guarda_empresa, então o
-- cliente anônimo não a alcança. Esta função espelha o GUARDA POR TOKEN de aprovar_publico
-- (a empresa e o job vêm do PRÓPRIO job casado pelo token, nunca de parâmetro do cliente) e
-- reaplica exatamente os efeitos de pedir_ajuste: nova rodada, decisão 'ajustar' e o job volta
-- a 'em_producao'. Aditiva: função NOVA, não altera nenhuma existente.
CREATE OR REPLACE FUNCTION public.fn_pm_job_pedir_ajuste_publico(
  p_token      text,
  p_motivo     text,
  p_nome       text DEFAULT NULL,
  p_ip         text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_id    uuid;
  v_comp  uuid;
  v_status text;
  v_rodada integer;
  v_numero text;
  v_now   timestamptz := now();
  v_nome  text;
  v_nova  integer;
  v_letra text;
BEGIN
  -- ci-sem-guarda: fn_pm_job_pedir_ajuste_publico — a guarda é o TOKEN do job (cliente é anon e
  -- não tem empresa); a empresa vem do PRÓPRIO job casado pelo token, nunca de parâmetro do cliente.
  SELECT id, company_id, status, rodada_ajuste, numero
    INTO v_id, v_comp, v_status, v_rodada, v_numero
    FROM agency_jobs WHERE aprovacao_token = p_token AND excluido_em IS NULL FOR UPDATE;
  IF v_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado',
      'mensagem', 'Não encontramos este trabalho. Peça um novo link à agência.');
  END IF;
  IF v_status <> 'em_aprovacao' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'indisponivel',
      'mensagem', 'Este trabalho não está mais aguardando a sua aprovação.');
  END IF;
  IF length(btrim(COALESCE(p_motivo, ''))) < 3 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio',
      'mensagem', 'Escreva o que precisa ser ajustado para a agência saber o que mudar.');
  END IF;

  v_nome  := coalesce(nullif(btrim(p_nome), ''), 'Cliente (link)');
  v_nova  := COALESCE(v_rodada, 0) + 1;
  v_letra := CASE WHEN v_nova > 26 THEN 'Z' ELSE chr(64 + v_nova) END;

  -- nova rodada de ajuste pedida pelo cliente (anon: criado_por fica nulo)
  INSERT INTO agency_job_rodadas (company_id, job_id, rodada, motivo, pedido_por, criado_por)
  VALUES (v_comp, v_id, v_nova, btrim(p_motivo), 'cliente', NULL)
  ON CONFLICT (job_id, rodada) DO UPDATE
    SET motivo = EXCLUDED.motivo, pedido_por = EXCLUDED.pedido_por,
        criado_por = EXCLUDED.criado_por, criado_em = now();

  -- a aprovação em aberto é fechada como 'ajustar' (decidido_por nulo = decisão veio pelo link)
  UPDATE agency_aprovacoes
     SET decisao = 'ajustar', decidido_em = v_now, decidido_por = NULL
   WHERE job_id = v_id AND decisao IS NULL;

  -- o job volta para produção, sem travas de espera
  UPDATE agency_jobs
     SET rodada_ajuste = v_nova, status = 'em_producao',
         aguardando_de = NULL, aguardando_motivo = NULL, aguardando_desde = NULL,
         updated_at = v_now
   WHERE id = v_id;

  -- rastro de auditoria (anon: user_id/email nulos), igual ao padrão de aprovar_publico
  INSERT INTO public.audit_log_global
    (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES
    (v_comp, NULL, NULL, 'agency_jobs', v_id::text, 'job_ajuste_pedido_cliente',
     jsonb_build_object('rodada', v_nova, 'letra', v_letra, 'por', v_nome,
                        'ip', p_ip, 'user_agent', left(coalesce(p_user_agent,''),400)));

  -- feed do job, para a agência ver o pedido do cliente na linha do tempo
  PERFORM public.fn__pm_job_registrar(v_comp, v_id,
    format('Ajuste %s pedido pelo cliente (link): %s', v_letra, btrim(p_motivo)));

  RETURN jsonb_build_object('ok', true, 'rodada', v_nova, 'letra', v_letra,
    'codigo', COALESCE(v_numero,'') || v_letra);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_job_pedir_ajuste_publico(text,text,text,text,text) FROM public;
GRANT EXECUTE ON FUNCTION public.fn_pm_job_pedir_ajuste_publico(text,text,text,text,text) TO anon, authenticated, service_role;
