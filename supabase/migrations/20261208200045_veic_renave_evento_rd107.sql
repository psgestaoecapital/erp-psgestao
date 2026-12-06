-- Revenda · RENAVE (Res. CONTRAN 1.026/2026, RD-107) — modelo de dados dos eventos de
-- escrituração eletrônica do RENAVE por veículo. O RENAVE é o único meio eletrônico para
-- escriturar a ENTRADA (própria ou consignada) e a SAÍDA de veículo na revenda; não é opção
-- que a loja liga/desliga. Esta é a FUNDAÇÃO (dado) do bloqueio de venda sem saída RENAVE e da
-- ficha do veículo (telas seguintes). Aditiva: tabela e funções NOVAS, RLS por empresa,
-- REVOKE anon/PUBLIC, SECURITY DEFINER com guarda de empresa; sem DML destrutivo.

-- (1) eventos RENAVE por veículo (uma linha por direção: entrada e saída)
CREATE TABLE IF NOT EXISTS public.veic_renave_evento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  veiculo_id uuid NOT NULL REFERENCES public.veic_veiculo(id) ON DELETE CASCADE,
  company_id uuid NOT NULL,
  direcao text NOT NULL CHECK (direcao IN ('entrada','saida')),
  -- só faz sentido na entrada: aquisição própria ou veículo em consignação
  origem_entrada text CHECK (origem_entrada IS NULL OR origem_entrada IN ('propria','consignada')),
  protocolo text,
  data_evento date,
  situacao text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente','registrado','cancelado')),
  observacao text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
CREATE INDEX IF NOT EXISTS ix_veic_renave_veiculo ON public.veic_renave_evento (veiculo_id, direcao);
-- no máximo uma entrada e uma saída ATIVAS (não canceladas) por veículo
CREATE UNIQUE INDEX IF NOT EXISTS ux_veic_renave_direcao_ativa
  ON public.veic_renave_evento (veiculo_id, direcao) WHERE situacao <> 'cancelado';

ALTER TABLE public.veic_renave_evento ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS veic_renave_evento_rw ON public.veic_renave_evento;
CREATE POLICY veic_renave_evento_rw ON public.veic_renave_evento FOR ALL
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
REVOKE ALL ON public.veic_renave_evento FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.veic_renave_evento TO authenticated, service_role;

-- (2) leitura: eventos RENAVE de um veículo (entrada + saída), para a ficha do veículo
CREATE OR REPLACE FUNCTION public.fn_veic_renave_listar(p_veiculo_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid;
  v_eventos jsonb;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.direcao, e.created_at), '[]'::jsonb)
    INTO v_eventos
    FROM veic_renave_evento e
   WHERE e.veiculo_id = p_veiculo_id;

  RETURN jsonb_build_object('ok', true, 'eventos', v_eventos);
END $function$;
REVOKE ALL ON FUNCTION public.fn_veic_renave_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_renave_listar(uuid) TO authenticated, service_role;

-- (3) gravação: registra/atualiza o evento RENAVE de uma direção (upsert na direção ativa)
CREATE OR REPLACE FUNCTION public.fn_veic_renave_salvar(p_veiculo_id uuid, p_dados jsonb, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_company uuid; v_autor uuid := coalesce(auth.uid(), p_user);
  v_direcao text; v_origem text; v_protocolo text; v_situacao text; v_obs text; v_data date;
  v_id uuid;
BEGIN
  SELECT company_id INTO v_company FROM veic_veiculo WHERE id = p_veiculo_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_nao_encontrado'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  v_direcao := NULLIF(btrim(coalesce(p_dados->>'direcao','')), '');
  IF v_direcao NOT IN ('entrada','saida') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'direcao_invalida', 'campo', 'direcao'); END IF;

  v_origem := NULLIF(btrim(coalesce(p_dados->>'origem_entrada','')), '');
  IF v_direcao = 'entrada' AND v_origem IS NOT NULL AND v_origem NOT IN ('propria','consignada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'origem_entrada_invalida', 'campo', 'origem_entrada'); END IF;
  IF v_direcao = 'saida' THEN v_origem := NULL; END IF;

  v_situacao := lower(NULLIF(btrim(coalesce(p_dados->>'situacao','')), ''));
  IF v_situacao IS NULL THEN v_situacao := 'pendente'; END IF;
  IF v_situacao NOT IN ('pendente','registrado','cancelado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao_invalida', 'campo', 'situacao'); END IF;

  v_protocolo := NULLIF(btrim(coalesce(p_dados->>'protocolo','')), '');
  v_obs := NULLIF(btrim(coalesce(p_dados->>'observacao','')), '');
  v_data := NULLIF(btrim(coalesce(p_dados->>'data_evento','')), '')::date;

  -- upsert na direção ATIVA (não cancelada); se não houver, cria
  SELECT id INTO v_id FROM veic_renave_evento
   WHERE veiculo_id = p_veiculo_id AND direcao = v_direcao AND situacao <> 'cancelado'
   LIMIT 1;

  IF v_id IS NULL THEN
    INSERT INTO veic_renave_evento(veiculo_id, company_id, direcao, origem_entrada, protocolo, data_evento, situacao, observacao, created_by, updated_by)
    VALUES (p_veiculo_id, v_company, v_direcao, v_origem, v_protocolo, v_data, v_situacao, v_obs, v_autor, v_autor)
    RETURNING id INTO v_id;
  ELSE
    UPDATE veic_renave_evento
       SET origem_entrada = v_origem, protocolo = v_protocolo, data_evento = v_data,
           situacao = v_situacao, observacao = v_obs, updated_by = v_autor, updated_at = now()
     WHERE id = v_id;
  END IF;

  INSERT INTO veic_veiculo_evento(company_id, veiculo_id, tipo, descricao, usuario_id, payload)
  VALUES (v_company, p_veiculo_id, 'renave',
          CASE WHEN v_direcao = 'entrada' THEN 'RENAVE de entrada ' ELSE 'RENAVE de saída ' END || v_situacao,
          v_autor, jsonb_build_object('direcao', v_direcao, 'situacao', v_situacao, 'protocolo', v_protocolo));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'direcao', v_direcao, 'situacao', v_situacao);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('ok', false, 'erro', 'falha_ao_salvar', 'sqlstate', SQLSTATE, 'mensagem', SQLERRM);
END $function$;
REVOKE ALL ON FUNCTION public.fn_veic_renave_salvar(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_veic_renave_salvar(uuid, jsonb, uuid) TO authenticated, service_role;
