-- ============================================================================
-- feat(financeiro): empréstimo entre empresas do grupo (mútuo)
-- CEO + Jordana 08/12/2026 16:45 · erp_contexto_projeto 23a2dd57 · Code: code-desenvolvedor-3
--
-- Vale para TODAS as empresas e grupos (qualquer par de empresas do mesmo group_id).
-- Zero id/nome/CNPJ de cliente no código ou na migration — provas rodam em empresas DEMO.
--
-- Parte 1/3 desta migration (fundação aditiva, baixo risco):
--   A) tabelas erp_mutuo, erp_mutuo_parcela, erp_mutuo_ciencia
--   B) texto legal versionado (card de ciência) — muda só por migration
--   C) alíquota de IOF parametrizada (RD-107) — base legal citada, NUNCA número no código
--   D) colunas de ligação mutuo_id/mutuo_parcela_id em erp_pagar/erp_receber (aditivo)
--   E) código de DRE próprio (dre_grupo 'MUTUO_GRUPO') — fora de receita bruta/EBITDA/EBIT
--   F) RLS (acesso por QUALQUER um dos dois lados), REVOKE anon, grants
-- As partes 2 (ETL de classificação da DRE) e 3 (RPCs registrar/devolver/converter +
-- mensagem de fn_conciliacao_transferir) vêm em seguida no MESMO arquivo.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- A) TABELAS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_mutuo (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id              uuid NOT NULL,
  empresa_mutuante_id   uuid NOT NULL REFERENCES public.companies(id),  -- empresta (SAÍDA de caixa, fica com "a receber")
  empresa_mutuaria_id   uuid NOT NULL REFERENCES public.companies(id),  -- recebe   (ENTRADA de caixa, fica com "a pagar")
  valor                 numeric(18,2) NOT NULL CHECK (valor > 0),
  data_contrato         date NOT NULL,
  juros_percent_mes     numeric(9,4) NOT NULL DEFAULT 0 CHECK (juros_percent_mes >= 0),  -- 0 permitido, mas explícito "sem juros"
  sem_juros             boolean NOT NULL DEFAULT false,                 -- escolha explícita do usuário
  finalidade            text,
  contrato_anexo_path   text,
  contrato_anexo_nome   text,
  status                text NOT NULL DEFAULT 'ativo'
                          CHECK (status = ANY (ARRAY['aguardando_confirmacao','ativo','quitado','cancelado'])),
  -- ligação dos dois lados aos títulos (preenchida pelas RPCs da parte 3)
  receber_id            uuid REFERENCES public.erp_receber(id),         -- título "a receber" do mutuante
  pagar_id              uuid REFERENCES public.erp_pagar(id),           -- título "a pagar" da mutuária
  -- ciência legal (card obrigatório) — qual versão foi aceita
  texto_legal_versao    integer,
  iof_a_confirmar       boolean NOT NULL DEFAULT true,                  -- pendência "IOF a confirmar com contador"
  observacoes           text,
  criado_por            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (empresa_mutuante_id <> empresa_mutuaria_id)
);
COMMENT ON TABLE public.erp_mutuo IS 'Empréstimo entre empresas do mesmo grupo (mútuo). Dois lados ligados por este id; mutuante fica "a receber", mutuária "a pagar".';

CREATE INDEX IF NOT EXISTS ix_erp_mutuo_group        ON public.erp_mutuo(group_id);
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_mutuante     ON public.erp_mutuo(empresa_mutuante_id);
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_mutuaria     ON public.erp_mutuo(empresa_mutuaria_id);
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_status       ON public.erp_mutuo(status);

CREATE TABLE IF NOT EXISTS public.erp_mutuo_parcela (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mutuo_id        uuid NOT NULL REFERENCES public.erp_mutuo(id) ON DELETE CASCADE,
  numero          integer NOT NULL CHECK (numero >= 1),
  vencimento      date NOT NULL,
  valor           numeric(18,2) NOT NULL CHECK (valor > 0),
  tipo            text NOT NULL DEFAULT 'principal' CHECK (tipo = ANY (ARRAY['principal','juros'])),
  quitada         boolean NOT NULL DEFAULT false,
  quitada_em      date,
  receber_id      uuid REFERENCES public.erp_receber(id),
  pagar_id        uuid REFERENCES public.erp_pagar(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mutuo_id, numero, tipo)
);
COMMENT ON TABLE public.erp_mutuo_parcela IS 'Vencimentos (principal e, se houver, juros) do mútuo. Cada parcela gera um "a receber" no mutuante e um "a pagar" na mutuária.';
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_parcela_mutuo ON public.erp_mutuo_parcela(mutuo_id);

CREATE TABLE IF NOT EXISTS public.erp_mutuo_ciencia (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mutuo_id            uuid REFERENCES public.erp_mutuo(id) ON DELETE SET NULL,
  empresa_mutuante_id uuid NOT NULL,
  empresa_mutuaria_id uuid NOT NULL,
  valor               numeric(18,2) NOT NULL,
  usuario_id          uuid,
  usuario_email       text,
  ip                  text,
  user_agent          text,
  texto_legal_versao  integer NOT NULL,
  texto_legal_hash    text NOT NULL,       -- sha256 do texto exibido, para prova de que foi exatamente este
  opcao               text NOT NULL,       -- o que o usuário marcou (ex.: 'ciente_e_prosseguir')
  created_at          timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.erp_mutuo_ciencia IS 'Registro de ciência do card legal do mútuo: quem, quando, IP, as duas empresas, valor, versão+hash do texto e a opção marcada. Append-only; também espelha em audit_log_global.';
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_ciencia_mutuo ON public.erp_mutuo_ciencia(mutuo_id);

-- ----------------------------------------------------------------------------
-- B) TEXTO LEGAL VERSIONADO (card de ciência) — muda SÓ por migration
--    hash calculado a partir do próprio corpo (uma única fonte da verdade).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_mutuo_texto_legal (
  versao      integer PRIMARY KEY,
  titulo      text NOT NULL,
  corpo       text NOT NULL,
  hash        text NOT NULL,              -- sha256(corpo) — a tela confere e a ciência grava
  vigente     boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.erp_mutuo_texto_legal IS 'Texto do card legal do mútuo, versionado. Só muda por migration (nova versão). A tela sempre mostra a versão vigente e a ciência grava versão+hash.';

WITH t(versao, titulo, corpo) AS (
  VALUES (
    1,
    'Empréstimo entre empresas do grupo — pontos legais antes de prosseguir',
$corpo$Este lançamento registra um empréstimo de dinheiro entre duas empresas do mesmo grupo (mútuo). Antes de prosseguir, confirme com seu contador os pontos abaixo — o sistema registra a operação, mas não substitui a orientação contábil/jurídica:

1. Contrato (Código Civil, arts. 586 a 592). O mútuo é o empréstimo de coisas fungíveis (dinheiro). Recomenda-se contrato escrito entre as empresas, com valor, data, vencimentos e condições. Anexe o contrato nesta tela.

2. Juros (Código Civil, art. 591). No mútuo com fins econômicos presumem-se devidos juros. Se a operação for sem juros, isso deve estar expresso no contrato — marque a opção "sem juros" aqui, de forma explícita. Juros fora do padrão de mercado entre partes ligadas podem ter efeito tributário.

3. Prova e eficácia (Código Civil, art. 221). O contrato particular faz prova entre as partes; para efeito perante terceiros, observe registro quando aplicável.

4. IOF (Lei nº 9.779/1999, art. 13, e Decreto nº 6.306/2007, art. 7º). Operações de crédito entre pessoas jurídicas, inclusive mútuo de recursos, estão sujeitas ao IOF, apurado conforme a legislação vigente. O valor exato depende do prazo e deve ser confirmado com o contador — por isso a pendência "IOF a confirmar com o contador" fica aberta e, quando confirmado, vira um título a pagar na empresa que empresta.

5. Simples Nacional (LC nº 123/2006, art. 3º, §4º). Há vedações e cuidados quando empresas do grupo participam de outras pessoas jurídicas ou realizam certas operações; verifique se o enquadramento de alguma das empresas é afetado.

Os valores e alíquotas citados pelo sistema são parâmetros com base legal e aparecem como "a confirmar" quando não confirmados — nunca são aplicados automaticamente sem a sua confirmação.$corpo$
  )
)
INSERT INTO public.erp_mutuo_texto_legal (versao, titulo, corpo, hash, vigente)
SELECT versao, titulo, corpo, encode(extensions.digest(convert_to(corpo, 'UTF8'), 'sha256'), 'hex'), true
  FROM t
ON CONFLICT (versao) DO NOTHING;

-- ----------------------------------------------------------------------------
-- C) IOF PARAMETRIZADO (RD-107) — base legal citada, NUNCA número cravado no código
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_mutuo_iof_aliquota (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vigente_desde       date NOT NULL,
  aliquota_diaria     numeric(12,8) NOT NULL,     -- IOF/crédito por dia (fração)
  aliquota_adicional  numeric(12,8) NOT NULL,     -- adicional fixo (fração)
  teto_dias           integer NOT NULL DEFAULT 365,
  base_legal          text NOT NULL,
  confirmado          boolean NOT NULL DEFAULT false,  -- só o contador confirma; enquanto false, tela mostra "a confirmar"
  observacao          text,
  created_at          timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.erp_mutuo_iof_aliquota IS 'Parâmetros de IOF do mútuo (RD-107): alíquotas com base legal, versionadas por vigência. Enquanto confirmado=false a tela exibe "a confirmar" e não aplica o valor.';

-- Seed inicial NÃO confirmado: base legal citada; valores a confirmar com o contador (RD-107).
INSERT INTO public.erp_mutuo_iof_aliquota (vigente_desde, aliquota_diaria, aliquota_adicional, teto_dias, base_legal, confirmado, observacao)
SELECT date '2026-01-01', 0, 0, 365,
       'Lei nº 9.779/1999, art. 13; Decreto nº 6.306/2007, art. 7º (IOF/crédito em mútuo entre pessoas jurídicas).',
       false,
       'Alíquotas a confirmar com o contador conforme a legislação vigente na data. Enquanto não confirmadas, o ERP não calcula nem aplica IOF — apenas sinaliza a pendência.'
WHERE NOT EXISTS (SELECT 1 FROM public.erp_mutuo_iof_aliquota);

-- ----------------------------------------------------------------------------
-- D) LIGAÇÃO AOS TÍTULOS (aditivo, nullable — não altera dado de cliente)
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_pagar   ADD COLUMN IF NOT EXISTS mutuo_id uuid REFERENCES public.erp_mutuo(id);
ALTER TABLE public.erp_pagar   ADD COLUMN IF NOT EXISTS mutuo_parcela_id uuid REFERENCES public.erp_mutuo_parcela(id);
ALTER TABLE public.erp_receber ADD COLUMN IF NOT EXISTS mutuo_id uuid REFERENCES public.erp_mutuo(id);
ALTER TABLE public.erp_receber ADD COLUMN IF NOT EXISTS mutuo_parcela_id uuid REFERENCES public.erp_mutuo_parcela(id);
CREATE INDEX IF NOT EXISTS ix_erp_pagar_mutuo   ON public.erp_pagar(mutuo_id)   WHERE mutuo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_erp_receber_mutuo ON public.erp_receber(mutuo_id) WHERE mutuo_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- E) CÓDIGO DE DRE PRÓPRIO — bloco separado, fora de receita bruta/EBITDA/EBIT
--    dre_grupo 'MUTUO_GRUPO' não está em nenhum whitelist de subtotal da DRE
--    (fn_psgc_dre_consolidada / v_psgc_dre_nivel2) nem é 'NEUTRO' (logo aparece
--    como bloco próprio no detalhamento v_psgc_dre_nivel3). No consolidado os dois
--    lados se anulam por não entrarem em nenhuma linha de resultado.
-- ----------------------------------------------------------------------------
INSERT INTO public.psgc_contas
  (codigo, nome, nivel, pai_codigo, natureza, dre_grupo, dre_ordem, tipo,
   afeta_margem_bruta, afeta_margem_contribuicao, afeta_ebitda, descricao, ativo, versao, imutavel)
