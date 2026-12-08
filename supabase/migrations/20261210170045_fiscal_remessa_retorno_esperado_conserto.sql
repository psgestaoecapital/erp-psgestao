-- Eng. Chefe 08/12 (acréscimo) · Remessa para CONSERTO no MESMO controle de pendentes — code-desenvolvedor-3
-- ====================================================================================================================
-- O controle "em remessa" (#5167 etapa b, migration 20261107213015) só olhava ATIVO IMOBILIZADO (5.554/6.554 → retorno
-- 1.554/2.554). Esta migration GENERALIZA esse mesmo controle para "remessa com RETORNO ESPERADO", por tipo:
--   · ativo/obra     5.554/6.554 → retorno (entrada) 1.554/2.554
--   · conserto       5.915/6.915 → retorno (entrada) 1.916/2.916, a partir da NF de retorno 5.916/6.916 da oficina
--   · comodato       5.908/6.908 → retorno (entrada) 1.909/2.909
--   · demonstração   5.912/6.912 → retorno (entrada) 1.913/2.913
-- UMA função de lista (fn_fiscal_remessa_retorno_pendentes) e UMA de retorno (fn_fiscal_remessa_retorno_registrar), com
-- filtro por tipo. Os nomes antigos continuam existindo como WRAPPERS com a mesma assinatura e o mesmo formato de
-- resposta (fn_fiscal_remessa_ativo_em_aberto / fn_fiscal_remessa_ativo_retorno_registrar) — quem já chama não quebra.
--
-- NÃO cria tela nem controle paralelo (RD-26/RD-52): o registro de retorno continua na MESMA tabela
-- erp_fiscal_remessa_ativo_retorno (agora com tipo, itens do retorno parcial, origem e motivo). A única tabela nova de
-- controle é o COMPLEMENTO da remessa (erp_fiscal_remessa_controle: previsão de retorno, nº de série/defeito por item e a
-- situação do FATURAMENTO do conserto), uma linha por NF-e de remessa — não duplica a nota nem o retorno.
--
-- Duas situações por remessa de conserto (lista "Notas pendentes" em Notas Emitidas):
--   a) PENDENTE DE RETORNO — sai quando a NF de retorno da oficina (5.916/6.916) entra em NF-e Recebidas citando a chave
--      da remessa (casamento AUTOMÁTICO pela chave; sem chave, a lista SUGERE por fornecedor + itens + valor e o usuário
--      confirma) ou quando o retorno é registrado à mão, com motivo. Retorno PARCIAL: o que não voltou continua pendente.
--   b) PENDENTE DE FATURAMENTO — voltou, mas a cobrança da oficina não foi lançada. Fecha ao ligar a NF-e recebida
--      (o título a pagar sai pelo caminho normal fn_nfe_recebida_gerar_pagar) ou a NFS-e da oficina (entra em
--      erp_nfse_recebidas e gera o título em erp_pagar, idempotente). Ou "em garantia / sem cobrança", com motivo.
-- Alertas: conserto > 60 dias sem retorno = âmbar (regra de negócio do catálogo); perto do prazo de SUSPENSÃO do ICMS =
-- vermelho, com o prazo vindo de PARÂMETRO com base legal citada por UF (erp_fiscal_parametro_legal). Sem dispositivo
-- confirmado → "a confirmar" e o vermelho NÃO dispara (RD-107: nunca número cravado no código).
--
-- SEGURANÇA / RD-38 / RD-97:
--   · Tabelas novas com RLS ligada; REVOKE anon; escrita só por RPC SECURITY DEFINER com guarda de empresa fail-closed.
--   · Na tabela existente de retorno: só colunas NOVAS com DEFAULT (as linhas antigas viram tipo 'ativo', seq 1, itens
--     NULL = retorno total — exatamente o significado de antes); o CHECK de CFOP e a UNIQUE são REDEFINIDOS com o mesmo
--     nome (ampliados para os novos CFOP e para o retorno parcial). Nenhum UPDATE/DELETE de dado de cliente.
--   · Nenhum campo de custo/margem. Não toca o emissor nem o guard fn_bloqueia_emissao_nao_produtiva.

-- --------------------------------------------------------------------------------------------------------------------
-- 1) Catálogo dos tipos de remessa com retorno esperado (global, lido só pelas RPCs)
-- --------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_fiscal_remessa_retorno_tipo (
  codigo                  text PRIMARY KEY CHECK (codigo IN ('ativo', 'conserto', 'comodato', 'demonstracao')),
  rotulo                  text NOT NULL,
  cfops_saida             text[] NOT NULL,
  cfops_retorno           text[] NOT NULL,              -- CFOP de ENTRADA do retorno: [dentro do estado, fora do estado]
  cfops_retorno_emitente  text[] NOT NULL DEFAULT '{}', -- CFOP que o destinatário põe na nota de volta (ex.: 5.916/6.916)
  natureza_like           text,                         -- reconhece a remessa pela natureza quando o item não traz o CFOP
  controla_faturamento    boolean NOT NULL DEFAULT false,
  alerta_ambar_dias       integer,                      -- regra de NEGÓCIO (não é prazo legal)
  parametro_prazo_chave   text,                         -- chave em erp_fiscal_parametro_legal (prazo legal por UF)
  ordem                   integer NOT NULL DEFAULT 0
);

ALTER TABLE public.erp_fiscal_remessa_retorno_tipo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_fiscal_remessa_retorno_tipo FROM anon, authenticated;

INSERT INTO public.erp_fiscal_remessa_retorno_tipo
  (codigo, rotulo, cfops_saida, cfops_retorno, cfops_retorno_emitente, natureza_like, controla_faturamento, alerta_ambar_dias, parametro_prazo_chave, ordem)
VALUES
  ('ativo',        'Ativo / obra',  ARRAY['5554','6554'], ARRAY['1554','2554'], ARRAY['5555','6555'], '%ativo imobilizado%',  false, NULL, NULL, 10),
  ('conserto',     'Conserto',      ARRAY['5915','6915'], ARRAY['1916','2916'], ARRAY['5916','6916'], '%remessa%conserto%',   true,  60,   'icms_suspensao_conserto_prazo_dias', 20),
  ('comodato',     'Comodato',      ARRAY['5908','6908'], ARRAY['1909','2909'], ARRAY['5909','6909'], '%remessa%comodato%',   false, NULL, NULL, 30),
  ('demonstracao', 'Demonstração',  ARRAY['5912','6912'], ARRAY['1913','2913'], ARRAY['5913','6913'], '%remessa%demonstra%',  false, NULL, NULL, 40)
ON CONFLICT (codigo) DO NOTHING;

COMMENT ON TABLE public.erp_fiscal_remessa_retorno_tipo IS
  'Tipos de remessa com retorno esperado (ativo/obra, conserto, comodato, demonstração): CFOP de saída, de retorno e se o tipo controla o faturamento. Lido só pelas RPCs fn_fiscal_remessa_retorno_*.';

-- --------------------------------------------------------------------------------------------------------------------
-- 2) Parâmetro legal por UF (RD-107): o prazo só é aplicado quando CONFIRMADO com base legal e fonte
-- --------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_fiscal_parametro_legal (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uf            text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  chave         text NOT NULL,
  valor         numeric,
  unidade       text,
  base_legal    text,
  fonte_url     text,
  situacao      text NOT NULL DEFAULT 'a_confirmar' CHECK (situacao IN ('confirmado', 'a_confirmar')),
  conferido_por text,
  conferido_em  date,
  observacao    text,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT erp_fiscal_parametro_legal_unq UNIQUE (uf, chave),
  -- confirmado exige valor + base legal citada + fonte (nunca número solto)
  CONSTRAINT erp_fiscal_parametro_legal_confirmado_chk CHECK (
    situacao <> 'confirmado' OR (valor IS NOT NULL AND NULLIF(btrim(base_legal), '') IS NOT NULL AND NULLIF(btrim(fonte_url), '') IS NOT NULL)
  )
);

ALTER TABLE public.erp_fiscal_parametro_legal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.erp_fiscal_parametro_legal FROM anon, authenticated;

COMMENT ON TABLE public.erp_fiscal_parametro_legal IS
  'RD-107 · parâmetros legais por UF com base legal citada (ex.: prazo de suspensão do ICMS na remessa para conserto). Sem linha confirmada → a tela mostra "a confirmar" e não aplica o número. Escrita só por fn_fiscal_parametro_legal_salvar (admin).';

