-- ============================================================================
-- feat(financeiro · mútuo V2): reclassificar histórico já conciliado entre empresas do grupo
-- Decisão do CEO (erp_contexto_projeto 23a2dd57): entre CNPJs diferentes não existe transferência,
-- só mútuo, com ciência gravada (quem/quando/versão/hash) e pendência "contrato a anexar".
--
-- PROBLEMA que esta migration resolve: no histórico real, o lado que EMPRESTOU tem a SAÍDA lançada
-- como "a pagar" (pago e conciliado com o extrato) e o lado que RECEBEU tem a ENTRADA lançada como
-- "a receber" (pago e conciliado). fn_mutuo_converter (V1) exige o contrário (a receber na mutuante /
-- a pagar na mutuária) e "registrar novo" duplicaria o caixa.
--
-- O QUE ESTA MIGRATION FAZ (aditivo; NÃO grava nem corrige dado de cliente — a reclassificação real
-- é feita pela TELA, pelo BPO, com o card de ciência):
--   A) erp_mutuo: colunas origem ('registrado'|'convertido'|'reclassificado') e desfeito_em/_por/_motivo
--   B) erp_mutuo_liberacao — as liberações do mútuo reclassificado (cada uma = 1 par saída × entrada)
--   C) erp_mutuo_reclassificacao_log — antes/depois da categoria de cada título (append-only, base do desfazer)
--   D) fn__mutuo_reclass_dre (interno) — recalcula a DRE gerencial dos meses afetados nas duas empresas
--   E) fn_mutuo_reclassificar_sugerir(p_group_id) — sugere os pares (empresa contraparte + valor + data ±2 dias)
--   F) fn_mutuo_reclassificar(p_input) — reclassifica 1..N pares (guarda-chuva ou por par)
--   G) fn_mutuo_reclassificacao_desfazer(p_mutuo_id, p_motivo) — desfaz com trilha (não apaga)
--   H) fn_mutuo_saldo — passa a devolver origem/desfeito/liberações e zera o "em aberto" do desfeito
--   I) Ajuda "?" (RD-95) dos campos novos da tela
--
-- NÃO cria movimento de caixa e NÃO mexe na conciliação (conciliado, movimento_banco_id e baixas ficam
-- intocados): só troca a CATEGORIA dos títulos existentes para as categorias do mútuo e liga-os ao mútuo
-- (mutuo_id), o que os tira de receita/despesa na DRE (filtro mutuo_id IS NULL do ETL, PR #8201) e os
-- leva ao bloco próprio 'MUT' (fora de receita bruta/EBITDA/resultado operacional).
-- Zero id/nome/CNPJ de cliente nesta migration — provas em empresas DEMO dentro de BEGIN/ROLLBACK.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- A) erp_mutuo: origem + marca de desfeito (aditivo)
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'registrado';
ALTER TABLE public.erp_mutuo DROP CONSTRAINT IF EXISTS erp_mutuo_origem_check;
ALTER TABLE public.erp_mutuo ADD CONSTRAINT erp_mutuo_origem_check
  CHECK (origem = ANY (ARRAY['registrado','convertido','reclassificado']));
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS desfeito_em timestamptz;
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS desfeito_por uuid;
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS desfeito_motivo text;
COMMENT ON COLUMN public.erp_mutuo.origem IS 'registrado = criado pela tela (fn_mutuo_registrar); convertido = fn_mutuo_converter; reclassificado = histórico já conciliado trazido por fn_mutuo_reclassificar (sem movimento de caixa novo).';
COMMENT ON COLUMN public.erp_mutuo.desfeito_em IS 'Reclassificação desfeita (fn_mutuo_reclassificacao_desfazer): o mútuo fica status=cancelado com esta marca; nada é apagado.';