VALUES
  ('MUT', 'Empréstimos entre empresas do grupo (mútuo)', 1, NULL, 'nao_operacional', 'MUTUO_GRUPO', 1200, 'estrutural',
   false, false, false,
   'Movimentação de principal de empréstimo (mútuo) entre empresas do mesmo grupo. Não é receita nem despesa operacional; fica fora de receita bruta, EBITDA e resultado operacional. No consolidado, os dois lados se anulam.',
   true, 1, false)
ON CONFLICT (codigo) DO NOTHING;

-- ----------------------------------------------------------------------------
-- F) RLS, REVOKE anon, GRANTS
--    Acesso ao mútuo por QUALQUER um dos dois lados (mutuante OU mutuária).
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_mutuo          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_parcela  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_ciencia  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_texto_legal  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_iof_aliquota  ENABLE ROW LEVEL SECURITY;

-- Ajuste revisor (1): policies SÓ de LEITURA (erp_mutuo_ro/_parcela_ro). Toda gravação passa pelas RPCs
-- SECURITY DEFINER (que exigem o card de ciência); gravação direta via REST fica barrada (sem GRANT
-- INSERT/UPDATE abaixo). DROP + CREATE do MESMO nome (idempotente; sem DROP de policy antiga sem recriar → RD-97).
DROP POLICY IF EXISTS erp_mutuo_ro ON public.erp_mutuo;
CREATE POLICY erp_mutuo_ro ON public.erp_mutuo
  FOR SELECT
  USING (empresa_mutuante_id IN (SELECT get_user_company_ids()) OR empresa_mutuaria_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS erp_mutuo_parcela_ro ON public.erp_mutuo_parcela;
CREATE POLICY erp_mutuo_parcela_ro ON public.erp_mutuo_parcela
  FOR SELECT
  USING (mutuo_id IN (SELECT m.id FROM public.erp_mutuo m
            WHERE m.empresa_mutuante_id IN (SELECT get_user_company_ids()) OR m.empresa_mutuaria_id IN (SELECT get_user_company_ids())) OR is_admin());

DROP POLICY IF EXISTS erp_mutuo_ciencia_ro ON public.erp_mutuo_ciencia;
CREATE POLICY erp_mutuo_ciencia_ro ON public.erp_mutuo_ciencia
  FOR SELECT
  USING (empresa_mutuante_id IN (SELECT get_user_company_ids()) OR empresa_mutuaria_id IN (SELECT get_user_company_ids()) OR is_admin());

-- texto legal e IOF são catálogos de leitura para authenticated (sem dado de cliente)
DROP POLICY IF EXISTS erp_mutuo_texto_legal_ro ON public.erp_mutuo_texto_legal;
CREATE POLICY erp_mutuo_texto_legal_ro ON public.erp_mutuo_texto_legal FOR SELECT USING (true);
DROP POLICY IF EXISTS erp_mutuo_iof_aliquota_ro ON public.erp_mutuo_iof_aliquota;
CREATE POLICY erp_mutuo_iof_aliquota_ro ON public.erp_mutuo_iof_aliquota FOR SELECT USING (true);

REVOKE ALL ON TABLE public.erp_mutuo, public.erp_mutuo_parcela, public.erp_mutuo_ciencia,
                     public.erp_mutuo_texto_legal, public.erp_mutuo_iof_aliquota FROM anon, PUBLIC;
-- Ajuste revisor (1): só SELECT para authenticated — escrita só via RPCs (ciência obrigatória).
GRANT SELECT ON TABLE public.erp_mutuo, public.erp_mutuo_parcela TO authenticated;
GRANT SELECT ON TABLE public.erp_mutuo_ciencia, public.erp_mutuo_texto_legal, public.erp_mutuo_iof_aliquota TO authenticated;

-- ============================================================================
-- PARTE 2 — DRE: o mútuo entra num bloco próprio ('MUT'), fora do resultado.
-- 2a) Helper que alimenta o bloco 'MUT' a partir dos títulos do mútuo.
--     Mutuante (a receber) entra com sinal +, mutuária (a pagar) com sinal - →
--     no consolidado (soma das duas empresas) o bloco se anula.
--     Como fn_psgc_recalcular_dre_mes já faz DELETE das linhas do mês antes de
--     reconstruir, aqui é só INSERT (sem conflito).
-- ============================================================================
-- Ajuste revisor (3): SECURITY INVOKER — mesma classe do chamador fn_psgc_recalcular_dre_mes (que não tem
-- SECURITY, logo INVOKER). Assim não é um DEFINER sem guarda liberado para authenticated gravar a DRE de
-- qualquer empresa: roda com o papel do chamador (a DRE já é escopada por empresa/mês). Idempotente: faz
-- DELETE do bloco MUT da empresa/mês antes dos INSERTs (uma 2ª chamada estouraria idx_dre_unique_v3).
CREATE OR REPLACE FUNCTION public.fn_psgc_mutuo_recalcular(p_company_id uuid, p_ano integer, p_mes integer)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $fn$
DECLARE v_ini date; v_fim date;
BEGIN
  v_ini := make_date(p_ano, p_mes, 1);
  v_fim := (v_ini + interval '1 month - 1 day')::date;
  DELETE FROM psgc_dre WHERE company_id=p_company_id AND ano=p_ano AND mes=p_mes AND psgc_codigo='MUT';
  -- COMPETÊNCIA
  INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
  SELECT p_company_id, p_ano, p_mes, NULL, NULL, 'MUT', SUM(v), SUM(q), 'etl_mutuo', 'competencia'
  FROM (
    SELECT  r.valor AS v, 1 AS q FROM erp_receber r
      WHERE r.company_id = p_company_id AND r.mutuo_id IS NOT NULL AND r.deleted_at IS NULL
        AND COALESCE(r.data_competencia, r.data_emissao) BETWEEN v_ini AND v_fim
        AND (r.status IS NULL OR r.status NOT IN ('cancelado','renegociado'))
    UNION ALL
    SELECT -p.valor AS v, 1 AS q FROM erp_pagar p
      WHERE p.company_id = p_company_id AND p.mutuo_id IS NOT NULL AND p.deleted_at IS NULL
        AND COALESCE(p.data_competencia, p.data_emissao) BETWEEN v_ini AND v_fim
        AND (p.status IS NULL OR p.status NOT IN ('CANCELADO','cancelado'))
  ) s HAVING SUM(q) > 0;
  -- CAIXA (pelas baixas do mês)
  INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
  SELECT p_company_id, p_ano, p_mes, NULL, NULL, 'MUT', SUM(v), SUM(q), 'etl_mutuo', 'caixa'
  FROM (
    SELECT  b.valor AS v, 1 AS q FROM erp_receber_baixa b JOIN erp_receber r ON r.id = b.receber_id
      WHERE r.company_id = p_company_id AND r.mutuo_id IS NOT NULL AND b.deleted_at IS NULL AND r.deleted_at IS NULL
        AND b.data BETWEEN v_ini AND v_fim
    UNION ALL
    SELECT -b.valor AS v, 1 AS q FROM erp_pagar_baixa b JOIN erp_pagar p ON p.id = b.pagar_id
      WHERE p.company_id = p_company_id AND p.mutuo_id IS NOT NULL AND b.deleted_at IS NULL AND p.deleted_at IS NULL
        AND b.data BETWEEN v_ini AND v_fim
  ) s HAVING SUM(q) > 0;
END; $fn$;

REVOKE ALL ON FUNCTION public.fn_psgc_mutuo_recalcular(uuid,integer,integer) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_psgc_mutuo_recalcular(uuid,integer,integer) TO authenticated, service_role;