-- --------------------------------------------------------------------------------------------------------------------
-- 3) Complemento da remessa: previsão, itens (ferramenta, nº de série/patrimônio, defeito) e o FATURAMENTO do conserto
-- --------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_fiscal_remessa_controle (
  id                            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id                    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  remessa_nfe_id                uuid NOT NULL REFERENCES public.erp_nfe_emitidas(id) ON DELETE CASCADE,
  tipo                          text NOT NULL REFERENCES public.erp_fiscal_remessa_retorno_tipo(codigo),
  previsao_retorno              date,
  itens                         jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{idx, ferramenta, serie, defeito}]
  faturamento_situacao          text NOT NULL DEFAULT 'pendente'
                                CHECK (faturamento_situacao IN ('pendente', 'faturado', 'sem_cobranca')),
  faturamento_motivo            text,
  faturamento_nfe_recebida_id   uuid REFERENCES public.erp_nfe_recebidas(id) ON DELETE SET NULL,
  faturamento_nfse_recebida_id  uuid REFERENCES public.erp_nfse_recebidas(id) ON DELETE SET NULL,
  faturamento_pagar_ids         uuid[] NOT NULL DEFAULT '{}',
  faturado_em                   timestamptz,
  faturado_por                  uuid,
  historico                     jsonb NOT NULL DEFAULT '[]'::jsonb,  -- trilha de desfazer (quem, quando, motivo)
  criado_por                    uuid,
  criado_em                     timestamptz NOT NULL DEFAULT now(),
  atualizado_em                 timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT erp_fiscal_remessa_controle_unq UNIQUE (company_id, remessa_nfe_id),
  CONSTRAINT erp_fiscal_remessa_controle_sem_cobranca_chk CHECK (
    faturamento_situacao <> 'sem_cobranca' OR NULLIF(btrim(faturamento_motivo), '') IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS ix_remessa_controle_company ON public.erp_fiscal_remessa_controle (company_id, tipo);

ALTER TABLE public.erp_fiscal_remessa_controle ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS remessa_controle_rls ON public.erp_fiscal_remessa_controle;
CREATE POLICY remessa_controle_rls ON public.erp_fiscal_remessa_controle
  FOR ALL
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
  WITH CHECK (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
REVOKE ALL ON public.erp_fiscal_remessa_controle FROM anon;
REVOKE ALL ON public.erp_fiscal_remessa_controle FROM authenticated;
GRANT SELECT ON public.erp_fiscal_remessa_controle TO authenticated;

COMMENT ON TABLE public.erp_fiscal_remessa_controle IS
  'Complemento de uma NF-e de remessa com retorno esperado: previsão, itens (ferramenta, nº de série/patrimônio, defeito) e a situação do faturamento do conserto. Escrita só pelas RPCs fn_fiscal_remessa_*.';

-- --------------------------------------------------------------------------------------------------------------------
-- 4) Generaliza o REGISTRO DE RETORNO existente (mesma tabela): tipo, retorno parcial, origem, motivo, NF-e recebida
-- --------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'ativo';
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS seq integer NOT NULL DEFAULT 1;
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS itens jsonb;          -- NULL = retorno total
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'manual';
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS motivo text;
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS nfe_recebida_id uuid
  REFERENCES public.erp_nfe_recebidas(id) ON DELETE SET NULL;

ALTER TABLE public.erp_fiscal_remessa_ativo_retorno DROP CONSTRAINT IF EXISTS erp_fiscal_remessa_ativo_retorno_retorno_cfop_check;
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD CONSTRAINT erp_fiscal_remessa_ativo_retorno_retorno_cfop_check
  CHECK (retorno_cfop IN ('1554', '2554', '1916', '2916', '1909', '2909', '1913', '2913'));

ALTER TABLE public.erp_fiscal_remessa_ativo_retorno DROP CONSTRAINT IF EXISTS erp_fiscal_remessa_ativo_retorno_unq;
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD CONSTRAINT erp_fiscal_remessa_ativo_retorno_unq
  UNIQUE (company_id, remessa_nfe_id, seq);

ALTER TABLE public.erp_fiscal_remessa_ativo_retorno DROP CONSTRAINT IF EXISTS erp_fiscal_remessa_ativo_retorno_tipo_chk;
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD CONSTRAINT erp_fiscal_remessa_ativo_retorno_tipo_chk
  CHECK (tipo IN ('ativo', 'conserto', 'comodato', 'demonstracao'));

ALTER TABLE public.erp_fiscal_remessa_ativo_retorno DROP CONSTRAINT IF EXISTS erp_fiscal_remessa_ativo_retorno_origem_chk;
ALTER TABLE public.erp_fiscal_remessa_ativo_retorno ADD CONSTRAINT erp_fiscal_remessa_ativo_retorno_origem_chk
  CHECK (origem IN ('manual', 'chave', 'sugestao_confirmada'));

-- a mesma NF-e recebida não fecha a mesma remessa duas vezes (casamento automático idempotente)
CREATE UNIQUE INDEX IF NOT EXISTS ux_remessa_retorno_nfe_recebida
  ON public.erp_fiscal_remessa_ativo_retorno (company_id, remessa_nfe_id, nfe_recebida_id)
  WHERE nfe_recebida_id IS NOT NULL;

COMMENT ON TABLE public.erp_fiscal_remessa_ativo_retorno IS
  'Registro do RETORNO de uma remessa com retorno esperado (ativo/obra, conserto, comodato, demonstração). Uma linha por retorno (seq); itens = [{idx, quantidade}] do retorno parcial, NULL = retorno total. origem: manual (com motivo), chave (NF-e recebida citando a chave da remessa) ou sugestao_confirmada. Escrita só pelas RPCs fn_fiscal_remessa_*retorno_registrar.';

-- --------------------------------------------------------------------------------------------------------------------
-- 5) Helper interno: tipo de uma NF-e de remessa (pelo CFOP do item; senão pela natureza)
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__remessa_tipo_da_nota(p_natureza text, p_itens jsonb)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT t.codigo
    FROM public.erp_fiscal_remessa_retorno_tipo t
   WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_itens, '[]'::jsonb)) it WHERE it->>'cfop' = ANY (t.cfops_saida))
      OR (t.natureza_like IS NOT NULL AND COALESCE(p_natureza, '') ILIKE t.natureza_like)
   ORDER BY
     -- CFOP do item manda; a natureza é só o desempate
     (EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_itens, '[]'::jsonb)) it WHERE it->>'cfop' = ANY (t.cfops_saida))) DESC,
     t.ordem
   LIMIT 1
$function$;

REVOKE ALL ON FUNCTION public.fn__remessa_tipo_da_nota(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__remessa_tipo_da_nota(text, jsonb) TO service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 6) Helper interno: saldo por item de uma remessa (enviado × retornado × pendente)
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__remessa_retorno_saldo(p_company_id uuid, p_remessa_nfe_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  WITH nota AS (
    SELECT e.itens FROM public.erp_nfe_emitidas e WHERE e.id = p_remessa_nfe_id AND e.company_id = p_company_id
  ),
  ctl AS (
    SELECT c.itens FROM public.erp_fiscal_remessa_controle c WHERE c.company_id = p_company_id AND c.remessa_nfe_id = p_remessa_nfe_id
  ),
  enviados AS (
    SELECT (o.n - 1)::int AS idx,
           o.it->>'descricao' AS descricao,
           o.it->>'codigo' AS codigo,
           COALESCE(NULLIF(o.it->>'quantidade', '')::numeric, 1) AS quantidade
      FROM nota, jsonb_array_elements(COALESCE(nota.itens, '[]'::jsonb)) WITH ORDINALITY AS o(it, n)
  ),
  ret AS (
    SELECT t.itens FROM public.erp_fiscal_remessa_ativo_retorno t
     WHERE t.company_id = p_company_id AND t.remessa_nfe_id = p_remessa_nfe_id
  ),
  calc AS (
    SELECT en.idx, en.descricao, en.codigo, en.quantidade,
           LEAST(en.quantidade, COALESCE((
             SELECT sum(CASE WHEN r.itens IS NULL THEN en.quantidade
                             ELSE COALESCE((SELECT sum(NULLIF(x->>'quantidade', '')::numeric)
                                              FROM jsonb_array_elements(r.itens) x
                                             WHERE (x->>'idx')::int = en.idx), 0) END)
               FROM ret r), 0)) AS retornado,
           (SELECT x FROM ctl, jsonb_array_elements(ctl.itens) x WHERE (x->>'idx')::int = en.idx LIMIT 1) AS extra
      FROM enviados en
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'idx', c.idx,
           'ferramenta', COALESCE(NULLIF(c.extra->>'ferramenta', ''), c.descricao),
           'descricao_nota', c.descricao,
           'codigo', c.codigo,
           'serie', NULLIF(c.extra->>'serie', ''),
           'defeito', NULLIF(c.extra->>'defeito', ''),
           'quantidade', c.quantidade,
           'retornado', c.retornado,
           'pendente', GREATEST(0, c.quantidade - c.retornado)
         ) ORDER BY c.idx), '[]'::jsonb)
    FROM calc c
$function$;

