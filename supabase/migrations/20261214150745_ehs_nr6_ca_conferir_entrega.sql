-- EHS · NR-6 · Certificado de Aprovação (CA) conferido na entrega de EPI
-- Base legal: NR-6 (Portaria MTE 57/2025) — o CA não pode ser cedido entre fabricantes;
-- na entrega, conferir titular, validade e situação do CA e bloquear CA vencido, cancelado
-- ou de titular diferente. Legislação (RD-107) — valor não confirmado aparece "a confirmar"
-- e NÃO é aplicado como bloqueio (RD-107 item 2).
-- Atende: req ed9ee38a ([PS EHS V14 · EHS-L2 · RD-107] M7 EPI NR-6)
-- Aditiva: coluna nova + função nova + guarda na função de entrega. Sem dado de cliente.

-- 1) Situação do CA (válido/vencido/cancelado/suspenso). Default 'valido'; validade nula = "a confirmar".
ALTER TABLE public.epi_catalogo
  ADD COLUMN IF NOT EXISTS ca_situacao text NOT NULL DEFAULT 'valido';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'epi_catalogo_ca_situacao_chk'
      AND conrelid = 'public.epi_catalogo'::regclass
  ) THEN
    ALTER TABLE public.epi_catalogo
      ADD CONSTRAINT epi_catalogo_ca_situacao_chk
      CHECK (ca_situacao IN ('valido','vencido','cancelado','suspenso'));
  END IF;
END$$;

COMMENT ON COLUMN public.epi_catalogo.ca_situacao IS
  'Situação do CA junto ao órgão (NR-6): valido, vencido, cancelado ou suspenso. Cancelado/suspenso bloqueia a entrega; validade nula = a confirmar.';