-- 2b) ETL principal: exclui os títulos do mútuo da classificação normal (senão o
--     "a receber" do mutuante cairia em 1.4/ROB inflando a receita) e, ao final,
--     chama o helper que monta o bloco 'MUT'. As exclusões são os únicos pontos
--     alterados; como ainda não há dado de mútuo em nenhuma empresa, a saída para
--     títulos não-mútuo é idêntica à atual (provado por diff no @pos-migration).
--     Corpo reproduzido EXATAMENTE do definido em produção; as ÚNICAS mudanças são:
--       · 5 filtros "AND <t>.mutuo_id IS NULL" (ramos OMIE-receber, pagar/receber direto, pagar/receber caixa)
--       · 1 "PERFORM public.fn_psgc_mutuo_recalcular(...)" antes do RETURN QUERY final.
CREATE OR REPLACE FUNCTION public.fn_psgc_recalcular_dre_mes(p_company_id uuid, p_ano integer, p_mes integer)
 RETURNS TABLE(linhas_processadas bigint, valor_agregado numeric, contas_unicas bigint, lns_distintas bigint)
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_data_inicio date;
  v_data_fim date;
  v_tem_omie boolean;
  v_tem_lancamentos_no_mes boolean;
  v_tem_pagar_emissao boolean;
  v_tem_receber_emissao boolean;
  v_tem_pagar_caixa boolean;
  v_tem_receber_caixa boolean;
BEGIN
  -- [GE G0-F / RD-69] passa a honrar empresas de demonstração (is_demo), sem promovê-las a 'producao'.
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = p_company_id AND (ambiente_tenant = 'producao' OR is_demo IS TRUE)) THEN
    RETURN;
  END IF;

  v_data_inicio := make_date(p_ano, p_mes, 1);
  v_data_fim := (v_data_inicio + interval '1 month - 1 day')::date;

  v_tem_omie := EXISTS(
    SELECT 1 FROM company_data_sources cds
    JOIN data_sources ds ON ds.id=cds.data_source_id
    WHERE cds.company_id=p_company_id AND cds.ativo AND ds.slug ILIKE '%omie%'
  );

  v_tem_lancamentos_no_mes := EXISTS(
    SELECT 1 FROM erp_lancamentos
    WHERE company_id=p_company_id
      AND data_emissao IS NOT NULL
      AND fn_parse_data_text(data_emissao) BETWEEN v_data_inicio AND v_data_fim
    LIMIT 1
  );

  v_tem_pagar_emissao := EXISTS(
    SELECT 1 FROM erp_pagar
    WHERE company_id=p_company_id AND COALESCE(data_competencia, data_emissao) IS NOT NULL
      AND COALESCE(data_competencia, data_emissao) BETWEEN v_data_inicio AND v_data_fim AND deleted_at IS NULL LIMIT 1
  );
  v_tem_receber_emissao := EXISTS(
    SELECT 1 FROM erp_receber
    WHERE company_id=p_company_id AND COALESCE(data_competencia, data_emissao) IS NOT NULL
      AND COALESCE(data_competencia, data_emissao)::date BETWEEN v_data_inicio AND v_data_fim AND deleted_at IS NULL LIMIT 1
  );

  -- [FIX] gate do CAIXA do PAGAR olha as BAIXAS do mês (não data_pagamento do cabeçalho).
  v_tem_pagar_caixa := EXISTS(
    SELECT 1 FROM erp_pagar_baixa b
    JOIN erp_pagar p ON p.id = b.pagar_id
    WHERE p.company_id=p_company_id AND b.deleted_at IS NULL AND p.deleted_at IS NULL
      AND b.data BETWEEN v_data_inicio AND v_data_fim
      AND (p.status IS NULL OR p.status NOT IN ('CANCELADO','cancelado')) LIMIT 1
  );
  -- [FIX] gate do CAIXA do RECEBER olha as BAIXAS do mês (senão título baixado com data_pagamento NULL some).
  v_tem_receber_caixa := EXISTS(
    SELECT 1 FROM erp_receber_baixa b
    JOIN erp_receber r ON r.id = b.receber_id
    WHERE r.company_id=p_company_id AND b.deleted_at IS NULL AND r.deleted_at IS NULL
      AND b.data BETWEEN v_data_inicio AND v_data_fim
      AND (r.status IS NULL OR r.status NOT IN ('cancelado','renegociado')) LIMIT 1
  );

  DELETE FROM psgc_dre WHERE company_id = p_company_id AND ano = p_ano AND mes = p_mes;

  IF v_tem_omie THEN
    -- ===== RAMO OMIE — INALTERADO (RD-53) =====
    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes, ln_id_val, ln_nome_val, codigo_psgc, SUM(v), SUM(q), 'etl_pagar_omie', 'competencia'
    FROM (
      SELECT v.business_line_id as ln_id_val, bl.name as ln_nome_val,
        COALESCE(pd.psgc_codigo, '6.11') as codigo_psgc,
        v.valor_distribuido as v, 1 as q
      FROM v_psgc_pagar_distribuido v
      LEFT JOIN business_lines bl ON bl.id=v.business_line_id
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd
        JOIN psgc_contas pc ON pc.codigo=pd.psgc_codigo
        WHERE pd.company_id=v.company_id AND pd.origem_codigo=v.categoria AND pd.ativo
          AND pc.dre_grupo NOT IN ('ROB','RECEITAS_NAO_OP')
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) pd ON true
      WHERE v.company_id=p_company_id AND v.data_emissao BETWEEN v_data_inicio AND v_data_fim
        AND (v.status IS NULL OR v.status NOT IN ('CANCELADO','cancelado'))
    ) sub GROUP BY ln_id_val, ln_nome_val, codigo_psgc
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=EXCLUDED.valor, qtd_lancamentos=EXCLUDED.qtd_lancamentos, calculated_at=NOW();

    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes, ln_id_val, ln_nome_val, codigo_psgc, SUM(v), SUM(q), 'etl_receber', 'competencia'
    FROM (
      SELECT cln.ln_id as ln_id_val, cln.ln_nome as ln_nome_val,
        COALESCE(pd.psgc_codigo, '1.4') as codigo_psgc,
        COALESCE(r.valor, 0) as v, 1 as q
      FROM erp_receber r
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo, pc.dre_grupo FROM psgc_depara pd
        JOIN psgc_contas pc ON pc.codigo=pd.psgc_codigo
        WHERE pd.company_id=r.company_id AND pd.origem_codigo=r.categoria AND pd.ativo
          AND pc.dre_grupo IN ('ROB','RECEITAS_NAO_OP','NAO_OPER','RESULT_FIN')
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) pd ON true
      LEFT JOIN LATERAL fn_psgc_classificar_ln(r.company_id, COALESCE((SELECT descricao FROM erp_plano_contas WHERE company_id=r.company_id AND codigo=r.categoria LIMIT 1), r.categoria, r.descricao, '')) cln ON true
      WHERE r.company_id=p_company_id AND COALESCE(r.data_competencia, r.data_emissao) IS NOT NULL
        AND COALESCE(r.data_competencia, r.data_emissao)::date BETWEEN v_data_inicio AND v_data_fim AND r.deleted_at IS NULL AND NOT COALESCE(r.eh_repasse_cartao,false)
        AND (r.status IS NULL OR r.status NOT IN ('cancelado','renegociado'))
        AND r.mutuo_id IS NULL
    ) sub GROUP BY ln_id_val, ln_nome_val, codigo_psgc
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=psgc_dre.valor+EXCLUDED.valor, qtd_lancamentos=psgc_dre.qtd_lancamentos+EXCLUDED.qtd_lancamentos, calculated_at=NOW();

  ELSIF v_tem_lancamentos_no_mes THEN
    -- ===== RAMO LANÇAMENTOS — INALTERADO (RD-53) =====
    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes, ln_id_val, ln_nome_val, codigo_psgc, SUM(v), SUM(q), 'etl_lancamento', 'competencia'
    FROM (
      SELECT
        COALESCE(l.business_line_id, cln.ln_id) as ln_id_val,
        COALESCE((SELECT name FROM business_lines WHERE id=l.business_line_id), cln.ln_nome) as ln_nome_val,
        CASE
          WHEN LOWER(l.tipo) IN ('receita','receber') THEN
            COALESCE(
              (SELECT pd.psgc_codigo FROM psgc_depara pd
               JOIN psgc_contas pc ON pc.codigo=pd.psgc_codigo
               WHERE pd.company_id=l.company_id AND pd.origem_codigo IN (l.plano_conta_codigo, l.categoria) AND pd.ativo
                 AND pc.dre_grupo IN ('ROB','RECEITAS_NAO_OP','NAO_OPER','RESULT_FIN')
               ORDER BY pd.confianca DESC, pd.revisado DESC, (pd.origem_codigo=l.plano_conta_codigo) DESC LIMIT 1),
              fn_classificar_categoria_siga_tipo(l.categoria, 'receber'),
              '1.4'
            )
          ELSE
            COALESCE(
              (SELECT pd.psgc_codigo FROM psgc_depara pd
               JOIN psgc_contas pc ON pc.codigo=pd.psgc_codigo
               WHERE pd.company_id=l.company_id AND pd.origem_codigo IN (l.plano_conta_codigo, l.categoria) AND pd.ativo
                 AND pc.dre_grupo NOT IN ('ROB','RECEITAS_NAO_OP')
               ORDER BY pd.confianca DESC, pd.revisado DESC, (pd.origem_codigo=l.plano_conta_codigo) DESC LIMIT 1),
              fn_classificar_categoria_siga_tipo(l.categoria, 'pagar'),
              '6.11'
            )
        END as codigo_psgc,
        ABS(COALESCE(l.valor_documento, 0)) as v, 1 as q
      FROM erp_lancamentos l
      LEFT JOIN LATERAL fn_psgc_classificar_ln(l.company_id, COALESCE(l.descricao, l.categoria, l.subcategoria, '')) cln ON true
      WHERE l.company_id=p_company_id
        AND l.data_emissao IS NOT NULL
        AND fn_parse_data_text(l.data_emissao) BETWEEN v_data_inicio AND v_data_fim
        AND (l.status IS NULL OR l.status != 'cancelado')
    ) sub GROUP BY ln_id_val, ln_nome_val, codigo_psgc
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=EXCLUDED.valor, qtd_lancamentos=EXCLUDED.qtd_lancamentos, calculated_at=NOW();
  END IF;

  IF v_tem_pagar_emissao AND NOT v_tem_lancamentos_no_mes AND NOT v_tem_omie THEN
    -- ===== PAGAR DIRETO (competência) — INALTERADO =====
    WITH her AS (SELECT * FROM fn_psgc_depara_herdado(p_company_id))
    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes, NULL, NULL, codigo_psgc, SUM(v), SUM(q), 'etl_pagar_direto', 'competencia'
    FROM (
      SELECT
        COALESCE(
          ndp.psgc_codigo,                                                   -- NEUTRO/DESTINACAO (0.x, fora do resultado)
          dpop.psgc_codigo,                                                  -- de-para operacional (CMV/DESP_*/IMPOSTOS_VENDA/NAO_OPER)
          her.psgc_codigo,
          CASE WHEN epc.tipo = 'investimento' THEN COALESCE(dp.psgc_codigo, '9.3') WHEN epc.tipo = 'custo' THEN '4.1' ELSE '6.11' END  -- fallback ATUAL mantido
        ) AS codigo_psgc,
        p.valor AS v, 1 AS q
      FROM erp_pagar p
      LEFT JOIN erp_plano_contas epc ON epc.company_id = p.company_id AND epc.codigo = p.categoria LEFT JOIN her ON her.origem_codigo = p.categoria
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = p.company_id AND pd.origem_codigo = p.categoria AND pd.ativo
          AND pcx.dre_grupo = 'NAO_OPER'
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) dp ON true
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = p.company_id AND pd.origem_codigo = p.categoria AND pd.ativo
          AND pcx.dre_grupo IN ('NEUTRO','DESTINACAO')
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) ndp ON true
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = p.company_id AND pd.origem_codigo = p.categoria AND pd.ativo
          AND pcx.dre_grupo NOT IN ('ROB','RECEITAS_NAO_OP','NEUTRO','DESTINACAO')
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) dpop ON true
      WHERE p.company_id = p_company_id AND COALESCE(p.data_competencia, p.data_emissao) IS NOT NULL
        AND COALESCE(p.data_competencia, p.data_emissao) BETWEEN v_data_inicio AND v_data_fim AND p.deleted_at IS NULL
        AND (p.status IS NULL OR p.status NOT IN ('CANCELADO','cancelado'))
        AND p.mutuo_id IS NULL
    ) sub
    GROUP BY codigo_psgc
    HAVING SUM(q) > 0
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=psgc_dre.valor+EXCLUDED.valor, qtd_lancamentos=psgc_dre.qtd_lancamentos+EXCLUDED.qtd_lancamentos, calculated_at=NOW();
  END IF;

  IF v_tem_receber_emissao AND NOT v_tem_lancamentos_no_mes AND NOT v_tem_omie THEN
    -- ===== RECEBER DIRETO (competência) — INALTERADO =====
    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes,
           (SELECT id FROM business_lines WHERE company_id=p_company_id AND is_active=true ORDER BY ln_number LIMIT 1),
           (SELECT name FROM business_lines WHERE company_id=p_company_id AND is_active=true ORDER BY ln_number LIMIT 1),
           codigo_psgc, SUM(v), SUM(q), 'etl_receber_direto', 'competencia'
    FROM (
      SELECT COALESCE(dp.psgc_codigo, '1.4') AS codigo_psgc,
             r.valor AS v, 1 AS q
      FROM erp_receber r
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo, pcx.dre_grupo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = r.company_id AND pd.origem_codigo = r.categoria AND pd.ativo
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) dp ON true
      WHERE r.company_id=p_company_id AND COALESCE(r.data_competencia, r.data_emissao) IS NOT NULL
        AND COALESCE(r.data_competencia, r.data_emissao)::date BETWEEN v_data_inicio AND v_data_fim AND r.deleted_at IS NULL AND NOT COALESCE(r.eh_repasse_cartao,false)
        AND (r.status IS NULL OR r.status NOT IN ('cancelado','renegociado'))
        AND r.mutuo_id IS NULL
    ) sub
    GROUP BY codigo_psgc
    HAVING SUM(q) > 0
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=psgc_dre.valor+EXCLUDED.valor, qtd_lancamentos=psgc_dre.qtd_lancamentos+EXCLUDED.qtd_lancamentos, calculated_at=NOW();
  END IF;

  IF v_tem_pagar_caixa THEN
    -- ===== PAGAR CAIXA — [FIX] lê das BAIXAS (erp_pagar_baixa): valor=b.valor, competência=b.data =====
    WITH her AS (SELECT * FROM fn_psgc_depara_herdado(p_company_id))
    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes, NULL, NULL, codigo_psgc, SUM(v), SUM(q), 'etl_pagar_caixa', 'caixa'
    FROM (
      SELECT
        COALESCE(
          ndp.psgc_codigo,
          dpop.psgc_codigo,
          her.psgc_codigo,
          CASE WHEN epc.tipo = 'investimento' THEN COALESCE(dp.psgc_codigo, '9.3') WHEN epc.tipo = 'custo' THEN '4.1' ELSE '6.11' END
        ) AS codigo_psgc,
        b.valor AS v, 1 AS q
      FROM erp_pagar_baixa b
      JOIN erp_pagar p ON p.id = b.pagar_id
      LEFT JOIN erp_plano_contas epc ON epc.company_id = p.company_id AND epc.codigo = p.categoria LEFT JOIN her ON her.origem_codigo = p.categoria
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = p.company_id AND pd.origem_codigo = p.categoria AND pd.ativo
          AND pcx.dre_grupo = 'NAO_OPER'
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) dp ON true
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = p.company_id AND pd.origem_codigo = p.categoria AND pd.ativo
          AND pcx.dre_grupo IN ('NEUTRO','DESTINACAO')
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) ndp ON true
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = p.company_id AND pd.origem_codigo = p.categoria AND pd.ativo
          AND pcx.dre_grupo NOT IN ('ROB','RECEITAS_NAO_OP','NEUTRO','DESTINACAO')
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) dpop ON true
      WHERE p.company_id = p_company_id AND b.deleted_at IS NULL
        AND b.data BETWEEN v_data_inicio AND v_data_fim AND p.deleted_at IS NULL
        AND (p.status IS NULL OR p.status NOT IN ('CANCELADO','cancelado'))
        AND p.mutuo_id IS NULL
    ) sub
    GROUP BY codigo_psgc
    HAVING SUM(q) > 0
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=EXCLUDED.valor, qtd_lancamentos=EXCLUDED.qtd_lancamentos, calculated_at=NOW();
  END IF;

  IF v_tem_receber_caixa THEN
    -- ===== RECEBER CAIXA — [FIX] lê das BAIXAS (erp_receber_baixa): valor=b.valor, competência=b.data =====
    INSERT INTO psgc_dre (company_id, ano, mes, ln_id, ln_nome, psgc_codigo, valor, qtd_lancamentos, source, regime)
    SELECT p_company_id, p_ano, p_mes,
           (SELECT id FROM business_lines WHERE company_id=p_company_id AND is_active=true ORDER BY ln_number LIMIT 1),
           (SELECT name FROM business_lines WHERE company_id=p_company_id AND is_active=true ORDER BY ln_number LIMIT 1),
           codigo_psgc, SUM(v), SUM(q), 'etl_receber_caixa', 'caixa'
    FROM (
      SELECT COALESCE(dp.psgc_codigo, '1.4') AS codigo_psgc,
             b.valor AS v, 1 AS q
      FROM erp_receber_baixa b
      JOIN erp_receber r ON r.id = b.receber_id
      LEFT JOIN LATERAL (
        SELECT pd.psgc_codigo, pcx.dre_grupo FROM psgc_depara pd JOIN psgc_contas pcx ON pcx.codigo = pd.psgc_codigo
        WHERE pd.company_id = r.company_id AND pd.origem_codigo = r.categoria AND pd.ativo
        ORDER BY pd.confianca DESC, pd.revisado DESC LIMIT 1
      ) dp ON true
      WHERE r.company_id=p_company_id AND b.deleted_at IS NULL
        AND b.data BETWEEN v_data_inicio AND v_data_fim AND r.deleted_at IS NULL
        AND lower(COALESCE(b.forma,'')) NOT IN ('cartao_debito','cartao_credito')
        AND (r.status IS NULL OR r.status NOT IN ('cancelado','renegociado'))
        AND r.mutuo_id IS NULL
    ) sub
    GROUP BY codigo_psgc
    HAVING SUM(q) > 0
    ON CONFLICT (company_id, ano, mes, ln_id, psgc_codigo, regime, origem_sistema_lancamento, source) DO UPDATE
      SET valor=EXCLUDED.valor, qtd_lancamentos=EXCLUDED.qtd_lancamentos, calculated_at=NOW();
  END IF;

  -- [MÚTUO] bloco próprio 'MUT' (fora do resultado operacional/EBITDA/receita bruta); consolidado anula.
  PERFORM public.fn_psgc_mutuo_recalcular(p_company_id, p_ano, p_mes);

  RETURN QUERY
  SELECT SUM(d.qtd_lancamentos)::bigint, SUM(d.valor)::numeric, COUNT(DISTINCT d.psgc_codigo)::bigint, COUNT(DISTINCT d.ln_id)::bigint
  FROM psgc_dre d WHERE d.company_id=p_company_id AND d.ano=p_ano AND d.mes=p_mes;
