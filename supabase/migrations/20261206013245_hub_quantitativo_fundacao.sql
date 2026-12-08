-- Hub de Projetos · "Gerar quantitativo + 3 vias" (CEO 03/12, crítico) — PR 1, fatia A: FUNDAÇÃO DO DOCUMENTO.
-- Cria o modelo do quantitativo (documento com versões, tipo de orçamento|executivo e consolidação por insumo)
-- sobre o qual as próximas fatias penduram o cálculo (lê a BOM existente projetos_servicos_bom), as 3 vias
-- (estoque/obra/cliente), o PDF/link e o executivo × diferença de versões.
--
-- Esta fatia é SÓ estrutura (banco): duas tabelas aditivas + a numeração QTD-AAAA-NNNN por empresa. Não há cálculo
-- nem tela ainda, então não há campo de tela (RD-95 entra na fatia das vias). O blueprint da tela 336 é a #7623
-- (não duplicado aqui).
--
-- Segurança: RLS por company_id (get_user_company_ids, mesmo padrão de projetos_obra_requisicao); REVOKE anon/PUBLIC;
-- GRANT a authenticated (a RLS filtra por empresa). custo_unitario/custo_total aqui são custo de COMPOSIÇÃO do serviço
-- (material + horas da função), não salário individual de pessoa — fora do escopo do RD-79 (nenhuma das tabelas
-- compliance_funcionarios/agency_timesheet/agency_equipe é tocada). Aditiva e idempotente; não toca dado de cliente.

-- ───────────────────────────────── 1) Documento (cabeçalho, uma linha por VERSÃO) ─────────────────────────────────
CREATE TABLE IF NOT EXISTS public.projetos_quantitativo (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id              uuid NOT NULL,
  numero                  text NOT NULL,                 -- QTD-AAAA-NNNN; estável entre versões
  versao                  smallint NOT NULL DEFAULT 1 CHECK (versao >= 1),
  tipo                    text NOT NULL DEFAULT 'orcamento' CHECK (tipo IN ('orcamento','executivo')),
  status                  text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','vigente','substituido','cancelado')),
  orcamento_id            uuid REFERENCES public.erp_orcamentos(id) ON DELETE SET NULL,  -- origem no fluxo único
  obra_id                 uuid REFERENCES public.projetos_obras(id) ON DELETE SET NULL,  -- obra contratada
  origem_quantitativo_id  uuid REFERENCES public.projetos_quantitativo(id) ON DELETE SET NULL, -- executivo a partir do de orçamento
  observacoes             text,
  gerado_em               timestamptz,                   -- quando o cálculo foi rodado (fatia do cálculo)
  created_by              uuid DEFAULT auth.uid(),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projetos_quantitativo_versao_unica UNIQUE (company_id, numero, versao)
);

COMMENT ON TABLE public.projetos_quantitativo IS
  'Quantitativo do Hub de Projetos (CEO 03/12). Documento com versões (numero estável QTD-AAAA-NNNN, versao 1,2…); tipo orcamento|executivo; uma fonte, três visões (estoque/obra/cliente). Chamado #13250 / Tryo Gesso.';
COMMENT ON COLUMN public.projetos_quantitativo.status IS 'rascunho → vigente (a versão ativa) → substituido (versão antiga) | cancelado.';
COMMENT ON COLUMN public.projetos_quantitativo.origem_quantitativo_id IS 'Quando é executivo gerado a partir de um quantitativo de orçamento, aponta para ele (para a tela de diferença de versões).';

CREATE INDEX IF NOT EXISTS idx_projetos_quantitativo_company      ON public.projetos_quantitativo(company_id);
CREATE INDEX IF NOT EXISTS idx_projetos_quantitativo_orcamento    ON public.projetos_quantitativo(orcamento_id) WHERE orcamento_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_projetos_quantitativo_obra         ON public.projetos_quantitativo(obra_id) WHERE obra_id IS NOT NULL;