-- ----------------------------------------------------------------------------
-- B) LIBERAÇÕES do mútuo reclassificado: cada par = saída (a pagar, pago) na empresa que emprestou
--    + entrada (a receber, pago) na empresa que recebeu. Um título só pode estar em UMA liberação ativa.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_mutuo_liberacao (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mutuo_id             uuid NOT NULL REFERENCES public.erp_mutuo(id) ON DELETE CASCADE,
  numero               integer NOT NULL CHECK (numero >= 1),
  data                 date NOT NULL,
  valor                numeric(18,2) NOT NULL CHECK (valor > 0),
  empresa_mutuante_id  uuid NOT NULL REFERENCES public.companies(id),
  empresa_mutuaria_id  uuid NOT NULL REFERENCES public.companies(id),
  pagar_id             uuid NOT NULL REFERENCES public.erp_pagar(id),    -- SAÍDA na empresa que emprestou
  receber_id           uuid NOT NULL REFERENCES public.erp_receber(id),  -- ENTRADA na empresa que recebeu
  ativa                boolean NOT NULL DEFAULT true,                    -- false depois de desfeita
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mutuo_id, numero)
);
COMMENT ON TABLE public.erp_mutuo_liberacao IS 'Liberações (PIX/TED já conciliados) de um mútuo reclassificado do histórico: saída da empresa que emprestou × entrada da empresa que recebeu. Não cria caixa; só liga os títulos existentes ao mútuo.';
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_liberacao_mutuo ON public.erp_mutuo_liberacao(mutuo_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_erp_mutuo_liberacao_pagar_ativa   ON public.erp_mutuo_liberacao(pagar_id)   WHERE ativa;
CREATE UNIQUE INDEX IF NOT EXISTS ux_erp_mutuo_liberacao_receber_ativa ON public.erp_mutuo_liberacao(receber_id) WHERE ativa;

-- ----------------------------------------------------------------------------
-- C) LOG de reclassificação: categoria antes/depois de cada título (append-only; base do desfazer)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_mutuo_reclassificacao_log (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mutuo_id         uuid NOT NULL REFERENCES public.erp_mutuo(id) ON DELETE CASCADE,
  acao             text NOT NULL CHECK (acao = ANY (ARRAY['reclassificar','desfazer'])),
  tabela           text NOT NULL CHECK (tabela = ANY (ARRAY['erp_pagar','erp_receber'])),
  titulo_id        uuid NOT NULL,
  company_id       uuid NOT NULL,
  papel            text NOT NULL,            -- 'liberacao_saida' | 'liberacao_entrada' | 'pendencia_devolucao'
  categoria_antes  text,
  categoria_depois text,
  mutuo_id_antes   uuid,
  mutuo_id_depois  uuid,
  usuario_id       uuid,
  created_at       timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.erp_mutuo_reclassificacao_log IS 'Trilha da reclassificação de histórico em mútuo: categoria e ligação de cada título antes e depois. Append-only (só as RPCs gravam). O desfazer devolve a categoria_antes daqui.';
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_reclass_log_mutuo  ON public.erp_mutuo_reclassificacao_log(mutuo_id);
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_reclass_log_titulo ON public.erp_mutuo_reclassificacao_log(titulo_id);

ALTER TABLE public.erp_mutuo_liberacao           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_reclassificacao_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS erp_mutuo_liberacao_ro ON public.erp_mutuo_liberacao;
CREATE POLICY erp_mutuo_liberacao_ro ON public.erp_mutuo_liberacao
  FOR SELECT
  USING (empresa_mutuante_id IN (SELECT get_user_company_ids()) OR empresa_mutuaria_id IN (SELECT get_user_company_ids()) OR is_admin());

DROP POLICY IF EXISTS erp_mutuo_reclass_log_ro ON public.erp_mutuo_reclassificacao_log;
CREATE POLICY erp_mutuo_reclass_log_ro ON public.erp_mutuo_reclassificacao_log
  FOR SELECT
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

REVOKE ALL ON TABLE public.erp_mutuo_liberacao, public.erp_mutuo_reclassificacao_log FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.erp_mutuo_liberacao, public.erp_mutuo_reclassificacao_log FROM authenticated;
-- só leitura para authenticated — gravação só pelas RPCs (ciência obrigatória)
GRANT SELECT ON TABLE public.erp_mutuo_liberacao, public.erp_mutuo_reclassificacao_log TO authenticated;
GRANT ALL ON TABLE public.erp_mutuo_liberacao, public.erp_mutuo_reclassificacao_log TO service_role;

-- ----------------------------------------------------------------------------
-- D) Interno: recalcula a DRE gerencial dos meses afetados por um conjunto de mútuos reclassificados.
--    Meses = competência e baixas dos títulos das liberações (os dois lados) + data do contrato
--    (competência das pendências de devolução), nas duas empresas. Usa fn_psgc_recalcular_dre_mes
--    (que reconstrói o mês inteiro e, no fim, chama fn_psgc_mutuo_recalcular para o bloco 'MUT'):
--    só recalcular o bloco 'MUT' deixaria o valor TAMBÉM na despesa/receita do mês.
--    SECURITY INVOKER e sem GRANT a authenticated: só é chamada pelas RPCs abaixo (que já conferem o
--    acesso às duas empresas) e roda com o papel delas.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn__mutuo_reclass_dre(p_mutuo_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $fd$
DECLARE v_m RECORD; v_meses jsonb := '[]'::jsonb; v_falhas jsonb := '[]'::jsonb;
BEGIN
  FOR v_m IN
    SELECT DISTINCT s.company_id, EXTRACT(YEAR FROM s.d)::int AS ano, EXTRACT(MONTH FROM s.d)::int AS mes
    FROM (
      SELECT p.company_id, COALESCE(p.data_competencia, p.data_emissao) AS d
        FROM erp_mutuo_liberacao l JOIN erp_pagar p ON p.id = l.pagar_id WHERE l.mutuo_id = ANY(p_mutuo_ids)
      UNION SELECT p.company_id, p.data_pagamento
        FROM erp_mutuo_liberacao l JOIN erp_pagar p ON p.id = l.pagar_id WHERE l.mutuo_id = ANY(p_mutuo_ids)
      UNION SELECT b.company_id, b.data
        FROM erp_mutuo_liberacao l JOIN erp_pagar_baixa b ON b.pagar_id = l.pagar_id WHERE l.mutuo_id = ANY(p_mutuo_ids)
      UNION SELECT r.company_id, COALESCE(r.data_competencia, r.data_emissao)
        FROM erp_mutuo_liberacao l JOIN erp_receber r ON r.id = l.receber_id WHERE l.mutuo_id = ANY(p_mutuo_ids)
      UNION SELECT r.company_id, r.data_pagamento
        FROM erp_mutuo_liberacao l JOIN erp_receber r ON r.id = l.receber_id WHERE l.mutuo_id = ANY(p_mutuo_ids)
      UNION SELECT b.company_id, b.data
        FROM erp_mutuo_liberacao l JOIN erp_receber_baixa b ON b.receber_id = l.receber_id WHERE l.mutuo_id = ANY(p_mutuo_ids)
      UNION SELECT m.empresa_mutuante_id, m.data_contrato FROM erp_mutuo m WHERE m.id = ANY(p_mutuo_ids)
      UNION SELECT m.empresa_mutuaria_id, m.data_contrato FROM erp_mutuo m WHERE m.id = ANY(p_mutuo_ids)
    ) s
    WHERE s.d IS NOT NULL AND s.company_id IS NOT NULL
    ORDER BY 1, 2, 3
  LOOP
    BEGIN
      PERFORM fn_psgc_recalcular_dre_mes(v_m.company_id, v_m.ano, v_m.mes);
      v_meses := v_meses || jsonb_build_object('company_id', v_m.company_id, 'ano', v_m.ano, 'mes', v_m.mes);
    EXCEPTION WHEN OTHERS THEN
      -- não desfaz a reclassificação por causa da DRE; devolve a falha para a tela avisar
      v_falhas := v_falhas || jsonb_build_object('company_id', v_m.company_id, 'ano', v_m.ano, 'mes', v_m.mes, 'erro', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('meses', v_meses, 'falhas', v_falhas);
END; $fd$;
REVOKE ALL ON FUNCTION public.fn__mutuo_reclass_dre(uuid[]) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_reclass_dre(uuid[]) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_reclass_dre(uuid[]) TO service_role;

-- ----------------------------------------------------------------------------
-- E) SUGERIR pares: títulos PAGOS entre CNPJs do grupo ainda não reclassificados.
--    Um título "cita" outra empresa do grupo quando o CNPJ dela, o nome (razão social/fantasia sem
--    LTDA/ME/EPP…) ou a 1ª palavra própria do nome aparece no fornecedor/cliente, na descrição, na
--    observação ou na descrição do extrato conciliado. Par sugerido = saída paga (a pagar) numa empresa
--    × entrada paga (a receber) noutra, mesmo valor, datas até 2 dias de diferença, e pelo menos um dos
--    dois lados citando a outra empresa. Cada título entra em um par só (o de data mais próxima).
--    Títulos que citam outra empresa e ficaram sem par voltam em "sem_par" com o motivo.
--    Só enxerga empresas a que o usuário tem acesso (ou admin). Janela: últimos 24 meses.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_reclassificar_sugerir(p_group_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fs$
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean := is_admin();
  v_empresas jsonb; v_cand jsonb; v_cit jsonb;
  v_pares jsonb := '[]'::jsonb; v_sem jsonb := '[]'::jsonb;
  v_usados uuid[] := '{}'::uuid[];
  v_e jsonb; v_id uuid;
  v_stop text[] := ARRAY['DEMO','MODELO','EMPRESA','GRUPO','COMERCIO','COMERCIAL','INDUSTRIA','INDUSTRIAL','AGENCIA',
    'SERVICOS','CONSTRUTORA','CONSTRUCOES','LOJA','OFICINA','PRODUTORA','TRANSPORTES','TRANSPORTADORA','HOLDING',
    'CONSULTORIA','DISTRIBUIDORA','AGRO','AGROPECUARIA','AGROINDUSTRIAL','FAZENDA','IMOBILIARIA','ASSOCIACAO',
    'COOPERATIVA','BANCO','POSTO','AUTO','MERCADO','SUPERMERCADO','FARMACIA','CLINICA','ESCRITORIO','CENTRO',
    'INSTITUTO','PARTICIPACOES','INVESTIMENTOS','EMPREENDIMENTOS','ADMINISTRADORA','TECNOLOGIA','SOLUCOES',
    'NOVA','NOVO','BRASIL','PRODUTOS','ALIMENTOS','MATERIAIS','EQUIPAMENTOS','ENGENHARIA','GESTAO','CAPITAL'];
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario'); END IF;
  IF p_group_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','grupo_obrigatorio',
      'mensagem','Escolha o grupo de empresas para buscar o histórico entre elas.');
  END IF;
  IF NOT v_admin AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.group_id = p_group_id AND c.id IN (SELECT get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso',
      'mensagem','Você não tem acesso a nenhuma empresa deste grupo. Peça a quem administra o grupo para liberar seu acesso.');
  END IF;

  WITH emp AS (
    SELECT c.id,
           COALESCE(c.nome_fantasia, c.razao_social, 'empresa') AS nome,
           (v_admin OR c.id IN (SELECT get_user_company_ids())) AS acesso,
           regexp_replace(COALESCE(c.cnpj,''), '\D', '', 'g') AS k_cnpj,
           btrim(regexp_replace(regexp_replace(regexp_replace(upper(unaccent(COALESCE(c.razao_social,''))), '[^A-Z0-9]+', ' ', 'g'),
                 '\m(LTDA|ME|EPP|EIRELI|SA|S A|SS|S S|SLU)\M', ' ', 'g'), '\s+', ' ', 'g')) AS k_razao,
           btrim(regexp_replace(regexp_replace(regexp_replace(upper(unaccent(COALESCE(c.nome_fantasia,''))), '[^A-Z0-9]+', ' ', 'g'),
                 '\m(LTDA|ME|EPP|EIRELI|SA|S A|SS|S S|SLU)\M', ' ', 'g'), '\s+', ' ', 'g')) AS k_fantasia
    FROM companies c WHERE c.group_id = p_group_id
  ), emp_k AS (
    SELECT e.*, split_part(e.k_razao, ' ', 1) AS w_razao, split_part(e.k_fantasia, ' ', 1) AS w_fantasia FROM emp e
  ), tit AS (
    SELECT 'erp_pagar'::text AS tabela, p.id, p.company_id, p.valor, p.descricao, p.categoria,
           COALESCE(p.fornecedor_nome,'') AS contraparte_nome, COALESCE(p.conciliado,false) AS conciliado,
           COALESCE(bx.d, p.data_pagamento, p.data_vencimento) AS data,
           COALESCE(p.fornecedor_nome,'')||' '||COALESCE(p.descricao,'')||' '||COALESCE(p.observacoes,'')||' '||COALESCE(ex.d,'') AS texto
    FROM erp_pagar p
    JOIN emp_k e ON e.id = p.company_id AND e.acesso
    LEFT JOIN LATERAL (SELECT max(b.data) AS d FROM erp_pagar_baixa b WHERE b.pagar_id = p.id AND b.deleted_at IS NULL) bx ON true
    LEFT JOIN LATERAL (SELECT string_agg(cm.descricao, ' ') AS d FROM conciliacao_movimento cm
                        WHERE cm.lancamento_tabela = 'erp_pagar' AND cm.lancamento_id = p.id) ex ON true
    WHERE p.deleted_at IS NULL AND p.mutuo_id IS NULL AND lower(COALESCE(p.status,'')) = 'pago'
      AND COALESCE(p.data_pagamento, p.data_vencimento) >= CURRENT_DATE - 730
    UNION ALL
    SELECT 'erp_receber', r.id, r.company_id, r.valor, r.descricao, r.categoria,
           COALESCE(r.cliente_nome,''), COALESCE(r.conciliado,false),
           COALESCE(bx.d, r.data_pagamento, r.data_vencimento),
           COALESCE(r.cliente_nome,'')||' '||COALESCE(r.descricao,'')||' '||COALESCE(r.observacoes,'')||' '||COALESCE(ex.d,'')
    FROM erp_receber r
    JOIN emp_k e ON e.id = r.company_id AND e.acesso
    LEFT JOIN LATERAL (SELECT max(b.data) AS d FROM erp_receber_baixa b WHERE b.receber_id = r.id AND b.deleted_at IS NULL) bx ON true
    LEFT JOIN LATERAL (SELECT string_agg(cm.descricao, ' ') AS d FROM conciliacao_movimento cm
                        WHERE cm.lancamento_tabela = 'erp_receber' AND cm.lancamento_id = r.id) ex ON true
    WHERE r.deleted_at IS NULL AND r.mutuo_id IS NULL AND lower(COALESCE(r.status,'')) = 'pago'
      AND COALESCE(r.data_pagamento, r.data_vencimento) >= CURRENT_DATE - 730
  ), tn AS (
    SELECT t.*,
           ' '||btrim(regexp_replace(upper(unaccent(t.texto)), '[^A-Z0-9]+', ' ', 'g'))||' ' AS n,
           regexp_replace(t.texto, '\D', '', 'g') AS dg,
           (SELECT e.nome FROM emp e WHERE e.id = t.company_id) AS empresa_nome,
           (SELECT pc.descricao FROM erp_plano_contas pc WHERE pc.company_id = t.company_id AND pc.codigo = t.categoria LIMIT 1) AS categoria_nome
    FROM tit t
  ), cita AS (
    SELECT DISTINCT tn.id, o.id AS outra
    FROM tn JOIN emp_k o ON o.id <> tn.company_id
    WHERE (length(o.k_cnpj) = 14 AND tn.dg LIKE '%'||o.k_cnpj||'%')
       OR (length(o.k_razao)    >= 6 AND tn.n LIKE '% '||o.k_razao||' %')
       OR (length(o.k_fantasia) >= 6 AND tn.n LIKE '% '||o.k_fantasia||' %')
       OR (length(o.w_razao)    >= 4 AND NOT (o.w_razao    = ANY (v_stop)) AND tn.n LIKE '% '||o.w_razao||' %')
       OR (length(o.w_fantasia) >= 4 AND NOT (o.w_fantasia = ANY (v_stop)) AND tn.n LIKE '% '||o.w_fantasia||' %')
  ), cand AS (
    SELECT p.id AS pagar_id, r.id AS receber_id, abs(r.data - p.data) AS dif, p.data AS data_saida,
           jsonb_build_object(
             'valor', p.valor, 'diferenca_dias', abs(r.data - p.data),
             'mutuante_id', p.company_id, 'mutuaria_id', r.company_id,
             'pagar', jsonb_build_object('id',p.id,'company_id',p.company_id,'empresa_nome',p.empresa_nome,'descricao',p.descricao,
                        'contraparte_nome',p.contraparte_nome,'valor',p.valor,'data',p.data,'categoria',p.categoria,
                        'categoria_nome',p.categoria_nome,'conciliado',p.conciliado),
             'receber', jsonb_build_object('id',r.id,'company_id',r.company_id,'empresa_nome',r.empresa_nome,'descricao',r.descricao,
                        'contraparte_nome',r.contraparte_nome,'valor',r.valor,'data',r.data,'categoria',r.categoria,
                        'categoria_nome',r.categoria_nome,'conciliado',r.conciliado),
             'cita_os_dois', (EXISTS (SELECT 1 FROM cita c WHERE c.id = p.id AND c.outra = r.company_id)
                          AND EXISTS (SELECT 1 FROM cita c WHERE c.id = r.id AND c.outra = p.company_id))
           ) AS obj
    FROM tn p
    JOIN tn r ON r.tabela = 'erp_receber' AND r.company_id <> p.company_id AND r.valor = p.valor AND abs(r.data - p.data) <= 2
    WHERE p.tabela = 'erp_pagar'
      AND (EXISTS (SELECT 1 FROM cita c WHERE c.id = p.id AND c.outra = r.company_id)
        OR EXISTS (SELECT 1 FROM cita c WHERE c.id = r.id AND c.outra = p.company_id))
  ), cit AS (
    SELECT DISTINCT ON (tn.id) tn.*, c.outra, o.nome AS outra_nome, o.acesso AS outra_acesso
    FROM tn JOIN cita c ON c.id = tn.id JOIN emp_k o ON o.id = c.outra
    ORDER BY tn.id, o.acesso DESC, c.outra
  )
  SELECT
    (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'nome',e.nome,'acesso',e.acesso) ORDER BY e.nome),'[]'::jsonb) FROM emp e),
    (SELECT COALESCE(jsonb_agg(cand.obj ORDER BY cand.dif, cand.data_saida, (cand.obj->>'cita_os_dois')::boolean DESC, cand.pagar_id),'[]'::jsonb) FROM cand),
    (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'tabela',cit.tabela,'id',cit.id,'company_id',cit.company_id,'empresa_nome',cit.empresa_nome,
        'papel', CASE WHEN cit.tabela='erp_pagar' THEN 'saida' ELSE 'entrada' END,
        'contraparte_id',cit.outra,'contraparte_nome',cit.outra_nome,'contraparte_acesso',cit.outra_acesso,
        'descricao',cit.descricao,'valor',cit.valor,'data',cit.data,'categoria',cit.categoria,'categoria_nome',cit.categoria_nome)
        ORDER BY cit.data),'[]'::jsonb) FROM cit)
  INTO v_empresas, v_cand, v_cit;

  -- 1 título = 1 par: o candidato de data mais próxima vence (empate: o mais antigo; depois o que cita dos dois lados)
  FOR v_e IN SELECT x FROM jsonb_array_elements(v_cand) AS x LOOP
    IF (v_e->'pagar'->>'id')::uuid = ANY (v_usados) OR (v_e->'receber'->>'id')::uuid = ANY (v_usados) THEN CONTINUE; END IF;
    v_usados := v_usados || (v_e->'pagar'->>'id')::uuid || (v_e->'receber'->>'id')::uuid;
    v_pares := v_pares || jsonb_build_array(v_e || jsonb_build_object('motivo',
      'Mesmo valor, datas com '||(v_e->>'diferenca_dias')||' dia(s) de diferença e '||
      CASE WHEN (v_e->>'cita_os_dois')::boolean THEN 'os dois lançamentos citam a outra empresa.' ELSE 'um dos lançamentos cita a outra empresa.' END));
  END LOOP;

  FOR v_e IN SELECT x FROM jsonb_array_elements(v_cit) AS x LOOP
    v_id := (v_e->>'id')::uuid;
    IF v_id = ANY (v_usados) THEN CONTINUE; END IF;
    v_sem := v_sem || jsonb_build_array(v_e || jsonb_build_object('motivo',
      CASE WHEN NOT (v_e->>'contraparte_acesso')::boolean
           THEN 'Cita '||(v_e->>'contraparte_nome')||', mas você não tem acesso a essa empresa — não dá para conferir a contrapartida. Peça o acesso ou que quem tem acesso às duas faça a reclassificação.'
           WHEN v_e->>'papel' = 'saida'
           THEN 'Não achamos em '||(v_e->>'contraparte_nome')||' uma ENTRADA paga de mesmo valor com até 2 dias de diferença. Confira se a entrada foi lançada (e paga) na outra empresa, ou se é um pagamento de verdade (não empréstimo).'
           ELSE 'Não achamos em '||(v_e->>'contraparte_nome')||' uma SAÍDA paga de mesmo valor com até 2 dias de diferença. Confira se a saída foi lançada (e paga) na outra empresa, ou se é uma receita de verdade (não empréstimo).'
      END));
  END LOOP;

  RETURN jsonb_build_object('ok',true,'group_id',p_group_id,'empresas',v_empresas,
    'pares',v_pares,'sem_par',v_sem,
    'totais', jsonb_build_object(
      'pares', jsonb_array_length(v_pares),
      'valor_pares', COALESCE((SELECT SUM((x->>'valor')::numeric) FROM jsonb_array_elements(v_pares) x),0),
      'sem_par', jsonb_array_length(v_sem)));
