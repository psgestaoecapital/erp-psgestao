-- Hub · Gestão de Ativos (tela 116) · Movimentação de equipamento entre obras (fatia banco)
-- Cobre 3 requisitos ausentes da tela 116:
--   · transferência de equipamentos entre obras
--   · situação e alocação dos equipamentos por obra (a última movimentação = obra atual)
--   · motivos de movimentação (lista padrão)
-- Tabela NOVA, aditiva, hub-owned. Referencia erp_hub_frota_veiculo e projetos_obras
-- (NÃO altera nenhuma delas). Sem coluna de dinheiro — custo de utilização é fatia à parte.

-- 1) Tabela de movimentação -------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_hub_frota_movimentacao (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  veiculo_id      uuid NOT NULL REFERENCES public.erp_hub_frota_veiculo(id) ON DELETE CASCADE,
  obra_origem_id  uuid REFERENCES public.projetos_obras(id) ON DELETE SET NULL,
  obra_destino_id uuid REFERENCES public.projetos_obras(id) ON DELETE SET NULL,
  motivo          text NOT NULL CHECK (motivo IN (
                    'transferencia_obra','entrada_patio','saida_patio',
                    'manutencao','aluguel_externo','devolucao','descarte','outro')),
  data_movimento  date NOT NULL DEFAULT current_date,
  horimetro_km    numeric,
  responsavel     text,
  observacao      text,
  criado_por      uuid,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  excluido_em     timestamptz,
  excluido_por    uuid,
  motivo_exclusao text,
  CONSTRAINT chk_frota_mov_obras_diferentes
    CHECK (obra_origem_id IS DISTINCT FROM obra_destino_id OR obra_origem_id IS NULL)
);

CREATE INDEX IF NOT EXISTS idx_frota_mov_veiculo
  ON public.erp_hub_frota_movimentacao(veiculo_id, data_movimento DESC) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_frota_mov_obra_destino
  ON public.erp_hub_frota_movimentacao(obra_destino_id) WHERE excluido_em IS NULL;

-- 2) RLS por company_id + REVOKE anon ---------------------------------------------------------------
ALTER TABLE public.erp_hub_frota_movimentacao ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS erp_hub_frota_movimentacao_rw ON public.erp_hub_frota_movimentacao;
CREATE POLICY erp_hub_frota_movimentacao_rw ON public.erp_hub_frota_movimentacao
  FOR ALL USING (company_id IN (SELECT public.get_user_company_ids()))
  WITH CHECK (company_id IN (SELECT public.get_user_company_ids()));

REVOKE ALL ON public.erp_hub_frota_movimentacao FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.erp_hub_frota_movimentacao TO authenticated, service_role;