REVOKE ALL ON FUNCTION public.fn__remessa_retorno_saldo(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__remessa_retorno_saldo(uuid, uuid) TO service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 7) Casamento AUTOMÁTICO pela chave: NF-e recebida que cita a chave da remessa vira retorno (origem 'chave')
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__remessa_retorno_casar_por_chave(p_company_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  c record;
  v_saldo jsonb;
  v_itens jsonb;
  v_uf text;
  v_seq int;
  v_n int := 0;
BEGIN
  -- grava retorno da empresa: confere o acesso antes (fail-closed, 42501)
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT upper(COALESCE(uf_fiscal, '')) INTO v_uf FROM public.companies WHERE id = p_company_id;

  FOR c IN
    SELECT e.id AS remessa_id, e.chave AS remessa_chave, t.codigo AS tipo, t.cfops_retorno, t.cfops_retorno_emitente,
           rc.id AS rec_id, rc.emitente_uf, COALESCE(rc.recebida_em, rc.data_emissao::date, CURRENT_DATE) AS data_ret,
           rc.numero AS rec_numero, rc.chave_acesso AS rec_chave
      FROM public.erp_nfe_emitidas e
      JOIN public.erp_fiscal_remessa_retorno_tipo t ON t.codigo = public.fn__remessa_tipo_da_nota(e.natureza_operacao, e.itens)
      JOIN public.erp_nfe_recebidas rc
        ON rc.company_id = e.company_id
       AND e.chave IS NOT NULL AND length(e.chave) = 44
       AND COALESCE(rc.status, '') <> 'ignorada'
       AND position(e.chave IN (COALESCE(rc.xml_raw, '') || ' ' || COALESCE(rc.observacoes, '') || ' ' || COALESCE(rc.resumo_raw::text, ''))) > 0
     WHERE e.company_id = p_company_id
       AND e.status = 'autorizada'
       -- pré-filtro barato (natureza/CFOP de remessa) antes de classificar a nota
       AND (
            e.natureza_operacao ILIKE ANY (SELECT natureza_like FROM public.erp_fiscal_remessa_retorno_tipo WHERE natureza_like IS NOT NULL)
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(e.itens, '[]'::jsonb)) it, public.erp_fiscal_remessa_retorno_tipo tt
                        WHERE it->>'cfop' = ANY (tt.cfops_saida))
           )
       AND NOT EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_ativo_retorno x
                        WHERE x.company_id = p_company_id AND x.remessa_nfe_id = e.id AND x.nfe_recebida_id = rc.id)
       -- é nota de RETORNO (CFOP de devolução do destinatário ou natureza de retorno), não a cobrança do serviço
       AND (EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_itens ri
                     WHERE ri.nfe_recebida_id = rc.id AND ri.cfop = ANY (t.cfops_retorno_emitente))
            OR COALESCE(rc.natureza_operacao, '') ILIKE '%retorno%')
  LOOP
    v_saldo := public.fn__remessa_retorno_saldo(p_company_id, c.remessa_id);
    -- itens do retorno: casa por código; senão por descrição; senão pela posição (mesma quantidade de itens)
    SELECT jsonb_agg(jsonb_build_object('idx', (s->>'idx')::int,
                                        'quantidade', LEAST((s->>'pendente')::numeric, m.qtd)))
      INTO v_itens
      FROM jsonb_array_elements(v_saldo) s
      JOIN LATERAL (
        SELECT sum(ri.quantidade) AS qtd
          FROM public.erp_nfe_recebidas_itens ri
         WHERE ri.nfe_recebida_id = c.rec_id
           AND ((NULLIF(s->>'codigo', '') IS NOT NULL AND ri.codigo_produto = s->>'codigo')
                OR upper(btrim(ri.descricao)) = upper(btrim(s->>'descricao_nota')))
      ) m ON m.qtd IS NOT NULL
     WHERE (s->>'pendente')::numeric > 0;

    IF v_itens IS NULL THEN
      -- nenhum item casou por código/descrição: mesma quantidade de linhas → casa pela posição
      IF (SELECT count(*) FROM public.erp_nfe_recebidas_itens WHERE nfe_recebida_id = c.rec_id) = jsonb_array_length(v_saldo) THEN
        SELECT jsonb_agg(jsonb_build_object('idx', (s->>'idx')::int,
                                            'quantidade', LEAST((s->>'pendente')::numeric, COALESCE(ri.quantidade, (s->>'pendente')::numeric))))
          INTO v_itens
          FROM jsonb_array_elements(v_saldo) s
          LEFT JOIN LATERAL (SELECT quantidade FROM public.erp_nfe_recebidas_itens
                              WHERE nfe_recebida_id = c.rec_id ORDER BY numero_item OFFSET (s->>'idx')::int LIMIT 1) ri ON true
         WHERE (s->>'pendente')::numeric > 0;
      ELSE
        -- a nota cita a chave mas não dá para conferir os itens: fecha todo o saldo pendente (a chave manda)
        SELECT jsonb_agg(jsonb_build_object('idx', (s->>'idx')::int, 'quantidade', (s->>'pendente')::numeric))
          INTO v_itens
          FROM jsonb_array_elements(v_saldo) s WHERE (s->>'pendente')::numeric > 0;
      END IF;
    END IF;

    CONTINUE WHEN v_itens IS NULL OR jsonb_array_length(v_itens) = 0;

    SELECT COALESCE(max(seq), 0) + 1 INTO v_seq FROM public.erp_fiscal_remessa_ativo_retorno
     WHERE company_id = p_company_id AND remessa_nfe_id = c.remessa_id;

    INSERT INTO public.erp_fiscal_remessa_ativo_retorno
      (company_id, remessa_nfe_id, remessa_chave, tipo, seq, retorno_cfop, retorno_chave, retorno_numero, data_retorno,
       itens, origem, nfe_recebida_id, observacao)
    VALUES
      (p_company_id, c.remessa_id, c.remessa_chave, c.tipo, v_seq,
       CASE WHEN COALESCE(upper(c.emitente_uf), v_uf) = v_uf OR v_uf = '' THEN c.cfops_retorno[1] ELSE c.cfops_retorno[2] END,
       c.rec_chave, c.rec_numero, LEAST(c.data_ret, CURRENT_DATE), v_itens, 'chave', c.rec_id,
       'Casado automaticamente: a NF-e recebida cita a chave da remessa.')
    ON CONFLICT DO NOTHING;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn__remessa_retorno_casar_por_chave(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__remessa_retorno_casar_por_chave(uuid) TO service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 8) LISTA ÚNICA "Notas pendentes" — remessas com retorno esperado, filtro por tipo e por situação
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_retorno_pendentes(
  p_company_id uuid,
  p_tipo       text DEFAULT NULL,   -- ativo | conserto | comodato | demonstracao | NULL = todos
  p_situacao   text DEFAULT NULL,   -- pendente_retorno | pendente_faturamento | pendentes | encerradas | NULL = todas
  p_de         date DEFAULT NULL,
  p_ate        date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uf text;
  v_rows jsonb;
  v_tot jsonb;
  v_margem_vermelho constant int := 15;  -- "perto do prazo": faltam 15 dias ou menos (regra de tela, não prazo legal)
BEGIN
  -- Guarda de empresa FAIL-CLOSED: sem login ou sem acesso à empresa → nada.
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso', 'mensagem', 'Você não tem acesso a esta empresa.');
  END IF;
  IF p_tipo IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_retorno_tipo WHERE codigo = p_tipo) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido',
      'mensagem', 'Tipo de remessa desconhecido. Use ativo, conserto, comodato ou demonstracao.');
  END IF;

  -- casamento automático pela chave antes de listar (idempotente)
  PERFORM public.fn__remessa_retorno_casar_por_chave(p_company_id);

  SELECT upper(COALESCE(uf_fiscal, '')) INTO v_uf FROM public.companies WHERE id = p_company_id;

  WITH base AS (
    SELECT e.id, e.chave, e.numero, COALESCE(e.data_emissao, e.criado_em) AS data_emissao,
           e.destinatario_razao_social, regexp_replace(COALESCE(e.destinatario_cnpj, e.destinatario_cpf, ''), '\D', '', 'g') AS dest_doc,
           e.valor_total, e.natureza_operacao, e.itens,
           public.fn__remessa_tipo_da_nota(e.natureza_operacao, e.itens) AS tipo
      FROM public.erp_nfe_emitidas e
     WHERE e.company_id = p_company_id
       AND e.status = 'autorizada'
       AND (
            e.natureza_operacao ILIKE ANY (SELECT natureza_like FROM public.erp_fiscal_remessa_retorno_tipo WHERE natureza_like IS NOT NULL)
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(e.itens, '[]'::jsonb)) it, public.erp_fiscal_remessa_retorno_tipo t
                        WHERE it->>'cfop' = ANY (t.cfops_saida))
           )
       AND (p_de  IS NULL OR COALESCE(e.data_emissao, e.criado_em) >= p_de::timestamptz)
       AND (p_ate IS NULL OR COALESCE(e.data_emissao, e.criado_em) <  (p_ate + 1)::timestamptz)
  ),
  av AS (
    SELECT b.*, t.rotulo, t.controla_faturamento, t.alerta_ambar_dias, t.parametro_prazo_chave, t.cfops_saida, t.cfops_retorno,
           t.cfops_retorno_emitente,
           (SELECT it->>'cfop' FROM jsonb_array_elements(COALESCE(b.itens, '[]'::jsonb)) it
             WHERE it->>'cfop' = ANY (t.cfops_saida) LIMIT 1) AS cfop_saida,
           public.fn__remessa_retorno_saldo(p_company_id, b.id) AS saldo,
           c.previsao_retorno, c.faturamento_situacao, c.faturamento_motivo, c.faturamento_nfe_recebida_id,
           c.faturamento_nfse_recebida_id, c.faturamento_pagar_ids, c.faturado_em,
           -- retorno "derivado" (legado do controle de ativo): nota de ENTRADA emitida pela própria empresa citando a chave
           EXISTS (SELECT 1 FROM public.erp_nfe_emitidas re
                    WHERE re.company_id = p_company_id AND re.status = 'autorizada'
                      AND b.chave IS NOT NULL AND re.chave_referenciada = b.chave
                      AND (re.natureza_operacao ILIKE '%retorno%'
                           OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(re.itens, '[]'::jsonb)) it
                                       WHERE it->>'cfop' = ANY (t.cfops_retorno)))) AS retorno_derivado,
           (SELECT jsonb_agg(to_jsonb(r) - 'company_id' ORDER BY r.seq) FROM public.erp_fiscal_remessa_ativo_retorno r
             WHERE r.company_id = p_company_id AND r.remessa_nfe_id = b.id) AS retornos,
           pl.valor AS prazo_dias, pl.base_legal AS prazo_base_legal, pl.fonte_url AS prazo_fonte, pl.situacao AS prazo_situacao
      FROM base b
      JOIN public.erp_fiscal_remessa_retorno_tipo t ON t.codigo = b.tipo
      LEFT JOIN public.erp_fiscal_remessa_controle c ON c.company_id = p_company_id AND c.remessa_nfe_id = b.id
      LEFT JOIN public.erp_fiscal_parametro_legal pl
             ON pl.chave = t.parametro_prazo_chave AND pl.uf = v_uf AND pl.situacao = 'confirmado'
     WHERE (p_tipo IS NULL OR b.tipo = p_tipo)
  ),
  st AS (
    SELECT a.*,
           (NOT a.retorno_derivado AND EXISTS (SELECT 1 FROM jsonb_array_elements(a.saldo) s WHERE (s->>'pendente')::numeric > 0)) AS pend_ret,
           (a.retorno_derivado OR EXISTS (SELECT 1 FROM jsonb_array_elements(a.saldo) s WHERE (s->>'retornado')::numeric > 0)) AS algo_voltou,
           GREATEST(0, CURRENT_DATE - a.data_emissao::date) AS dias
      FROM av a
  ),
  fin AS (
    SELECT s.*,
           (s.controla_faturamento AND s.algo_voltou AND COALESCE(s.faturamento_situacao, 'pendente') = 'pendente') AS pend_fat,
           CASE WHEN NOT s.pend_ret THEN NULL
                WHEN s.prazo_dias IS NOT NULL AND s.dias >= s.prazo_dias - v_margem_vermelho THEN 'vermelho'
                WHEN s.alerta_ambar_dias IS NOT NULL AND s.dias > s.alerta_ambar_dias THEN 'ambar'
                ELSE NULL END AS alerta
      FROM st s
  ),
  filtrada AS (
    SELECT f.* FROM fin f
     WHERE p_situacao IS NULL
        OR (p_situacao = 'pendente_retorno' AND f.pend_ret)
        OR (p_situacao = 'pendente_faturamento' AND f.pend_fat)
        OR (p_situacao = 'pendentes' AND (f.pend_ret OR f.pend_fat))
        OR (p_situacao = 'encerradas' AND NOT f.pend_ret AND NOT f.pend_fat)
  )
  SELECT jsonb_agg(jsonb_build_object(
           'nfe_id', f.id,
           'tipo', f.tipo,
           'tipo_rotulo', f.rotulo,
           'chave', f.chave,
           'numero', f.numero,
           'data_emissao', f.data_emissao,
           'destinatario', f.destinatario_razao_social,
           'destinatario_doc', NULLIF(f.dest_doc, ''),
           'valor_total', f.valor_total,
           'cfop_saida', f.cfop_saida,
           'cfops_retorno', to_jsonb(f.cfops_retorno),
           'previsao_retorno', f.previsao_retorno,
           'dias_fora', CASE WHEN f.pend_ret THEN f.dias ELSE NULL END,
           'itens', f.saldo,
           'retornos', COALESCE(f.retornos, '[]'::jsonb),
           'retorno_derivado', f.retorno_derivado,
           'pendente_retorno', f.pend_ret,
           'pendente_faturamento', f.pend_fat,
           'faturamento', jsonb_build_object(
              'controla', f.controla_faturamento,
              'situacao', CASE WHEN NOT f.controla_faturamento THEN 'nao_se_aplica'
                               WHEN NOT f.algo_voltou AND COALESCE(f.faturamento_situacao, 'pendente') = 'pendente' THEN 'aguardando_retorno'
                               ELSE COALESCE(f.faturamento_situacao, 'pendente') END,
              'motivo', f.faturamento_motivo,
              'nfe_recebida_id', f.faturamento_nfe_recebida_id,
              'nfse_recebida_id', f.faturamento_nfse_recebida_id,
              'pagar_ids', to_jsonb(COALESCE(f.faturamento_pagar_ids, '{}'::uuid[])),
              'faturado_em', f.faturado_em),
           'alerta', f.alerta,
           'prazo_icms', CASE WHEN f.parametro_prazo_chave IS NULL THEN NULL ELSE jsonb_build_object(
              'situacao', CASE WHEN f.prazo_dias IS NULL THEN 'a_confirmar' ELSE 'confirmado' END,
              'uf', NULLIF(v_uf, ''),
              'dias', f.prazo_dias,
              'base_legal', f.prazo_base_legal,
              'fonte_url', f.prazo_fonte,
              'vence_em', CASE WHEN f.prazo_dias IS NULL THEN NULL ELSE (f.data_emissao::date + f.prazo_dias::int) END) END,
           -- sem chave: sugestões de NF-e de retorno do mesmo fornecedor (pede confirmação)
           'sugestoes_retorno', CASE WHEN NOT f.pend_ret OR f.dest_doc = '' THEN '[]'::jsonb ELSE COALESCE((
              SELECT jsonb_agg(q.sg ORDER BY (q.sg->>'pontos')::int DESC) FROM (
                SELECT jsonb_build_object(
                         'nfe_recebida_id', rc.id, 'numero', rc.numero, 'data_emissao', rc.data_emissao,
                         'valor_total', rc.valor_total, 'emitente', rc.emitente_razao,
                         'itens_iguais', (SELECT count(*) FROM public.erp_nfe_recebidas_itens ri, jsonb_array_elements(f.saldo) s
                                           WHERE ri.nfe_recebida_id = rc.id
                                             AND (upper(btrim(ri.descricao)) = upper(btrim(s->>'descricao_nota'))
                                                  OR (NULLIF(s->>'codigo', '') IS NOT NULL AND ri.codigo_produto = s->>'codigo'))),
                         'valor_confere', (abs(COALESCE(rc.valor_produtos, rc.valor_total, 0) - COALESCE(f.valor_total, 0)) <= 0.01),
                         'pontos', ((SELECT count(*) FROM public.erp_nfe_recebidas_itens ri, jsonb_array_elements(f.saldo) s
                                     WHERE ri.nfe_recebida_id = rc.id
                                       AND (upper(btrim(ri.descricao)) = upper(btrim(s->>'descricao_nota'))
                                            OR (NULLIF(s->>'codigo', '') IS NOT NULL AND ri.codigo_produto = s->>'codigo'))) * 10
                                    + CASE WHEN abs(COALESCE(rc.valor_produtos, rc.valor_total, 0) - COALESCE(f.valor_total, 0)) <= 0.01 THEN 5 ELSE 0 END)::int
                       ) AS sg
                  FROM public.erp_nfe_recebidas rc
                 WHERE rc.company_id = p_company_id
                   AND COALESCE(rc.status, '') <> 'ignorada'
                   AND regexp_replace(COALESCE(rc.emitente_cnpj, ''), '\D', '', 'g') = f.dest_doc
                   AND COALESCE(rc.data_emissao, now()) >= f.data_emissao - interval '1 day'
                   AND NOT EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_ativo_retorno x
                                    WHERE x.company_id = p_company_id AND x.nfe_recebida_id = rc.id)
                   AND (EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_itens ri
                                 WHERE ri.nfe_recebida_id = rc.id AND ri.cfop = ANY (f.cfops_retorno_emitente))
                        OR COALESCE(rc.natureza_operacao, '') ILIKE '%retorno%')
                 ) q
               -- só sugere quando algo confere além do fornecedor (item igual ou valor igual)
               WHERE (q.sg->>'pontos')::int > 0), '[]'::jsonb) END,
           -- voltou e falta a cobrança: NF-e / NFS-e do mesmo fornecedor ainda não ligadas
           'sugestoes_faturamento', CASE WHEN NOT f.pend_fat OR f.dest_doc = '' THEN '[]'::jsonb ELSE COALESCE((
              SELECT jsonb_agg(sg) FROM (
                SELECT jsonb_build_object('modo', 'nfe', 'id', rc.id, 'numero', rc.numero, 'data_emissao', rc.data_emissao,
                                          'valor_total', rc.valor_total, 'emitente', rc.emitente_razao) AS sg
                  FROM public.erp_nfe_recebidas rc
                 WHERE rc.company_id = p_company_id
                   AND COALESCE(rc.status, '') <> 'ignorada'
                   AND regexp_replace(COALESCE(rc.emitente_cnpj, ''), '\D', '', 'g') = f.dest_doc
                   AND COALESCE(rc.data_emissao, now()) >= f.data_emissao - interval '1 day'
                   AND NOT EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_ativo_retorno x
                                    WHERE x.company_id = p_company_id AND x.nfe_recebida_id = rc.id)
                   AND NOT EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_controle x
                                    WHERE x.company_id = p_company_id AND x.faturamento_nfe_recebida_id = rc.id)
                   -- nota só de RETORNO (todos os itens 5.916/6.916) não é cobrança
                   AND NOT (EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_itens ri WHERE ri.nfe_recebida_id = rc.id)
                            AND NOT EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_itens ri
                                             WHERE ri.nfe_recebida_id = rc.id AND NOT (COALESCE(ri.cfop, '') = ANY (f.cfops_retorno_emitente))))
                UNION ALL
                SELECT jsonb_build_object('modo', 'nfse', 'id', ns.id, 'numero', ns.numero, 'data_emissao', ns.data_emissao,
                                          'valor_total', COALESCE(ns.valor_total, ns.valor_servicos), 'emitente', ns.prestador_razao)
                  FROM public.erp_nfse_recebidas ns
                 WHERE ns.company_id = p_company_id
                   AND regexp_replace(COALESCE(ns.prestador_cnpj, ''), '\D', '', 'g') = f.dest_doc
                   AND COALESCE(ns.data_emissao, CURRENT_DATE) >= f.data_emissao::date - 1
                   AND NOT EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_controle x
                                    WHERE x.company_id = p_company_id AND x.faturamento_nfse_recebida_id = ns.id)
                LIMIT 3) q), '[]'::jsonb) END
         ) ORDER BY (f.alerta = 'vermelho') DESC NULLS LAST, (f.alerta = 'ambar') DESC NULLS LAST,
                    (f.pend_ret OR f.pend_fat) DESC, f.data_emissao DESC)
    INTO v_rows
    FROM filtrada f;

  -- totais (sempre do universo do tipo escolhido, para os contadores dos filtros)
  WITH b AS (
    SELECT e.id, public.fn__remessa_tipo_da_nota(e.natureza_operacao, e.itens) AS tipo, e.chave,
           COALESCE(e.data_emissao, e.criado_em) AS data_emissao
      FROM public.erp_nfe_emitidas e
     WHERE e.company_id = p_company_id AND e.status = 'autorizada'
       AND (
            e.natureza_operacao ILIKE ANY (SELECT natureza_like FROM public.erp_fiscal_remessa_retorno_tipo WHERE natureza_like IS NOT NULL)
            OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(e.itens, '[]'::jsonb)) it, public.erp_fiscal_remessa_retorno_tipo t
                        WHERE it->>'cfop' = ANY (t.cfops_saida))
           )
       AND (p_de  IS NULL OR COALESCE(e.data_emissao, e.criado_em) >= p_de::timestamptz)
       AND (p_ate IS NULL OR COALESCE(e.data_emissao, e.criado_em) <  (p_ate + 1)::timestamptz)
  ),
  s AS (
    SELECT b.tipo, t.controla_faturamento,
           public.fn__remessa_retorno_saldo(p_company_id, b.id) AS saldo,
           COALESCE(c.faturamento_situacao, 'pendente') AS fat,
           EXISTS (SELECT 1 FROM public.erp_nfe_emitidas re
                    WHERE re.company_id = p_company_id AND re.status = 'autorizada'
                      AND b.chave IS NOT NULL AND re.chave_referenciada = b.chave
                      AND (re.natureza_operacao ILIKE '%retorno%'
                           OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(re.itens, '[]'::jsonb)) it
                                       WHERE it->>'cfop' = ANY (t.cfops_retorno)))) AS derivado
      FROM b
      JOIN public.erp_fiscal_remessa_retorno_tipo t ON t.codigo = b.tipo
      LEFT JOIN public.erp_fiscal_remessa_controle c ON c.company_id = p_company_id AND c.remessa_nfe_id = b.id
  ),
  s2 AS (
    SELECT s.tipo,
           (NOT s.derivado AND EXISTS (SELECT 1 FROM jsonb_array_elements(s.saldo) x WHERE (x->>'pendente')::numeric > 0)) AS pr,
           (s.controla_faturamento AND s.fat = 'pendente'
             AND (s.derivado OR EXISTS (SELECT 1 FROM jsonb_array_elements(s.saldo) x WHERE (x->>'retornado')::numeric > 0))) AS pf
      FROM s
  )
  SELECT jsonb_build_object(
           'por_tipo', COALESCE((SELECT jsonb_object_agg(tipo, n) FROM (SELECT tipo, count(*) FILTER (WHERE pr OR pf) AS n FROM s2 GROUP BY tipo) z), '{}'::jsonb),
           'pendente_retorno', count(*) FILTER (WHERE (p_tipo IS NULL OR tipo = p_tipo) AND pr),
           'pendente_faturamento', count(*) FILTER (WHERE (p_tipo IS NULL OR tipo = p_tipo) AND pf),
           'encerradas', count(*) FILTER (WHERE (p_tipo IS NULL OR tipo = p_tipo) AND NOT pr AND NOT pf),
           'total', count(*) FILTER (WHERE p_tipo IS NULL OR tipo = p_tipo))
    INTO v_tot
    FROM s2;

  RETURN jsonb_build_object(
    'ok', true,
    'uf', NULLIF(v_uf, ''),
    'totais', v_tot,
    'tipos', (SELECT jsonb_agg(jsonb_build_object('codigo', codigo, 'rotulo', rotulo, 'controla_faturamento', controla_faturamento,
                                                  'cfops_saida', to_jsonb(cfops_saida), 'cfops_retorno', to_jsonb(cfops_retorno),
                                                  'alerta_ambar_dias', alerta_ambar_dias) ORDER BY ordem)
                FROM public.erp_fiscal_remessa_retorno_tipo),
    'remessas', COALESCE(v_rows, '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_retorno_pendentes(uuid, text, text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_retorno_pendentes(uuid, text, text, date, date) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 9) Registrar RETORNO (total ou parcial) — à mão com motivo, ou confirmando a sugestão de NF-e recebida
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_retorno_registrar(
  p_company_id      uuid,
  p_remessa_nfe_id  uuid,
  p_data_retorno    date,
  p_itens           jsonb DEFAULT NULL,   -- [{idx, quantidade}] · NULL = todo o saldo pendente
  p_motivo          text DEFAULT NULL,    -- obrigatório no registro à mão
  p_retorno_cfop    text DEFAULT NULL,    -- NULL = o CFOP de entrada do tipo (dentro/fora do estado pela UF do emitente)
  p_retorno_chave   text DEFAULT NULL,
  p_retorno_numero  text DEFAULT NULL,
  p_observacao      text DEFAULT NULL,
  p_nfe_recebida_id uuid DEFAULT NULL     -- confirma a SUGESTÃO (NF-e recebida do mesmo fornecedor, sem a chave)
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_remessa record;
  v_tipo record;
  v_rec_id uuid;
  v_rec_chave text;
  v_rec_numero text;
  v_rec_uf text;
  v_rec_doc text;
  v_saldo jsonb;
  v_itens jsonb;
  v_cfop text;
  v_seq int;
  v_id uuid;
  v_uf text;
  v_ruim text;
BEGIN
  -- Guarda de empresa CANÔNICA (fail-closed, 42501) + contrato 'sem_acesso' do componente
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso', 'mensagem', 'Você não tem acesso a esta empresa.');
  END IF;

  IF p_data_retorno IS NULL OR p_data_retorno > CURRENT_DATE THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_invalida',
      'mensagem', 'Informe a data em que o item voltou (não pode ser futura).');
  END IF;

  SELECT e.id, e.chave, e.status, e.natureza_operacao, e.itens, COALESCE(e.data_emissao, e.criado_em) AS data_emissao,
         regexp_replace(COALESCE(e.destinatario_cnpj, e.destinatario_cpf, ''), '\D', '', 'g') AS dest_doc
    INTO v_remessa
    FROM public.erp_nfe_emitidas e
   WHERE e.id = p_remessa_nfe_id AND e.company_id = p_company_id
   LIMIT 1;
  IF v_remessa.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'remessa_nao_encontrada', 'mensagem', 'A remessa não foi encontrada nesta empresa.');
  END IF;
  IF v_remessa.status <> 'autorizada' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'remessa_nao_autorizada',
      'mensagem', 'Só é possível registrar o retorno de uma remessa autorizada pela SEFAZ.');
  END IF;

  SELECT * INTO v_tipo FROM public.erp_fiscal_remessa_retorno_tipo
   WHERE codigo = public.fn__remessa_tipo_da_nota(v_remessa.natureza_operacao, v_remessa.itens);
  IF v_tipo.codigo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_remessa_com_retorno',
      'mensagem', 'Esta nota não é uma remessa com retorno esperado (ativo/obra, conserto, comodato ou demonstração).');
  END IF;
  IF v_remessa.data_emissao::date > p_data_retorno THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'data_antes_da_remessa',
      'mensagem', 'A data do retorno é anterior à data da remessa. Confira a data em que o item voltou.');
  END IF;

  -- confirmação de sugestão: a NF-e recebida tem de ser desta empresa, do mesmo fornecedor e ainda não usada
  IF p_nfe_recebida_id IS NOT NULL THEN
    SELECT rc.id, rc.chave_acesso, rc.numero, rc.emitente_uf, regexp_replace(COALESCE(rc.emitente_cnpj, ''), '\D', '', 'g')
      INTO v_rec_id, v_rec_chave, v_rec_numero, v_rec_uf, v_rec_doc FROM public.erp_nfe_recebidas rc WHERE rc.id = p_nfe_recebida_id AND rc.company_id = p_company_id;
    IF v_rec_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nfe_recebida_nao_encontrada', 'mensagem', 'A NF-e recebida não foi encontrada nesta empresa.');
    END IF;
    IF v_remessa.dest_doc <> '' AND v_rec_doc <> v_remessa.dest_doc THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'fornecedor_diferente',
        'mensagem', 'A NF-e escolhida é de outro fornecedor, não de quem recebeu a remessa. Confira a nota de retorno.');
    END IF;
    IF EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_ativo_retorno WHERE company_id = p_company_id AND nfe_recebida_id = v_rec_id) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nfe_recebida_ja_usada', 'mensagem', 'Esta NF-e recebida já foi ligada a um retorno.');
    END IF;
  ELSIF NULLIF(btrim(p_motivo), '') IS NULL OR length(btrim(p_motivo)) < 5 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio',
      'mensagem', 'Diga o motivo do registro à mão (ex.: a oficina devolveu sem nota, nota de retorno sem a chave). Mínimo 5 letras.');
  END IF;

  -- CFOP de entrada do retorno
  SELECT upper(COALESCE(uf_fiscal, '')) INTO v_uf FROM public.companies WHERE id = p_company_id;
  v_cfop := COALESCE(NULLIF(btrim(p_retorno_cfop), ''),
                     CASE WHEN v_rec_id IS NOT NULL AND v_uf <> '' AND upper(COALESCE(v_rec_uf, v_uf)) <> v_uf
                          THEN v_tipo.cfops_retorno[2] ELSE v_tipo.cfops_retorno[1] END);
  IF NOT (v_cfop = ANY (v_tipo.cfops_retorno)) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cfop_retorno_invalido',
      'mensagem', format('O retorno de %s usa CFOP %s (dentro do estado) ou %s (fora do estado).',
                         lower(v_tipo.rotulo), v_tipo.cfops_retorno[1], v_tipo.cfops_retorno[2]));
  END IF;

  -- saldo e itens do retorno (parcial)
  v_saldo := public.fn__remessa_retorno_saldo(p_company_id, p_remessa_nfe_id);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_saldo) s WHERE (s->>'pendente')::numeric > 0) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ja_retornada', 'mensagem', 'Todos os itens desta remessa já voltaram. Nada a registrar.');
  END IF;

  IF p_itens IS NULL OR jsonb_typeof(p_itens) <> 'array' OR jsonb_array_length(p_itens) = 0 THEN
    SELECT jsonb_agg(jsonb_build_object('idx', (s->>'idx')::int, 'quantidade', (s->>'pendente')::numeric))
      INTO v_itens FROM jsonb_array_elements(v_saldo) s WHERE (s->>'pendente')::numeric > 0;
  ELSE
    -- cada item informado tem de existir e não pode passar do que está pendente
    SELECT string_agg(format('item %s', (x->>'idx')), ', ') INTO v_ruim
      FROM jsonb_array_elements(p_itens) x
      LEFT JOIN LATERAL (SELECT s FROM jsonb_array_elements(v_saldo) s WHERE (s->>'idx') = (x->>'idx')) sx ON true
     WHERE sx.s IS NULL
        OR NULLIF(x->>'quantidade', '') IS NULL
        OR (x->>'quantidade')::numeric <= 0
        OR (x->>'quantidade')::numeric > (sx.s->>'pendente')::numeric;
    IF v_ruim IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'itens_invalidos',
        'mensagem', 'Quantidade inválida ou maior do que está pendente em: ' || v_ruim || '. Confira o que voltou.');
    END IF;
    SELECT jsonb_agg(jsonb_build_object('idx', (x->>'idx')::int, 'quantidade', (x->>'quantidade')::numeric)) INTO v_itens
      FROM jsonb_array_elements(p_itens) x;
  END IF;

  SELECT COALESCE(max(seq), 0) + 1 INTO v_seq FROM public.erp_fiscal_remessa_ativo_retorno
   WHERE company_id = p_company_id AND remessa_nfe_id = p_remessa_nfe_id;

  INSERT INTO public.erp_fiscal_remessa_ativo_retorno
    (company_id, remessa_nfe_id, remessa_chave, tipo, seq, retorno_cfop, retorno_chave, retorno_numero, data_retorno,
     itens, origem, motivo, nfe_recebida_id, observacao, criado_por)
  VALUES
    (p_company_id, p_remessa_nfe_id, v_remessa.chave, v_tipo.codigo, v_seq, v_cfop,
     COALESCE(NULLIF(btrim(p_retorno_chave), ''), v_rec_chave),
     COALESCE(NULLIF(btrim(p_retorno_numero), ''), v_rec_numero),
     p_data_retorno, v_itens,
     CASE WHEN v_rec_id IS NOT NULL THEN 'sugestao_confirmada' ELSE 'manual' END,
     NULLIF(btrim(p_motivo), ''), v_rec_id, NULLIF(btrim(p_observacao), ''), auth.uid())
  RETURNING id INTO v_id;

  v_saldo := public.fn__remessa_retorno_saldo(p_company_id, p_remessa_nfe_id);
  RETURN jsonb_build_object('ok', true, 'retorno_id', v_id, 'seq', v_seq, 'retorno_cfop', v_cfop,
    'ainda_pendente', (SELECT COALESCE(sum((s->>'pendente')::numeric), 0) FROM jsonb_array_elements(v_saldo) s),
    'itens', v_saldo);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_retorno_registrar(uuid, uuid, date, jsonb, text, text, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_retorno_registrar(uuid, uuid, date, jsonb, text, text, text, text, text, uuid) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 10) Itens da remessa (ferramenta, nº de série/patrimônio, defeito) e previsão de retorno
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_controle_salvar(
  p_company_id       uuid,
  p_remessa_nfe_id   uuid,
  p_previsao_retorno date DEFAULT NULL,
  p_itens            jsonb DEFAULT NULL    -- [{idx, ferramenta?, serie?, defeito?}]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_remessa record;
  v_tipo text;
  v_n int;
  v_itens jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso', 'mensagem', 'Você não tem acesso a esta empresa.');
  END IF;

  SELECT e.id, e.status, e.natureza_operacao, e.itens, COALESCE(e.data_emissao, e.criado_em) AS data_emissao
    INTO v_remessa FROM public.erp_nfe_emitidas e WHERE e.id = p_remessa_nfe_id AND e.company_id = p_company_id;
  IF v_remessa.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'remessa_nao_encontrada', 'mensagem', 'A remessa não foi encontrada nesta empresa.');
  END IF;
  v_tipo := public.fn__remessa_tipo_da_nota(v_remessa.natureza_operacao, v_remessa.itens);
  IF v_tipo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_remessa_com_retorno',
      'mensagem', 'Esta nota não é uma remessa com retorno esperado (ativo/obra, conserto, comodato ou demonstração).');
  END IF;
  IF p_previsao_retorno IS NOT NULL AND p_previsao_retorno < v_remessa.data_emissao::date THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'previsao_invalida',
      'mensagem', 'A previsão de retorno não pode ser antes da data da remessa.');
  END IF;

  v_n := jsonb_array_length(COALESCE(v_remessa.itens, '[]'::jsonb));
  IF p_itens IS NOT NULL THEN
    IF jsonb_typeof(p_itens) <> 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_itens) x
          WHERE NULLIF(x->>'idx', '') IS NULL OR (x->>'idx')::int < 0 OR (x->>'idx')::int >= v_n) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'itens_invalidos',
        'mensagem', 'Algum item não existe nesta nota. Recarregue a lista e tente de novo.');
    END IF;
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
             'idx', (x->>'idx')::int,
             'ferramenta', NULLIF(btrim(x->>'ferramenta'), ''),
             'serie', NULLIF(btrim(x->>'serie'), ''),
             'defeito', NULLIF(btrim(x->>'defeito'), ''))) ORDER BY (x->>'idx')::int)
      INTO v_itens FROM jsonb_array_elements(p_itens) x;
  END IF;

  INSERT INTO public.erp_fiscal_remessa_controle (company_id, remessa_nfe_id, tipo, previsao_retorno, itens, criado_por)
  VALUES (p_company_id, p_remessa_nfe_id, v_tipo, p_previsao_retorno, COALESCE(v_itens, '[]'::jsonb), auth.uid())
  ON CONFLICT (company_id, remessa_nfe_id) DO UPDATE SET
    previsao_retorno = EXCLUDED.previsao_retorno,
    itens            = CASE WHEN p_itens IS NULL THEN public.erp_fiscal_remessa_controle.itens ELSE EXCLUDED.itens END,
    atualizado_em    = now();

  RETURN jsonb_build_object('ok', true, 'itens', public.fn__remessa_retorno_saldo(p_company_id, p_remessa_nfe_id));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_controle_salvar(uuid, uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_controle_salvar(uuid, uuid, date, jsonb) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 11) FATURAMENTO do conserto: ligar a NF-e / NFS-e da oficina (gera o título a pagar) ou "sem cobrança" com motivo
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_faturamento_registrar(
  p_company_id      uuid,
  p_remessa_nfe_id  uuid,
  p_modo            text,                 -- nfe | nfse | sem_cobranca
  p_nfe_recebida_id uuid DEFAULT NULL,    -- modo nfe: a NF-e da oficina já em NF-e Recebidas
  p_nfse            jsonb DEFAULT NULL,   -- modo nfse: {nfse_recebida_id} OU {numero, data_emissao, valor, vencimento, codigo_verificacao, discriminacao}
  p_motivo          text DEFAULT NULL     -- obrigatório em sem_cobranca
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_remessa record;
  v_tipo record;
  v_saldo jsonb;
  v_ctl record;
  v_rec_id uuid;
  v_rec_chave text;
  v_rec_doc text;
  v_pagar jsonb;
  v_pagar_ids uuid[] := '{}';
  v_ns record;
  v_ns_id uuid;
  v_forn uuid;
  v_valor numeric;
  v_emissao date;
  v_venc date;
  v_hash text;
  v_pid uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso', 'mensagem', 'Você não tem acesso a esta empresa.');
  END IF;
  IF COALESCE(p_modo, '') NOT IN ('nfe', 'nfse', 'sem_cobranca') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'modo_invalido',
      'mensagem', 'Escolha como fechar: NF-e da oficina, NFS-e da oficina ou sem cobrança (garantia).');
  END IF;

  SELECT e.id, e.chave, e.numero, e.status, e.natureza_operacao, e.itens, e.destinatario_razao_social,
         regexp_replace(COALESCE(e.destinatario_cnpj, e.destinatario_cpf, ''), '\D', '', 'g') AS dest_doc
    INTO v_remessa FROM public.erp_nfe_emitidas e WHERE e.id = p_remessa_nfe_id AND e.company_id = p_company_id;
  IF v_remessa.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'remessa_nao_encontrada', 'mensagem', 'A remessa não foi encontrada nesta empresa.');
  END IF;
  SELECT * INTO v_tipo FROM public.erp_fiscal_remessa_retorno_tipo
   WHERE codigo = public.fn__remessa_tipo_da_nota(v_remessa.natureza_operacao, v_remessa.itens);
  IF v_tipo.codigo IS NULL OR NOT v_tipo.controla_faturamento THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_sem_faturamento',
      'mensagem', 'Só a remessa para conserto tem cobrança a controlar. Esta remessa não é de conserto.');
  END IF;

  v_saldo := public.fn__remessa_retorno_saldo(p_company_id, p_remessa_nfe_id);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_saldo) s WHERE (s->>'retornado')::numeric > 0)
     AND NOT EXISTS (SELECT 1 FROM public.erp_nfe_emitidas re
                      WHERE re.company_id = p_company_id AND re.status = 'autorizada'
                        AND v_remessa.chave IS NOT NULL AND re.chave_referenciada = v_remessa.chave
                        AND (re.natureza_operacao ILIKE '%retorno%'
                             OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(re.itens, '[]'::jsonb)) it
                                         WHERE it->>'cfop' = ANY (v_tipo.cfops_retorno)))) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'aguardando_retorno',
      'mensagem', 'Nada desta remessa voltou ainda. Registre o retorno (ou lance a NF de retorno da oficina) antes de ligar a cobrança.');
  END IF;

  SELECT * INTO v_ctl FROM public.erp_fiscal_remessa_controle WHERE company_id = p_company_id AND remessa_nfe_id = p_remessa_nfe_id;
  IF v_ctl.id IS NOT NULL AND v_ctl.faturamento_situacao <> 'pendente' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'ja_faturado',
      'mensagem', 'O faturamento deste conserto já foi fechado. Use "Desfazer" para trocar a nota ou o motivo.');
  END IF;

  IF p_modo = 'sem_cobranca' THEN
    IF NULLIF(btrim(p_motivo), '') IS NULL OR length(btrim(p_motivo)) < 5 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio',
        'mensagem', 'Diga por que não há cobrança (ex.: conserto em garantia até 03/2027). Mínimo 5 letras.');
    END IF;

  ELSIF p_modo = 'nfe' THEN
    SELECT rc.id, rc.chave_acesso, regexp_replace(COALESCE(rc.emitente_cnpj, ''), '\D', '', 'g')
      INTO v_rec_id, v_rec_chave, v_rec_doc FROM public.erp_nfe_recebidas rc WHERE rc.id = p_nfe_recebida_id AND rc.company_id = p_company_id;
    IF v_rec_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nfe_recebida_nao_encontrada',
        'mensagem', 'Escolha a NF-e da oficina já lançada em NF-e Recebidas desta empresa.');
    END IF;
    IF v_remessa.dest_doc <> '' AND v_rec_doc <> v_remessa.dest_doc THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'fornecedor_diferente',
        'mensagem', 'A NF-e escolhida é de outro fornecedor, não da oficina que recebeu a remessa.');
    END IF;
    IF EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_ativo_retorno WHERE company_id = p_company_id AND nfe_recebida_id = v_rec_id)
       OR (EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_itens ri WHERE ri.nfe_recebida_id = v_rec_id)
           AND NOT EXISTS (SELECT 1 FROM public.erp_nfe_recebidas_itens ri
                            WHERE ri.nfe_recebida_id = v_rec_id AND NOT (COALESCE(ri.cfop, '') = ANY (v_tipo.cfops_retorno_emitente)))) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nota_de_retorno',
        'mensagem', 'Esta é a NF de RETORNO das ferramentas (só devolve o que foi enviado, sem cobrança). Escolha a nota da cobrança do conserto.');
    END IF;
    IF EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_controle WHERE company_id = p_company_id AND faturamento_nfe_recebida_id = v_rec_id) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nota_ja_ligada', 'mensagem', 'Esta NF-e já está ligada a outro conserto.');
    END IF;
    -- título a pagar pelo caminho NORMAL de NF-e Recebidas (idempotente: não duplica se já lançado)
    v_pagar := public.fn_nfe_recebida_gerar_pagar(v_rec_id);
    IF NOT COALESCE((v_pagar->>'ok')::boolean, false) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'pagar_nao_gerado',
        'mensagem', 'A NF-e foi encontrada, mas o título a pagar não foi gerado: ' || COALESCE(v_pagar->>'erro', 'motivo não informado') || '.');
    END IF;
    SELECT COALESCE(array_agg(p.id), '{}') INTO v_pagar_ids FROM public.erp_pagar p
     WHERE p.company_id = p_company_id AND p.deleted_at IS NULL
       AND p.import_hash LIKE 'nfe:' || COALESCE(v_rec_chave, '') || ':%';

  ELSE -- nfse
    IF p_nfse IS NULL OR jsonb_typeof(p_nfse) <> 'object' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nfse_obrigatoria', 'mensagem', 'Informe os dados da NFS-e da oficina.');
    END IF;
    IF NULLIF(p_nfse->>'nfse_recebida_id', '') IS NOT NULL THEN
      SELECT * INTO v_ns FROM public.erp_nfse_recebidas WHERE id = (p_nfse->>'nfse_recebida_id')::uuid AND company_id = p_company_id;
      IF v_ns.id IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'nfse_nao_encontrada', 'mensagem', 'A NFS-e escolhida não foi encontrada nesta empresa.');
      END IF;
      IF v_remessa.dest_doc <> '' AND regexp_replace(COALESCE(v_ns.prestador_cnpj, ''), '\D', '', 'g') <> v_remessa.dest_doc THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'fornecedor_diferente',
          'mensagem', 'A NFS-e escolhida é de outro prestador, não da oficina que recebeu a remessa.');
      END IF;
      v_ns_id := v_ns.id;
      v_valor := COALESCE(v_ns.valor_total, v_ns.valor_servicos);
      v_emissao := COALESCE(v_ns.data_emissao, CURRENT_DATE);
      v_venc := COALESCE(NULLIF(p_nfse->>'vencimento', '')::date, v_emissao);
    ELSE
      IF NULLIF(btrim(p_nfse->>'numero'), '') IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'nfse_numero', 'mensagem', 'Informe o número da NFS-e da oficina.');
      END IF;
      v_valor := NULLIF(p_nfse->>'valor', '')::numeric;
      IF v_valor IS NULL OR v_valor <= 0 THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'nfse_valor', 'mensagem', 'Informe o valor da NFS-e (maior que zero).');
      END IF;
      v_emissao := COALESCE(NULLIF(p_nfse->>'data_emissao', '')::date, CURRENT_DATE);
      IF v_emissao > CURRENT_DATE THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'nfse_data', 'mensagem', 'A data de emissão da NFS-e não pode ser futura.');
      END IF;
      v_venc := COALESCE(NULLIF(p_nfse->>'vencimento', '')::date, v_emissao);
      IF v_venc < v_emissao THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'nfse_vencimento', 'mensagem', 'O vencimento não pode ser antes da emissão da NFS-e.');
      END IF;
      -- mesma NFS-e (prestador + número) não entra duas vezes
      SELECT id INTO v_ns_id FROM public.erp_nfse_recebidas
       WHERE company_id = p_company_id AND numero = btrim(p_nfse->>'numero')
         AND regexp_replace(COALESCE(prestador_cnpj, ''), '\D', '', 'g') = v_remessa.dest_doc
       LIMIT 1;
      IF v_ns_id IS NULL THEN
        INSERT INTO public.erp_nfse_recebidas
          (company_id, numero, codigo_verificacao, prestador_cnpj, prestador_razao, data_emissao, competencia,
           valor_servicos, valor_total, discriminacao, origem, status, created_by)
        VALUES
          (p_company_id, btrim(p_nfse->>'numero'), NULLIF(btrim(p_nfse->>'codigo_verificacao'), ''),
           NULLIF(v_remessa.dest_doc, ''), v_remessa.destinatario_razao_social, v_emissao, to_char(v_emissao, 'MM/YYYY'),
           v_valor, v_valor,
           COALESCE(NULLIF(btrim(p_nfse->>'discriminacao'), ''), 'Conserto — remessa NF-e ' || COALESCE(v_remessa.numero, '')),
           'remessa_conserto', 'lancada', auth.uid())
        RETURNING id INTO v_ns_id;
      END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.erp_fiscal_remessa_controle WHERE company_id = p_company_id AND faturamento_nfse_recebida_id = v_ns_id) THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nota_ja_ligada', 'mensagem', 'Esta NFS-e já está ligada a outro conserto.');
    END IF;
    SELECT * INTO v_ns FROM public.erp_nfse_recebidas WHERE id = v_ns_id;

    -- título a pagar (mesmo padrão do caminho de NF-e Recebidas: fornecedor por CNPJ, idempotente por import_hash)
    IF v_ns.vinculado_pagar_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM public.erp_pagar WHERE id = v_ns.vinculado_pagar_id AND deleted_at IS NULL AND status <> 'cancelado') THEN
      v_pid := v_ns.vinculado_pagar_id;
    ELSE
      IF v_remessa.dest_doc <> '' THEN
        SELECT id INTO v_forn FROM public.erp_fornecedores
         WHERE company_id = p_company_id AND excluido_em IS NULL
           AND regexp_replace(COALESCE(cpf_cnpj, cnpj_cpf, ''), '\D', '', 'g') = v_remessa.dest_doc
         LIMIT 1;
        IF v_forn IS NULL THEN
          INSERT INTO public.erp_fornecedores (company_id, nome_fantasia, razao_social, cnpj_cpf, cpf_cnpj, tipo_pessoa, ativo)
          VALUES (p_company_id, COALESCE(v_remessa.destinatario_razao_social, 'Oficina ' || v_remessa.dest_doc),
                  v_remessa.destinatario_razao_social, v_remessa.dest_doc, v_remessa.dest_doc,
                  CASE WHEN length(v_remessa.dest_doc) = 11 THEN 'F' ELSE 'J' END, true)
          RETURNING id INTO v_forn;
        END IF;
      END IF;
      v_hash := 'nfse:' || COALESCE(NULLIF(v_remessa.dest_doc, ''), 'sem-doc') || ':' || v_ns.numero;
      SELECT id INTO v_pid FROM public.erp_pagar
       WHERE company_id = p_company_id AND import_hash = v_hash AND deleted_at IS NULL LIMIT 1;
      IF v_pid IS NULL THEN
        INSERT INTO public.erp_pagar (company_id, fornecedor_id, fornecedor_nome, descricao, valor, data_emissao, data_vencimento,
          data_competencia, status, numero_nf, numero_documento, ref_externa_id, ref_externa_sistema, import_hash, importado_em, observacoes)
        VALUES (p_company_id, v_forn, v_remessa.destinatario_razao_social,
          'NFS-e conserto ' || v_ns.numero || ' - ' || COALESCE(v_remessa.destinatario_razao_social, ''),
          COALESCE(v_ns.valor_total, v_ns.valor_servicos), v_ns.data_emissao, v_venc, v_ns.data_emissao, 'aberto',
          v_ns.numero, v_ns.numero, v_ns.id::text, 'nfse_recebida', v_hash, now(),
          'Cobrança do conserto da remessa NF-e ' || COALESCE(v_remessa.numero, '') || ' (chave ' || COALESCE(v_remessa.chave, '—') || ').')
        RETURNING id INTO v_pid;
      END IF;
      UPDATE public.erp_nfse_recebidas SET vinculado_pagar_id = v_pid WHERE id = v_ns.id;
    END IF;
    v_pagar_ids := ARRAY[v_pid];
  END IF;

  INSERT INTO public.erp_fiscal_remessa_controle
    (company_id, remessa_nfe_id, tipo, faturamento_situacao, faturamento_motivo, faturamento_nfe_recebida_id,
     faturamento_nfse_recebida_id, faturamento_pagar_ids, faturado_em, faturado_por, criado_por)
  VALUES
    (p_company_id, p_remessa_nfe_id, v_tipo.codigo,
     CASE WHEN p_modo = 'sem_cobranca' THEN 'sem_cobranca' ELSE 'faturado' END,
     NULLIF(btrim(p_motivo), ''),
     CASE WHEN p_modo = 'nfe' THEN v_rec_id END,
     CASE WHEN p_modo = 'nfse' THEN v_ns_id END,
     v_pagar_ids, now(), auth.uid(), auth.uid())
  ON CONFLICT (company_id, remessa_nfe_id) DO UPDATE SET
    faturamento_situacao         = EXCLUDED.faturamento_situacao,
    faturamento_motivo           = EXCLUDED.faturamento_motivo,
    faturamento_nfe_recebida_id  = EXCLUDED.faturamento_nfe_recebida_id,
    faturamento_nfse_recebida_id = EXCLUDED.faturamento_nfse_recebida_id,
    faturamento_pagar_ids        = EXCLUDED.faturamento_pagar_ids,
    faturado_em                  = EXCLUDED.faturado_em,
    faturado_por                 = EXCLUDED.faturado_por,
    atualizado_em                = now();

  RETURN jsonb_build_object('ok', true, 'situacao', CASE WHEN p_modo = 'sem_cobranca' THEN 'sem_cobranca' ELSE 'faturado' END,
    'pagar_ids', to_jsonb(v_pagar_ids), 'nfse_recebida_id', v_ns_id, 'nfe_recebida_id', v_rec_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_faturamento_registrar(uuid, uuid, text, uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_faturamento_registrar(uuid, uuid, text, uuid, jsonb, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 12) DESFAZER (RD-98): retorno registrado à mão/por sugestão, ou o fechamento do faturamento — com motivo e trilha
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_desfazer(
  p_company_id     uuid,
  p_remessa_nfe_id uuid,
  p_alvo           text,              -- retorno | faturamento
  p_motivo         text,
  p_retorno_id     uuid DEFAULT NULL  -- alvo retorno: qual registro desfazer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_ret record;
  v_ctl record;
  v_evento jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso', 'mensagem', 'Você não tem acesso a esta empresa.');
  END IF;
  IF NULLIF(btrim(p_motivo), '') IS NULL OR length(btrim(p_motivo)) < 5 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio', 'mensagem', 'Diga por que está desfazendo. Mínimo 5 letras.');
  END IF;

  IF p_alvo = 'retorno' THEN
    SELECT * INTO v_ret FROM public.erp_fiscal_remessa_ativo_retorno
     WHERE id = p_retorno_id AND company_id = p_company_id AND remessa_nfe_id = p_remessa_nfe_id;
    IF v_ret.id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'retorno_nao_encontrado', 'mensagem', 'O registro de retorno não foi encontrado.');
    END IF;
    IF v_ret.origem = 'chave' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'retorno_pela_chave',
        'mensagem', 'Este retorno veio da NF-e da oficina que cita a chave da remessa. Para desfazer, a nota tem de ser marcada como ignorada em NF-e Recebidas.');
    END IF;
    v_evento := jsonb_build_object('em', now(), 'por', auth.uid(), 'alvo', 'retorno', 'motivo', btrim(p_motivo), 'registro', to_jsonb(v_ret));
    INSERT INTO public.erp_fiscal_remessa_controle (company_id, remessa_nfe_id, tipo, historico, criado_por)
    VALUES (p_company_id, p_remessa_nfe_id, v_ret.tipo, jsonb_build_array(v_evento), auth.uid())
    ON CONFLICT (company_id, remessa_nfe_id) DO UPDATE SET
      historico = public.erp_fiscal_remessa_controle.historico || jsonb_build_array(v_evento), atualizado_em = now();
    DELETE FROM public.erp_fiscal_remessa_ativo_retorno WHERE id = v_ret.id;
    RETURN jsonb_build_object('ok', true);

  ELSIF p_alvo = 'faturamento' THEN
    SELECT * INTO v_ctl FROM public.erp_fiscal_remessa_controle WHERE company_id = p_company_id AND remessa_nfe_id = p_remessa_nfe_id;
    IF v_ctl.id IS NULL OR v_ctl.faturamento_situacao = 'pendente' THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'nada_a_desfazer', 'mensagem', 'O faturamento deste conserto ainda está pendente.');
    END IF;
    v_evento := jsonb_build_object('em', now(), 'por', auth.uid(), 'alvo', 'faturamento', 'motivo', btrim(p_motivo),
      'situacao', v_ctl.faturamento_situacao, 'nfe_recebida_id', v_ctl.faturamento_nfe_recebida_id,
      'nfse_recebida_id', v_ctl.faturamento_nfse_recebida_id, 'pagar_ids', to_jsonb(v_ctl.faturamento_pagar_ids));
    UPDATE public.erp_fiscal_remessa_controle SET
      faturamento_situacao = 'pendente', faturamento_motivo = NULL, faturamento_nfe_recebida_id = NULL,
      faturamento_nfse_recebida_id = NULL, faturamento_pagar_ids = '{}', faturado_em = NULL, faturado_por = NULL,
      historico = historico || jsonb_build_array(v_evento), atualizado_em = now()
     WHERE id = v_ctl.id;
    -- o título a pagar NÃO é apagado aqui: se a cobrança não existe, cancele-o em Contas a pagar (com o motivo lá)
    RETURN jsonb_build_object('ok', true, 'pagar_ids_mantidos', to_jsonb(v_ctl.faturamento_pagar_ids));
  END IF;

  RETURN jsonb_build_object('ok', false, 'erro', 'alvo_invalido', 'mensagem', 'Escolha o que desfazer: retorno ou faturamento.');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_desfazer(uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_desfazer(uuid, uuid, text, text, uuid) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 13) Parâmetro legal (RD-107) — só admin grava; "confirmado" exige base legal + fonte
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_parametro_legal_salvar(
  p_uf text, p_chave text, p_valor numeric, p_unidade text, p_base_legal text, p_fonte_url text,
  p_situacao text DEFAULT 'a_confirmar', p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_id uuid;
BEGIN
  IF auth.role() <> 'service_role' AND NOT public.is_admin() THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso', 'mensagem', 'Só o administrador da plataforma grava parâmetro legal.');
  END IF;
  IF COALESCE(p_situacao, '') NOT IN ('confirmado', 'a_confirmar') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao_invalida', 'mensagem', 'Situação: confirmado ou a_confirmar.');
  END IF;
  IF p_situacao = 'confirmado' AND (p_valor IS NULL OR NULLIF(btrim(p_base_legal), '') IS NULL OR NULLIF(btrim(p_fonte_url), '') IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'base_legal_obrigatoria',
      'mensagem', 'Para confirmar, informe o valor, o dispositivo legal (artigo do RICMS) e o link oficial da fonte (RD-107).');
  END IF;
  INSERT INTO public.erp_fiscal_parametro_legal (uf, chave, valor, unidade, base_legal, fonte_url, situacao, conferido_por, conferido_em, observacao)
  VALUES (upper(btrim(p_uf)), btrim(p_chave), p_valor, p_unidade, NULLIF(btrim(p_base_legal), ''), NULLIF(btrim(p_fonte_url), ''),
          p_situacao, COALESCE(auth.uid()::text, 'service_role'), CURRENT_DATE, p_observacao)
  ON CONFLICT (uf, chave) DO UPDATE SET
    valor = EXCLUDED.valor, unidade = EXCLUDED.unidade, base_legal = EXCLUDED.base_legal, fonte_url = EXCLUDED.fonte_url,
    situacao = EXCLUDED.situacao, conferido_por = EXCLUDED.conferido_por, conferido_em = EXCLUDED.conferido_em,
    observacao = EXCLUDED.observacao, atualizado_em = now()
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_parametro_legal_salvar(text, text, numeric, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_parametro_legal_salvar(text, text, numeric, text, text, text, text, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 14) WRAPPERS de compatibilidade — mesmos nomes, mesma assinatura, mesmo formato de resposta de antes
-- --------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_ativo_em_aberto(
  p_company_id uuid,
  p_de date DEFAULT NULL,
  p_ate date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v jsonb;
BEGIN
  -- Guarda de empresa FAIL-CLOSED (mesmo contrato de antes: 'sem_acesso')
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- delega à lista única, filtrada no tipo ativo/obra, e devolve o formato antigo
  v := public.fn_fiscal_remessa_retorno_pendentes(p_company_id, 'ativo', NULL, p_de, p_ate);
  IF NOT COALESCE((v->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', false, 'erro', COALESCE(v->>'erro', 'indisponivel'));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'em_aberto', (SELECT count(*) FROM jsonb_array_elements(v->'remessas') r WHERE (r->>'pendente_retorno')::boolean),
    'retornadas', (SELECT count(*) FROM jsonb_array_elements(v->'remessas') r WHERE NOT (r->>'pendente_retorno')::boolean),
    'remessas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'nfe_id', r->'nfe_id',
               'chave', r->'chave',
               'numero', r->'numero',
               'data_emissao', r->'data_emissao',
               'destinatario', r->'destinatario',
               'valor_total', r->'valor_total',
               'cfop_saida', r->'cfop_saida',
               'retornada', NOT (r->>'pendente_retorno')::boolean,
               'dias_fora', r->'dias_fora',
               'retorno', (SELECT x FROM jsonb_array_elements(r->'retornos') x ORDER BY (x->>'seq')::int DESC LIMIT 1)
             ) ORDER BY (r->>'pendente_retorno')::boolean DESC, (r->>'data_emissao') DESC)
        FROM jsonb_array_elements(v->'remessas') r), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_ativo_em_aberto(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_ativo_em_aberto(uuid, date, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_fiscal_remessa_ativo_retorno_registrar(
  p_company_id    uuid,
  p_remessa_nfe_id uuid,
  p_retorno_cfop  text,
  p_data_retorno  date,
  p_retorno_chave text DEFAULT NULL,
  p_retorno_numero text DEFAULT NULL,
  p_observacao    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_remessa record;
  v jsonb;
BEGIN
  -- Guarda de empresa CANÔNICA (conferidor reconhecido pelo gate check-fn-guards, regra 4)
  PERFORM public.fn__guarda_empresa(p_company_id);
  -- Guarda de empresa FAIL-CLOSED (mantida p/ o contrato 'sem_acesso' que o componente e o gate esperam)
  IF auth.role() <> 'service_role'
     AND NOT EXISTS (SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;

  -- mesmo contrato de antes: só ativo imobilizado e só CFOP 1554/2554
  IF COALESCE(p_retorno_cfop, '') NOT IN ('1554', '2554') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cfop_retorno_invalido',
      'mensagem', 'O retorno de ativo imobilizado usa CFOP 1.554 (dentro do estado) ou 2.554 (fora do estado).');
  END IF;
  SELECT e.id, e.natureza_operacao, e.itens INTO v_remessa
    FROM public.erp_nfe_emitidas e WHERE e.id = p_remessa_nfe_id AND e.company_id = p_company_id LIMIT 1;
  IF v_remessa.id IS NOT NULL AND public.fn__remessa_tipo_da_nota(v_remessa.natureza_operacao, v_remessa.itens) IS DISTINCT FROM 'ativo' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nao_e_remessa_ativo',
      'mensagem', 'Esta nota não é uma remessa de ativo imobilizado (CFOP 5.554/6.554).');
  END IF;

  -- delega à função única (retorno total; o motivo do registro à mão vem da observação, como antes era opcional)
  v := public.fn_fiscal_remessa_retorno_registrar(
         p_company_id, p_remessa_nfe_id, p_data_retorno, NULL,
         COALESCE(NULLIF(btrim(p_observacao), ''), 'Retorno do bem registrado no controle de ativo imobilizado'),
         p_retorno_cfop, p_retorno_chave, p_retorno_numero, p_observacao, NULL);
  IF COALESCE((v->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object('ok', true, 'retorno_id', v->'retorno_id');
  END IF;
  RETURN v;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_fiscal_remessa_ativo_retorno_registrar(uuid, uuid, text, date, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_remessa_ativo_retorno_registrar(uuid, uuid, text, date, text, text, text) TO authenticated, service_role;

-- --------------------------------------------------------------------------------------------------------------------
-- 15) Ajuda de campo (RD-95) — "?" de cada coluna, filtro e ação nova da lista "Notas pendentes"
-- --------------------------------------------------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('fiscal.remessa_retorno.painel','/dashboard/fiscal/nfe','Notas pendentes','Notas pendentes (remessas com retorno esperado)','Nada a preencher: é a lista das remessas que saíram e precisam voltar — ativo/obra, conserto, comodato e demonstração — e, no conserto, da cobrança da oficina que falta lançar.','Mostra num lugar só o que está fora da empresa e o que falta pagar à oficina, para nada se perder.','3 ferramentas na oficina há 40 dias; 1 conserto voltou e falta a nota de serviço.','Procurar o conserto em outra tela: tudo que tem retorno esperado fica aqui, com o filtro de tipo.','fiscal',100,'publicado'),
 ('fiscal.remessa_retorno.filtro_tipo','/dashboard/fiscal/nfe','Notas pendentes','Filtro de tipo','Escolha o tipo de remessa: todos, ativo/obra, conserto, comodato ou demonstração.','Mostra só as remessas daquele tipo; o número em cada botão é quanto ainda está pendente.','Conserto (4).','Achar que sumiu uma remessa: confira se o filtro não está em outro tipo.','fiscal',110,'publicado'),
 ('fiscal.remessa_retorno.filtro_situacao','/dashboard/fiscal/nfe','Notas pendentes','Filtro de situação','Escolha: pendentes (retorno ou cobrança), só pendente de retorno, só pendente de faturamento, ou encerradas.','Separa o que precisa voltar do que já voltou e falta a cobrança da oficina.','Pendente de faturamento (2).','Esperar o conserto em "encerradas" antes de ligar a cobrança: enquanto falta a nota da oficina ele fica em "pendente de faturamento".','fiscal',120,'publicado'),
 ('fiscal.remessa_retorno.tipo','/dashboard/fiscal/nfe','Notas pendentes','Tipo','Nada a preencher: vem do CFOP da nota de remessa (5.554/6.554 ativo, 5.915/6.915 conserto, 5.908/6.908 comodato, 5.912/6.912 demonstração).','Diz qual retorno é esperado e qual CFOP de entrada usar.','Conserto · CFOP 5.915.','Emitir o conserto como "outras saídas": aí ele não entra no controle. Use o tipo "Remessa p/ conserto" na emissão.','fiscal',130,'publicado'),
 ('fiscal.remessa_retorno.oficina','/dashboard/fiscal/nfe','Notas pendentes','Destinatário / oficina','Nada a preencher: é quem recebeu a remessa (no conserto, a oficina).','É com ele que se cobra o retorno e de quem vem a nota da cobrança.','Afiação Rápida Ltda.','Ligar nota de outro fornecedor: o sistema recusa nota de CNPJ diferente da oficina.','fiscal',140,'publicado'),
 ('fiscal.remessa_retorno.dias_fora','/dashboard/fiscal/nfe','Notas pendentes','Dias fora','Nada a preencher: dias entre a remessa e hoje, enquanto algo não voltou.','Prioriza o que está fora há mais tempo. No conserto, mais de 60 dias fica âmbar.','72 dias (âmbar).','Confundir com o prazo do ICMS: o prazo legal aparece à parte, com a base legal.','fiscal',150,'publicado'),
 ('fiscal.remessa_retorno.previsao','/dashboard/fiscal/nfe','Notas pendentes','Previsão de retorno','A data que a oficina (ou quem recebeu) prometeu devolver.','Lembra de cobrar no dia certo; não muda prazo fiscal.','20/12/2026.','Pôr data antes da remessa: o sistema recusa.','fiscal',160,'publicado'),
 ('fiscal.remessa_retorno.itens','/dashboard/fiscal/nfe','Notas pendentes','Itens (ferramentas)','Por item: o nome da ferramenta, o nº de série ou patrimônio (opcional) e o defeito relatado.','Identifica cada ferramenta na volta e mostra quanto de cada uma ainda falta voltar.','Parafusadeira 18V · série PX-2231 · não liga.','Deixar o defeito em branco: depois ninguém sabe o que foi pedido à oficina.','fiscal',170,'publicado'),
 ('fiscal.remessa_retorno.serie','/dashboard/fiscal/nfe','Notas pendentes','Nº de série / patrimônio','Opcional: o número gravado na ferramenta ou a plaqueta de patrimônio.','Confere que voltou a MESMA ferramenta que saiu.','PX-2231 ou PAT-00418.','Pôr o código do produto: aqui é o número único daquela peça.','fiscal',180,'publicado'),
 ('fiscal.remessa_retorno.defeito','/dashboard/fiscal/nfe','Notas pendentes','Defeito relatado','O problema que motivou o conserto, nas palavras de quem usa.','Fica no histórico e ajuda a conferir a cobrança da oficina.','Motor esquenta e desliga em 5 minutos.','Escrever só "defeito": diga o que acontece.','fiscal',190,'publicado'),
 ('fiscal.remessa_retorno.alerta','/dashboard/fiscal/nfe','Notas pendentes','Alerta','Nada a preencher. Âmbar: conserto com mais de 60 dias sem voltar. Vermelho: perto (15 dias ou menos) do prazo de suspensão do ICMS da sua UF, quando esse prazo está confirmado com a base legal.','Avisa antes de a remessa virar problema fiscal ou de controle.','Vermelho · faltam 9 dias para o prazo do RICMS.','Achar que sem vermelho está tudo bem: se o prazo aparece "a confirmar", o sistema ainda não tem o dispositivo legal da sua UF.','fiscal',200,'publicado'),
 ('fiscal.remessa_retorno.prazo_icms','/dashboard/fiscal/nfe','Notas pendentes','Prazo de suspensão do ICMS','Nada a preencher: vem do parâmetro legal da UF da empresa, com o artigo do RICMS e o link oficial. Sem o dispositivo confirmado aparece "a confirmar".','Mostra até quando a remessa para conserto pode ficar fora com o ICMS suspenso.','RICMS da UF · art. citado · vence em 06/06/2027.','Usar um número "de cabeça": o prazo só vale com a base legal citada (RD-107).','fiscal',210,'publicado'),
 ('fiscal.remessa_retorno.registrar_retorno','/dashboard/fiscal/nfe','Notas pendentes','Registrar retorno','Marque o que voltou (pode ser parte), a data e o motivo do registro à mão. Se a nota de retorno da oficina citar a chave da remessa, nem precisa: o sistema casa sozinho.','Tira da pendência o que voltou; o que não voltou continua pendente.','Voltou 1 de 2 ferramentas em 05/12 · motivo: oficina devolveu sem nota.','Registrar à mão quando a nota de retorno já está em NF-e Recebidas: use a sugestão para ligar a nota.','fiscal',220,'publicado'),
 ('fiscal.remessa_retorno.quantidade_retorno','/dashboard/fiscal/nfe','Notas pendentes','Quantidade que voltou','Quanto daquele item voltou agora (até o que está pendente).','Permite o retorno parcial: o resto continua pendente.','1 de 2.','Pôr mais do que está pendente: o sistema recusa e diz em qual item.','fiscal',230,'publicado'),
 ('fiscal.remessa_retorno.motivo','/dashboard/fiscal/nfe','Notas pendentes','Motivo','Por que o retorno está sendo registrado à mão (ou por que está desfazendo).','Fica na trilha de quem fez, quando e por quê.','A oficina devolveu sem nota; nota de retorno sem a chave.','Escrever menos de 5 letras: o sistema pede um motivo de verdade.','fiscal',240,'publicado'),
 ('fiscal.remessa_retorno.sugestao','/dashboard/fiscal/nfe','Notas pendentes','Nota de retorno sugerida','Confirme se a NF-e sugerida é mesmo o retorno desta remessa.','Quando a nota da oficina não cita a chave, o sistema sugere pelo fornecedor, pelos itens e pelo valor — e pede sua confirmação.','NF 4.512 · 2 itens iguais · valor confere.','Confirmar sem olhar os itens: se não for a nota certa, registre à mão com motivo.','fiscal',250,'publicado'),
 ('fiscal.remessa_retorno.faturamento','/dashboard/fiscal/nfe','Notas pendentes','Faturamento do conserto','Ligue a nota da cobrança da oficina (NF-e já em NF-e Recebidas, ou a NFS-e de serviço) ou marque "sem cobrança" com o motivo.','Fecha o conserto e gera o título a pagar pelo caminho normal de contas a pagar.','NFS-e 1.207 · R$ 380,00 · vence 20/12.','Ligar a nota de RETORNO (5.916) como cobrança: ela só devolve as ferramentas; o sistema recusa.','fiscal',260,'publicado'),
 ('fiscal.remessa_retorno.ligar_nfe','/dashboard/fiscal/nfe','Notas pendentes','Ligar NF-e da oficina','Escolha a NF-e da oficina que já está em NF-e Recebidas.','Liga a cobrança ao conserto e gera o título a pagar da NF-e (sem duplicar se já existe).','NF-e 8.830 · R$ 420,00.','Escolher nota de outro fornecedor: o sistema recusa.','fiscal',270,'publicado'),
 ('fiscal.remessa_retorno.lancar_nfse','/dashboard/fiscal/nfe','Notas pendentes','Lançar NFS-e da oficina','Número, data de emissão, valor e vencimento da NFS-e de serviço da oficina.','Registra a NFS-e e gera o título a pagar ligado a este conserto.','NFS-e 1.207 · 05/12 · R$ 380,00 · vence 20/12.','Lançar a mesma NFS-e duas vezes: o sistema reaproveita a que já existe.','fiscal',280,'publicado'),
 ('fiscal.remessa_retorno.sem_cobranca','/dashboard/fiscal/nfe','Notas pendentes','Em garantia / sem cobrança','O motivo de não haver cobrança.','Fecha o conserto sem título a pagar, com o porquê registrado.','Conserto em garantia até 03/2027 (NF de compra 1.044).','Marcar sem cobrança e depois chegar a nota: use "Desfazer" e ligue a nota.','fiscal',290,'publicado'),
 ('fiscal.remessa_retorno.desfazer','/dashboard/fiscal/nfe','Notas pendentes','Desfazer','Diga o motivo. Desfaz um retorno registrado à mão (ou por sugestão) ou o fechamento do faturamento.','Corrige engano sem apagar a trilha: fica no histórico quem desfez, quando e por quê.','Liguei a NFS-e errada.','Esperar que o título a pagar suma: ele continua; cancele em Contas a pagar se a cobrança não existe.','fiscal',300,'publicado'),
 ('fiscal.remessa_retorno.salvar_itens','/dashboard/fiscal/nfe','Notas pendentes','Salvar itens e previsão','Confira ferramenta, série e defeito de cada item e a previsão de retorno, e salve.','Completa a remessa com o que a nota fiscal não guarda.','Previsão 20/12 · 2 ferramentas com defeito anotado.','Esquecer de salvar antes de fechar o painel.','fiscal',310,'publicado')
ON CONFLICT (chave) DO NOTHING;