END; $fs$;
REVOKE ALL ON FUNCTION public.fn_mutuo_reclassificar_sugerir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_reclassificar_sugerir(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- F) RECLASSIFICAR: 1..N pares {pagar_id da empresa que emprestou, receber_id da empresa que recebeu}.
--    p_input = { pares:[{pagar_id, receber_id}], modo:'guarda_chuva'|'por_par', data_contrato?, vencimento?,
--                sem_juros | juros_percent_mes, finalidade?, ciencia:{texto_legal_versao, texto_legal_hash, opcao?, ip?, user_agent?} }
--    Efeito (por mútuo criado): erp_mutuo origem='reclassificado' + liberações = os pares; troca a categoria
--    dos títulos existentes para as do mútuo (saída → conta "Empréstimo a empresas do grupo" da empresa
--    que emprestou; entrada → "Empréstimo de empresas do grupo" da que recebeu) e liga-os ao mútuo,
--    gravando antes/depois no log; cria a pendência de devolução (a receber na que emprestou, a pagar na
--    que recebeu) no mesmo formato de fn_mutuo_registrar; grava a ciência; "contrato a anexar" e "IOF a
--    confirmar" ficam abertos; recalcula a DRE gerencial dos meses afetados nas duas empresas.
--    NÃO cria movimento de caixa e NÃO mexe na conciliação.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_reclassificar(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fr$
DECLARE
  v_uid uuid := auth.uid();
  v_email text;
  v_admin boolean := is_admin();
  v_modo text := COALESCE(NULLIF(p_input->>'modo',''), 'guarda_chuva');
  v_pares jsonb := COALESCE(p_input->'pares', '[]'::jsonb);
  v_sem_juros boolean := COALESCE((p_input->>'sem_juros')::boolean, false);
  v_juros numeric := NULLIF(p_input->>'juros_percent_mes','')::numeric;
  v_data_in date := NULLIF(p_input->>'data_contrato','')::date;
  v_venc_in date := NULLIF(p_input->>'vencimento','')::date;
  v_versao int := NULLIF(p_input->'ciencia'->>'texto_legal_versao','')::int;
  v_hash text := p_input->'ciencia'->>'texto_legal_hash';
  v_msg_acesso text := 'Para trazer este histórico como empréstimo, você precisa ter acesso às duas empresas (quem emprestou e quem recebeu), porque o sistema muda os lançamentos das duas e cria o ''a receber'' numa e o ''a pagar'' na outra. Nada foi alterado. Peça a quem administra a outra empresa para fazer, ou para liberar seu acesso.';
  v_par jsonb; v_pid uuid; v_rid uuid;
  v_p RECORD; v_r RECORD;
  v_validos jsonb := '[]'::jsonb; v_sem jsonb := '[]'::jsonb;
  v_vistos uuid[] := '{}'::uuid[];
  v_mutuante uuid; v_mutuaria uuid; v_grp uuid;
  v_nome_mut text; v_nome_mur text; v_cat_rec text; v_cat_pag text;
  v_lotes jsonb; v_lote jsonb; v_lib jsonb;
  v_k int := 0; v_nlotes int; v_i int;
  v_total numeric; v_dc date; v_venc date; v_nlib int;
  v_mutuo_id uuid; v_par_id uuid; v_rec_id uuid; v_pag_id uuid;
  v_mutuos uuid[] := '{}'::uuid[]; v_saida jsonb := '[]'::jsonb;
  v_dre jsonb;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  IF v_modo NOT IN ('guarda_chuva','por_par') THEN
    RETURN jsonb_build_object('ok',false,'erro','modo_invalido',
      'mensagem','Escolha como registrar: um empréstimo só com todas as liberações, ou um empréstimo para cada par.');
  END IF;
  IF jsonb_typeof(v_pares) <> 'array' OR jsonb_array_length(v_pares) = 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','pares_obrigatorios','mensagem','Marque pelo menos um par (saída × entrada) para trazer.');
  END IF;
  IF jsonb_array_length(v_pares) > 200 THEN
    RETURN jsonb_build_object('ok',false,'erro','muitos_pares','mensagem','No máximo 200 pares por vez. Faça em partes.');
  END IF;
  -- Juros: escolha EXPLÍCITA (Código Civil, art. 591 — no mútuo com fim econômico presumem-se juros).
  IF NOT v_sem_juros AND (v_juros IS NULL OR v_juros <= 0) THEN
    RETURN jsonb_build_object('ok',false,'erro','juros_obrigatorio',
      'mensagem','Diga se o empréstimo tem juros: marque "sem juros" ou informe o % ao mês. Sem juros precisa ser uma escolha explícita (Código Civil, art. 591).');
  END IF;
  IF v_sem_juros THEN v_juros := 0; END IF;
  -- Ciência legal OBRIGATÓRIA: versão vigente e hash conferem (mesma regra de fn_mutuo_registrar).
  IF v_versao IS NULL OR v_hash IS NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','ciencia_obrigatoria','mensagem','É preciso marcar a ciência do aviso legal.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM erp_mutuo_texto_legal WHERE versao = v_versao AND hash = v_hash AND vigente) THEN
    RETURN jsonb_build_object('ok',false,'erro','ciencia_invalida','mensagem','O aviso legal mudou. Recarregue a página e tente de novo.');
  END IF;

  -- 1ª passada: valida cada par (nada é gravado aqui). Par com problema vai para "sem_par" com o motivo.
  FOR v_par IN SELECT x FROM jsonb_array_elements(v_pares) AS x LOOP
    v_pid := CASE WHEN (v_par->>'pagar_id')   ~* '^[0-9a-f-]{36}$' THEN (v_par->>'pagar_id')::uuid END;
    v_rid := CASE WHEN (v_par->>'receber_id') ~* '^[0-9a-f-]{36}$' THEN (v_par->>'receber_id')::uuid END;

    SELECT p.id, p.company_id, p.valor, p.status, p.deleted_at, p.mutuo_id, p.categoria,
           COALESCE((SELECT max(b.data) FROM erp_pagar_baixa b WHERE b.pagar_id = p.id AND b.deleted_at IS NULL), p.data_pagamento, p.data_vencimento) AS data,
           c.group_id
      INTO v_p FROM erp_pagar p JOIN companies c ON c.id = p.company_id WHERE p.id = v_pid FOR UPDATE OF p;
    SELECT r.id, r.company_id, r.valor, r.status, r.deleted_at, r.mutuo_id, r.categoria,
           COALESCE((SELECT max(b.data) FROM erp_receber_baixa b WHERE b.receber_id = r.id AND b.deleted_at IS NULL), r.data_pagamento, r.data_vencimento) AS data,
           c.group_id
      INTO v_r FROM erp_receber r JOIN companies c ON c.id = r.company_id WHERE r.id = v_rid FOR UPDATE OF r;

    IF v_p.id IS NULL OR v_r.id IS NULL THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','nao_encontrado',
        'motivo','Não achamos '||CASE WHEN v_p.id IS NULL THEN 'a saída (a pagar)' ELSE 'a entrada (a receber)' END||' deste par. Atualize a lista e tente de novo.'));
      CONTINUE;
    END IF;
    -- acesso às DUAS empresas (ou admin): sem isso, nada é gravado — erro geral, não "sem par".
    IF NOT (v_admin OR ((v_p.company_id IN (SELECT get_user_company_ids())) AND (v_r.company_id IN (SELECT get_user_company_ids())))) THEN
      RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados','mensagem',v_msg_acesso);
    END IF;

    IF v_pid = ANY (v_vistos) OR v_rid = ANY (v_vistos) THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','repetido',
        'motivo','Este lançamento já está em outro par desta mesma lista — cada lançamento entra em um par só.'));
      CONTINUE;
    END IF;
    IF v_p.company_id = v_r.company_id THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','mesma_empresa',
        'motivo','Saída e entrada são da mesma empresa: isso é transferência entre contas do mesmo CNPJ, não empréstimo entre empresas.'));
      CONTINUE;
    END IF;
    IF v_p.group_id IS NULL OR v_r.group_id IS NULL OR v_p.group_id <> v_r.group_id THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','grupos_diferentes',
        'motivo','As duas empresas precisam ser do mesmo grupo para registrar empréstimo entre elas.'));
      CONTINUE;
    END IF;
    IF v_p.deleted_at IS NOT NULL OR v_r.deleted_at IS NOT NULL THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','excluido',
        'motivo','Um dos lançamentos foi excluído. Só dá para trazer lançamentos ativos.'));
      CONTINUE;
    END IF;
    IF lower(COALESCE(v_p.status,'')) <> 'pago' OR lower(COALESCE(v_r.status,'')) <> 'pago' THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','nao_pago',
        'motivo','Só dá para trazer lançamentos já pagos dos dois lados (o dinheiro já saiu e já entrou). Para empréstimo ainda não pago, use "Novo empréstimo".'));
      CONTINUE;
    END IF;
    IF v_p.valor IS DISTINCT FROM v_r.valor THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','valores_diferentes',
        'motivo','Saída de R$ '||translate(to_char(v_p.valor,'FM999,999,990.00'),',.','.,')||' e entrada de R$ '||translate(to_char(v_r.valor,'FM999,999,990.00'),',.','.,')||' não batem. O par precisa ter o mesmo valor.'));
      CONTINUE;
    END IF;
    IF v_p.mutuo_id IS NOT NULL OR v_r.mutuo_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM erp_mutuo_liberacao l WHERE l.ativa AND (l.pagar_id = v_pid OR l.receber_id = v_rid)) THEN
      v_sem := v_sem || jsonb_build_array(jsonb_build_object('pagar_id',v_pid,'receber_id',v_rid,'motivo_codigo','ja_reclassificado',
        'motivo','Um dos lançamentos já está ligado a um empréstimo entre empresas. Para refazer, desfaça o empréstimo antes.'));
      CONTINUE;
    END IF;
    -- todos os pares de uma vez precisam ter o MESMO sentido (quem emprestou → quem recebeu)
    IF v_mutuante IS NULL THEN
      v_mutuante := v_p.company_id; v_mutuaria := v_r.company_id; v_grp := v_p.group_id;
    ELSIF v_mutuante <> v_p.company_id OR v_mutuaria <> v_r.company_id THEN
      RETURN jsonb_build_object('ok',false,'erro','sentidos_diferentes',
        'mensagem','Os pares marcados têm sentidos diferentes (uma empresa emprestou para a outra e depois o contrário). Traga um sentido por vez: marque só os pares em que a mesma empresa emprestou para a mesma empresa. Nada foi alterado.');
    END IF;

    v_vistos := v_vistos || v_pid || v_rid;
    v_validos := v_validos || jsonb_build_array(jsonb_build_object(
      'pagar_id',v_pid,'receber_id',v_rid,'valor',v_p.valor,'data',v_p.data,
      'cat_pagar',v_p.categoria,'cat_receber',v_r.categoria));
  END LOOP;

  IF jsonb_array_length(v_validos) = 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','nenhum_par_valido',
      'mensagem','Nenhum par pôde ser trazido. Veja o motivo de cada um em "sem par". Nada foi alterado.',
      'sem_par',v_sem);
  END IF;

  SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_nome_mut FROM companies WHERE id = v_mutuante;
  SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_nome_mur FROM companies WHERE id = v_mutuaria;
  -- conta "Empréstimo a empresas do grupo" (a receber) na que emprestou; "Empréstimo de empresas do grupo" (a pagar) na que recebeu
  v_cat_rec := fn_mutuo_categoria(v_mutuante, 'receber');
  v_cat_pag := fn_mutuo_categoria(v_mutuaria, 'pagar');
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  -- guarda-chuva = 1 mútuo com N liberações; por par = 1 mútuo por par
  IF v_modo = 'guarda_chuva' THEN
    v_lotes := jsonb_build_array((SELECT jsonb_agg(x ORDER BY (x->>'data')::date) FROM jsonb_array_elements(v_validos) x));
  ELSE
    SELECT jsonb_agg(jsonb_build_array(x) ORDER BY (x->>'data')::date) INTO v_lotes FROM jsonb_array_elements(v_validos) x;
  END IF;
  v_nlotes := jsonb_array_length(v_lotes);

  FOR v_lote IN SELECT x FROM jsonb_array_elements(v_lotes) AS x LOOP
    v_k := v_k + 1;
    SELECT SUM((x->>'valor')::numeric), MIN((x->>'data')::date), count(*) INTO v_total, v_dc, v_nlib FROM jsonb_array_elements(v_lote) x;
    v_dc := COALESCE(v_data_in, v_dc);
    -- vencimento padrão da devolução: hoje + 30 (contrato histórico + 30 nasceria vencido); nunca antes do contrato
    v_venc := GREATEST(COALESCE(v_venc_in, CURRENT_DATE + 30), v_dc);

    INSERT INTO erp_mutuo (group_id, empresa_mutuante_id, empresa_mutuaria_id, valor, data_contrato,
        juros_percent_mes, sem_juros, finalidade, status, texto_legal_versao, iof_a_confirmar, criado_por,
        origem, observacoes)
    VALUES (v_grp, v_mutuante, v_mutuaria, v_total, v_dc, v_juros, v_sem_juros,
        NULLIF(p_input->>'finalidade',''), 'ativo', v_versao, true, v_uid, 'reclassificado',
        'Reclassificado de histórico já conciliado: '||v_nlib||' liberação(ões) já pagas e conciliadas; sem movimento de caixa novo.')
    RETURNING id INTO v_mutuo_id;
    v_mutuos := v_mutuos || v_mutuo_id;

    v_i := 0;
    FOR v_lib IN SELECT x FROM jsonb_array_elements(v_lote) AS x LOOP
      v_i := v_i + 1;
      INSERT INTO erp_mutuo_liberacao (mutuo_id, numero, data, valor, empresa_mutuante_id, empresa_mutuaria_id, pagar_id, receber_id)
      VALUES (v_mutuo_id, v_i, (v_lib->>'data')::date, (v_lib->>'valor')::numeric, v_mutuante, v_mutuaria,
              (v_lib->>'pagar_id')::uuid, (v_lib->>'receber_id')::uuid);

      -- SAÍDA (a pagar, paga) da empresa que emprestou: só categoria + ligação. Conciliação/baixas intocadas.
      UPDATE erp_pagar SET categoria = v_cat_rec, mutuo_id = v_mutuo_id, updated_at = now()
       WHERE id = (v_lib->>'pagar_id')::uuid;
      INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel,
          categoria_antes, categoria_depois, mutuo_id_antes, mutuo_id_depois, usuario_id)
      VALUES (v_mutuo_id, 'reclassificar', 'erp_pagar', (v_lib->>'pagar_id')::uuid, v_mutuante, 'liberacao_saida',
          v_lib->>'cat_pagar', v_cat_rec, NULL, v_mutuo_id, v_uid);

      -- ENTRADA (a receber, paga) da empresa que recebeu
      UPDATE erp_receber SET categoria = v_cat_pag, mutuo_id = v_mutuo_id, updated_at = now()
       WHERE id = (v_lib->>'receber_id')::uuid;
      INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel,
          categoria_antes, categoria_depois, mutuo_id_antes, mutuo_id_depois, usuario_id)
      VALUES (v_mutuo_id, 'reclassificar', 'erp_receber', (v_lib->>'receber_id')::uuid, v_mutuaria, 'liberacao_entrada',
          v_lib->>'cat_receber', v_cat_pag, NULL, v_mutuo_id, v_uid);
    END LOOP;

    -- PENDÊNCIA DE DEVOLUÇÃO pelo saldo (mesmo formato de fn_mutuo_registrar: parcela principal + 2 títulos em aberto)
    INSERT INTO erp_mutuo_parcela (mutuo_id, numero, vencimento, valor, tipo)
    VALUES (v_mutuo_id, 1, v_venc, v_total, 'principal') RETURNING id INTO v_par_id;

    INSERT INTO erp_receber (company_id, descricao, categoria, valor, data_emissao, data_competencia,
        data_vencimento, status, mutuo_id, mutuo_parcela_id)
    VALUES (v_mutuante,
        'Empréstimo ao grupo (mútuo) — '||v_nome_mur||' • histórico de '||to_char(v_dc,'DD/MM/YYYY')||' ('||v_k||'/'||v_nlotes||') • 1/1',
        v_cat_rec, v_total, v_dc, v_dc, v_venc, 'aberto', v_mutuo_id, v_par_id)
    RETURNING id INTO v_rec_id;

    INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia,
        data_vencimento, status, mutuo_id, mutuo_parcela_id)
    VALUES (v_mutuaria,
        'Empréstimo do grupo (mútuo) — '||v_nome_mut||' • histórico de '||to_char(v_dc,'DD/MM/YYYY')||' ('||v_k||'/'||v_nlotes||') • 1/1',
        v_cat_pag, v_total, v_dc, v_dc, v_venc, 'aberto', v_mutuo_id, v_par_id)
    RETURNING id INTO v_pag_id;

    UPDATE erp_mutuo_parcela SET receber_id = v_rec_id, pagar_id = v_pag_id WHERE id = v_par_id;
    UPDATE erp_mutuo SET receber_id = v_rec_id, pagar_id = v_pag_id WHERE id = v_mutuo_id;

    INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel, categoria_antes, categoria_depois, mutuo_id_depois, usuario_id)
    VALUES (v_mutuo_id, 'reclassificar', 'erp_receber', v_rec_id, v_mutuante, 'pendencia_devolucao', NULL, v_cat_rec, v_mutuo_id, v_uid),
           (v_mutuo_id, 'reclassificar', 'erp_pagar',   v_pag_id, v_mutuaria, 'pendencia_devolucao', NULL, v_cat_pag, v_mutuo_id, v_uid);

    -- ciência (append-only) — uma por mútuo criado
    INSERT INTO erp_mutuo_ciencia (mutuo_id, empresa_mutuante_id, empresa_mutuaria_id, valor,
        usuario_id, usuario_email, ip, user_agent, texto_legal_versao, texto_legal_hash, opcao)
    VALUES (v_mutuo_id, v_mutuante, v_mutuaria, v_total, v_uid,
        COALESCE(p_input->'ciencia'->>'usuario_email', v_email),
        p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent',
        v_versao, v_hash, COALESCE(p_input->'ciencia'->>'opcao','ciente_e_prosseguir'));

    -- auditoria global nas DUAS empresas (cada uma enxerga a trilha da sua)
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo, ip, user_agent)
    SELECT e.cid, v_uid, v_email, 'erp_mutuo', v_mutuo_id::text, 'reclassificar_historico',
        jsonb_build_object('titulos', (SELECT jsonb_agg(jsonb_build_object('tabela',lg.tabela,'id',lg.titulo_id,'categoria',lg.categoria_antes))
                                         FROM erp_mutuo_reclassificacao_log lg WHERE lg.mutuo_id = v_mutuo_id AND lg.papel <> 'pendencia_devolucao')),
        jsonb_build_object('modo',v_modo,'mutuante',v_mutuante,'mutuaria',v_mutuaria,'valor',v_total,'liberacoes',v_nlib,
          'data_contrato',v_dc,'vencimento',v_venc,'sem_juros',v_sem_juros,'juros_percent_mes',v_juros,
          'texto_legal_versao',v_versao,'categoria_saida',v_cat_rec,'categoria_entrada',v_cat_pag,
          'pendencia_receber_id',v_rec_id,'pendencia_pagar_id',v_pag_id),
        p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent'
    FROM (VALUES (v_mutuante), (v_mutuaria)) AS e(cid);

    v_saida := v_saida || jsonb_build_array(jsonb_build_object('mutuo_id',v_mutuo_id,'valor',v_total,'liberacoes',v_nlib,
      'data_contrato',v_dc,'vencimento',v_venc,'receber_id',v_rec_id,'pagar_id',v_pag_id));
  END LOOP;

  v_dre := fn__mutuo_reclass_dre(v_mutuos);

  RETURN jsonb_build_object('ok',true,'modo',v_modo,'mutuos',v_saida,
    'reclassificados', jsonb_array_length(v_validos),
    'valor_total', (SELECT SUM((x->>'valor')::numeric) FROM jsonb_array_elements(v_validos) x),
    'sem_par', v_sem,
    'pendencias', jsonb_build_array('contrato_a_anexar','iof_a_confirmar'),
    'dre_meses', v_dre->'meses', 'dre_falhas', v_dre->'falhas');