-- 3) RPC: registrar uma movimentação ---------------------------------------------------------------
-- Guarda empresa, usuário e CADA id recebido (veículo e obras pertencem à empresa).
CREATE OR REPLACE FUNCTION public.fn_hub_frota_movimentacao_salvar(
  p_veiculo_id uuid,
  p_motivo text,
  p_obra_destino_id uuid DEFAULT NULL,
  p_obra_origem_id uuid DEFAULT NULL,
  p_data_movimento date DEFAULT NULL,
  p_horimetro_km numeric DEFAULT NULL,
  p_responsavel text DEFAULT NULL,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE
  v_company uuid;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sem sessão' USING ERRCODE = '42501'; END IF;

  -- Empresa do veículo (âncora) e guarda de empresa.
  SELECT company_id INTO v_company FROM public.erp_hub_frota_veiculo
   WHERE id = p_veiculo_id AND excluido_em IS NULL;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Equipamento não encontrado.'); END IF;
  PERFORM public.fn__guarda_empresa(v_company);

  -- Cada obra recebida tem de ser da MESMA empresa.
  IF p_obra_destino_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projetos_obras WHERE id = p_obra_destino_id AND company_id = v_company AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Obra de destino inválida para esta empresa.');
  END IF;
  IF p_obra_origem_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.projetos_obras WHERE id = p_obra_origem_id AND company_id = v_company AND deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Obra de origem inválida para esta empresa.');
  END IF;

  INSERT INTO public.erp_hub_frota_movimentacao (
    company_id, veiculo_id, obra_origem_id, obra_destino_id, motivo,
    data_movimento, horimetro_km, responsavel, observacao, criado_por)
  VALUES (
    v_company, p_veiculo_id, p_obra_origem_id, p_obra_destino_id, p_motivo,
    COALESCE(p_data_movimento, current_date), p_horimetro_km,
    NULLIF(btrim(p_responsavel), ''), NULLIF(btrim(p_observacao), ''), auth.uid())
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$f$;

REVOKE ALL ON FUNCTION public.fn_hub_frota_movimentacao_salvar(uuid, text, uuid, uuid, date, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_movimentacao_salvar(uuid, text, uuid, uuid, date, numeric, text, text) TO authenticated, service_role;

-- 4) RPC de leitura: histórico de movimentação de um equipamento -----------------------------------
CREATE OR REPLACE FUNCTION public.fn_hub_frota_movimentacao_listar(p_veiculo_id uuid)
RETURNS TABLE (
  id uuid, data_movimento date, motivo text,
  obra_origem_id uuid, obra_origem text,
  obra_destino_id uuid, obra_destino text,
  horimetro_km numeric, responsavel text, observacao text, criado_em timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $f$
  SELECT m.id, m.data_movimento, m.motivo,
         m.obra_origem_id,  oo.numero,
         m.obra_destino_id, od.numero,
         m.horimetro_km, m.responsavel, m.observacao, m.criado_em
    FROM public.erp_hub_frota_movimentacao m
    LEFT JOIN public.projetos_obras oo ON oo.id = m.obra_origem_id
    LEFT JOIN public.projetos_obras od ON od.id = m.obra_destino_id
   WHERE m.veiculo_id = p_veiculo_id
     AND m.excluido_em IS NULL
     AND m.company_id IN (SELECT public.get_user_company_ids())
   ORDER BY m.data_movimento DESC, m.criado_em DESC;
$f$;

REVOKE ALL ON FUNCTION public.fn_hub_frota_movimentacao_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_movimentacao_listar(uuid) TO authenticated, service_role;

-- 5) RPC de leitura: alocação ATUAL dos equipamentos por obra --------------------------------------
-- A última movimentação de cada veículo diz em qual obra ele está (obra_destino).
CREATE OR REPLACE FUNCTION public.fn_hub_frota_alocacao_atual(p_company_id uuid)
RETURNS TABLE (
  veiculo_id uuid, placa text, modelo text, tipo text,
  obra_atual_id uuid, obra_atual text, motivo text, desde date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $f$
  SELECT v.id, v.placa, v.modelo, v.tipo,
         m.obra_destino_id, od.numero, m.motivo, m.data_movimento
    FROM public.erp_hub_frota_veiculo v
    LEFT JOIN LATERAL (
      SELECT mm.obra_destino_id, mm.motivo, mm.data_movimento
        FROM public.erp_hub_frota_movimentacao mm
       WHERE mm.veiculo_id = v.id AND mm.excluido_em IS NULL
       ORDER BY mm.data_movimento DESC, mm.criado_em DESC
       LIMIT 1
    ) m ON true
    LEFT JOIN public.projetos_obras od ON od.id = m.obra_destino_id
   WHERE v.company_id = p_company_id
     AND v.excluido_em IS NULL
     AND v.company_id IN (SELECT public.get_user_company_ids())
   ORDER BY v.placa;
$f$;

REVOKE ALL ON FUNCTION public.fn_hub_frota_alocacao_atual(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_alocacao_atual(uuid) TO authenticated, service_role;

-- 6) Seed SÓ-DEMO (idempotente, guardado por is_demo) ----------------------------------------------
-- 1 transferência do caminhão DEM3C03 da obra DEMO-OB-001 para a DEMO-OB-003.
INSERT INTO public.erp_hub_frota_movimentacao (
  company_id, veiculo_id, obra_origem_id, obra_destino_id, motivo, data_movimento, horimetro_km, responsavel, observacao)
SELECT c.id,
       'd982c01b-71cc-47bc-8862-f2f23e1ed1bf'::uuid,
       '11a80fcc-0c9c-492b-b993-08df3a74fd77'::uuid,
       '0e995085-560d-4f30-be11-99a4cfdb9608'::uuid,
       'transferencia_obra', current_date - 3, 48230, 'Encarregado de pátio',
       'Caminhão remanejado para apoio da reforma da loja.'
  FROM public.companies c
 WHERE c.id = 'b0700000-0000-4000-a000-000000000006' AND c.is_demo = true
   AND NOT EXISTS (
     SELECT 1 FROM public.erp_hub_frota_movimentacao m
      WHERE m.veiculo_id = 'd982c01b-71cc-47bc-8862-f2f23e1ed1bf'::uuid
        AND m.obra_destino_id = '0e995085-560d-4f30-be11-99a4cfdb9608'::uuid
        AND m.motivo = 'transferencia_obra');