-- 2) Conferência do CA (NR-6). Lê-apenas; usada pela tela de entrega e pela própria entrega.
CREATE OR REPLACE FUNCTION public.fn_epi_ca_conferir(
  p_company_id uuid,
  p_catalogo_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_cat record;
  v_situacao text;
  v_bloqueia boolean := false;
  v_motivo text;
  v_outros_fab text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_companies
    WHERE user_id = v_user_id AND company_id = p_company_id
  ) THEN
    RAISE EXCEPTION 'Sem permissão para essa empresa';
  END IF;

  SELECT * INTO v_cat
  FROM public.epi_catalogo
  WHERE id = p_catalogo_id AND (company_id = p_company_id OR is_global);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EPI não encontrado no catálogo';
  END IF;

  v_situacao := COALESCE(v_cat.ca_situacao, 'valido');

  -- Titular diferente: o mesmo nº de CA aparece no catálogo com outro fabricante.
  -- O CA não pode ser cedido entre fabricantes (NR-6, Portaria 57/2025).
  SELECT string_agg(DISTINCT c2.fabricante_nome, ', ')
    INTO v_outros_fab
  FROM public.epi_catalogo c2
  WHERE c2.ca_numero IS NOT NULL
    AND c2.ca_numero = v_cat.ca_numero
    AND (c2.company_id = p_company_id OR c2.is_global)
    AND c2.excluido_em IS NULL
    AND COALESCE(NULLIF(trim(c2.fabricante_nome),''),'?') <> COALESCE(NULLIF(trim(v_cat.fabricante_nome),''),'?');

  IF v_situacao = 'cancelado' THEN
    v_bloqueia := true;
    v_motivo := 'CA cancelado junto ao órgão — não pode ser entregue (NR-6).';
  ELSIF v_situacao = 'suspenso' THEN
    v_bloqueia := true;
    v_motivo := 'CA suspenso junto ao órgão — não pode ser entregue (NR-6).';
  ELSIF v_cat.ca_validade IS NOT NULL AND v_cat.ca_validade < current_date THEN
    v_bloqueia := true;
    v_situacao := 'vencido';
    v_motivo := 'CA vencido em ' || to_char(v_cat.ca_validade,'DD/MM/YYYY')
                || ' — renove o CA antes de entregar (NR-6).';
  ELSIF v_outros_fab IS NOT NULL THEN
    v_bloqueia := true;
    v_motivo := 'CA ' || COALESCE(v_cat.ca_numero,'?') || ' cadastrado também com outro fabricante ('
                || v_outros_fab || '). O CA não pode ser cedido entre fabricantes (NR-6, Portaria 57/2025). Confira o titular.';
  ELSIF v_cat.ca_validade IS NULL THEN
    v_motivo := 'Validade do CA a confirmar — informe a validade do CA no catálogo antes de entregar.';
  ELSE
    v_motivo := 'CA válido até ' || to_char(v_cat.ca_validade,'DD/MM/YYYY') || '.';
  END IF;

  RETURN jsonb_build_object(
    'ok', NOT v_bloqueia,
    'bloqueia', v_bloqueia,
    'situacao', CASE WHEN v_cat.ca_validade IS NULL AND v_situacao = 'valido'
                     THEN 'a_confirmar' ELSE v_situacao END,
    'ca_numero', v_cat.ca_numero,
    'ca_validade', v_cat.ca_validade,
    'fabricante', v_cat.fabricante_nome,
    'motivo', v_motivo,
    'base_legal', 'NR-6 (Portaria MTE 57/2025) — CA conferido na entrega; o CA não pode ser cedido.'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_epi_ca_conferir(uuid, uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_epi_ca_conferir(uuid, uuid) TO authenticated;

COMMENT ON FUNCTION public.fn_epi_ca_conferir(uuid, uuid) IS
  'NR-6: confere situação/validade/titular do CA do EPI. Retorna {ok, bloqueia, situacao, motivo, base_legal}.';

-- 3) Guarda na entrega: bloqueia a entrega quando o CA está vencido/cancelado/suspenso ou de titular diferente.
--    Preserva todo o comportamento existente da função; só acrescenta a conferência NR-6 após carregar o catálogo.
-- ci-sem-guarda: fn_epi_registrar_entrega — confere o acesso à empresa inline no topo
--   (IF NOT EXISTS user_companies WHERE user_id = auth.uid() AND company_id = p_company_id → RAISE);
--   guarda de empresa presente e mais estrita que fn__guarda_empresa (sem bypass de admin). Comportamento inalterado.
CREATE OR REPLACE FUNCTION public.fn_epi_registrar_entrega(
  p_company_id uuid,
  p_funcionario_id uuid,
  p_catalogo_id uuid,
  p_tipo_movimento text,
  p_quantidade integer DEFAULT 1,
  p_motivo text DEFAULT NULL::text,
  p_observacoes text DEFAULT NULL::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public','pg_temp'
AS $function$
DECLARE
  v_movimentacao_id uuid;
  v_ficha_id uuid;
  v_user_id uuid := auth.uid();
  v_user_nome text;
  v_catalogo record;
  v_proxima_troca date;
  v_ca jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  IF NOT EXISTS(SELECT 1 FROM user_companies WHERE user_id = v_user_id AND company_id = p_company_id) THEN
    RAISE EXCEPTION 'Sem permissão para essa empresa';
  END IF;

  -- Buscar dados do EPI (snapshot)
  SELECT * INTO v_catalogo FROM epi_catalogo WHERE id = p_catalogo_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EPI não encontrado no catálogo';
  END IF;

  -- NR-6 (Portaria 57/2025): conferir o CA antes de entregar. Vencido/cancelado/suspenso ou
  -- titular diferente bloqueia. Validade a confirmar não bloqueia (RD-107).
  v_ca := public.fn_epi_ca_conferir(p_company_id, p_catalogo_id);
  IF (v_ca->>'bloqueia')::boolean THEN
    RAISE EXCEPTION 'Entrega bloqueada pelo CA (NR-6): %', (v_ca->>'motivo')
      USING ERRCODE = 'check_violation';
  END IF;

  -- Buscar nome do operador
  SELECT COALESCE(raw_user_meta_data->>'name', email) INTO v_user_nome
  FROM auth.users WHERE id = v_user_id;

  -- Calcular próxima troca
  v_proxima_troca := fn_epi_calcular_proxima_troca(CURRENT_DATE, v_catalogo.vida_util_meses);

  -- Criar/atualizar ficha individual
  INSERT INTO epi_ficha (
    company_id, funcionario_id, catalogo_id, status,
    data_primeira_entrega, data_ultima_movimentacao, data_proxima_troca_prevista,
    qtd_entregas_total, qtd_atual
  )
  VALUES (
    p_company_id, p_funcionario_id, p_catalogo_id, 'em_uso',
    CURRENT_DATE, CURRENT_DATE, v_proxima_troca,
    1, p_quantidade
  )
  ON CONFLICT (funcionario_id, catalogo_id) DO UPDATE
  SET
    status = 'em_uso',
    data_ultima_movimentacao = CURRENT_DATE,
    data_proxima_troca_prevista = v_proxima_troca,
    qtd_entregas_total = epi_ficha.qtd_entregas_total + 1,
    qtd_atual = p_quantidade,
    updated_at = now()
  RETURNING id INTO v_ficha_id;

  -- Inserir movimentação (snapshot dos dados NR-6)
  INSERT INTO epi_movimentacao (
    company_id, ficha_id, funcionario_id, catalogo_id,
    tipo_movimento, ca_numero_snapshot, ca_validade_snapshot,
    fabricante_snapshot, lote_snapshot, quantidade, motivo,
    operador_user_id, operador_nome, observacoes
  )
  VALUES (
    p_company_id, v_ficha_id, p_funcionario_id, p_catalogo_id,
    p_tipo_movimento, v_catalogo.ca_numero, v_catalogo.ca_validade,
    v_catalogo.fabricante_nome, v_catalogo.lote, p_quantidade, p_motivo,
    v_user_id, v_user_nome, p_observacoes
  )
  RETURNING id INTO v_movimentacao_id;

  -- Atualizar estoque (decrementa disponível, incrementa reservado)
  UPDATE epi_estoque
  SET
    qtd_disponivel = GREATEST(0, qtd_disponivel - p_quantidade),
    qtd_reservada = qtd_reservada + p_quantidade,
    updated_at = now()
  WHERE company_id = p_company_id AND catalogo_id = p_catalogo_id;

  RETURN jsonb_build_object(
    'sucesso', true,
    'movimentacao_id', v_movimentacao_id,
    'ficha_id', v_ficha_id,
    'proxima_troca', v_proxima_troca,
    'mensagem', 'Entrega registrada. Aguardando assinatura.'
  );
END;
$function$;

-- Posture preservada (authenticated + service_role; nunca anon/public). CREATE OR REPLACE mantém os grants,
-- mas a régua check-fn-guards exige o REVOKE/GRANT explícito na migration nova.
REVOKE ALL ON FUNCTION public.fn_epi_registrar_entrega(uuid, uuid, uuid, text, integer, text, text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_epi_registrar_entrega(uuid, uuid, uuid, text, integer, text, text) TO authenticated, service_role;