END; $fr$;
REVOKE ALL ON FUNCTION public.fn_mutuo_reclassificar(jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_reclassificar(jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- G) DESFAZER a reclassificação, com trilha: devolve a categoria original de cada título (do log),
--    desliga-os do mútuo, exclui (deleted_at) as pendências de devolução ainda não pagas, marca o mútuo
--    como desfeito (status 'cancelado' + desfeito_em/por/motivo) e recalcula a DRE. Não apaga nada.
--    Recusa se já houver devolução registrada ou IOF confirmado (diz o porquê e o que fazer).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_reclassificacao_desfazer(p_mutuo_id uuid, p_motivo text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fx$
DECLARE
  v_uid uuid := auth.uid(); v_email text;
  v_m RECORD; v_l RECORD; v_ant text; v_cat_atual text;
  v_n int := 0; v_pend int := 0; v_dre jsonb;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id = p_mutuo_id FOR UPDATE;
  IF v_m.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_nao_encontrado','mensagem','Empréstimo não encontrado. Atualize a lista.'); END IF;
  IF NOT ( is_admin() OR ((v_m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_m.empresa_mutuaria_id IN (SELECT get_user_company_ids()))) ) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para desfazer, você precisa ter acesso às duas empresas, porque o sistema devolve os lançamentos das duas ao que eram antes. Nada foi alterado. Peça a quem tem acesso às duas, ou para liberar seu acesso.');
  END IF;
  IF v_m.origem <> 'reclassificado' THEN
    RETURN jsonb_build_object('ok',false,'erro','nao_e_reclassificacao',
      'mensagem','Este empréstimo não veio do histórico (foi registrado na tela), então não há o que desfazer aqui. Para corrigir, registre a devolução ou fale com o BPO.');
  END IF;
  IF v_m.desfeito_em IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'ja_desfeito',true); END IF;
  IF EXISTS (SELECT 1 FROM erp_mutuo_parcela pa WHERE pa.mutuo_id = p_mutuo_id AND pa.quitada)
     OR EXISTS (SELECT 1 FROM erp_receber_baixa b JOIN erp_receber r ON r.id = b.receber_id
                 WHERE r.mutuo_id = p_mutuo_id AND r.mutuo_parcela_id IS NOT NULL AND b.deleted_at IS NULL)
     OR EXISTS (SELECT 1 FROM erp_pagar_baixa b JOIN erp_pagar p ON p.id = b.pagar_id
                 WHERE p.mutuo_id = p_mutuo_id AND p.mutuo_parcela_id IS NOT NULL AND b.deleted_at IS NULL) THEN
    RETURN jsonb_build_object('ok',false,'erro','devolucao_registrada',
      'mensagem','Já existe devolução registrada neste empréstimo. Estorne a devolução no contas a receber/a pagar antes de desfazer. Nada foi alterado.');
  END IF;
  IF NOT v_m.iof_a_confirmar THEN
    RETURN jsonb_build_object('ok',false,'erro','iof_confirmado',
      'mensagem','O IOF deste empréstimo já foi confirmado e virou um título a pagar. Exclua esse título no contas a pagar (com o contador) antes de desfazer. Nada foi alterado.');
  END IF;

  FOR v_l IN SELECT * FROM erp_mutuo_liberacao WHERE mutuo_id = p_mutuo_id AND ativa ORDER BY numero LOOP
    -- saída da empresa que emprestou
    SELECT lg.categoria_antes INTO v_ant FROM erp_mutuo_reclassificacao_log lg
     WHERE lg.mutuo_id = p_mutuo_id AND lg.acao = 'reclassificar' AND lg.tabela = 'erp_pagar' AND lg.titulo_id = v_l.pagar_id
     ORDER BY lg.created_at DESC LIMIT 1;
    SELECT categoria INTO v_cat_atual FROM erp_pagar WHERE id = v_l.pagar_id;
    UPDATE erp_pagar SET categoria = v_ant, mutuo_id = NULL, updated_at = now() WHERE id = v_l.pagar_id AND mutuo_id = p_mutuo_id;
    INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel, categoria_antes, categoria_depois, mutuo_id_antes, mutuo_id_depois, usuario_id)
    VALUES (p_mutuo_id, 'desfazer', 'erp_pagar', v_l.pagar_id, v_l.empresa_mutuante_id, 'liberacao_saida', v_cat_atual, v_ant, p_mutuo_id, NULL, v_uid);

    -- entrada da empresa que recebeu
    SELECT lg.categoria_antes INTO v_ant FROM erp_mutuo_reclassificacao_log lg
     WHERE lg.mutuo_id = p_mutuo_id AND lg.acao = 'reclassificar' AND lg.tabela = 'erp_receber' AND lg.titulo_id = v_l.receber_id
     ORDER BY lg.created_at DESC LIMIT 1;
    SELECT categoria INTO v_cat_atual FROM erp_receber WHERE id = v_l.receber_id;
    UPDATE erp_receber SET categoria = v_ant, mutuo_id = NULL, updated_at = now() WHERE id = v_l.receber_id AND mutuo_id = p_mutuo_id;
    INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel, categoria_antes, categoria_depois, mutuo_id_antes, mutuo_id_depois, usuario_id)
    VALUES (p_mutuo_id, 'desfazer', 'erp_receber', v_l.receber_id, v_l.empresa_mutuaria_id, 'liberacao_entrada', v_cat_atual, v_ant, p_mutuo_id, NULL, v_uid);

    UPDATE erp_mutuo_liberacao SET ativa = false WHERE id = v_l.id;
    v_n := v_n + 1;
  END LOOP;

  -- pendências de devolução (não pagas — conferido acima): exclusão lógica, a linha fica para a trilha
  INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel, categoria_antes, categoria_depois, mutuo_id_antes, mutuo_id_depois, usuario_id)
  SELECT p_mutuo_id, 'desfazer', 'erp_receber', r.id, r.company_id, 'pendencia_devolucao', r.categoria, r.categoria, p_mutuo_id, p_mutuo_id, v_uid
    FROM erp_receber r WHERE r.mutuo_id = p_mutuo_id AND r.mutuo_parcela_id IS NOT NULL AND r.deleted_at IS NULL
  UNION ALL
  SELECT p_mutuo_id, 'desfazer', 'erp_pagar', p.id, p.company_id, 'pendencia_devolucao', p.categoria, p.categoria, p_mutuo_id, p_mutuo_id, v_uid
    FROM erp_pagar p WHERE p.mutuo_id = p_mutuo_id AND p.mutuo_parcela_id IS NOT NULL AND p.deleted_at IS NULL;
  GET DIAGNOSTICS v_pend = ROW_COUNT;
  UPDATE erp_receber SET deleted_at = now(), deleted_by = v_uid, updated_at = now()
   WHERE mutuo_id = p_mutuo_id AND mutuo_parcela_id IS NOT NULL AND deleted_at IS NULL;
  UPDATE erp_pagar SET deleted_at = now(), deleted_by = v_uid, updated_at = now()
   WHERE mutuo_id = p_mutuo_id AND mutuo_parcela_id IS NOT NULL AND deleted_at IS NULL;

  UPDATE erp_mutuo SET status = 'cancelado', desfeito_em = now(), desfeito_por = v_uid,
         desfeito_motivo = NULLIF(btrim(COALESCE(p_motivo,'')),''), updated_at = now()
   WHERE id = p_mutuo_id;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  SELECT e.cid, v_uid, v_email, 'erp_mutuo', p_mutuo_id::text, 'desfazer_reclassificacao',
      jsonb_build_object('status', v_m.status, 'valor', v_m.valor),
      jsonb_build_object('status','cancelado','desfeito',true,'liberacoes_devolvidas',v_n,'pendencias_excluidas',v_pend,'motivo',p_motivo)
  FROM (VALUES (v_m.empresa_mutuante_id), (v_m.empresa_mutuaria_id)) AS e(cid);

  v_dre := fn__mutuo_reclass_dre(ARRAY[p_mutuo_id]);

  RETURN jsonb_build_object('ok',true,'liberacoes_devolvidas',v_n,'pendencias_excluidas',v_pend,
    'dre_meses', v_dre->'meses', 'dre_falhas', v_dre->'falhas');
