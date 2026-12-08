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

DROP POLICY IF EXISTS erp_mutuo_rw ON public.erp_mutuo;
CREATE POLICY erp_mutuo_rw ON public.erp_mutuo
  USING (empresa_mutuante_id IN (SELECT get_user_company_ids()) OR empresa_mutuaria_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (empresa_mutuante_id IN (SELECT get_user_company_ids()) OR empresa_mutuaria_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS erp_mutuo_parcela_rw ON public.erp_mutuo_parcela;
CREATE POLICY erp_mutuo_parcela_rw ON public.erp_mutuo_parcela
  USING (mutuo_id IN (SELECT m.id FROM public.erp_mutuo m
            WHERE m.empresa_mutuante_id IN (SELECT get_user_company_ids()) OR m.empresa_mutuaria_id IN (SELECT get_user_company_ids())) OR is_admin())
  WITH CHECK (mutuo_id IN (SELECT m.id FROM public.erp_mutuo m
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
GRANT SELECT, INSERT, UPDATE ON TABLE public.erp_mutuo, public.erp_mutuo_parcela TO authenticated;
GRANT SELECT ON TABLE public.erp_mutuo_ciencia, public.erp_mutuo_texto_legal, public.erp_mutuo_iof_aliquota TO authenticated;

-- ============================================================================
-- PARTE 2 — DRE: o mútuo entra num bloco próprio ('MUT'), fora do resultado.
-- 2a) Helper que alimenta o bloco 'MUT' a partir dos títulos do mútuo.
--     Mutuante (a receber) entra com sinal +, mutuária (a pagar) com sinal - →
--     no consolidado (soma das duas empresas) o bloco se anula.
--     Como fn_psgc_recalcular_dre_mes já faz DELETE das linhas do mês antes de
--     reconstruir, aqui é só INSERT (sem conflito).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_psgc_mutuo_recalcular(p_company_id uuid, p_ano integer, p_mes integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
DECLARE v_ini date; v_fim date;
BEGIN
  v_ini := make_date(p_ano, p_mes, 1);
  v_fim := (v_ini + interval '1 month - 1 day')::date;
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