-- ───────────────────────────────── 2) Itens consolidados por insumo / função ─────────────────────────────────
CREATE TABLE IF NOT EXISTS public.projetos_quantitativo_item (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quantitativo_id    uuid NOT NULL REFERENCES public.projetos_quantitativo(id) ON DELETE CASCADE,
  company_id         uuid NOT NULL,                        -- denormalizado para a RLS
  grupo              text NOT NULL DEFAULT 'insumo' CHECK (grupo IN ('insumo','mao_obra')),
  insumo_id          uuid,                                 -- quando grupo = insumo
  produto_id         uuid,                                 -- produto de compra vinculado ao insumo (quando houver)
  mao_obra_id        uuid,                                 -- quando grupo = mao_obra (função)
  descricao          text NOT NULL,
  unidade            text,                                 -- unidade base (m², ml, un, h…)
  quantidade_bruta   numeric NOT NULL DEFAULT 0,           -- soma de todos os serviços, ANTES do arredondamento
  unidade_compra     text,                                 -- embalagem (peça, caixa…)
  fator_conversao    numeric,                              -- base → unidade de compra
  quantidade_compra  numeric,                              -- arredondada para a unidade de compra
  custo_unitario     numeric NOT NULL DEFAULT 0,
  custo_total        numeric NOT NULL DEFAULT 0,
  memoria_calculo    text,                                 -- "conta aberta" (RD-38) mostrada na tela
  ordem              int NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.projetos_quantitativo_item IS
  'Linha consolidada do quantitativo (um insumo ou uma função), com a conta aberta (memoria_calculo) e o arredondamento para a unidade de compra feito no TOTAL (eb2d33f4).';

CREATE INDEX IF NOT EXISTS idx_projetos_quantitativo_item_doc     ON public.projetos_quantitativo_item(quantitativo_id);
CREATE INDEX IF NOT EXISTS idx_projetos_quantitativo_item_company ON public.projetos_quantitativo_item(company_id);

-- ───────────────────────────────── 3) RLS por empresa (mesmo padrão de projetos_obra_requisicao) ─────────────────────────────────
ALTER TABLE public.projetos_quantitativo       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.projetos_quantitativo_item  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projetos_quantitativo_rw      ON public.projetos_quantitativo;
DROP POLICY IF EXISTS projetos_quantitativo_item_rw ON public.projetos_quantitativo_item;

CREATE POLICY projetos_quantitativo_rw ON public.projetos_quantitativo
  FOR ALL
  USING (company_id IN (SELECT get_user_company_ids()))
  WITH CHECK (company_id IN (SELECT get_user_company_ids()));

CREATE POLICY projetos_quantitativo_item_rw ON public.projetos_quantitativo_item
  FOR ALL
  USING (company_id IN (SELECT get_user_company_ids()))
  WITH CHECK (company_id IN (SELECT get_user_company_ids()));

REVOKE ALL ON TABLE public.projetos_quantitativo      FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.projetos_quantitativo_item FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projetos_quantitativo      TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projetos_quantitativo_item TO authenticated;

-- ───────────────────────────────── 4) Numeração QTD-AAAA-NNNN por empresa (padrão next_*_numero) ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.next_quantitativo_numero(p_company_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ano     text := TO_CHAR(CURRENT_DATE, 'YYYY');
  v_prefixo text := 'QTD-' || v_ano || '-';
  v_max     int;
BEGIN
  SELECT COALESCE(MAX(CAST(SUBSTRING(numero FROM '\d+$') AS int)), 0) INTO v_max
  FROM public.projetos_quantitativo
  WHERE company_id = p_company_id AND numero LIKE v_prefixo || '%';
  RETURN v_prefixo || LPAD((v_max + 1)::text, 4, '0');
END;
$function$;

REVOKE ALL ON FUNCTION public.next_quantitativo_numero(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_quantitativo_numero(uuid) TO authenticated;
