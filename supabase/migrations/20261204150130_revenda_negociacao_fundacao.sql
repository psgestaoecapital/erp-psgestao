-- Revenda · FASE 1 (fundação) · a NEGOCIAÇÃO (o "negócio") + vínculo de cada NF-e ao seu negócio.
-- NÚCLEO COMPARTILHADO de TODA revenda. Aditivo e idempotente: NÃO altera RLS de tabela existente, NÃO
-- muda o payload/retorno da SEFAZ. As emissões que JÁ rodam (entrada de compra e venda) passam a criar/
-- vincular uma revenda_negociacao (wiring no caminho atual de emissão, código). Os tipos que faltam
-- (troca|consignacao|devolucao) entram na FASE 2 em cima desta fundação — aqui só a espinha dorsal.
-- Decisões do CEO (fase): emissão é da revenda; sem etapa de aprovação no v1; a Negociação CONVIVE com a
-- emissão atual da ficha (não quebra entrada/venda).

-- 1) Entidade central: a Negociação.
CREATE TABLE IF NOT EXISTS public.revenda_negociacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('compra','venda','troca','consignacao','devolucao')),
  status text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','faturando','concluida','cancelada')),
  -- contraparte no cadastro (comprador/vendedor/consignante). SEM FK rígida: a contraparte pode ser
  -- cliente OU fornecedor conforme o lado do negócio — a FASE 2 define a origem; aqui fica o id solto.
  contraparte_id uuid NULL,
  veiculo_entrada_id uuid NULL REFERENCES public.veic_veiculo(id) ON DELETE SET NULL,
  veiculo_saida_id uuid NULL REFERENCES public.veic_veiculo(id) ON DELETE SET NULL,
  -- devolução/retorno apontam o negócio original (self-ref).
  negociacao_origem_id uuid NULL REFERENCES public.revenda_negociacao(id) ON DELETE SET NULL,
  observacao text NULL,
  created_by uuid NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ix_revenda_negociacao_company ON public.revenda_negociacao (company_id);
-- lookup de reuso (o wiring reaproveita a negociação aberta do veículo naquele lado, por tipo).
CREATE INDEX IF NOT EXISTS ix_revenda_negociacao_entrada ON public.revenda_negociacao (company_id, tipo, veiculo_entrada_id);
CREATE INDEX IF NOT EXISTS ix_revenda_negociacao_saida   ON public.revenda_negociacao (company_id, tipo, veiculo_saida_id);

-- RLS no PADRÃO do sistema (idêntico a veic_venda etc.): tenant só enxerga/mexe no próprio; admin vê tudo.
DO $rls$
BEGIN
  EXECUTE 'ALTER TABLE public.revenda_negociacao ENABLE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS revenda_negociacao_rw ON public.revenda_negociacao';
  EXECUTE $p$CREATE POLICY revenda_negociacao_rw ON public.revenda_negociacao FOR ALL
      USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
      WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin())$p$;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.revenda_negociacao TO authenticated';
END $rls$;

-- 2) Vínculo da nota ao negócio (coluna aditiva em erp_nfe_emitidas; NÃO mexe na RLS dessa tabela).
ALTER TABLE public.erp_nfe_emitidas
  ADD COLUMN IF NOT EXISTS negociacao_id uuid NULL REFERENCES public.revenda_negociacao(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_erp_nfe_emitidas_negociacao ON public.erp_nfe_emitidas (negociacao_id) WHERE negociacao_id IS NOT NULL;

-- 3) RPC de vínculo (chamada no caminho atual de emissão, pós-registro, best-effort — espelha o padrão do
-- origem_tipo/origem_id). Reutiliza a negociação aberta/faturando do veículo naquele lado (idempotente em
-- reemissão); senão cria. Grava negociacao_id na nota. NÃO toca payload/retorno da SEFAZ.
CREATE OR REPLACE FUNCTION public.fn_revenda_negociacao_vincular_nota(
  p_company_id uuid,
  p_nota_id uuid,
  p_tipo text,
  p_veiculo_id uuid
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_neg uuid;
BEGIN
  IF p_company_id IS NULL OR p_nota_id IS NULL OR p_tipo NOT IN ('compra','venda') THEN
    RETURN NULL;  -- FASE 1: só compra e venda; os demais tipos entram na FASE 2.
  END IF;

  -- Guarda de empresa (SECURITY DEFINER grava): chamador sem acesso à empresa do registro é barrado;
  -- sem sessão (service_role, o caminho da emissão) e admin passam (fn__guarda_empresa).
  PERFORM public.fn__guarda_empresa(p_company_id);

  IF p_tipo = 'venda' THEN
    SELECT id INTO v_neg FROM public.revenda_negociacao
      WHERE company_id = p_company_id AND tipo = 'venda'
        AND veiculo_saida_id IS NOT DISTINCT FROM p_veiculo_id
        AND status IN ('aberta','faturando')
      ORDER BY criado_em DESC LIMIT 1;
    IF v_neg IS NULL THEN
      INSERT INTO public.revenda_negociacao (company_id, tipo, status, veiculo_saida_id, created_by)
      VALUES (p_company_id, 'venda', 'aberta', p_veiculo_id, auth.uid())
      RETURNING id INTO v_neg;
    END IF;
  ELSE  -- compra
    SELECT id INTO v_neg FROM public.revenda_negociacao
      WHERE company_id = p_company_id AND tipo = 'compra'
        AND veiculo_entrada_id IS NOT DISTINCT FROM p_veiculo_id
        AND status IN ('aberta','faturando')
      ORDER BY criado_em DESC LIMIT 1;
    IF v_neg IS NULL THEN
      INSERT INTO public.revenda_negociacao (company_id, tipo, status, veiculo_entrada_id, created_by)
      VALUES (p_company_id, 'compra', 'aberta', p_veiculo_id, auth.uid())
      RETURNING id INTO v_neg;
    END IF;
  END IF;

  UPDATE public.erp_nfe_emitidas
    SET negociacao_id = v_neg, atualizado_em = now()
    WHERE id = p_nota_id AND company_id = p_company_id;

  RETURN v_neg;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_revenda_negociacao_vincular_nota(uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_revenda_negociacao_vincular_nota(uuid, uuid, text, uuid) TO authenticated, service_role;

COMMENT ON TABLE public.revenda_negociacao IS 'Revenda · a Negociação (o negócio). FASE 1: fundação; compra/venda criam/vinculam automático. FASE 2: troca/consignacao/devolucao.';
COMMENT ON COLUMN public.erp_nfe_emitidas.negociacao_id IS 'Revenda · negócio (revenda_negociacao) ao qual esta NF-e pertence. Aditivo (FASE 1).';
