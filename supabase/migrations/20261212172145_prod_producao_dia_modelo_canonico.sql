-- Indústria · "Lançar produção do dia" GENÉRICO (tarefa 8b73ea60 — desenho APROVADO pelo CEO 10/12 10:59).
-- Fatia (a): UM modelo de dados de produção do dia, genérico. As telas (Lançar produção do dia, Painel de
-- indicadores) e os BIs de produção leem SÓ este modelo. Serve para qualquer ramo (frigorífico de bovinos,
-- suínos e aves, laticínio, madeireira e qualquer indústria): nada de bovino/frigorífico cravado aqui.
--
-- Cada linha é UM MOVIMENTO da produção do dia, carregando o documento, a data, o turno e o setor/linha:
--   * tipo_mov = 'consumo'   → consumo da origem (ex.: a bola que entrou na desossa);
--   * tipo_mov = 'producao'  → produção do produto (o corte/produto que saiu);
--   * tipo_mov = 'perda'     → perda/condenação.
-- O produto vem sempre com CÓDIGO + nome (pedido do CEO: "códigos sempre junto do nome"). A quantidade é na
-- unidade do produto (kg, peças, caixas, m, litros, … — texto livre, porque é genérico por ramo).
--
-- MODO PRÓPRIO (fonte='proprio'): a empresa sem sistema de produção lança na tela (fatia c).
-- MODO CONECTADO (fonte='conectado'): a integração do sistema de produção da empresa alimenta o modelo
-- (fatia b); no texto visível o sistema de origem aparece sempre com termo GENÉRICO (RD-100 — "sistema de
-- produção"). A chave do fato de origem (ref_externa) dá a idempotência da "última foto" por
-- documento + código do produto + tipo do movimento.
--
-- ADITIVA: 1 tabela nova (prod_producao_mov, RLS por empresa, REVOKE anon/PUBLIC) + 1 RPC de leitura nova
-- (SECURITY DEFINER, fn_prod_assert_planta, REVOKE anon). Nenhum dado de cliente é alterado. Sem UPDATE/DELETE.
-- As telas, a integração e os requisitos de paridade do blueprint entram nas fatias seguintes.

-- ============================================================================================================
-- 1) Modelo canônico da produção do dia (um movimento por linha)
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS public.prod_producao_mov (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id       uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  -- documento / data / turno / setor(linha)
  documento      text,                                              -- nº do documento de produção (do sistema, no modo conectado)
  data           date NOT NULL,                                     -- dia da produção
  turno          text,                                              -- turno/plantão (opcional)
  setor_id       uuid REFERENCES public.prod_setor(id) ON DELETE SET NULL,  -- setor/linha
  -- produto: CÓDIGO sempre junto do nome
  produto_id     uuid REFERENCES public.prod_produto(id) ON DELETE SET NULL, -- casado com o cadastro quando houver
  produto_codigo text NOT NULL CHECK (btrim(produto_codigo) <> ''),  -- código no sistema de produção / da empresa
  produto_nome   text NOT NULL CHECK (btrim(produto_nome) <> ''),    -- descrição do produto
  -- tipo do movimento
  tipo_mov       text NOT NULL CHECK (tipo_mov IN ('consumo','producao','perda')),
  -- quantidade na unidade do produto (genérico por ramo: kg, pc, cx, m, l, un, …)
  quantidade     numeric NOT NULL,
  unidade        text NOT NULL DEFAULT 'kg' CHECK (btrim(unidade) <> ''),
  pecas          numeric CHECK (pecas IS NULL OR pecas >= 0),        -- peças
  volumes        numeric CHECK (volumes IS NULL OR volumes >= 0),    -- volumes/caixas
  lote           text,
  responsavel    text,
  -- fonte: próprio (lançado na tela) × conectado (vem do sistema de produção da empresa)
  fonte          text NOT NULL DEFAULT 'proprio' CHECK (fonte IN ('proprio','conectado')),
  sistema_origem text,                                              -- rótulo genérico do sistema de origem (RD-100)
  ref_externa    text,                                              -- chave do fato de origem (idempotência do modo conectado)
  observacao     text,
  excluido_em    timestamptz,
  excluido_por   uuid,
  criado_por     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.prod_producao_mov ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_producao_mov FROM PUBLIC, anon;
GRANT SELECT ON public.prod_producao_mov TO authenticated;
DROP POLICY IF EXISTS prod_producao_mov_sel ON public.prod_producao_mov;
CREATE POLICY prod_producao_mov_sel ON public.prod_producao_mov FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

-- leitura por período / setor
CREATE INDEX IF NOT EXISTS ix_prod_producao_mov_periodo
  ON public.prod_producao_mov (company_id, plant_id, data) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS ix_prod_producao_mov_produto
  ON public.prod_producao_mov (company_id, plant_id, produto_codigo) WHERE excluido_em IS NULL;
-- "última foto" do modo conectado: um movimento por documento + código + tipo (idempotência da integração)
CREATE UNIQUE INDEX IF NOT EXISTS uq_prod_producao_mov_conectado
  ON public.prod_producao_mov (company_id, plant_id, documento, produto_codigo, tipo_mov)
  WHERE fonte = 'conectado' AND excluido_em IS NULL;

COMMENT ON TABLE public.prod_producao_mov IS
  'Modelo canônico da produção do dia (genérico por ramo). Um movimento por linha (consumo/produção/perda). '
  'Telas e BIs de produção leem SÓ este modelo. fonte=proprio (lançado na tela) ou conectado (vem do sistema de produção).';

-- ============================================================================================================
-- 2) Leitura do modelo (só leitura; guarda de empresa/planta)
-- ============================================================================================================
CREATE OR REPLACE FUNCTION public.fn_prod_producao_dia_listar(
  p_company_id uuid,
  p_plant_id   uuid,
  p_data_ini   date,
  p_data_fim   date,
  p_setor_id   uuid DEFAULT NULL
)
RETURNS TABLE(
  id uuid,
  documento text,
  data date,
  turno text,
  setor_id uuid,
  setor_nome text,
  produto_id uuid,
  produto_codigo text,
  produto_nome text,
  tipo_mov text,
  quantidade numeric,
  unidade text,
  pecas numeric,
  volumes numeric,
  lote text,
  responsavel text,
  fonte text,
  sistema_origem text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  IF p_data_ini IS NULL OR p_data_fim IS NULL OR p_data_fim < p_data_ini THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT m.id, m.documento, m.data, m.turno, m.setor_id, s.nome AS setor_nome,
           m.produto_id, m.produto_codigo, m.produto_nome, m.tipo_mov,
           m.quantidade, m.unidade, m.pecas, m.volumes, m.lote, m.responsavel,
           m.fonte, m.sistema_origem
      FROM public.prod_producao_mov m
      LEFT JOIN public.prod_setor s ON s.id = m.setor_id
     WHERE m.company_id = p_company_id
       AND m.plant_id = p_plant_id
       AND m.excluido_em IS NULL
       AND m.data BETWEEN p_data_ini AND p_data_fim
       AND (p_setor_id IS NULL OR m.setor_id = p_setor_id)
     ORDER BY m.data DESC, m.documento NULLS LAST, m.produto_codigo, m.tipo_mov;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_prod_producao_dia_listar(uuid, uuid, date, date, uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_prod_producao_dia_listar(uuid, uuid, date, date, uuid) TO authenticated;