END; $fx$;
REVOKE ALL ON FUNCTION public.fn_mutuo_reclassificacao_desfazer(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_reclassificacao_desfazer(uuid, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- H) fn_mutuo_saldo (leitura) — corpo vivo (pg_get_functiondef 11/12) + origem, desfeito_em,
--    nº de liberações; o "em aberto" de mútuo cancelado/desfeito é 0 (as pendências foram excluídas).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_saldo(p_group_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f5$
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
           CASE WHEN v.status = 'cancelado' THEN 0
                ELSE COALESCE((SELECT SUM(pa.valor) FROM erp_mutuo_parcela pa WHERE pa.mutuo_id=v.id AND NOT pa.quitada),0) END AS saldo_aberto,
           v.origem, v.desfeito_em,
           (SELECT count(*) FROM erp_mutuo_liberacao l WHERE l.mutuo_id = v.id) AS liberacoes,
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
REVOKE ALL ON FUNCTION public.fn_mutuo_saldo(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_saldo(uuid) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- I) Ajuda "?" (RD-95) dos campos/ações novos da tela
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/financeiro/mutuo', 'financeiro', 'publicado'
FROM (VALUES
 ('mutuo.historico','Histórico entre as empresas','Trazer histórico entre as empresas',
  'Toque para o sistema procurar os PIX/TED já pagos e conciliados entre as empresas do grupo que foram lançados como despesa numa e receita na outra.',
  'Transforma esse histórico em empréstimo entre empresas sem mexer no caixa nem na conciliação: os lançamentos saem de receita/despesa e vão para o bloco de empréstimos.',
  'Saída de R$ 20.000 numa empresa e entrada de R$ 20.000 na outra no mesmo dia.',
  'Usar "Novo empréstimo" para dinheiro que já foi conciliado — isso duplicaria o caixa.',10),
 ('mutuo.historico.grupo','Histórico entre as empresas','Grupo',
  'Escolha o grupo de empresas em que quer procurar o histórico.',
  'O sistema só compara empresas do mesmo grupo.',
  'Grupo da holding',
  'Procurar num grupo em que você só tem acesso a uma empresa — os pares não aparecem.',11),
 ('mutuo.historico.par','Histórico entre as empresas','Par sugerido (saída × entrada)',
  'Confira cada par: à esquerda a saída de quem emprestou, à direita a entrada de quem recebeu. Desmarque o que não for empréstimo.',
  'Cada par marcado vira uma liberação do empréstimo. O sistema sugere pelo valor igual, data com até 2 dias de diferença e o nome/CNPJ da outra empresa no lançamento ou no extrato.',
  'Saída 06/08 R$ 20.000 × entrada 06/08 R$ 20.000',
  'Marcar um par que é pagamento de serviço entre as empresas — isso é despesa de verdade, não empréstimo.',12),
 ('mutuo.historico.sem_par','Histórico entre as empresas','Sem par',
  'Nada a preencher: são lançamentos que citam a outra empresa, mas sem a contrapartida de mesmo valor e data na outra.',
  'Mostra o que precisa ser conferido antes: falta lançar o outro lado, o valor está diferente, ou não é empréstimo.',
  'Saída de R$ 5.000 sem entrada na outra empresa.',
  'Achar que o sistema vai trazer esse lançamento — sem par ele NÃO é alterado.',13),
 ('mutuo.historico.modo','Histórico entre as empresas','Como registrar',
  'Escolha "um empréstimo com todas as liberações" (contrato guarda-chuva) ou "um empréstimo para cada par".',
  'Define quantos contratos (e pendências de devolução) o sistema cria.',
  'Um contrato só para os 8 PIX de agosto a novembro.',
  'Escolher "um para cada par" quando existe um contrato só — vira vários contratos a anexar.',14),
 ('mutuo.historico.data_contrato','Histórico entre as empresas','Data do contrato',
  'A data do contrato de empréstimo. Em branco, o sistema usa a data do primeiro PIX (ou a de cada PIX, no modo "um para cada par").',
  'É a data de competência da pendência de devolução.',
  '06/08/2026',
  'Usar a data de hoje quando o contrato é de quando o dinheiro saiu.',15),
 ('mutuo.historico.vencimento','Histórico entre as empresas','Vencimento da devolução',
  'Quando a empresa que recebeu deve devolver. Em branco, fica para daqui a 30 dias.',
  'Define o vencimento do "a receber" de quem emprestou e do "a pagar" de quem recebeu.',
  '31/12/2026',
  'Deixar uma data já passada — a pendência nasce vencida.',16),
 ('mutuo.historico.juros','Histórico entre as empresas','Juros',
  'Marque "sem juros" ou informe o % ao mês combinado.',
  'No empréstimo entre empresas presumem-se juros (Código Civil, art. 591); sem juros precisa ser escolha explícita e estar no contrato.',
  'sem juros',
  'Não marcar nada achando que é zero — o sistema pede a escolha.',17),
 ('mutuo.historico.previa_dre','Histórico entre as empresas','Efeito no resultado (DRE)',
  'Nada a preencher: mostra quanto sai de despesa (em quem emprestou) e de receita (em quem recebeu) e vai para o bloco de empréstimos.',
  'Deixa claro, antes de confirmar, que o resultado das duas empresas muda — o caixa não muda.',
  'Sai R$ 141.200 de despesas e R$ 141.200 de receitas; entram no bloco "Empréstimos entre empresas do grupo".',
  'Achar que o saldo bancário vai mudar — não muda.',18),
 ('mutuo.historico.desfazer','Histórico entre as empresas','Desfazer',
  'Toque para voltar os lançamentos ao que eram antes (categoria original) e excluir a pendência de devolução.',
  'Corrige uma reclassificação feita por engano, com trilha: o empréstimo fica marcado como desfeito, nada é apagado.',
  'Par marcado por engano.',
  'Tentar desfazer depois de registrar devolução — estorne a devolução antes.',19)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET
  grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem, rota = EXCLUDED.rota, vertical = EXCLUDED.vertical, status = EXCLUDED.status;
