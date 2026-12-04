-- P&M · Mídia / PI (tela 117) · req cc482b87 — Comprovante de veiculação.
-- Desbloqueio do Eng. Chefe (rodada 23, 04/12): aditivo em agency_pi para guardar o link do
-- checking/print (comprovante_url) e quando a peça efetivamente foi ao ar (veiculado_em), gravado
-- por RPC com guarda de empresa. NÃO cria bucket novo — é só um link que a agência cola.
-- Aditivo e idempotente: não mexe em dinheiro, RLS existente, nem dado de cliente.

-- 1) Colunas novas (aditivas) em agency_pi.
ALTER TABLE public.agency_pi
  ADD COLUMN IF NOT EXISTS comprovante_url text,
  ADD COLUMN IF NOT EXISTS veiculado_em    timestamptz;

COMMENT ON COLUMN public.agency_pi.comprovante_url IS 'Link do comprovante de veiculação (checking/print) do PI. Marca própria, sem bucket.';
COMMENT ON COLUMN public.agency_pi.veiculado_em    IS 'Quando a peça foi efetivamente veiculada (informado junto com o comprovante).';

-- 2) RPC guardada para gravar/limpar o comprovante do PI (guarda de empresa, rastro em audit_log_global).
CREATE OR REPLACE FUNCTION public.fn_pm_pi_comprovante(
  p_pi_id           uuid,
  p_comprovante_url text,
  p_veiculado_em    timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid     uuid := auth.uid();
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true),'') = '';
  v_pi      agency_pi%ROWTYPE;
  v_url     text := nullif(btrim(coalesce(p_comprovante_url, '')), '');
  v_venc    timestamptz;
BEGIN
  SELECT * INTO v_pi FROM agency_pi WHERE id = p_pi_id AND excluido_em IS NULL;
  IF v_pi.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT (v_interno OR auth.role() = 'service_role'
          OR v_pi.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;

  -- Link precisa ser http(s). Vazio limpa o comprovante (e a data junto).
  IF v_url IS NOT NULL AND v_url !~* '^https?://' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'url_invalida'); END IF;

  -- Data só quando há link; sem link, zera as duas pontas.
  v_venc := CASE WHEN v_url IS NULL THEN NULL ELSE COALESCE(p_veiculado_em, now()) END;

  UPDATE agency_pi
     SET comprovante_url = v_url,
         veiculado_em    = v_venc,
         atualizado_em   = now()
   WHERE id = p_pi_id;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_pi.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_pi', p_pi_id::text, 'pi_comprovante',
            jsonb_build_object('comprovante_url', v_pi.comprovante_url, 'veiculado_em', v_pi.veiculado_em),
            jsonb_build_object('comprovante_url', v_url, 'veiculado_em', v_venc));
  END IF;

  RETURN jsonb_build_object('ok', true, 'comprovante_url', v_url, 'veiculado_em', v_venc);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_pi_comprovante(uuid, text, timestamptz) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_pi_comprovante(uuid, text, timestamptz) TO authenticated, service_role;

-- 3) fn_pm_pi_listar passa a devolver o comprovante (mesma função, só +2 campos no JSON de cada PI).
CREATE OR REPLACE FUNCTION public.fn_pm_pi_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', pi.id, 'numero', pi.numero, 'veiculo', pi.veiculo, 'praca', pi.praca, 'formato', pi.formato,
           'periodo_inicio', pi.periodo_inicio, 'periodo_fim', pi.periodo_fim,
           'valor_bruto', pi.valor_bruto, 'valor_desconto', pi.valor_desconto,
           'valor_comissao', pi.valor_comissao, 'valor_liquido', pi.valor_liquido,
           'cliente_id', pi.cliente_id, 'cliente_nome', cli.nome,
           'campanha_id', pi.campanha_id, 'campanha_nome', cmp.nome,
           'job_id', pi.job_id, 'job_titulo', j.titulo,
           'observacao', pi.observacao, 'criado_em', pi.criado_em,
           'situacao', pi.situacao, 'autorizado_em', pi.autorizado_em,
           'pagar_id', pi.pagar_id, 'pagar_status', pg.status,
           'comprovante_url', pi.comprovante_url, 'veiculado_em', pi.veiculado_em)
           ORDER BY pi.criado_em DESC), '[]'::jsonb)
    INTO v_arr
  FROM agency_pi pi
  LEFT JOIN agency_clientes  cli ON cli.id = pi.cliente_id
  LEFT JOIN agency_campanhas cmp ON cmp.id = pi.campanha_id
  LEFT JOIN agency_jobs      j   ON j.id   = pi.job_id
  LEFT JOIN erp_pagar        pg  ON pg.id  = pi.pagar_id AND pg.deleted_at IS NULL
  WHERE pi.company_id = p_company_id AND pi.excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'pis', v_arr);
END $function$;

REVOKE ALL ON FUNCTION public.fn_pm_pi_listar(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_pm_pi_listar(uuid) TO authenticated, service_role;

-- 4) "?" (RD-95) da coluna/campo novo — aditivo e idempotente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.midia.pi.comprovante','/dashboard/pm/midia','PI','Comprovante de veiculação',
  'Cole o link do comprovante (checking, print da peça no ar, relatório do veículo) e a data em que a peça foi veiculada.',
  'Guarda a prova de que a inserção foi ao ar, junto do PI — para prestar contas ao cliente e fechar a campanha.',
  'https://drive.exemplo/checking-portal.pdf; veiculado em 10/12/2026.',
  'Colar um link que não começa com http(s), ou guardar o comprovante antes de a peça ir ao ar.',
  'pm',18,'publicado')
ON CONFLICT (chave) DO NOTHING;