END;
$function$;



-- ============================================================================
-- PARTE 3 — RPCs do mútuo + mensagem da transferência
--   fn_mutuo_categoria (helper) · fn_mutuo_registrar · fn_mutuo_devolver ·
--   fn_mutuo_converter · fn_mutuo_iof_confirmar · fn_mutuo_saldo (leitura) +
--   fn_conciliacao_transferir (MESMA trava cross-CNPJ; mensagem que oferece mútuo)
-- Todas SECURITY DEFINER, search_path=public. Acesso por QUALQUER um dos dois lados
-- (quem registra precisa de acesso a pelo menos um lado; sem acesso aos dois, o
-- mútuo nasce 'aguardando_confirmacao'). Card de ciência legal é OBRIGATÓRIO.
-- Nenhuma cria/altera conta bancária nem muda COMO o dinheiro se move fora do mútuo.
-- ============================================================================

-- Helper: garante (on-demand, ADITIVO) a categoria de plano de contas do mútuo
-- para uma empresa e devolve o código. NUNCA altera categoria existente.
-- ci-sem-guarda: fn_mutuo_categoria — só garante (on-demand, aditivo) uma categoria de plano de contas (dado de
-- referência, não financeiro) para empresa do MESMO mútuo; o acesso já é conferido nas RPCs chamadoras
-- (fn_mutuo_registrar/fn_mutuo_converter), e o mútuo pode legitimamente tocar a empresa que o usuário ainda não acessa.
CREATE OR REPLACE FUNCTION public.fn_mutuo_categoria(p_company_id uuid, p_lado text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fc$
DECLARE v_codigo text; v_desc text;
BEGIN
  IF p_lado = 'receber' THEN
    v_codigo := 'MUT.REC'; v_desc := 'Empréstimo a empresas do grupo (a receber)';
  ELSE
    v_codigo := 'MUT.PAG'; v_desc := 'Empréstimo de empresas do grupo (a pagar)';
  END IF;
  INSERT INTO public.erp_plano_contas (company_id, codigo, descricao, grupo, tipo, nivel, ativo, sugerida_global)
  SELECT p_company_id, v_codigo, v_desc, 'financeiro', 'financeiro', 1, true, true
  WHERE NOT EXISTS (
    SELECT 1 FROM public.erp_plano_contas WHERE company_id = p_company_id AND codigo = v_codigo
  );
  RETURN v_codigo;
END; $fc$;
REVOKE ALL ON FUNCTION public.fn_mutuo_categoria(uuid,text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_categoria(uuid,text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- REGISTRAR: cria o mútuo, as parcelas e os dois títulos (a receber no mutuante,
-- a pagar na mutuária), grava a ciência legal e a auditoria, e recalcula a DRE.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_registrar(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f1$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_mutuante uuid := (p_input->>'empresa_mutuante_id')::uuid;
  v_mutuaria uuid := (p_input->>'empresa_mutuaria_id')::uuid;
  v_valor numeric := (p_input->>'valor')::numeric;
  v_data_contrato date := COALESCE((p_input->>'data_contrato')::date, CURRENT_DATE);
  v_juros numeric := COALESCE((p_input->>'juros_percent_mes')::numeric, 0);
  v_sem_juros boolean := COALESCE((p_input->>'sem_juros')::boolean, false);
  v_grp_mut uuid; v_grp_mur uuid;
  v_acesso_mut boolean; v_acesso_mur boolean;
  v_status text;
  v_versao int := (p_input->'ciencia'->>'texto_legal_versao')::int;
  v_hash text := p_input->'ciencia'->>'texto_legal_hash';
  v_mutuo_id uuid;
  v_cat_rec text; v_cat_pag text;
  v_nome_mut text; v_nome_mur text;
  v_parcelas jsonb := COALESCE(p_input->'parcelas', '[]'::jsonb);
  v_total int; v_i int := 0;
  v_par jsonb; v_pvenc date; v_pval numeric; v_ptipo text;
  v_par_id uuid; v_rec_id uuid; v_pag_id uuid;
  v_first_rec uuid; v_first_pag uuid;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario'); END IF;
  IF v_mutuante IS NULL OR v_mutuaria IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','empresas_obrigatorias'); END IF;
  IF v_mutuante = v_mutuaria THEN RETURN jsonb_build_object('ok',false,'erro','empresas_iguais'); END IF;
  IF v_valor IS NULL OR v_valor <= 0 THEN RETURN jsonb_build_object('ok',false,'erro','valor_invalido'); END IF;

  SELECT group_id, COALESCE(nome_fantasia,razao_social,'empresa') INTO v_grp_mut, v_nome_mut FROM companies WHERE id=v_mutuante;
  SELECT group_id, COALESCE(nome_fantasia,razao_social,'empresa') INTO v_grp_mur, v_nome_mur FROM companies WHERE id=v_mutuaria;
  IF v_grp_mut IS NULL OR v_grp_mur IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','empresa_sem_grupo'); END IF;
  IF v_grp_mut <> v_grp_mur THEN RETURN jsonb_build_object('ok',false,'erro','empresas_de_grupos_diferentes'); END IF;

  v_acesso_mut := (v_mutuante IN (SELECT get_user_company_ids())) OR is_admin();
  v_acesso_mur := (v_mutuaria IN (SELECT get_user_company_ids())) OR is_admin();
  -- Ajuste revisor (2): exige acesso aos DOIS lados (ou admin). Sem isso, registrar criaria o
  -- 'a pagar' numa empresa SEM acesso (gravação cross-tenant). O status 'aguardando_confirmacao'
  -- segue no CHECK, mas sem uso: com acesso aos dois lados o mútuo nasce sempre 'ativo'.
  IF NOT (v_acesso_mut AND v_acesso_mur) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para registrar o empréstimo, você precisa ter acesso às duas empresas (quem empresta e quem recebe), porque o sistema lança o ''a receber'' numa e o ''a pagar'' na outra. Peça a quem administra a outra empresa para registrar, ou para liberar seu acesso.');
  END IF;
  v_status := 'ativo';

  -- Ciência legal OBRIGATÓRIA: versão vigente e hash conferem (prova do texto exibido).
  IF v_versao IS NULL OR v_hash IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','ciencia_obrigatoria'); END IF;
  IF NOT EXISTS (SELECT 1 FROM erp_mutuo_texto_legal WHERE versao=v_versao AND hash=v_hash AND vigente) THEN
    RETURN jsonb_build_object('ok',false,'erro','ciencia_invalida');
  END IF;

  -- Parcelas informadas; se vazio, uma parcela principal com o total (venc. em +30d por padrão).
  IF jsonb_array_length(v_parcelas) = 0 THEN
    v_parcelas := jsonb_build_array(jsonb_build_object(
      'vencimento', COALESCE(p_input->>'vencimento', (v_data_contrato + 30)::text),
      'valor', v_valor, 'tipo','principal'));
  END IF;
  v_total := jsonb_array_length(v_parcelas);

  v_cat_rec := fn_mutuo_categoria(v_mutuante,'receber');
  v_cat_pag := fn_mutuo_categoria(v_mutuaria,'pagar');

  INSERT INTO erp_mutuo (group_id, empresa_mutuante_id, empresa_mutuaria_id, valor, data_contrato,
      juros_percent_mes, sem_juros, finalidade, contrato_anexo_path, contrato_anexo_nome,
      status, texto_legal_versao, iof_a_confirmar, criado_por)
  VALUES (v_grp_mut, v_mutuante, v_mutuaria, v_valor, v_data_contrato,
      v_juros, v_sem_juros, NULLIF(p_input->>'finalidade',''), NULLIF(p_input->>'contrato_anexo_path',''),
      NULLIF(p_input->>'contrato_anexo_nome',''), v_status, v_versao, true, v_uid)
  RETURNING id INTO v_mutuo_id;

  FOR v_par IN SELECT * FROM jsonb_array_elements(v_parcelas) LOOP
    v_i := v_i + 1;
    v_pvenc := COALESCE((v_par->>'vencimento')::date, v_data_contrato + 30);
    v_pval  := COALESCE((v_par->>'valor')::numeric, 0);
    v_ptipo := COALESCE(v_par->>'tipo','principal');
    IF v_pval <= 0 THEN CONTINUE; END IF;

    INSERT INTO erp_mutuo_parcela (mutuo_id, numero, vencimento, valor, tipo)
    VALUES (v_mutuo_id, v_i, v_pvenc, v_pval, v_ptipo) RETURNING id INTO v_par_id;

    -- título A RECEBER no mutuante (quem emprestou recebe de volta)
    INSERT INTO erp_receber (company_id, descricao, categoria, valor, data_emissao, data_competencia,
        data_vencimento, status, mutuo_id, mutuo_parcela_id)
    VALUES (v_mutuante,
        'Empréstimo ao grupo (mútuo) — '||v_nome_mur||' • '||v_i||'/'||v_total,
        v_cat_rec, v_pval, v_data_contrato, v_data_contrato, v_pvenc, 'aberto', v_mutuo_id, v_par_id)
    RETURNING id INTO v_rec_id;

    -- título A PAGAR na mutuária (quem pegou devolve)
    INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia,
        data_vencimento, status, mutuo_id, mutuo_parcela_id)
    VALUES (v_mutuaria,
        'Empréstimo do grupo (mútuo) — '||v_nome_mut||' • '||v_i||'/'||v_total,
        v_cat_pag, v_pval, v_data_contrato, v_data_contrato, v_pvenc, 'aberto', v_mutuo_id, v_par_id)
    RETURNING id INTO v_pag_id;

    UPDATE erp_mutuo_parcela SET receber_id=v_rec_id, pagar_id=v_pag_id WHERE id=v_par_id;
    IF v_first_rec IS NULL THEN v_first_rec := v_rec_id; v_first_pag := v_pag_id; END IF;
  END LOOP;

  UPDATE erp_mutuo SET receber_id=v_first_rec, pagar_id=v_first_pag WHERE id=v_mutuo_id;

  -- ciência (append-only) + auditoria global
  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  INSERT INTO erp_mutuo_ciencia (mutuo_id, empresa_mutuante_id, empresa_mutuaria_id, valor,
      usuario_id, usuario_email, ip, user_agent, texto_legal_versao, texto_legal_hash, opcao)
  VALUES (v_mutuo_id, v_mutuante, v_mutuaria, v_valor, v_uid,
      COALESCE(p_input->'ciencia'->>'usuario_email', v_email),
      p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent',
      v_versao, v_hash, COALESCE(p_input->'ciencia'->>'opcao','ciente_e_prosseguir'));

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo, ip, user_agent)
  VALUES (v_mutuante, v_uid, v_email, 'erp_mutuo', v_mutuo_id::text, 'registrar',
      jsonb_build_object('mutuante',v_mutuante,'mutuaria',v_mutuaria,'valor',v_valor,
        'status',v_status,'parcelas',v_total,'texto_legal_versao',v_versao,'sem_juros',v_sem_juros,'juros_percent_mes',v_juros),
      p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent');

  -- DRE imediata (bloco MUT) nos dois lados; não falha o registro se a recalc falhar.
  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_mutuante, EXTRACT(YEAR FROM v_data_contrato)::int, EXTRACT(MONTH FROM v_data_contrato)::int); EXCEPTION WHEN OTHERS THEN NULL; END;
  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_mutuaria, EXTRACT(YEAR FROM v_data_contrato)::int, EXTRACT(MONTH FROM v_data_contrato)::int); EXCEPTION WHEN OTHERS THEN NULL; END;

  RETURN jsonb_build_object('ok',true,'mutuo_id',v_mutuo_id,'status',v_status,
    'aguardando_confirmacao', v_status='aguardando_confirmacao',
    'receber_id',v_first_rec,'pagar_id',v_first_pag,'parcelas',v_total);
END; $f1$;
REVOKE ALL ON FUNCTION public.fn_mutuo_registrar(jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_registrar(jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- DEVOLVER: quita os dois lados (baixa no "a receber" do mutuante e no "a pagar"
-- da mutuária) das parcelas em aberto; quando todas quitam, o mútuo vira 'quitado'.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_devolver(p_mutuo_id uuid, p_data date DEFAULT CURRENT_DATE, p_ciencia jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f2$
DECLARE
  v_uid uuid := auth.uid();
  v_m RECORD; v_email text;
  v_par RECORD; v_qtd int := 0; v_restante int;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario'); END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id=p_mutuo_id;
  IF v_m.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_nao_encontrado'); END IF;
  -- Ajuste revisor (2): devolução baixa os DOIS lados → exige acesso aos dois (ou admin).
  IF NOT ( ((v_m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_m.empresa_mutuaria_id IN (SELECT get_user_company_ids()))) OR is_admin() ) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para registrar o empréstimo, você precisa ter acesso às duas empresas (quem empresta e quem recebe), porque o sistema lança o ''a receber'' numa e o ''a pagar'' na outra. Peça a quem administra a outra empresa para registrar, ou para liberar seu acesso.'); END IF;
  IF v_m.status = 'quitado' THEN RETURN jsonb_build_object('ok',true,'ja_quitado',true); END IF;
  IF v_m.status = 'cancelado' THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_cancelado'); END IF;

  FOR v_par IN SELECT * FROM erp_mutuo_parcela WHERE mutuo_id=p_mutuo_id AND NOT quitada LOOP
    IF v_par.receber_id IS NOT NULL THEN
      INSERT INTO erp_receber_baixa (receber_id, company_id, valor, data, origem, sem_caixa)
      VALUES (v_par.receber_id, v_m.empresa_mutuante_id, v_par.valor, p_data, 'mutuo_devolucao', false);
    END IF;
    IF v_par.pagar_id IS NOT NULL THEN
      INSERT INTO erp_pagar_baixa (pagar_id, company_id, valor, data, origem)
      VALUES (v_par.pagar_id, v_m.empresa_mutuaria_id, v_par.valor, p_data, 'mutuo_devolucao');
    END IF;
    UPDATE erp_mutuo_parcela SET quitada=true, quitada_em=p_data WHERE id=v_par.id;
    v_qtd := v_qtd + 1;
  END LOOP;

  SELECT count(*) INTO v_restante FROM erp_mutuo_parcela WHERE mutuo_id=p_mutuo_id AND NOT quitada;
  IF v_restante = 0 THEN UPDATE erp_mutuo SET status='quitado', updated_at=now() WHERE id=p_mutuo_id; END IF;

  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo, ip, user_agent)
  VALUES (v_m.empresa_mutuaria_id, v_uid, v_email, 'erp_mutuo', p_mutuo_id::text, 'devolver',
    jsonb_build_object('parcelas_baixadas',v_qtd,'data',p_data,'quitado', v_restante=0),
    p_ciencia->>'ip', p_ciencia->>'user_agent');

  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_m.empresa_mutuante_id, EXTRACT(YEAR FROM p_data)::int, EXTRACT(MONTH FROM p_data)::int); EXCEPTION WHEN OTHERS THEN NULL; END;
  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_m.empresa_mutuaria_id, EXTRACT(YEAR FROM p_data)::int, EXTRACT(MONTH FROM p_data)::int); EXCEPTION WHEN OTHERS THEN NULL; END;

  RETURN jsonb_build_object('ok',true,'parcelas_baixadas',v_qtd,'quitado', v_restante=0);
END; $f2$;
REVOKE ALL ON FUNCTION public.fn_mutuo_devolver(uuid,date,jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_devolver(uuid,date,jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- CONVERTER: a partir de um título histórico lançado como receita/despesa que, na
-- verdade, é movimento entre empresas do grupo, cria o mútuo e LIGA o título a ele
-- (sai de receita/despesa, entra no bloco MUT), criando a contrapartida do outro
-- lado. O papel do título precisa bater com a tabela (a receber→mutuante,
-- a pagar→mutuária); caso contrário, oriente a usar "registrar" (evita inverter sinal).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_converter(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f3$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_tab text := p_input->>'titulo_tabela';           -- 'erp_receber' | 'erp_pagar'
  v_tit uuid := (p_input->>'titulo_id')::uuid;
  v_papel text := p_input->>'papel_do_titulo';       -- 'mutuante' | 'mutuaria'
  v_contra uuid := (p_input->>'empresa_contraparte_id')::uuid;
  v_juros numeric := COALESCE((p_input->>'juros_percent_mes')::numeric, 0);
  v_sem_juros boolean := COALESCE((p_input->>'sem_juros')::boolean, false);
  v_versao int := (p_input->'ciencia'->>'texto_legal_versao')::int;
  v_hash text := p_input->'ciencia'->>'texto_legal_hash';
  v_lado_company uuid; v_valor numeric; v_venc date; v_emis date;
  v_mutuante uuid; v_mutuaria uuid;
  v_grp_a uuid; v_grp_b uuid;
  v_nome_mut text; v_nome_mur text;
  v_data_contrato date; v_cat_rec text; v_cat_pag text;
  v_mutuo_id uuid; v_par_id uuid; v_rec_id uuid; v_pag_id uuid;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario'); END IF;
  IF v_tab NOT IN ('erp_receber','erp_pagar') THEN RETURN jsonb_build_object('ok',false,'erro','titulo_tabela_invalida'); END IF;
  IF v_tit IS NULL OR v_contra IS NULL OR v_papel IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','parametros_obrigatorios'); END IF;
  -- papel precisa bater com a tabela (senão o sinal no consolidado ficaria errado)
  IF (v_papel='mutuante' AND v_tab<>'erp_receber') OR (v_papel='mutuaria' AND v_tab<>'erp_pagar') THEN
    RETURN jsonb_build_object('ok',false,'erro','titulo_incompativel_com_papel',
      'mensagem','Este título não combina com o papel escolhido. Um título "a receber" é do lado que empresta; um "a pagar", do lado que pega emprestado. Se o histórico estiver no lado trocado, registre um novo mútuo em vez de converter.');
  END IF;

  IF v_tab='erp_receber' THEN
    SELECT company_id, valor, data_vencimento, COALESCE(data_emissao,CURRENT_DATE) INTO v_lado_company, v_valor, v_venc, v_emis
      FROM erp_receber WHERE id=v_tit AND deleted_at IS NULL;
  ELSE
    SELECT company_id, valor, data_vencimento, COALESCE(data_emissao,CURRENT_DATE) INTO v_lado_company, v_valor, v_venc, v_emis
      FROM erp_pagar WHERE id=v_tit AND deleted_at IS NULL;
  END IF;
  IF v_lado_company IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','titulo_nao_encontrado'); END IF;
  IF v_valor IS NULL OR v_valor <= 0 THEN RETURN jsonb_build_object('ok',false,'erro','valor_invalido'); END IF;

  IF v_papel='mutuante' THEN v_mutuante := v_lado_company; v_mutuaria := v_contra;
  ELSE v_mutuaria := v_lado_company; v_mutuante := v_contra; END IF;
  IF v_mutuante = v_mutuaria THEN RETURN jsonb_build_object('ok',false,'erro','empresas_iguais'); END IF;

  SELECT group_id, COALESCE(nome_fantasia,razao_social,'empresa') INTO v_grp_a, v_nome_mut FROM companies WHERE id=v_mutuante;
  SELECT group_id, COALESCE(nome_fantasia,razao_social,'empresa') INTO v_grp_b, v_nome_mur FROM companies WHERE id=v_mutuaria;
  IF v_grp_a IS NULL OR v_grp_b IS NULL OR v_grp_a <> v_grp_b THEN RETURN jsonb_build_object('ok',false,'erro','empresas_de_grupos_diferentes'); END IF;

  -- Ajuste revisor (2): converter cria a contrapartida na OUTRA empresa → exige acesso aos dois (ou admin).
  IF NOT ( ((v_mutuante IN (SELECT get_user_company_ids())) AND (v_mutuaria IN (SELECT get_user_company_ids()))) OR is_admin() ) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para registrar o empréstimo, você precisa ter acesso às duas empresas (quem empresta e quem recebe), porque o sistema lança o ''a receber'' numa e o ''a pagar'' na outra. Peça a quem administra a outra empresa para registrar, ou para liberar seu acesso.'); END IF;

  IF v_versao IS NULL OR v_hash IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','ciencia_obrigatoria'); END IF;
  IF NOT EXISTS (SELECT 1 FROM erp_mutuo_texto_legal WHERE versao=v_versao AND hash=v_hash AND vigente) THEN
    RETURN jsonb_build_object('ok',false,'erro','ciencia_invalida'); END IF;

  v_data_contrato := COALESCE((p_input->>'data_contrato')::date, v_emis);
  v_cat_rec := fn_mutuo_categoria(v_mutuante,'receber');
  v_cat_pag := fn_mutuo_categoria(v_mutuaria,'pagar');

  INSERT INTO erp_mutuo (group_id, empresa_mutuante_id, empresa_mutuaria_id, valor, data_contrato,
      juros_percent_mes, sem_juros, finalidade, status, texto_legal_versao, iof_a_confirmar, criado_por, observacoes)
  VALUES (v_grp_a, v_mutuante, v_mutuaria, v_valor, v_data_contrato, v_juros, v_sem_juros,
      NULLIF(p_input->>'finalidade',''), 'ativo', v_versao, true, v_uid,
      'Convertido de histórico lançado como receita/despesa ('||v_tab||' '||v_tit||').')
  RETURNING id INTO v_mutuo_id;

  INSERT INTO erp_mutuo_parcela (mutuo_id, numero, vencimento, valor, tipo)
  VALUES (v_mutuo_id, 1, v_venc, v_valor, 'principal') RETURNING id INTO v_par_id;

  IF v_papel='mutuante' THEN
    -- reaproveita o "a receber" existente (liga ao mútuo) e cria o "a pagar" na mutuária
    UPDATE erp_receber SET mutuo_id=v_mutuo_id, mutuo_parcela_id=v_par_id WHERE id=v_tit;
    v_rec_id := v_tit;
    INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia,
        data_vencimento, status, mutuo_id, mutuo_parcela_id)
    VALUES (v_mutuaria, 'Empréstimo do grupo (mútuo) — '||v_nome_mut||' • 1/1', v_cat_pag, v_valor,
        v_data_contrato, v_data_contrato, v_venc, 'aberto', v_mutuo_id, v_par_id)
    RETURNING id INTO v_pag_id;
  ELSE
    -- reaproveita o "a pagar" existente e cria o "a receber" no mutuante
    UPDATE erp_pagar SET mutuo_id=v_mutuo_id, mutuo_parcela_id=v_par_id WHERE id=v_tit;
    v_pag_id := v_tit;
    INSERT INTO erp_receber (company_id, descricao, categoria, valor, data_emissao, data_competencia,
        data_vencimento, status, mutuo_id, mutuo_parcela_id)
    VALUES (v_mutuante, 'Empréstimo ao grupo (mútuo) — '||v_nome_mur||' • 1/1', v_cat_rec, v_valor,
        v_data_contrato, v_data_contrato, v_venc, 'aberto', v_mutuo_id, v_par_id)
    RETURNING id INTO v_rec_id;
  END IF;

  UPDATE erp_mutuo_parcela SET receber_id=v_rec_id, pagar_id=v_pag_id WHERE id=v_par_id;
  UPDATE erp_mutuo SET receber_id=v_rec_id, pagar_id=v_pag_id WHERE id=v_mutuo_id;

  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  INSERT INTO erp_mutuo_ciencia (mutuo_id, empresa_mutuante_id, empresa_mutuaria_id, valor,
      usuario_id, usuario_email, ip, user_agent, texto_legal_versao, texto_legal_hash, opcao)
  VALUES (v_mutuo_id, v_mutuante, v_mutuaria, v_valor, v_uid,
      COALESCE(p_input->'ciencia'->>'usuario_email', v_email),
      p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent',
      v_versao, v_hash, COALESCE(p_input->'ciencia'->>'opcao','ciente_e_prosseguir'));

  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo, ip, user_agent)
  VALUES (v_lado_company, v_uid, v_email, 'erp_mutuo', v_mutuo_id::text, 'converter',
      jsonb_build_object('de_tabela',v_tab,'de_titulo',v_tit,'mutuante',v_mutuante,'mutuaria',v_mutuaria,'valor',v_valor),
      p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent');

  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_mutuante, EXTRACT(YEAR FROM v_data_contrato)::int, EXTRACT(MONTH FROM v_data_contrato)::int); EXCEPTION WHEN OTHERS THEN NULL; END;
  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_mutuaria, EXTRACT(YEAR FROM v_data_contrato)::int, EXTRACT(MONTH FROM v_data_contrato)::int); EXCEPTION WHEN OTHERS THEN NULL; END;

  RETURN jsonb_build_object('ok',true,'mutuo_id',v_mutuo_id,'receber_id',v_rec_id,'pagar_id',v_pag_id);
END; $f3$;
REVOKE ALL ON FUNCTION public.fn_mutuo_converter(jsonb) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_converter(jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- IOF CONFIRMADO: quando o contador confirma o IOF, vira um título A PAGAR na
-- empresa que emprestou (mutuante). NÃO entra no bloco MUT (é despesa real do
-- grupo, não principal do empréstimo), então o título NÃO leva mutuo_id.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_iof_confirmar(p_mutuo_id uuid, p_valor_iof numeric,
    p_vencimento date DEFAULT NULL, p_observacao text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f4$
DECLARE
  v_uid uuid := auth.uid(); v_email text; v_m RECORD; v_pag_id uuid; v_venc date;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario'); END IF;
  IF p_valor_iof IS NULL OR p_valor_iof <= 0 THEN RETURN jsonb_build_object('ok',false,'erro','valor_invalido'); END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id=p_mutuo_id;
  IF v_m.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_nao_encontrado'); END IF;
  -- Ajuste revisor (2): IOF é parte do mesmo mútuo (dois lados) → exige acesso aos dois (ou admin).
  IF NOT ( ((v_m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_m.empresa_mutuaria_id IN (SELECT get_user_company_ids()))) OR is_admin() ) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para registrar o empréstimo, você precisa ter acesso às duas empresas (quem empresta e quem recebe), porque o sistema lança o ''a receber'' numa e o ''a pagar'' na outra. Peça a quem administra a outra empresa para registrar, ou para liberar seu acesso.'); END IF;

  v_venc := COALESCE(p_vencimento, v_m.data_contrato + 30);
  INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status)
  VALUES (v_m.empresa_mutuante_id,
      'IOF do empréstimo entre empresas do grupo (mútuo '||p_mutuo_id||')', NULL, p_valor_iof,
      v_m.data_contrato, v_m.data_contrato, v_venc, 'aberto')
  RETURNING id INTO v_pag_id;

  UPDATE erp_mutuo SET iof_a_confirmar=false,
      observacoes = COALESCE(observacoes,'')||' IOF confirmado: título a pagar '||v_pag_id||COALESCE(' — '||p_observacao,''),
      updated_at=now()
    WHERE id=p_mutuo_id;

  SELECT email INTO v_email FROM auth.users WHERE id=v_uid;
  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (v_m.empresa_mutuante_id, v_uid, v_email, 'erp_mutuo', p_mutuo_id::text, 'iof_confirmar',
      jsonb_build_object('valor_iof',p_valor_iof,'pagar_id',v_pag_id,'vencimento',v_venc));

  BEGIN PERFORM fn_psgc_recalcular_dre_mes(v_m.empresa_mutuante_id, EXTRACT(YEAR FROM v_m.data_contrato)::int, EXTRACT(MONTH FROM v_m.data_contrato)::int); EXCEPTION WHEN OTHERS THEN NULL; END;

  RETURN jsonb_build_object('ok',true,'pagar_id',v_pag_id,'valor_iof',p_valor_iof);
END; $f4$;
REVOKE ALL ON FUNCTION public.fn_mutuo_iof_confirmar(uuid,numeric,date,text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_iof_confirmar(uuid,numeric,date,text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- SALDO (leitura): quadro "Saldo de empréstimos entre empresas do grupo".
-- Só mútuos que o usuário enxerga (acesso a um dos lados ou admin); saldo em
-- aberto = soma das parcelas não quitadas.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_saldo(p_group_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $f5$
DECLARE v_rows jsonb; v_total numeric;
BEGIN
  WITH visiveis AS (
    SELECT m.*, (m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AS sou_mutuante,
                (m.empresa_mutuaria_id IN (SELECT get_user_company_ids())) AS sou_mutuaria
    FROM erp_mutuo m
    WHERE (p_group_id IS NULL OR m.group_id = p_group_id)
      AND (is_admin() OR m.empresa_mutuante_id IN (SELECT get_user_company_ids())
                      OR m.empresa_mutuaria_id IN (SELECT get_user_company_ids()))
  ), saldos AS (
    SELECT v.id, v.group_id, v.empresa_mutuante_id, v.empresa_mutuaria_id, v.valor, v.status,
           v.data_contrato, v.sem_juros, v.juros_percent_mes, v.iof_a_confirmar,
           (v.contrato_anexo_path IS NOT NULL) AS tem_contrato,
           COALESCE((SELECT SUM(pa.valor) FROM erp_mutuo_parcela pa WHERE pa.mutuo_id=v.id AND NOT pa.quitada),0) AS saldo_aberto,
           cm.nome AS nome_mutuante, cr.nome AS nome_mutuaria
    FROM visiveis v
    LEFT JOIN LATERAL (SELECT COALESCE(nome_fantasia,razao_social,'empresa') AS nome FROM companies WHERE id=v.empresa_mutuante_id) cm ON true
    LEFT JOIN LATERAL (SELECT COALESCE(nome_fantasia,razao_social,'empresa') AS nome FROM companies WHERE id=v.empresa_mutuaria_id) cr ON true
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.data_contrato DESC),'[]'::jsonb),
         COALESCE(SUM(s.saldo_aberto) FILTER (WHERE s.status='ativo'),0)
    INTO v_rows, v_total FROM saldos s;
  RETURN jsonb_build_object('ok',true,'itens',v_rows,'saldo_aberto_total',v_total);
END; $f5$;
REVOKE ALL ON FUNCTION public.fn_mutuo_saldo(uuid) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_saldo(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- fn_conciliacao_transferir: MESMA trava (transferência só dentro do MESMO CNPJ);
-- quando a conta contraparte é de OUTRA empresa do MESMO grupo, explica e oferece
-- registrar como empréstimo entre empresas (mútuo). Corpo reproduzido da produção;
-- única mudança é o bloco de validação da conta contraparte.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_conciliacao_transferir(p_movimento_id uuid, p_conta_contraparte_id uuid, p_descricao text DEFAULT NULL::text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $ftr$
DECLARE v_mov RECORD; v_conta_mov uuid; v_origem uuid; v_destino uuid; v_transf_id uuid; v_existente uuid;
        v_contra_company uuid; v_mov_grp uuid; v_contra_grp uuid; v_nome_contra text;
BEGIN
  SELECT cm.company_id, cm.natureza, cm.valor, cm.data_transacao, cm.descricao, cm.status,
         l.conta_bancaria_id AS conta_mov
    INTO v_mov
  FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
  WHERE cm.id = p_movimento_id;
  IF v_mov.company_id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','movimento nao encontrado'); END IF;
  IF v_mov.company_id NOT IN (SELECT get_user_company_ids()) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso'); END IF;
  IF v_mov.status NOT IN ('pendente','divergente') THEN
    RETURN jsonb_build_object('ok',false,'erro','movimento ja processado: '||v_mov.status); END IF;

  v_conta_mov := v_mov.conta_mov;
  IF v_conta_mov IS NULL OR p_conta_contraparte_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','conta indefinida'); END IF;
  IF v_conta_mov = p_conta_contraparte_id THEN
    RETURN jsonb_build_object('ok',false,'erro','origem e destino iguais'); END IF;

  -- Validação da conta contraparte (MANTÉM a trava do mesmo CNPJ).
  SELECT company_id INTO v_contra_company FROM erp_banco_contas WHERE id = p_conta_contraparte_id;
  IF v_contra_company IS NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','conta contraparte invalida'); END IF;
  IF v_contra_company <> v_mov.company_id THEN
    -- conta de OUTRA empresa: se for do mesmo grupo, oferece o mútuo.
    SELECT group_id INTO v_mov_grp    FROM companies WHERE id = v_mov.company_id;
    SELECT group_id INTO v_contra_grp FROM companies WHERE id = v_contra_company;
    SELECT COALESCE(nome_fantasia,razao_social,'a outra empresa') INTO v_nome_contra FROM companies WHERE id = v_contra_company;
    IF v_mov_grp IS NOT NULL AND v_mov_grp = v_contra_grp THEN
      RETURN jsonb_build_object('ok',false,'erro','conta_de_outra_empresa_do_grupo','sugerir_mutuo',true,
        'empresa_contraparte_id',v_contra_company,
        'mensagem','Esta conta é de outra empresa do mesmo grupo ('||v_nome_contra||'). Transferência entre contas vale só dentro da mesma empresa (mesmo CNPJ). Dinheiro que passa de uma empresa do grupo para outra é um empréstimo entre empresas (mútuo) — registre como mútuo para ficar certo nos dois lados, com os pontos legais, e conciliar automaticamente a outra empresa.');
    END IF;
    RETURN jsonb_build_object('ok',false,'erro','conta contraparte invalida');
  END IF;

  IF lower(coalesce(v_mov.natureza,'')) IN ('credito','c') THEN
    v_destino := v_conta_mov; v_origem := p_conta_contraparte_id;
  ELSIF lower(coalesce(v_mov.natureza,'')) IN ('debito','d') THEN
    v_origem := v_conta_mov; v_destino := p_conta_contraparte_id;
  ELSE
    RETURN jsonb_build_object('ok',false,'erro','natureza do movimento desconhecida: '||coalesce(v_mov.natureza,'(vazia)'));
  END IF;

  SELECT t.id INTO v_existente
    FROM erp_transferencia t
   WHERE t.company_id = v_mov.company_id AND t.conta_origem_id = v_origem AND t.conta_destino_id = v_destino
     AND t.valor = abs(v_mov.valor) AND t.data = v_mov.data_transacao
     AND t.movimento_id IS DISTINCT FROM p_movimento_id
     AND EXISTS (SELECT 1 FROM conciliacao_movimento o WHERE o.lancamento_id = t.id
                  AND o.lancamento_tabela = 'erp_transferencia' AND o.status = 'conciliado')
     AND NOT EXISTS (SELECT 1 FROM conciliacao_movimento p WHERE p.lancamento_id = t.id
                      AND p.lancamento_tabela = 'erp_transferencia' AND p.id <> t.movimento_id)
   ORDER BY t.created_at LIMIT 1;

  IF v_existente IS NOT NULL THEN
    UPDATE conciliacao_movimento
       SET status='conciliado', lancamento_tabela='erp_transferencia', lancamento_id=v_existente,
           match_origem='transferencia', match_aplicado_em=now(), match_aplicado_por=auth.uid(),
           updated_at=now()
     WHERE id = p_movimento_id;
    RETURN jsonb_build_object('ok',true,'transferencia_id',v_existente,'reaproveitada',true,
      'origem',v_origem,'destino',v_destino,'valor',abs(v_mov.valor));
  END IF;

  INSERT INTO erp_transferencia(company_id, conta_origem_id, conta_destino_id, valor, data, descricao, movimento_id)
  VALUES (v_mov.company_id, v_origem, v_destino, abs(v_mov.valor), v_mov.data_transacao,
          COALESCE(p_descricao, v_mov.descricao), p_movimento_id)
  RETURNING id INTO v_transf_id;

  UPDATE conciliacao_movimento
     SET status='conciliado', lancamento_tabela='erp_transferencia', lancamento_id=v_transf_id,
         match_origem='transferencia', match_aplicado_em=now(), match_aplicado_por=auth.uid(),
         updated_at=now()
   WHERE id = p_movimento_id;

  RETURN jsonb_build_object('ok',true,'transferencia_id',v_transf_id,
    'origem',v_origem,'destino',v_destino,'valor',abs(v_mov.valor));
END $ftr$;
REVOKE ALL ON FUNCTION public.fn_conciliacao_transferir(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_conciliacao_transferir(uuid,uuid,text) TO authenticated, service_role;

-- ============================================================================
-- PARTE 4 — Menu, system_screens e ajuda (RD-95) da tela do mútuo
-- ============================================================================

-- Menu (module_catalog): copia os tipos/plano do dre_consolidado (grupo financeiro).
INSERT INTO public.module_catalog (id, nome, grupo, icone, rota, ordem, ativo, descricao, layer, vertical_specific, is_shared,
  dependencies, subgrupo, surface_in_groups, legacy, diferencial, prioridade, ramos_aplicaveis, rbac_isento, rbac_isento_motivo, so_ps)
SELECT 'mutuo_grupo', 'Empréstimos entre empresas', grupo, '🤝', '/dashboard/financeiro/mutuo', 43, ativo,
  'Empréstimo de dinheiro entre empresas do mesmo grupo (mútuo): registra os dois lados (a receber em quem emprestou, a pagar em quem recebeu), mostra o saldo do grupo, registra a devolução e converte históricos lançados como receita/despesa. Aviso legal obrigatório.',
  layer, vertical_specific, is_shared, dependencies, subgrupo, surface_in_groups, legacy, diferencial, prioridade, ramos_aplicaveis, rbac_isento, rbac_isento_motivo, so_ps
FROM public.module_catalog WHERE id = 'dre_consolidado'
ON CONFLICT (id) DO NOTHING;

-- Planos: liga 'mutuo_grupo' em todo plano que já tem 'dre_consolidado' (idempotente).
INSERT INTO public.plan_modules (id, plan_id, module_id, is_default_active, minimum_sla, legacy)
SELECT gen_random_uuid(), pm.plan_id, 'mutuo_grupo', pm.is_default_active, pm.minimum_sla, pm.legacy
FROM public.plan_modules pm
WHERE pm.module_id = 'dre_consolidado'
  AND NOT EXISTS (SELECT 1 FROM public.plan_modules x WHERE x.plan_id = pm.plan_id AND x.module_id = 'mutuo_grupo');

-- system_screens (RD-98 p3)
INSERT INTO public.system_screens (id, rota, area, titulo, estado_real, prioridade_monitoramento, modulo, auditavel_robo, criado_em, atualizado_em)
SELECT gen_random_uuid(), '/dashboard/financeiro/mutuo', 'financeiro', 'Empréstimos entre empresas do grupo', 'pronto', 'media', 'gestao_empresarial', true, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens WHERE rota = '/dashboard/financeiro/mutuo');

-- Ajuda "?" (RD-95) — todos os campos da tela
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/financeiro/mutuo', 'financeiro', 'publicado'
FROM (VALUES
 ('mutuo.saldo','Saldo','Saldo de empréstimos entre empresas do grupo','Nada a preencher: é a soma do que ainda falta devolver nos empréstimos ativos do grupo.','Mostra, num número só, quanto o grupo tem emprestado entre as próprias empresas.','R$ 50.000,00','Confundir com dívida com banco — aqui é só entre empresas do grupo.',1),
 ('mutuo.empresa_emprestou','Novo empréstimo','Quem empresta (sai o dinheiro)','Escolha a empresa do grupo que está emprestando (de onde o dinheiro sai).','Define o lado que fica com "a receber" (vai receber de volta).','Holding do grupo','Trocar com quem recebe — inverte os dois lados.',2),
 ('mutuo.empresa_recebeu','Novo empréstimo','Quem recebe (entra o dinheiro)','Escolha a empresa do grupo que está recebendo o dinheiro emprestado.','Define o lado que fica com "a pagar" (vai devolver).','Empresa operacional','Escolher empresa de outro grupo — precisa ser do mesmo grupo.',3),
 ('mutuo.valor','Novo empréstimo','Valor','Quanto está sendo emprestado.','É o valor que vira "a receber" num lado e "a pagar" no outro.','50.000,00','Digitar com separador errado (use vírgula para centavos).',4),
 ('mutuo.data_contrato','Novo empréstimo','Data do contrato','A data em que o empréstimo foi combinado.','É a data de competência dos dois títulos e entra na DRE desse mês.','08/12/2026','Usar a data de hoje quando o contrato é de outro dia.',5),
 ('mutuo.vencimento','Novo empréstimo','Vencimento da devolução','Quando a empresa que recebeu deve devolver.','Define o vencimento do título a receber e do a pagar.','08/01/2027','Deixar em branco quando já há data combinada.',6),
 ('mutuo.juros','Novo empréstimo','Juros','Marque "sem juros" se não houver; senão informe o % ao mês.','No mútuo com fim econômico, presumem-se juros (Código Civil, art. 591); sem juros deve ser explícito no contrato.','sem juros','Deixar juros em branco achando que é zero — marque "sem juros".',7),
 ('mutuo.finalidade','Novo empréstimo','Finalidade','Para que serve o empréstimo (opcional, mas recomendado).','Ajuda a justificar a operação para o contador e para o contrato.','Capital de giro','—',8),
 ('mutuo.converter','Converter','Buscar lançamento','Digite parte da descrição de um lançamento que, na verdade, é dinheiro entre empresas do grupo.','Acha o lançamento que foi feito como receita/despesa para convertê-lo em empréstimo.','aporte matriz','Procurar lançamento já convertido (some da lista).',9)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
