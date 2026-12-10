-- ============================================================================
-- feat(financeiro · mútuo V2.2): transferência de mútuo com contas + comunicado legal
-- Decisões do CEO 09/12 (erp_contexto_projeto "Mútuo V2.2"): o sistema DEIXA registrar o mútuo, as
-- transferências e as devoluções; com base na lei, GERA e REGISTRA um comunicado que embasa a empresa.
-- NÃO exige contrato e NÃO calcula IOF (quem calcula é o contador). "Contrato entra sem valor; o valor é
-- definido na hora da transferência." Ordem "nunca mais duplicação": a transferência nasce paga/recebida
-- AGUARDANDO conciliação e casa com o PIX do extrato pelo caminho que já existe — não cria lançamento novo.
--
-- O QUE ESTA MIGRATION FAZ (aditivo; não grava dado de cliente — quem registra é o usuário, pela tela):
--   A) erp_mutuo: valor passa a ser opcional (contrato sem valor) + limite, prazo de devolução, signatários,
--      origem 'contrato'; erp_mutuo_liberacao: tipo (liberação/devolução), origem do evento, contas, comprovante
--   B) fn__mutuo_pendencia_ajustar — o saldo a devolver (pendência no formato de fn_mutuo_registrar) sobe na
--      transferência e desce na devolução
--   C) fn_mutuo_contrato_criar / fn_mutuo_contrato_atualizar — "Criar contrato do par" (sem valor)
--   D) fn_mutuo_transferir — transferência (liberação) e devolução com conta de saída e de entrada:
--      título pago na conta pelas RPCs canônicas fn_pagar_baixar_pagamento / fn_receber_baixar_pagamento
--      (as mesmas da tela de pagar/receber); opcionalmente liga ao movimento do extrato já importado
--      (fn_conciliacao_aplicar_match — mesma função da tela de conciliação); fn_mutuo_movimentos_extrato
--   E) Comunicado legal: textos e base legal em TABELA (erp_mutuo_comunicado_modelo/_item, com norma,
--      artigo, link oficial e vigência); registro por evento (erp_mutuo_comunicado, nunca apagado) com
--      versão + hash; gera ao criar o mútuo (qualquer caminho) e a cada transferência/devolução; emitir de
--      novo; marcar enviado ao contador / ao jurídico (opcional, não trava nada)
--   F) Histórico para o contador (só dados): liberações, devoluções, saldo ao fim de cada dia e soma do mês
--   G) fn_mutuo_saldo e fn_mutuo_reclassificacao_desfazer (guarda nova: não desfaz mútuo com transferência)
--   H) Item na trilha do Cumprimento legal (RD-107): IOF sobre mútuo entre PJ
--   I) Ajuda "?" (RD-95)
-- NENHUMA alíquota, nenhum "IOF devido", nenhum DARF em lugar nenhum.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- A) ESTRUTURA (aditiva)
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_mutuo ALTER COLUMN valor DROP NOT NULL;   -- contrato do par sem valor (CHECK valor > 0 continua para quem informa)
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS limite numeric(18,2);
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS prazo_devolucao date;
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS signatario_mutuante text;
ALTER TABLE public.erp_mutuo ADD COLUMN IF NOT EXISTS signatario_mutuaria text;
ALTER TABLE public.erp_mutuo DROP CONSTRAINT IF EXISTS erp_mutuo_limite_check;
ALTER TABLE public.erp_mutuo ADD CONSTRAINT erp_mutuo_limite_check CHECK (limite IS NULL OR limite > 0);
ALTER TABLE public.erp_mutuo DROP CONSTRAINT IF EXISTS erp_mutuo_origem_check;
ALTER TABLE public.erp_mutuo ADD CONSTRAINT erp_mutuo_origem_check
  CHECK (origem = ANY (ARRAY['registrado','convertido','reclassificado','contrato']));
COMMENT ON COLUMN public.erp_mutuo.valor IS 'Valor do contrato (opcional desde a V2.2: o contrato do par nasce sem valor; o valor vem de cada transferência). Saldo a devolver = parcelas em aberto.';
COMMENT ON COLUMN public.erp_mutuo.limite IS 'Limite combinado (opcional). Só aviso: passar do limite não trava a transferência.';

ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'liberacao';
ALTER TABLE public.erp_mutuo_liberacao DROP CONSTRAINT IF EXISTS erp_mutuo_liberacao_tipo_check;
ALTER TABLE public.erp_mutuo_liberacao ADD CONSTRAINT erp_mutuo_liberacao_tipo_check CHECK (tipo = ANY (ARRAY['liberacao','devolucao']));
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS origem_evento text NOT NULL DEFAULT 'reclassificado';
ALTER TABLE public.erp_mutuo_liberacao DROP CONSTRAINT IF EXISTS erp_mutuo_liberacao_origem_evento_check;
ALTER TABLE public.erp_mutuo_liberacao ADD CONSTRAINT erp_mutuo_liberacao_origem_evento_check CHECK (origem_evento = ANY (ARRAY['reclassificado','transferencia']));
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS conta_saida_id uuid REFERENCES public.erp_banco_contas(id);
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS conta_entrada_id uuid REFERENCES public.erp_banco_contas(id);
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS comprovante_path text;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS comprovante_nome text;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS observacao text;
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS criado_por uuid;
COMMENT ON COLUMN public.erp_mutuo_liberacao.tipo IS 'liberacao = dinheiro de quem empresta para quem recebe (pagar_id na que empresta, receber_id na que recebe); devolucao = o inverso (pagar_id na que devolve, receber_id na que emprestou).';
-- Idempotência (revisor #8297, bloqueante 2): a tela gera uma chave por formulário; a mesma chave nunca grava 2×.
ALTER TABLE public.erp_mutuo_liberacao ADD COLUMN IF NOT EXISTS chave_idempotencia uuid;
CREATE UNIQUE INDEX IF NOT EXISTS erp_mutuo_liberacao_chave_idem_uq
  ON public.erp_mutuo_liberacao (chave_idempotencia) WHERE chave_idempotencia IS NOT NULL;
COMMENT ON COLUMN public.erp_mutuo_liberacao.chave_idempotencia IS 'Chave gerada pela tela a cada formulário de transferência/devolução. Repetir a chamada (duplo clique, rede) devolve o registro já feito em vez de gravar de novo.';

-- Origem da baixa 'mutuo' (revisor #8297, bloqueante 1): a transferência/devolução baixa os títulos pela RPC
-- canônica com origem 'mutuo' (rastreabilidade: "como o título foi baixado"). As constraints de produção não
-- aceitavam 'mutuo'. Reescreve cada CHECK como SUPERCONJUNTO EXATO do que existe na hora em que roda (lê a
-- lista atual de pg_get_constraintdef e só acrescenta 'mutuo'): nenhum valor aceito hoje deixa de ser aceito,
-- então nenhuma linha existente viola. Idempotente (se já aceita 'mutuo', não mexe).
DO $ob$
DECLARE t text; c text; v_def text; v_vals text[];
BEGIN
  FOREACH t IN ARRAY ARRAY['erp_pagar','erp_receber'] LOOP
    c := t || '_origem_baixa_check';
    SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint
     WHERE conrelid = ('public.' || t)::regclass AND conname = c;
    IF v_def IS NULL THEN
      RAISE NOTICE '% não existe em %: nada a ampliar', c, t;   -- sem CHECK = já aceita qualquer origem
      CONTINUE;
    END IF;
    IF v_def ~ '\mmutuo\M' THEN CONTINUE; END IF;   -- já aceita
    -- lista atual: formato ARRAY['a'::text, ...] (como está hoje) ou '{a,b}'::text[] (como esta migration grava)
    SELECT array_agg(m[1] ORDER BY o) INTO v_vals
      FROM regexp_matches(v_def, '''([a-z_]+)''::text', 'g') WITH ORDINALITY AS x(m, o);
    IF v_vals IS NULL THEN
      v_vals := string_to_array(substring(v_def FROM '\{([a-z_,]+)\}'), ',');
    END IF;
    IF v_vals IS NULL OR cardinality(v_vals) = 0 THEN
      RAISE EXCEPTION 'Formato inesperado de % (%): ampliar à mão', c, v_def;
    END IF;
    v_vals := v_vals || ARRAY['mutuo'];
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (origem_baixa IS NULL OR origem_baixa = ANY (%L::text[]))',
                   t, c, v_vals);
  END LOOP;
END $ob$;

-- ----------------------------------------------------------------------------
-- E0) COMUNICADO LEGAL — modelo e itens com base legal (parametrizado; o radar muda o texto sem PR)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_mutuo_comunicado_modelo (
  versao      integer PRIMARY KEY,
  titulo      text NOT NULL,
  introducao  text NOT NULL,
  rodape      text NOT NULL,
  vigente     boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.erp_mutuo_comunicado_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modelo_versao integer NOT NULL REFERENCES public.erp_mutuo_comunicado_modelo(versao),
  ordem         integer NOT NULL,
  chave         text NOT NULL,
  titulo        text NOT NULL,
  texto         text NOT NULL,          -- {mutuante} e {mutuaria} viram o nome das empresas
  norma         text NOT NULL,
  artigo        text NOT NULL,
  fonte_url     text NOT NULL,
  vigente_desde date,
  conferido_em  date NOT NULL,
  condicao      text CHECK (condicao IS NULL OR condicao = ANY (ARRAY['mesmo_signatario','simples'])),
  UNIQUE (modelo_versao, chave)
);
COMMENT ON TABLE public.erp_mutuo_comunicado_item IS 'Itens do comunicado legal do mútuo, com norma, artigo, link oficial e data de conferência (RD-107). Nada de alíquota: o comunicado informa e registra; quem calcula o IOF é o contador.';

CREATE TABLE IF NOT EXISTS public.erp_mutuo_comunicado (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mutuo_id              uuid NOT NULL REFERENCES public.erp_mutuo(id),
  liberacao_id          uuid REFERENCES public.erp_mutuo_liberacao(id),
  evento                text NOT NULL CHECK (evento = ANY (ARRAY['criacao','reclassificacao','liberacao','devolucao','reemissao'])),
  empresa_mutuante_id   uuid NOT NULL,
  empresa_mutuaria_id   uuid NOT NULL,
  modelo_versao         integer NOT NULL,
  conteudo              jsonb NOT NULL,   -- itens com base legal + dados do mútuo + histórico (o anexo para o contador)
  texto                 text NOT NULL,    -- o comunicado pronto para PDF
  hash                  text NOT NULL,    -- sha256 do conteúdo (mesmo conteúdo = mesmo hash)
  gerado_por            uuid,
  gerado_em             timestamptz NOT NULL DEFAULT now(),
  enviado_contador_em   timestamptz,
  enviado_contador_por  uuid,
  enviado_juridico_em   timestamptz,
  enviado_juridico_por  uuid
);
COMMENT ON TABLE public.erp_mutuo_comunicado IS 'Comunicado legal do mútuo, um por evento (criação, reclassificação, transferência, devolução, reemissão). Nunca apagado. Marcar enviado ao contador/jurídico é opcional e não trava nada.';
CREATE INDEX IF NOT EXISTS ix_erp_mutuo_comunicado_mutuo ON public.erp_mutuo_comunicado(mutuo_id);

ALTER TABLE public.erp_mutuo_comunicado_modelo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_comunicado_item   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_mutuo_comunicado        ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS erp_mutuo_comunicado_modelo_ro ON public.erp_mutuo_comunicado_modelo;
CREATE POLICY erp_mutuo_comunicado_modelo_ro ON public.erp_mutuo_comunicado_modelo FOR SELECT USING (true);
DROP POLICY IF EXISTS erp_mutuo_comunicado_item_ro ON public.erp_mutuo_comunicado_item;
CREATE POLICY erp_mutuo_comunicado_item_ro ON public.erp_mutuo_comunicado_item FOR SELECT USING (true);
DROP POLICY IF EXISTS erp_mutuo_comunicado_ro ON public.erp_mutuo_comunicado;
CREATE POLICY erp_mutuo_comunicado_ro ON public.erp_mutuo_comunicado
  FOR SELECT
  USING (empresa_mutuante_id IN (SELECT get_user_company_ids()) OR empresa_mutuaria_id IN (SELECT get_user_company_ids()) OR is_admin());
REVOKE ALL ON TABLE public.erp_mutuo_comunicado_modelo, public.erp_mutuo_comunicado_item, public.erp_mutuo_comunicado FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.erp_mutuo_comunicado_modelo, public.erp_mutuo_comunicado_item, public.erp_mutuo_comunicado FROM authenticated;
GRANT SELECT ON TABLE public.erp_mutuo_comunicado_modelo, public.erp_mutuo_comunicado_item, public.erp_mutuo_comunicado TO authenticated;
GRANT ALL ON TABLE public.erp_mutuo_comunicado_modelo, public.erp_mutuo_comunicado_item, public.erp_mutuo_comunicado TO service_role;

-- Modelo 1 (conferido em 09/12/2026). Textos em linguagem do usuário; NENHUMA alíquota.
INSERT INTO public.erp_mutuo_comunicado_modelo (versao, titulo, introducao, rodape, vigente)
VALUES (1,
  'Comunicado de obrigações legais — empréstimo entre empresas do grupo (mútuo)',
  'Este comunicado informa os pontos legais do empréstimo de dinheiro entre {mutuante} (quem empresta) e {mutuaria} (quem recebe) e registra que a empresa foi informada. Ele não substitui a orientação do contador e do jurídico.',
  'O sistema registra o empréstimo, as transferências e as devoluções. Ele não calcula imposto, não gera guia e não exige contrato. Os números do histórico anexo servem de base para o contador.',
  true)
ON CONFLICT (versao) DO NOTHING;

INSERT INTO public.erp_mutuo_comunicado_item (modelo_versao, ordem, chave, titulo, texto, norma, artigo, fonte_url, vigente_desde, conferido_em, condicao)
VALUES
 (1, 1, 'iof_incidencia', 'IOF sobre o empréstimo',
  'Incide IOF sobre o empréstimo de dinheiro (mútuo) entre pessoas jurídicas, como este entre {mutuante} e {mutuaria}.',
  'Decreto nº 6.306/2007 (Regulamento do IOF)', 'art. 2º, I, "c" e art. 3º, § 3º, III',
  'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2007/decreto/d6306.htm', '2008-01-01', '2026-12-09', NULL),
 (1, 2, 'iof_contribuinte', 'Quem paga e quem recolhe',
  'O contribuinte do IOF é a empresa que recebe o empréstimo ({mutuaria}). A responsável por cobrar e recolher é a empresa que empresta ({mutuante}).',
  'Decreto nº 6.306/2007 (Regulamento do IOF)', 'art. 4º e art. 5º, III',
  'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2007/decreto/d6306.htm', '2008-01-01', '2026-12-09', NULL),
 (1, 3, 'iof_calculo', 'Cálculo e recolhimento: com o contador',
  'O cálculo e o recolhimento do IOF devem ser feitos pelo contador da empresa. A forma de cálculo depende de o valor do empréstimo ser definido ou não e muda conforme a legislação vigente. Este sistema não calcula o IOF: o histórico anexo traz datas, valores e o saldo de cada dia, que servem de base para o contador.',
  'Decreto nº 6.306/2007 (Regulamento do IOF)', 'art. 7º, I',
  'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2007/decreto/d6306.htm', '2008-01-01', '2026-12-09', NULL),
 (1, 4, 'contrato', 'Contrato: verificar com o jurídico',
  'Pontos do contrato a verificar com o jurídico: formalização por escrito, prazo, juros (ou a escolha expressa de não cobrar juros) e quem assina por cada empresa. O empréstimo de dinheiro está regulado no Código Civil.',
  'Lei nº 10.406/2002 (Código Civil)', 'arts. 586 a 592',
  'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm', '2003-01-11', '2026-12-09', NULL),
 (1, 5, 'mesmo_signatario', 'A mesma pessoa assina pelas duas empresas',
  'Foi informado que a mesma pessoa assina pelas duas empresas. Verifique com o jurídico as regras do contrato consigo mesmo.',
  'Lei nº 10.406/2002 (Código Civil)', 'art. 117',
  'https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm', '2003-01-11', '2026-12-09', 'mesmo_signatario'),
 (1, 6, 'simples_receita_global', 'Empresa do Simples Nacional',
  'Há empresa do Simples Nacional neste empréstimo. Se as empresas têm os mesmos sócios, verifique com o contador o limite de receita global.',
  'Lei Complementar nº 123/2006', 'art. 3º, § 4º',
  'https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp123.htm', '2006-12-15', '2026-12-09', 'simples')
ON CONFLICT (modelo_versao, chave) DO NOTHING;

-- ----------------------------------------------------------------------------
-- F) HISTÓRICO PARA O CONTADOR (só dados, sem imposto) — por par de empresas (quem empresta → quem recebe)
--    Eventos: transferências/liberações (inclui o histórico reclassificado), devoluções (com conta, ou pela
--    devolução do V1), e o principal dos mútuos registrados no V1 na data do contrato (com ou sem transferências depois).
--    Saldo devedor ao FIM de cada dia e, por mês, a soma desses saldos diários. Interno: as RPCs conferem acesso.
-- ----------------------------------------------------------------------------
-- ci-sem-guarda: fn__mutuo_historico_dados — interna (sem GRANT a authenticated), só leitura; chamada por RPCs que já conferem o acesso às duas empresas.
CREATE OR REPLACE FUNCTION public.fn__mutuo_historico_dados(p_mutuante uuid, p_mutuaria uuid, p_ate date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fh$
DECLARE v_eventos jsonb; v_dias jsonb; v_meses jsonb; v_ini date; v_ate date;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS _mut_ev (data date, delta numeric, tipo text, valor numeric, origem text, mutuo_id uuid, comprovante text) ON COMMIT DROP;
  DELETE FROM _mut_ev WHERE true;
  INSERT INTO _mut_ev
  SELECT l.data, CASE WHEN l.tipo = 'liberacao' THEN l.valor ELSE -l.valor END, l.tipo, l.valor,
         l.origem_evento, l.mutuo_id, l.comprovante_path
    FROM erp_mutuo_liberacao l JOIN erp_mutuo m ON m.id = l.mutuo_id
   WHERE m.empresa_mutuante_id = p_mutuante AND m.empresa_mutuaria_id = p_mutuaria
     AND m.desfeito_em IS NULL AND l.ativa
  UNION ALL   -- principal do mútuo registrado/convertido no V1: conta na data do contrato MESMO QUE depois ele
              -- receba transferências com conta (revisor #8297, bloqueante 3). O mútuo trazido do histórico
              -- (reclassificado) não entra aqui: o valor dele É a soma das liberações, que já estão acima.
  SELECT m.data_contrato, m.valor, 'liberacao', m.valor, 'registro', m.id, NULL
    FROM erp_mutuo m
   WHERE m.empresa_mutuante_id = p_mutuante AND m.empresa_mutuaria_id = p_mutuaria
     AND m.desfeito_em IS NULL AND m.status <> 'cancelado' AND m.valor IS NOT NULL
     AND COALESCE(m.origem, 'registrado') <> 'reclassificado'
     AND NOT EXISTS (SELECT 1 FROM erp_mutuo_liberacao l WHERE l.mutuo_id = m.id AND l.origem_evento = 'reclassificado')
  UNION ALL   -- devolução pelo fluxo do V1 (baixa da pendência com origem mutuo_devolucao)
  SELECT b.data, -b.valor, 'devolucao', b.valor, 'devolucao_v1', m.id, NULL
    FROM erp_receber_baixa b JOIN erp_receber r ON r.id = b.receber_id JOIN erp_mutuo m ON m.id = r.mutuo_id
   WHERE m.empresa_mutuante_id = p_mutuante AND m.empresa_mutuaria_id = p_mutuaria AND m.desfeito_em IS NULL
     AND r.mutuo_parcela_id IS NOT NULL AND b.deleted_at IS NULL AND b.origem = 'mutuo_devolucao';

  SELECT min(data) INTO v_ini FROM _mut_ev;
  IF v_ini IS NULL THEN
    RETURN jsonb_build_object('eventos','[]'::jsonb,'meses','[]'::jsonb,'dias','[]'::jsonb,'saldo_final',0,
      'observacao','Sem transferências registradas entre estas empresas.');
  END IF;
  v_ate := GREATEST(COALESCE(p_ate, CURRENT_DATE), (SELECT max(data) FROM _mut_ev));

  SELECT COALESCE(jsonb_agg(jsonb_build_object('data',data,'tipo',tipo,'valor',valor,'origem',origem,'comprovante',comprovante IS NOT NULL)
           ORDER BY data, tipo DESC),'[]'::jsonb) INTO v_eventos FROM _mut_ev;

  WITH d AS (SELECT g::date AS dia FROM generate_series(v_ini, v_ate, interval '1 day') g),
  mov AS (SELECT data, sum(delta) AS delta, sum(valor) FILTER (WHERE tipo='liberacao') AS lib, sum(valor) FILTER (WHERE tipo='devolucao') AS dev
            FROM _mut_ev GROUP BY data),
  s AS (SELECT d.dia, COALESCE(mov.lib,0) AS lib, COALESCE(mov.dev,0) AS dev,
               round(SUM(COALESCE(mov.delta,0)) OVER (ORDER BY d.dia), 2) AS saldo
          FROM d LEFT JOIN mov ON mov.data = d.dia)
  SELECT COALESCE(jsonb_agg(jsonb_build_object('dia',dia,'saldo',saldo) ORDER BY dia),'[]'::jsonb),
         (SELECT COALESCE(jsonb_agg(x ORDER BY x->>'mes'),'[]'::jsonb) FROM (
            SELECT jsonb_build_object('mes', to_char(date_trunc('month', dia),'YYYY-MM'),
                     'liberado', sum(lib), 'devolvido', sum(dev),
                     'saldo_fim_do_mes', (array_agg(saldo ORDER BY dia DESC))[1],
                     'soma_dos_saldos_diarios', sum(saldo), 'dias', count(*)) AS x
              FROM s GROUP BY date_trunc('month', dia)) mm)
    INTO v_dias, v_meses FROM s;

  RETURN jsonb_build_object('ate', v_ate, 'eventos', v_eventos, 'meses', v_meses, 'dias', v_dias,
    'saldo_final', (SELECT round(COALESCE(sum(delta),0),2) FROM _mut_ev),
    'observacao', 'Números de base para o contador: datas, valores, saldo devedor ao fim de cada dia e a soma dos saldos diários do mês. O sistema não aplica alíquota nem calcula imposto.');
END; $fh$;
REVOKE ALL ON FUNCTION public.fn__mutuo_historico_dados(uuid,uuid,date) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_historico_dados(uuid,uuid,date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_historico_dados(uuid,uuid,date) TO service_role;

-- RPC do histórico (tela / planilha / PDF): exige acesso às duas empresas (os dados são das duas)
CREATE OR REPLACE FUNCTION public.fn_mutuo_historico(p_mutuante uuid, p_mutuaria uuid, p_ate date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fhr$
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  IF NOT (is_admin() OR ((p_mutuante IN (SELECT get_user_company_ids())) AND (p_mutuaria IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','O histórico junta os lançamentos das duas empresas; para vê-lo você precisa ter acesso às duas. Peça a liberação a quem administra a outra empresa.');
  END IF;
  RETURN jsonb_build_object('ok',true) || fn__mutuo_historico_dados(p_mutuante, p_mutuaria, p_ate);
END; $fhr$;
REVOKE ALL ON FUNCTION public.fn_mutuo_historico(uuid,uuid,date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_historico(uuid,uuid,date) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- E1) GERAR o comunicado de um evento (interno). Conteúdo = itens vigentes do modelo (com as condições do
--     caso) + dados do mútuo + histórico do par até o último evento. Hash = sha256 do conteúdo: o mesmo
--     conteúdo gera o mesmo hash (reemitir sem mudança = mesmo hash).
-- ----------------------------------------------------------------------------
-- ci-sem-guarda: fn__mutuo_comunicado_gerar — interna (sem GRANT a authenticated); chamada pelo gatilho de criação do mútuo e por RPCs que já conferem o acesso às duas empresas.
CREATE OR REPLACE FUNCTION public.fn__mutuo_comunicado_gerar(p_mutuo_id uuid, p_evento text, p_liberacao_id uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fg$
DECLARE
  v_m RECORD; v_mod RECORD; v_mut text; v_mur text; v_mesmo boolean; v_simples boolean;
  v_itens jsonb; v_hist jsonb; v_ult date; v_conteudo jsonb; v_texto text; v_id uuid;
BEGIN
  SELECT * INTO v_m FROM erp_mutuo WHERE id = p_mutuo_id;
  IF v_m.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO v_mod FROM erp_mutuo_comunicado_modelo WHERE vigente ORDER BY versao DESC LIMIT 1;
  IF v_mod.versao IS NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_mut FROM companies WHERE id = v_m.empresa_mutuante_id;
  SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_mur FROM companies WHERE id = v_m.empresa_mutuaria_id;
  v_mesmo := NULLIF(btrim(COALESCE(v_m.signatario_mutuante,'')),'') IS NOT NULL
         AND fn__mutuo_txt(v_m.signatario_mutuante) = fn__mutuo_txt(v_m.signatario_mutuaria);
  v_simples := EXISTS (SELECT 1 FROM companies c WHERE c.id IN (v_m.empresa_mutuante_id, v_m.empresa_mutuaria_id)
                         AND COALESCE(c.regime_tributario,'') ILIKE '%simples%');

  SELECT COALESCE(jsonb_agg(jsonb_build_object('chave',i.chave,'titulo',i.titulo,
           'texto', replace(replace(i.texto,'{mutuante}',v_mut),'{mutuaria}',v_mur),
           'norma',i.norma,'artigo',i.artigo,'fonte_url',i.fonte_url,'conferido_em',i.conferido_em) ORDER BY i.ordem),'[]'::jsonb)
    INTO v_itens
    FROM erp_mutuo_comunicado_item i
   WHERE i.modelo_versao = v_mod.versao
     AND (i.condicao IS NULL OR (i.condicao = 'mesmo_signatario' AND v_mesmo) OR (i.condicao = 'simples' AND v_simples));

  -- histórico até o último evento do par (estável: só muda quando muda o dado)
  SELECT max(l.data) INTO v_ult FROM erp_mutuo_liberacao l JOIN erp_mutuo m ON m.id = l.mutuo_id
   WHERE m.empresa_mutuante_id = v_m.empresa_mutuante_id AND m.empresa_mutuaria_id = v_m.empresa_mutuaria_id AND l.ativa;
  v_hist := fn__mutuo_historico_dados(v_m.empresa_mutuante_id, v_m.empresa_mutuaria_id, COALESCE(v_ult, v_m.data_contrato));
  v_hist := v_hist - 'dias';   -- o comunicado leva o resumo mensal e os eventos; o dia a dia sai na planilha

  v_conteudo := jsonb_build_object(
    'modelo_versao', v_mod.versao, 'titulo', v_mod.titulo,
    'introducao', replace(replace(v_mod.introducao,'{mutuante}',v_mut),'{mutuaria}',v_mur),
    'itens', v_itens, 'rodape', v_mod.rodape,
    'mutuo', jsonb_build_object('id', v_m.id, 'quem_empresta', v_mut, 'quem_recebe', v_mur,
       'data_contrato', v_m.data_contrato, 'limite', v_m.limite, 'sem_juros', v_m.sem_juros,
       'juros_percent_mes', CASE WHEN v_m.sem_juros THEN NULL ELSE v_m.juros_percent_mes END,
       'prazo_devolucao', v_m.prazo_devolucao, 'contrato_anexado', v_m.contrato_anexo_path IS NOT NULL,
       'signatario_quem_empresta', v_m.signatario_mutuante, 'signatario_quem_recebe', v_m.signatario_mutuaria),
    'historico', v_hist);

  v_texto := v_conteudo->>'titulo' || E'\n\n' || (v_conteudo->>'introducao') || E'\n\n'
    || (SELECT string_agg((x->>'titulo') || E'\n' || (x->>'texto') || E'\nBase legal: ' || (x->>'norma') || ', ' || (x->>'artigo')
                          || ' — ' || (x->>'fonte_url') || ' (conferido em ' || to_char((x->>'conferido_em')::date,'DD/MM/YYYY') || ')',
                          E'\n\n' ORDER BY o)
          FROM jsonb_array_elements(v_itens) WITH ORDINALITY AS t(x, o))
    || E'\n\n' || (v_conteudo->>'rodape');

  INSERT INTO erp_mutuo_comunicado (mutuo_id, liberacao_id, evento, empresa_mutuante_id, empresa_mutuaria_id,
      modelo_versao, conteudo, texto, hash, gerado_por)
  VALUES (p_mutuo_id, p_liberacao_id, p_evento, v_m.empresa_mutuante_id, v_m.empresa_mutuaria_id,
      v_mod.versao, v_conteudo, v_texto, encode(extensions.digest(convert_to(v_conteudo::text,'UTF8'),'sha256'),'hex'), auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END; $fg$;
REVOKE ALL ON FUNCTION public.fn__mutuo_comunicado_gerar(uuid,text,uuid) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_comunicado_gerar(uuid,text,uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_comunicado_gerar(uuid,text,uuid) TO service_role;

-- Ao CRIAR qualquer mútuo (registrar, converter, reclassificar, contrato do par): gatilho ADIADO para o fim
-- da transação, para o comunicado já sair com as liberações gravadas na mesma operação.
CREATE OR REPLACE FUNCTION public.fn__mutuo_comunicado_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $ftg$
BEGIN
  PERFORM fn__mutuo_comunicado_gerar(NEW.id, CASE WHEN NEW.origem = 'reclassificado' THEN 'reclassificacao' ELSE 'criacao' END, NULL);
  RETURN NULL;
END; $ftg$;
REVOKE ALL ON FUNCTION public.fn__mutuo_comunicado_trg() FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_comunicado_trg() FROM authenticated;
DO $do$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_mutuo_comunicado_criacao' AND tgrelid = 'public.erp_mutuo'::regclass) THEN
    CREATE CONSTRAINT TRIGGER trg_mutuo_comunicado_criacao AFTER INSERT ON public.erp_mutuo
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.fn__mutuo_comunicado_trg();
  END IF;
END $do$;

-- Emitir de novo pela tela (registra um comunicado 'reemissao'; mesmo conteúdo = mesmo hash)
CREATE OR REPLACE FUNCTION public.fn_mutuo_comunicado_emitir(p_mutuo_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fe$
DECLARE v_m RECORD; v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id = p_mutuo_id;
  IF v_m.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_nao_encontrado','mensagem','Empréstimo não encontrado. Atualize a lista.'); END IF;
  IF NOT (is_admin() OR ((v_m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_m.empresa_mutuaria_id IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','O comunicado junta os dados das duas empresas; para emiti-lo você precisa ter acesso às duas.');
  END IF;
  v_id := fn__mutuo_comunicado_gerar(p_mutuo_id, 'reemissao', NULL);
  RETURN jsonb_build_object('ok',true,'comunicado_id',v_id,'hash',(SELECT hash FROM erp_mutuo_comunicado WHERE id = v_id));
END; $fe$;
REVOKE ALL ON FUNCTION public.fn_mutuo_comunicado_emitir(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_comunicado_emitir(uuid) TO authenticated, service_role;

-- Marcar enviado ao contador / ao jurídico (opcional; não trava nada). Quem/quando vêm do servidor.
CREATE OR REPLACE FUNCTION public.fn_mutuo_comunicado_marcar(p_comunicado_id uuid, p_destino text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fmk$
DECLARE v_c RECORD; v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  IF p_destino NOT IN ('contador','juridico') THEN
    RETURN jsonb_build_object('ok',false,'erro','destino_invalido','mensagem','Escolha: enviado ao contador ou enviado ao jurídico.');
  END IF;
  SELECT * INTO v_c FROM erp_mutuo_comunicado WHERE id = p_comunicado_id;
  IF v_c.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','nao_encontrado','mensagem','Comunicado não encontrado. Atualize a lista.'); END IF;
  IF NOT (is_admin() OR v_c.empresa_mutuante_id IN (SELECT get_user_company_ids()) OR v_c.empresa_mutuaria_id IN (SELECT get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso','mensagem','Você não tem acesso a nenhuma das duas empresas deste comunicado.');
  END IF;
  IF p_destino = 'contador' THEN
    UPDATE erp_mutuo_comunicado SET enviado_contador_em = COALESCE(enviado_contador_em, now()), enviado_contador_por = COALESCE(enviado_contador_por, v_uid) WHERE id = p_comunicado_id;
  ELSE
    UPDATE erp_mutuo_comunicado SET enviado_juridico_em = COALESCE(enviado_juridico_em, now()), enviado_juridico_por = COALESCE(enviado_juridico_por, v_uid) WHERE id = p_comunicado_id;
  END IF;
  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  VALUES (v_c.empresa_mutuante_id, v_uid, (SELECT email FROM auth.users WHERE id = v_uid), 'erp_mutuo_comunicado', p_comunicado_id::text,
          'marcar_enviado_'||p_destino, jsonb_build_object('mutuo_id', v_c.mutuo_id));
  RETURN jsonb_build_object('ok',true);
END; $fmk$;
REVOKE ALL ON FUNCTION public.fn_mutuo_comunicado_marcar(uuid,text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_comunicado_marcar(uuid,text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- B) SALDO A DEVOLVER (pendência no formato de fn_mutuo_registrar): sobe na transferência, desce na devolução.
--    Sobe: soma na parcela em aberto (sem pagamento) mais recente, ou cria uma parcela nova com o "a receber"
--    em quem emprestou e o "a pagar" em quem recebeu. Desce: abate das parcelas em aberto (mais antiga
--    primeiro); parcela zerada fica quitada e os dois títulos dela são excluídos (lógico) — a devolução em si
--    são os títulos pagos que casam com o extrato.
-- ----------------------------------------------------------------------------
-- ci-sem-guarda: fn__mutuo_pendencia_ajustar — interna (sem GRANT a authenticated); chamada só por fn_mutuo_transferir, que confere o acesso às duas empresas.
CREATE OR REPLACE FUNCTION public.fn__mutuo_pendencia_ajustar(p_mutuo_id uuid, p_delta numeric, p_data date)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fp$
DECLARE v_m RECORD; v_pa RECORD; v_resto numeric; v_take numeric; v_num int; v_venc date;
        v_nome_mut text; v_nome_mur text; v_rec uuid; v_pag uuid; v_par uuid;
BEGIN
  SELECT * INTO v_m FROM erp_mutuo WHERE id = p_mutuo_id;
  IF p_delta > 0 THEN
    SELECT pa.* INTO v_pa FROM erp_mutuo_parcela pa
      JOIN erp_receber r ON r.id = pa.receber_id JOIN erp_pagar p ON p.id = pa.pagar_id
     WHERE pa.mutuo_id = p_mutuo_id AND NOT pa.quitada AND pa.tipo = 'principal'
       AND COALESCE(r.valor_pago,0) = 0 AND COALESCE(p.valor_pago,0) = 0 AND r.deleted_at IS NULL AND p.deleted_at IS NULL
     ORDER BY pa.numero DESC LIMIT 1;
    IF v_pa.id IS NOT NULL THEN
      UPDATE erp_mutuo_parcela SET valor = valor + p_delta WHERE id = v_pa.id;
      UPDATE erp_receber SET valor = valor + p_delta, updated_at = now() WHERE id = v_pa.receber_id;
      UPDATE erp_pagar   SET valor = valor + p_delta, updated_at = now() WHERE id = v_pa.pagar_id;
    ELSE
      SELECT COALESCE(max(numero),0) + 1 INTO v_num FROM erp_mutuo_parcela WHERE mutuo_id = p_mutuo_id;
      v_venc := GREATEST(COALESCE(v_m.prazo_devolucao, p_data + 30), p_data);
      SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_nome_mut FROM companies WHERE id = v_m.empresa_mutuante_id;
      SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_nome_mur FROM companies WHERE id = v_m.empresa_mutuaria_id;
      INSERT INTO erp_mutuo_parcela (mutuo_id, numero, vencimento, valor, tipo)
      VALUES (p_mutuo_id, v_num, v_venc, p_delta, 'principal') RETURNING id INTO v_par;
      INSERT INTO erp_receber (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status, mutuo_id, mutuo_parcela_id)
      VALUES (v_m.empresa_mutuante_id, 'Empréstimo ao grupo (mútuo) — '||v_nome_mur||' • saldo a devolver (pendência nº '||v_num||')',
              fn_mutuo_categoria(v_m.empresa_mutuante_id,'receber'), p_delta, p_data, p_data, v_venc, 'aberto', p_mutuo_id, v_par)
      RETURNING id INTO v_rec;
      INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status, mutuo_id, mutuo_parcela_id)
      VALUES (v_m.empresa_mutuaria_id, 'Empréstimo do grupo (mútuo) — '||v_nome_mut||' • saldo a devolver (pendência nº '||v_num||')',
              fn_mutuo_categoria(v_m.empresa_mutuaria_id,'pagar'), p_delta, p_data, p_data, v_venc, 'aberto', p_mutuo_id, v_par)
      RETURNING id INTO v_pag;
      UPDATE erp_mutuo_parcela SET receber_id = v_rec, pagar_id = v_pag WHERE id = v_par;
      UPDATE erp_mutuo SET receber_id = COALESCE(receber_id, v_rec), pagar_id = COALESCE(pagar_id, v_pag) WHERE id = p_mutuo_id;
    END IF;
  ELSIF p_delta < 0 THEN
    v_resto := -p_delta;
    FOR v_pa IN
      SELECT pa.* FROM erp_mutuo_parcela pa
        JOIN erp_receber r ON r.id = pa.receber_id JOIN erp_pagar p ON p.id = pa.pagar_id
       WHERE pa.mutuo_id = p_mutuo_id AND NOT pa.quitada
         AND COALESCE(r.valor_pago,0) = 0 AND COALESCE(p.valor_pago,0) = 0 AND r.deleted_at IS NULL AND p.deleted_at IS NULL
       ORDER BY pa.numero
    LOOP
      EXIT WHEN v_resto <= 0.004;
      v_take := LEAST(v_pa.valor, v_resto);
      IF v_take >= v_pa.valor - 0.004 THEN
        UPDATE erp_mutuo_parcela SET quitada = true, quitada_em = p_data WHERE id = v_pa.id;
        UPDATE erp_receber SET deleted_at = now(), deleted_by = auth.uid(), updated_at = now(),
               observacoes = COALESCE(observacoes,'')||' [saldo devolvido em '||to_char(p_data,'DD/MM/YYYY')||']' WHERE id = v_pa.receber_id;
        UPDATE erp_pagar SET deleted_at = now(), deleted_by = auth.uid(), updated_at = now(),
               observacoes = COALESCE(observacoes,'')||' [saldo devolvido em '||to_char(p_data,'DD/MM/YYYY')||']' WHERE id = v_pa.pagar_id;
      ELSE
        UPDATE erp_mutuo_parcela SET valor = valor - v_take WHERE id = v_pa.id;
        UPDATE erp_receber SET valor = valor - v_take, updated_at = now() WHERE id = v_pa.receber_id;
        UPDATE erp_pagar   SET valor = valor - v_take, updated_at = now() WHERE id = v_pa.pagar_id;
      END IF;
      v_resto := v_resto - v_take;
    END LOOP;
    IF v_resto > 0.004 THEN
      RAISE EXCEPTION 'A devolução é maior que o saldo em aberto que pode ser abatido.' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN (SELECT COALESCE(sum(valor),0) FROM erp_mutuo_parcela WHERE mutuo_id = p_mutuo_id AND NOT quitada);
END; $fp$;
REVOKE ALL ON FUNCTION public.fn__mutuo_pendencia_ajustar(uuid,numeric,date) FROM anon, PUBLIC;
REVOKE ALL ON FUNCTION public.fn__mutuo_pendencia_ajustar(uuid,numeric,date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mutuo_pendencia_ajustar(uuid,numeric,date) TO service_role;

-- ----------------------------------------------------------------------------
-- C) CRIAR CONTRATO DO PAR (sem valor). Se já existe mútuo ativo do mesmo par (quem empresta → quem recebe),
--    devolve o existente em vez de criar outro.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_contrato_criar(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fc$
DECLARE
  v_uid uuid := auth.uid(); v_email text;
  v_mut uuid := NULLIF(p_input->>'empresa_mutuante_id','')::uuid;
  v_mur uuid := NULLIF(p_input->>'empresa_mutuaria_id','')::uuid;
  v_data date := COALESCE(NULLIF(p_input->>'data_contrato','')::date, CURRENT_DATE);
  v_limite numeric := NULLIF(p_input->>'limite','')::numeric;
  v_sem_juros boolean := COALESCE((p_input->>'sem_juros')::boolean, false);
  v_juros numeric := NULLIF(p_input->>'juros_percent_mes','')::numeric;
  v_versao int := NULLIF(p_input->'ciencia'->>'texto_legal_versao','')::int;
  v_hash text := p_input->'ciencia'->>'texto_legal_hash';
  v_g1 uuid; v_g2 uuid; v_bloq text; v_exist uuid; v_id uuid;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  IF v_mut IS NULL OR v_mur IS NULL OR v_mut = v_mur THEN
    RETURN jsonb_build_object('ok',false,'erro','empresas_obrigatorias','mensagem','Escolha duas empresas diferentes: quem empresta e quem recebe.');
  END IF;
  SELECT group_id INTO v_g1 FROM companies WHERE id = v_mut;
  SELECT group_id INTO v_g2 FROM companies WHERE id = v_mur;
  IF v_g1 IS NULL OR v_g2 IS NULL OR v_g1 <> v_g2 THEN
    RETURN jsonb_build_object('ok',false,'erro','empresas_de_grupos_diferentes','mensagem','As duas empresas precisam ser do mesmo grupo. Empréstimo entre empresas de grupos diferentes não é tratado aqui.');
  END IF;
  IF NOT (is_admin() OR ((v_mut IN (SELECT get_user_company_ids())) AND (v_mur IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para criar o contrato você precisa ter acesso às duas empresas (quem empresta e quem recebe). Peça a quem administra a outra empresa para criar, ou para liberar seu acesso.');
  END IF;
  v_bloq := COALESCE(fn__mutuo_bloqueio_empresa(v_mut), fn__mutuo_bloqueio_empresa(v_mur));
  IF v_bloq IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','empresa_com_integracao','mensagem',v_bloq||' Nada foi alterado.'); END IF;
  IF v_limite IS NOT NULL AND v_limite <= 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','limite_invalido','mensagem','O limite, se informado, precisa ser maior que zero. Deixe em branco para contrato sem limite.');
  END IF;
  IF NOT v_sem_juros AND (v_juros IS NULL OR v_juros <= 0) THEN
    RETURN jsonb_build_object('ok',false,'erro','juros_obrigatorio','mensagem','Diga se o empréstimo tem juros: marque "sem juros" ou informe o % ao mês (Código Civil, art. 591).');
  END IF;
  IF v_sem_juros AND COALESCE(v_juros,0) > 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','juros_conflitante','mensagem','Foi marcado "sem juros" e também informado um percentual. Escolha um só. Nada foi alterado.');
  END IF;
  IF v_versao IS NULL OR v_hash IS NULL OR NOT EXISTS (SELECT 1 FROM erp_mutuo_texto_legal WHERE versao = v_versao AND hash = v_hash AND vigente) THEN
    RETURN jsonb_build_object('ok',false,'erro','ciencia_obrigatoria','mensagem','É preciso marcar a ciência do aviso legal (recarregue a página se ele mudou).');
  END IF;

  -- trava por par (revisor #8297): dois cliques ao mesmo tempo não criam dois contratos — o 2º espera o 1º
  -- terminar e então acha o contrato criado por ele
  PERFORM pg_advisory_xact_lock(hashtextextended('mutuo_par:' || v_mut::text || ':' || v_mur::text, 0));

  SELECT id INTO v_exist FROM erp_mutuo
   WHERE empresa_mutuante_id = v_mut AND empresa_mutuaria_id = v_mur AND status = 'ativo' AND desfeito_em IS NULL
   ORDER BY (origem = 'contrato') DESC, created_at DESC LIMIT 1;
  IF v_exist IS NOT NULL THEN
    RETURN jsonb_build_object('ok',true,'mutuo_id',v_exist,'existente',true,
      'mensagem','Já existe um empréstimo ativo de quem empresta para quem recebe. Use este contrato para registrar as transferências.');
  END IF;

  INSERT INTO erp_mutuo (group_id, empresa_mutuante_id, empresa_mutuaria_id, valor, data_contrato, juros_percent_mes, sem_juros,
      finalidade, contrato_anexo_path, contrato_anexo_nome, status, texto_legal_versao, iof_a_confirmar, criado_por, origem,
      limite, prazo_devolucao, signatario_mutuante, signatario_mutuaria, observacoes)
  VALUES (v_g1, v_mut, v_mur, NULL, v_data, CASE WHEN v_sem_juros THEN 0 ELSE v_juros END, v_sem_juros,
      NULLIF(p_input->>'finalidade',''), NULLIF(p_input->>'contrato_anexo_path',''), NULLIF(p_input->>'contrato_anexo_nome',''),
      'ativo', v_versao, true, v_uid, 'contrato', v_limite, NULLIF(p_input->>'prazo_devolucao','')::date,
      NULLIF(btrim(COALESCE(p_input->>'signatario_mutuante','')),''), NULLIF(btrim(COALESCE(p_input->>'signatario_mutuaria','')),''),
      'Contrato do par sem valor: o valor vem de cada transferência registrada.')
  RETURNING id INTO v_id;

  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;
  INSERT INTO erp_mutuo_ciencia (mutuo_id, empresa_mutuante_id, empresa_mutuaria_id, valor, usuario_id, usuario_email, ip, user_agent,
      texto_legal_versao, texto_legal_hash, opcao)
  VALUES (v_id, v_mut, v_mur, COALESCE(v_limite, 0), v_uid, v_email, p_input->'ciencia'->>'ip', p_input->'ciencia'->>'user_agent',
      v_versao, v_hash, COALESCE(p_input->'ciencia'->>'opcao','ciente_e_prosseguir'));
  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
  SELECT e.cid, v_uid, v_email, 'erp_mutuo', v_id::text, 'contrato_criar',
         jsonb_build_object('mutuante',v_mut,'mutuaria',v_mur,'limite',v_limite,'sem_juros',v_sem_juros,'juros_percent_mes',v_juros)
    FROM (VALUES (v_mut), (v_mur)) e(cid);
  -- o comunicado de criação sai pelo gatilho adiado (fim da transação)
  RETURN jsonb_build_object('ok',true,'mutuo_id',v_id,'existente',false);
END; $fc$;
REVOKE ALL ON FUNCTION public.fn_mutuo_contrato_criar(jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_contrato_criar(jsonb) TO authenticated, service_role;

-- Atualizar dados do contrato (anexo, signatários, limite, prazo, finalidade) — nada disso é obrigatório
CREATE OR REPLACE FUNCTION public.fn_mutuo_contrato_atualizar(p_mutuo_id uuid, p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fca$
DECLARE v_m RECORD; v_uid uuid := auth.uid(); v_limite numeric := NULLIF(p_input->>'limite','')::numeric;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id = p_mutuo_id;
  IF v_m.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_nao_encontrado','mensagem','Empréstimo não encontrado. Atualize a lista.'); END IF;
  IF NOT (is_admin() OR ((v_m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_m.empresa_mutuaria_id IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados','mensagem','Para alterar o contrato você precisa ter acesso às duas empresas.');
  END IF;
  IF v_limite IS NOT NULL AND v_limite <= 0 THEN
    RETURN jsonb_build_object('ok',false,'erro','limite_invalido','mensagem','O limite, se informado, precisa ser maior que zero.');
  END IF;
  UPDATE erp_mutuo SET
    contrato_anexo_path = CASE WHEN p_input ? 'contrato_anexo_path' THEN NULLIF(p_input->>'contrato_anexo_path','') ELSE contrato_anexo_path END,
    contrato_anexo_nome = CASE WHEN p_input ? 'contrato_anexo_nome' THEN NULLIF(p_input->>'contrato_anexo_nome','') ELSE contrato_anexo_nome END,
    signatario_mutuante = CASE WHEN p_input ? 'signatario_mutuante' THEN NULLIF(btrim(p_input->>'signatario_mutuante'),'') ELSE signatario_mutuante END,
    signatario_mutuaria = CASE WHEN p_input ? 'signatario_mutuaria' THEN NULLIF(btrim(p_input->>'signatario_mutuaria'),'') ELSE signatario_mutuaria END,
    limite = CASE WHEN p_input ? 'limite' THEN v_limite ELSE limite END,
    prazo_devolucao = CASE WHEN p_input ? 'prazo_devolucao' THEN NULLIF(p_input->>'prazo_devolucao','')::date ELSE prazo_devolucao END,
    finalidade = CASE WHEN p_input ? 'finalidade' THEN NULLIF(p_input->>'finalidade','') ELSE finalidade END,
    updated_at = now()
  WHERE id = p_mutuo_id;
  INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
  VALUES (v_m.empresa_mutuante_id, v_uid, (SELECT email FROM auth.users WHERE id = v_uid), 'erp_mutuo', p_mutuo_id::text, 'contrato_atualizar',
          jsonb_build_object('limite',v_m.limite,'prazo_devolucao',v_m.prazo_devolucao,'contrato',v_m.contrato_anexo_path IS NOT NULL), p_input);
  RETURN jsonb_build_object('ok',true);
END; $fca$;
REVOKE ALL ON FUNCTION public.fn_mutuo_contrato_atualizar(uuid,jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_contrato_atualizar(uuid,jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- D) TRANSFERÊNCIA (liberação) e DEVOLUÇÃO com conta de saída e de entrada — numa única transação.
--    Reusa o caminho da tela de pagar/receber: título + fn_pagar_baixar_pagamento / fn_receber_baixar_pagamento
--    (pago/recebido AGUARDANDO conciliação: baixa sem movimento). Quando o extrato chega, a sugestão de
--    conciliação acha estes títulos (mesmo valor, mesma data, PIX/TED) e a conciliação LIGA a baixa que já
--    existe (fn_pagar/receber_conciliacao_sync) — não cria lançamento nem baixa nova.
--    Ordem inversa: se o movimento do extrato já está importado, passa o id e a transferência liga a ele na hora
--    (fn_conciliacao_aplicar_match — a mesma função da tela de conciliação).
--    p_input = { tipo:'liberacao'|'devolucao', mutuo_id, data, valor, conta_saida_id, conta_entrada_id, forma?,
--                comprovante_path?, comprovante_nome?, observacao?, movimento_saida_id?, movimento_entrada_id? }
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_mutuo_transferir(p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $ft$
DECLARE
  v_uid uuid := auth.uid(); v_email text;
  v_tipo text := COALESCE(NULLIF(p_input->>'tipo',''), 'liberacao');
  v_mid uuid := NULLIF(p_input->>'mutuo_id','')::uuid;
  v_data date := NULLIF(p_input->>'data','')::date;
  v_valor numeric := round(NULLIF(p_input->>'valor','')::numeric, 2);
  v_cs uuid := NULLIF(p_input->>'conta_saida_id','')::uuid;
  v_ce uuid := NULLIF(p_input->>'conta_entrada_id','')::uuid;
  v_forma text := upper(COALESCE(NULLIF(p_input->>'forma',''), 'PIX'));
  v_ms uuid := NULLIF(p_input->>'movimento_saida_id','')::uuid;
  v_me uuid := NULLIF(p_input->>'movimento_entrada_id','')::uuid;
  v_m RECORD; v_mov RECORD; v_res RECORD;
  v_pag uuid; v_rec uuid; v_nome_pag text; v_nome_rec text; v_cs_nome text; v_ce_nome text;
  v_cat_mut text; v_cat_mur text; v_bloq text; v_saldo numeric; v_liberado numeric; v_aviso text;
  v_num int; v_pid uuid; v_rid uuid; v_lid uuid; v_r jsonb; v_com uuid; v_dre jsonb; v_saldo_novo numeric;
  v_chave uuid := NULLIF(p_input->>'chave_idempotencia','')::uuid;
  v_outra boolean := COALESCE((NULLIF(p_input->>'outra_transferencia',''))::boolean, false);
  v_prev RECORD; v_estado text; v_detalhe text; v_msg text;
BEGIN
  IF v_uid IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','sem_usuario','mensagem','Sessão expirada. Entre novamente.'); END IF;
  IF v_tipo NOT IN ('liberacao','devolucao') THEN
    RETURN jsonb_build_object('ok',false,'erro','tipo_invalido','mensagem','Escolha: transferência (empréstimo) ou devolução.');
  END IF;
  SELECT * INTO v_m FROM erp_mutuo WHERE id = v_mid;
  IF v_m.id IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','mutuo_nao_encontrado','mensagem','Empréstimo não encontrado. Atualize a lista.'); END IF;
  IF NOT (is_admin() OR ((v_m.empresa_mutuante_id IN (SELECT get_user_company_ids())) AND (v_m.empresa_mutuaria_id IN (SELECT get_user_company_ids())))) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso_dois_lados',
      'mensagem','Para registrar a transferência você precisa ter acesso às duas empresas, porque o sistema lança a saída numa e a entrada na outra. Nada foi alterado.');
  END IF;
  -- trava por par (revisor #8297): chamadas simultâneas do mesmo par entram uma de cada vez; a 2ª já enxerga o
  -- que a 1ª gravou (chave repetida ou transferência igual) e não grava de novo
  PERFORM pg_advisory_xact_lock(hashtextextended('mutuo_par:' || v_m.empresa_mutuante_id::text || ':' || v_m.empresa_mutuaria_id::text, 0));
  SELECT * INTO v_m FROM erp_mutuo WHERE id = v_mid FOR UPDATE;
  -- mesma chave do formulário = mesma transferência (duplo clique, rede que repete): devolve o que já foi feito
  IF v_chave IS NOT NULL THEN
    SELECT l.* INTO v_prev FROM erp_mutuo_liberacao l WHERE l.chave_idempotencia = v_chave;
    IF v_prev.id IS NOT NULL THEN
      IF v_prev.mutuo_id <> v_mid THEN
        RETURN jsonb_build_object('ok',false,'erro','chave_de_outro_registro','mensagem','Este formulário já foi usado em outro empréstimo. Feche e abra de novo. Nada foi alterado.');
      END IF;
      RETURN jsonb_build_object('ok',true,'ja_registrado',true,'tipo',v_prev.tipo,'liberacao_id',v_prev.id,'numero',v_prev.numero,
        'pagar_id',v_prev.pagar_id,'receber_id',v_prev.receber_id,
        'saldo_a_devolver',(SELECT COALESCE(sum(valor),0) FROM erp_mutuo_parcela WHERE mutuo_id = v_mid AND NOT quitada),
        'ligado_ao_extrato', jsonb_build_object('saida',false,'entrada',false),
        'mensagem','Esta transferência já estava registrada (nº '||v_prev.numero||'). Nada foi lançado de novo.');
    END IF;
  END IF;
  IF v_m.status <> 'ativo' OR v_m.desfeito_em IS NOT NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','mutuo_inativo','mensagem','Este empréstimo não está ativo (quitado, cancelado ou desfeito). Crie ou use o contrato ativo do par.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM companies a JOIN companies b ON b.group_id = a.group_id
                  WHERE a.id = v_m.empresa_mutuante_id AND b.id = v_m.empresa_mutuaria_id AND a.group_id IS NOT NULL) THEN
    RETURN jsonb_build_object('ok',false,'erro','empresas_de_grupos_diferentes','mensagem','As duas empresas não são mais do mesmo grupo. Nada foi alterado.');
  END IF;
  v_bloq := COALESCE(fn__mutuo_bloqueio_empresa(v_m.empresa_mutuante_id), fn__mutuo_bloqueio_empresa(v_m.empresa_mutuaria_id));
  IF v_bloq IS NOT NULL THEN RETURN jsonb_build_object('ok',false,'erro','empresa_com_integracao','mensagem',v_bloq||' Nada foi alterado.'); END IF;
  IF v_valor IS NULL OR v_valor <= 0 THEN RETURN jsonb_build_object('ok',false,'erro','valor_invalido','mensagem','Informe o valor transferido (maior que zero).'); END IF;
  IF v_data IS NULL THEN RETURN jsonb_build_object('ok',false,'erro','data_obrigatoria','mensagem','Informe a data em que o dinheiro saiu.'); END IF;
  IF v_data > CURRENT_DATE THEN
    RETURN jsonb_build_object('ok',false,'erro','data_futura','mensagem','Registre a transferência na data em que o dinheiro saiu (hoje ou antes). Transferência futura ainda não aconteceu.');
  END IF;

  IF v_tipo = 'liberacao' THEN v_pag := v_m.empresa_mutuante_id; v_rec := v_m.empresa_mutuaria_id;
  ELSE v_pag := v_m.empresa_mutuaria_id; v_rec := v_m.empresa_mutuante_id; END IF;
  SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_nome_pag FROM companies WHERE id = v_pag;
  SELECT COALESCE(nome_fantasia, razao_social, 'empresa') INTO v_nome_rec FROM companies WHERE id = v_rec;

  SELECT nome INTO v_cs_nome FROM erp_banco_contas WHERE id = v_cs AND company_id = v_pag AND COALESCE(ativo,true);
  IF v_cs_nome IS NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','conta_saida_invalida','mensagem','A conta de saída precisa ser uma conta ativa de '||v_nome_pag||' (de onde o dinheiro saiu). Nada foi alterado.');
  END IF;
  SELECT nome INTO v_ce_nome FROM erp_banco_contas WHERE id = v_ce AND company_id = v_rec AND COALESCE(ativo,true);
  IF v_ce_nome IS NULL THEN
    RETURN jsonb_build_object('ok',false,'erro','conta_entrada_invalida','mensagem','A conta de entrada precisa ser uma conta ativa de '||v_nome_rec||' (onde o dinheiro entrou). Nada foi alterado.');
  END IF;

  -- mesma transferência de novo (mesmo empréstimo, tipo, data, valor e contas) = provável repetição: recusa, salvo
  -- quando o usuário confirma que é OUTRA transferência de verdade (revisor #8297, bloqueante 2)
  IF NOT v_outra THEN
    SELECT l.numero INTO v_prev FROM erp_mutuo_liberacao l
     WHERE l.mutuo_id = v_mid AND l.ativa AND l.tipo = v_tipo AND l.data = v_data AND abs(l.valor - v_valor) < 0.005
       AND l.conta_saida_id IS NOT DISTINCT FROM v_cs AND l.conta_entrada_id IS NOT DISTINCT FROM v_ce
     ORDER BY l.numero DESC LIMIT 1;
    IF v_prev.numero IS NOT NULL THEN
      RETURN jsonb_build_object('ok',false,'erro','transferencia_repetida','numero_existente',v_prev.numero,
        'mensagem','Já existe '||CASE WHEN v_tipo = 'liberacao' THEN 'uma transferência' ELSE 'uma devolução' END||' de '
          ||translate(to_char(v_valor,'FM999,999,990.00'),',.','.,')||' em '||to_char(v_data,'DD/MM/YYYY')
          ||' entre estas mesmas contas (nº '||v_prev.numero||'). Se é a mesma, não precisa registrar de novo — assim o saldo não dobra. '
          ||'Se é OUTRA, de verdade, com o mesmo valor e no mesmo dia, marque "É outra transferência" e confirme. Nada foi alterado.');
    END IF;
  END IF;

  SELECT COALESCE(sum(valor),0) INTO v_saldo FROM erp_mutuo_parcela WHERE mutuo_id = v_mid AND NOT quitada;
  IF v_tipo = 'devolucao' AND v_valor > v_saldo + 0.004 THEN
    RETURN jsonb_build_object('ok',false,'erro','devolucao_maior_que_saldo',
      'mensagem','A devolução ('||translate(to_char(v_valor,'FM999,999,990.00'),',.','.,')||') é maior que o saldo a devolver ('||translate(to_char(v_saldo,'FM999,999,990.00'),',.','.,')||'). Confira o valor. Nada foi alterado.');
  END IF;
  IF v_tipo = 'liberacao' AND v_m.limite IS NOT NULL THEN
    SELECT COALESCE(sum(valor),0) INTO v_liberado FROM erp_mutuo_liberacao WHERE mutuo_id = v_mid AND ativa AND tipo = 'liberacao';
    IF v_liberado + v_valor > v_m.limite + 0.004 THEN
      v_aviso := 'Com esta transferência o total emprestado passa do limite combinado no contrato. Isso não trava o registro; confira o contrato com o jurídico.';
    END IF;
  END IF;

  -- movimentos do extrato já importados (ordem inversa): conferidos ANTES de gravar
  IF v_ms IS NOT NULL THEN
    SELECT cm.*, l.conta_bancaria_id AS conta INTO v_mov FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id WHERE cm.id = v_ms;
    IF v_mov.id IS NULL OR v_mov.company_id <> v_pag OR v_mov.conta IS DISTINCT FROM v_cs OR lower(COALESCE(v_mov.natureza,'')) NOT IN ('debito','d')
       OR v_mov.status NOT IN ('pendente','divergente') OR abs(abs(v_mov.valor) - v_valor) > 0.009 OR abs(v_mov.data_transacao - v_data) > 3 THEN
      RETURN jsonb_build_object('ok',false,'erro','movimento_saida_invalido',
        'mensagem','O movimento escolhido do extrato não combina com esta saída (precisa ser um débito pendente da conta de saída, com o mesmo valor e data até 3 dias). Nada foi alterado.');
    END IF;
  END IF;
  IF v_me IS NOT NULL THEN
    SELECT cm.*, l.conta_bancaria_id AS conta INTO v_mov FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id WHERE cm.id = v_me;
    IF v_mov.id IS NULL OR v_mov.company_id <> v_rec OR v_mov.conta IS DISTINCT FROM v_ce OR lower(COALESCE(v_mov.natureza,'')) NOT IN ('credito','c')
       OR v_mov.status NOT IN ('pendente','divergente') OR abs(abs(v_mov.valor) - v_valor) > 0.009 OR abs(v_mov.data_transacao - v_data) > 3 THEN
      RETURN jsonb_build_object('ok',false,'erro','movimento_entrada_invalido',
        'mensagem','O movimento escolhido do extrato não combina com esta entrada (precisa ser um crédito pendente da conta de entrada, com o mesmo valor e data até 3 dias). Nada foi alterado.');
    END IF;
  END IF;

  v_cat_mut := fn_mutuo_categoria(v_m.empresa_mutuante_id, 'receber');   -- "Empréstimo a empresas do grupo"
  v_cat_mur := fn_mutuo_categoria(v_m.empresa_mutuaria_id, 'pagar');     -- "Empréstimo de empresas do grupo"
  SELECT COALESCE(max(numero),0) + 1 INTO v_num FROM erp_mutuo_liberacao WHERE mutuo_id = v_mid;
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  BEGIN
    -- (1) saída na conta de quem paga: título + baixa canônica (pago, aguardando conciliação)
    INSERT INTO erp_pagar (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status,
        fornecedor_nome, forma_pagamento, conta_bancaria, mutuo_id, anexo_path, anexo_nome, observacoes)
    VALUES (v_pag,
        CASE WHEN v_tipo = 'liberacao' THEN 'Empréstimo ao grupo (mútuo) — transferência para '||v_nome_rec
             ELSE 'Devolução de empréstimo do grupo (mútuo) — para '||v_nome_rec END || ' • nº '||v_num,
        CASE WHEN v_tipo = 'liberacao' THEN v_cat_mut ELSE v_cat_mur END, v_valor, v_data, v_data, v_data, 'aberto',
        v_nome_rec, v_forma, v_cs_nome, v_mid, NULLIF(p_input->>'comprovante_path',''), NULLIF(p_input->>'comprovante_nome',''),
        NULLIF(p_input->>'observacao',''))
    RETURNING id INTO v_pid;
    v_r := fn_pagar_baixar_pagamento(v_pid, v_data, v_cs, v_forma, v_valor, 'mutuo');
    IF NOT COALESCE((v_r->>'sucesso')::boolean, false) THEN RAISE EXCEPTION 'baixa da saída: %', v_r->>'erro' USING ERRCODE = 'P0001'; END IF;

    -- (2) entrada na conta de quem recebe: título + baixa canônica (recebido, aguardando conciliação)
    INSERT INTO erp_receber (company_id, descricao, categoria, valor, data_emissao, data_competencia, data_vencimento, status,
        cliente_nome, forma_pagamento, conta_bancaria_id, conta_bancaria, mutuo_id, observacoes)
    VALUES (v_rec,
        CASE WHEN v_tipo = 'liberacao' THEN 'Empréstimo do grupo (mútuo) — recebido de '||v_nome_pag
             ELSE 'Devolução de empréstimo ao grupo (mútuo) — recebida de '||v_nome_pag END || ' • nº '||v_num,
        CASE WHEN v_tipo = 'liberacao' THEN v_cat_mur ELSE v_cat_mut END, v_valor, v_data, v_data, v_data, 'aberto',
        v_nome_pag, v_forma, v_ce, v_ce_nome, v_mid, NULLIF(p_input->>'observacao',''))
    RETURNING id INTO v_rid;
    v_r := fn_receber_baixar_pagamento(v_rid, v_data, v_ce, v_forma, v_valor, 'mutuo');
    IF NOT COALESCE((v_r->>'sucesso')::boolean, false) THEN RAISE EXCEPTION 'baixa da entrada: %', v_r->>'erro' USING ERRCODE = 'P0001'; END IF;

    INSERT INTO erp_mutuo_liberacao (mutuo_id, numero, data, valor, empresa_mutuante_id, empresa_mutuaria_id, pagar_id, receber_id,
        tipo, origem_evento, conta_saida_id, conta_entrada_id, comprovante_path, comprovante_nome, observacao, criado_por, chave_idempotencia)
    VALUES (v_mid, v_num, v_data, v_valor, v_m.empresa_mutuante_id, v_m.empresa_mutuaria_id, v_pid, v_rid,
        v_tipo, 'transferencia', v_cs, v_ce, NULLIF(p_input->>'comprovante_path',''), NULLIF(p_input->>'comprovante_nome',''),
        NULLIF(p_input->>'observacao',''), v_uid, v_chave)
    RETURNING id INTO v_lid;

    -- (3) saldo a devolver
    v_saldo_novo := fn__mutuo_pendencia_ajustar(v_mid, CASE WHEN v_tipo = 'liberacao' THEN v_valor ELSE -v_valor END, v_data);

    -- ordem inversa: liga aos movimentos do extrato (mesma função da tela de conciliação; não cria baixa nova)
    IF v_ms IS NOT NULL THEN
      SELECT * INTO v_res FROM fn_conciliacao_aplicar_match(v_ms, 'erp_pagar', v_pid, v_uid, 'mutuo', NULL) LIMIT 1;
      IF v_res.status_resultado IS DISTINCT FROM 'conciliado' THEN RAISE EXCEPTION 'extrato (saída): %', v_res.mensagem USING ERRCODE = 'P0001'; END IF;
    END IF;
    IF v_me IS NOT NULL THEN
      SELECT * INTO v_res FROM fn_conciliacao_aplicar_match(v_me, 'erp_receber', v_rid, v_uid, 'mutuo', NULL) LIMIT 1;
      IF v_res.status_resultado IS DISTINCT FROM 'conciliado' THEN RAISE EXCEPTION 'extrato (entrada): %', v_res.mensagem USING ERRCODE = 'P0001'; END IF;
    END IF;

    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    SELECT e.cid, v_uid, v_email, 'erp_mutuo', v_mid::text, 'transferencia_'||v_tipo,
           jsonb_build_object('liberacao_id',v_lid,'numero',v_num,'data',v_data,'valor',v_valor,'conta_saida',v_cs,'conta_entrada',v_ce,
             'pagar_id',v_pid,'receber_id',v_rid,'movimento_saida',v_ms,'movimento_entrada',v_me,'saldo_a_devolver',v_saldo_novo)
      FROM (VALUES (v_pag), (v_rec)) e(cid);

    -- (4) comunicado legal do evento
    v_com := fn__mutuo_comunicado_gerar(v_mid, v_tipo, v_lid);
  EXCEPTION WHEN OTHERS THEN
    -- tudo o que estava dentro do bloco foi desfeito. O usuário vê o PORQUÊ em linguagem dele; o texto técnico do
    -- banco vai só para o log do servidor e para a trilha de auditoria (suporte), nunca para a tela.
    GET STACKED DIAGNOSTICS v_estado = RETURNED_SQLSTATE, v_detalhe = MESSAGE_TEXT;
    v_msg := CASE
      WHEN v_estado = '23505' THEN 'Já existe um lançamento igual (mesma descrição, valor e data) numa das duas empresas. Confira se esta transferência já foi registrada.'
      WHEN v_detalhe ILIKE '%bloquead%' THEN 'Um dos lançamentos caiu numa conta ou título bloqueado para pagamento. Desbloqueie antes de registrar.'
      WHEN v_detalhe LIKE 'extrato%' THEN 'O movimento do extrato escolhido não pôde ser ligado (talvez alguém o tenha conciliado agora). Toque em "Procurar no extrato" de novo.'
      WHEN v_detalhe LIKE 'baixa%' THEN 'O pagamento não pôde ser baixado na conta escolhida. Confira a conta e o valor.'
      WHEN v_estado = '23514' THEN 'Um dos lançamentos foi recusado pelas regras do financeiro.'
      WHEN v_estado = '42501' THEN 'Você não tem acesso a uma das empresas.'
      ELSE 'O financeiro recusou um dos lançamentos.' END;
    RAISE LOG 'fn_mutuo_transferir: nao_registrado mutuo=% sqlstate=% detalhe=%', v_mid, v_estado, v_detalhe;
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_novo)
    VALUES (v_pag, v_uid, v_email, 'erp_mutuo', v_mid::text, 'transferencia_nao_registrada',
            jsonb_build_object('tipo',v_tipo,'data',v_data,'valor',v_valor,'sqlstate',v_estado,'detalhe',v_detalhe));
    RETURN jsonb_build_object('ok',false,'erro','nao_registrado',
      'mensagem','Não foi possível registrar: '||v_msg||' Nada foi alterado. O detalhe técnico ficou registrado para o suporte.');
  END;

  v_dre := fn__mutuo_reclass_dre(ARRAY[v_mid]);
  RETURN jsonb_build_object('ok',true,'tipo',v_tipo,'liberacao_id',v_lid,'numero',v_num,'pagar_id',v_pid,'receber_id',v_rid,
    'saldo_a_devolver',v_saldo_novo,'comunicado_id',v_com,'aviso',v_aviso,
    'ligado_ao_extrato', jsonb_build_object('saida', v_ms IS NOT NULL, 'entrada', v_me IS NOT NULL),
    'dre_falhas', v_dre->'falhas');
END; $ft$;
REVOKE ALL ON FUNCTION public.fn_mutuo_transferir(jsonb) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_transferir(jsonb) TO authenticated, service_role;

-- Movimentos do extrato ainda pendentes que podem ser "usados" na transferência (ordem inversa)
CREATE OR REPLACE FUNCTION public.fn_mutuo_movimentos_extrato(p_company_id uuid, p_conta_id uuid, p_natureza text, p_valor numeric DEFAULT NULL, p_data date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fmv$
BEGIN
  IF auth.uid() IS NULL OR NOT (is_admin() OR p_company_id IN (SELECT get_user_company_ids())) THEN
    RETURN jsonb_build_object('ok',false,'erro','sem_acesso','mensagem','Você não tem acesso a esta empresa.');
  END IF;
  RETURN jsonb_build_object('ok',true,'itens', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id',cm.id,'data',cm.data_transacao,'valor',abs(cm.valor),'descricao',cm.descricao) ORDER BY abs(cm.data_transacao - COALESCE(p_data, cm.data_transacao)), cm.data_transacao DESC)
      FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
     WHERE cm.company_id = p_company_id AND l.conta_bancaria_id = p_conta_id
       AND cm.status IN ('pendente','divergente')
       AND lower(COALESCE(cm.natureza,'')) = ANY (CASE WHEN p_natureza = 'debito' THEN ARRAY['debito','d'] ELSE ARRAY['credito','c'] END)
       AND (p_valor IS NULL OR abs(abs(cm.valor) - p_valor) < 0.01)
       AND (p_data IS NULL OR abs(cm.data_transacao - p_data) <= 3)
     LIMIT 20), '[]'::jsonb),
    -- aviso (revisor #8297): movimento de MESMO valor e data já conciliado com OUTRO lançamento — pode ser que o
    -- PIX tenha sido casado com o título errado, ou que esta transferência já esteja lançada de outro jeito
    'ja_conciliados', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id',cm.id,'data',cm.data_transacao,'valor',abs(cm.valor),'descricao',cm.descricao,
             'lancamento', COALESCE((SELECT p.descricao FROM erp_pagar p WHERE cm.lancamento_tabela = 'erp_pagar' AND p.id = cm.lancamento_id),
                                    (SELECT r.descricao FROM erp_receber r WHERE cm.lancamento_tabela = 'erp_receber' AND r.id = cm.lancamento_id)),
             'eh_mutuo', COALESCE((SELECT p.mutuo_id IS NOT NULL FROM erp_pagar p WHERE cm.lancamento_tabela = 'erp_pagar' AND p.id = cm.lancamento_id),
                                  (SELECT r.mutuo_id IS NOT NULL FROM erp_receber r WHERE cm.lancamento_tabela = 'erp_receber' AND r.id = cm.lancamento_id), false))
           ORDER BY cm.data_transacao DESC)
      FROM conciliacao_movimento cm JOIN conciliacao_lote l ON l.id = cm.lote_id
     WHERE cm.company_id = p_company_id AND l.conta_bancaria_id = p_conta_id AND cm.status = 'conciliado'
       AND lower(COALESCE(cm.natureza,'')) = ANY (CASE WHEN p_natureza = 'debito' THEN ARRAY['debito','d'] ELSE ARRAY['credito','c'] END)
       AND p_valor IS NOT NULL AND abs(abs(cm.valor) - p_valor) < 0.01
       AND p_data IS NOT NULL AND abs(cm.data_transacao - p_data) <= 3), '[]'::jsonb));
END; $fmv$;
REVOKE ALL ON FUNCTION public.fn_mutuo_movimentos_extrato(uuid,uuid,text,numeric,date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_mutuo_movimentos_extrato(uuid,uuid,text,numeric,date) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- D2) Conciliação NÃO sugere o título "saldo a devolver" (revisor #8297). A pendência em aberto do mútuo
--     (erp_*.mutuo_parcela_id preenchido e nada pago) é só o espelho do saldo: o dinheiro que volta é lançado
--     como devolução (título pago próprio). Sem este filtro, o PIX da devolução podia ser casado à mão com a
--     pendência e baixá-la em dobro. Pendência JÁ paga (devolução total do V1) continua aparecendo.
--     Remendo cirúrgico na definição VIVA (lida na hora): acrescenta só a condição, depois do filtro de status;
--     idempotente; se o trecho esperado não existir, PARA com mensagem (não aplica nada às cegas).
-- ----------------------------------------------------------------------------
DO $sg$
DECLARE v_def text; v_novo text; f text; a text; b text; i int;
  v_alvos text[] := ARRAY[
    'public.fn_conciliacao_sugerir_match_lote(uuid[],integer)',
    'public.fn_conciliacao_qtd_candidatos_lote(uuid[])'];
  v_de text[][] := ARRAY[
    ARRAY['WHERE p.deleted_at IS NULL AND p.status IN (''aberto'',''vencido'',''parcial'',''pago'')',
          'WHERE r.deleted_at IS NULL AND r.status IN (''aberto'',''vencido'',''parcial'',''pago'')'],
    ARRAY['AND p.status IN (''aberto'',''vencido'',''pago'')',
          'AND r.status IN (''aberto'',''vencido'',''pago'')']];
BEGIN
  FOR i IN 1..array_length(v_alvos,1) LOOP
    f := v_alvos[i];
    IF to_regprocedure(f) IS NULL THEN RAISE NOTICE '% não existe: nada a filtrar', f; CONTINUE; END IF;
    v_def := pg_get_functiondef(to_regprocedure(f));
    IF v_def LIKE '%mutuo_parcela_id%' THEN CONTINUE; END IF;   -- já tem o filtro
    a := v_de[i][1]; b := v_de[i][2];
    IF position(a IN v_def) = 0 OR position(b IN v_def) = 0 THEN
      RAISE EXCEPTION 'Mútuo V2.2: o trecho esperado não está em % (a função mudou). Refaça o filtro da pendência sobre a definição nova.', f;
    END IF;
    v_novo := replace(v_def, a, a || ' AND NOT (p.mutuo_parcela_id IS NOT NULL AND COALESCE(p.valor_pago,0) = 0)');
    v_novo := replace(v_novo, b, b || ' AND NOT (r.mutuo_parcela_id IS NOT NULL AND COALESCE(r.valor_pago,0) = 0)');
    EXECUTE v_novo;
  END LOOP;
END $sg$;

-- ----------------------------------------------------------------------------
-- G1) fn_mutuo_saldo (leitura) — corpo da #8289 + limite, transferido, devolvido, signatários e
--     comunicados ainda não marcados como enviados ao contador (aviso, não trava).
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
           (v.contrato_anexo_path IS NOT NULL) AS tem_contrato, v.contrato_anexo_path, v.contrato_anexo_nome,
           CASE WHEN v.status = 'cancelado' THEN 0
                ELSE COALESCE((SELECT SUM(pa.valor) FROM erp_mutuo_parcela pa WHERE pa.mutuo_id=v.id AND NOT pa.quitada),0) END AS saldo_aberto,
           v.origem, v.desfeito_em, v.limite, v.prazo_devolucao, v.signatario_mutuante, v.signatario_mutuaria,
           (SELECT count(*) FROM erp_mutuo_liberacao l WHERE l.mutuo_id = v.id AND l.tipo = 'liberacao') AS liberacoes,
           (SELECT count(*) FROM erp_mutuo_liberacao l WHERE l.mutuo_id = v.id AND l.ativa AND l.origem_evento = 'transferencia') AS transferencias_com_conta,
           (SELECT COALESCE(sum(l.valor),0) FROM erp_mutuo_liberacao l WHERE l.mutuo_id = v.id AND l.ativa AND l.tipo = 'liberacao') AS transferido,
           (SELECT COALESCE(sum(l.valor),0) FROM erp_mutuo_liberacao l WHERE l.mutuo_id = v.id AND l.ativa AND l.tipo = 'devolucao') AS devolvido,
           (SELECT count(*) FROM erp_mutuo_comunicado c WHERE c.mutuo_id = v.id AND c.enviado_contador_em IS NULL) AS comunicados_nao_enviados,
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
-- G2) fn_mutuo_reclassificacao_desfazer — corpo da #8289 + guarda nova: mútuo que já recebeu transferência
--     ou devolução com conta NÃO é desfeito por aqui (o desfazer só conhece as liberações reclassificadas).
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
  -- V2.2: transferência/devolução com conta registrada depois da reclassificação → não desfaz por aqui
  IF EXISTS (SELECT 1 FROM erp_mutuo_liberacao l WHERE l.mutuo_id = p_mutuo_id AND l.ativa AND l.origem_evento = 'transferencia') THEN
    RETURN jsonb_build_object('ok',false,'erro','tem_transferencias',
      'mensagem','Depois de trazido do histórico, este empréstimo recebeu transferências ou devoluções registradas pela tela. Desfazer aqui deixaria esses lançamentos soltos. Fale com o BPO para corrigir. Nada foi alterado.');
  END IF;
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
    SELECT lg.categoria_antes INTO v_ant FROM erp_mutuo_reclassificacao_log lg
     WHERE lg.mutuo_id = p_mutuo_id AND lg.acao = 'reclassificar' AND lg.tabela = 'erp_pagar' AND lg.titulo_id = v_l.pagar_id
     ORDER BY lg.created_at DESC LIMIT 1;
    SELECT categoria INTO v_cat_atual FROM erp_pagar WHERE id = v_l.pagar_id;
    UPDATE erp_pagar SET categoria = v_ant, mutuo_id = NULL, updated_at = now() WHERE id = v_l.pagar_id AND mutuo_id = p_mutuo_id;
    INSERT INTO erp_mutuo_reclassificacao_log (mutuo_id, acao, tabela, titulo_id, company_id, papel, categoria_antes, categoria_depois, mutuo_id_antes, mutuo_id_depois, usuario_id)
    VALUES (p_mutuo_id, 'desfazer', 'erp_pagar', v_l.pagar_id, v_l.empresa_mutuante_id, 'liberacao_saida', v_cat_atual, v_ant, p_mutuo_id, NULL, v_uid);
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
-- H) TRILHA DO CUMPRIMENTO LEGAL (RD-107): IOF sobre mútuo entre pessoas jurídicas
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_conformidade_legal
  (codigo, titulo, tipo, tema, publicado_em, vigencia, prazo_erp, fonte_url, resumo, o_que_o_erp_faz, modulos, prioridade, situacao)
SELECT
  'IOF-MUTUO-PJ-DEC6306',
  'Decreto 6.306/2007 (RIOF) — IOF sobre mútuo entre pessoas jurídicas (arts. 2º, I, "c"; 3º, § 3º, III; 4º; 5º, III; 7º, I)',
  'decreto', 'fiscal', '2007-12-14', '2008-01-01', '2026-12-11',
  'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2007/decreto/d6306.htm',
  'Incide IOF sobre o mútuo entre PJ; contribuinte é a mutuária e responsável pela cobrança e recolhimento é a mutuante; a base de cálculo depende de o valor ser definido ou não. O cálculo é do contador.',
  'O ERP registra o mútuo, as transferências e as devoluções, gera e guarda o comunicado legal (versão + hash) a cada evento e entrega ao contador o histórico com o saldo devedor diário. Não calcula IOF, não aplica alíquota e não gera guia.',
  ARRAY['financeiro mútuo']::text[], 'alta', 'em_desenvolvimento'
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_conformidade_legal')
  AND NOT EXISTS (SELECT 1 FROM public.erp_conformidade_legal WHERE codigo = 'IOF-MUTUO-PJ-DEC6306');

-- ----------------------------------------------------------------------------
-- I) AJUDA "?" (RD-95)
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/financeiro/mutuo', 'financeiro', 'publicado'
FROM (VALUES
 ('mutuo.contrato.criar','Contrato do par','Criar contrato do par','Toque para criar o contrato de empréstimo entre duas empresas do grupo. Não precisa de valor: o valor vem de cada transferência.','Deixa o par pronto para registrar as transferências e as devoluções com as contas bancárias.','Holding empresta para a operacional','Criar um contrato novo para cada PIX — use o mesmo contrato do par.',30),
 ('mutuo.contrato.limite','Contrato do par','Limite (opcional)','Se houver um teto combinado, informe. Em branco = sem limite.','Avisa quando o total emprestado passa do combinado (não trava).','100.000,00','Achar que é o valor do empréstimo — o valor vem das transferências.',31),
 ('mutuo.contrato.prazo','Contrato do par','Prazo de devolução (opcional)','Até quando o dinheiro deve voltar.','Vira o vencimento do saldo a devolver.','31/12/2027','Deixar uma data já passada.',32),
 ('mutuo.contrato.signatarios','Contrato do par','Quem assina (opcional)','Nome de quem assina por cada empresa, como está no contrato.','Se for a mesma pessoa nas duas, o comunicado legal traz o aviso do Código Civil, art. 117.','Sócio-administrador','Deixar em branco quando a mesma pessoa assina pelas duas — o aviso não aparece.',33),
 ('mutuo.contrato.anexo','Contrato do par','Contrato anexado (opcional)','Anexe o contrato assinado, se houver. Não é obrigatório.','Guarda o documento junto do empréstimo para o contador e o jurídico.','contrato-mutuo.pdf','Achar que o sistema trava sem contrato — não trava.',34),
 ('mutuo.transferencia.registrar','Transferência','Registrar transferência','Toque para lançar o PIX/TED de quem empresta para quem recebe.','Lança a saída na conta de quem empresta e a entrada na conta de quem recebe, já pagas, aguardando o extrato; o saldo a devolver sobe.','PIX de 20.000 hoje','Lançar à mão no contas a pagar/receber — isso duplica quando o extrato chega.',35),
 ('mutuo.transferencia.devolucao','Transferência','Registrar devolução','Toque para lançar o dinheiro que volta de quem recebeu para quem emprestou.','Lança a saída e a entrada nas contas escolhidas e abate o saldo a devolver.','Devolução de 5.000','Devolver mais que o saldo — o sistema recusa e explica.',36),
 ('mutuo.transferencia.data','Transferência','Data','O dia em que o dinheiro saiu do banco.','É a data do pagamento e do recebimento e a que casa com o extrato.','06/08/2026','Usar a data de hoje quando o PIX foi em outro dia.',37),
 ('mutuo.transferencia.valor','Transferência','Valor','Quanto foi transferido.','Entra igual nas duas empresas e no saldo a devolver.','20.000,00','Digitar o saldo total em vez do valor desta transferência.',38),
 ('mutuo.transferencia.conta_saida','Transferência','Conta de saída','A conta de onde o dinheiro saiu. Só aparecem contas ativas da empresa que paga.','O lançamento fica nesta conta e casa com o débito do extrato dela.','Banco da holding','Escolher conta de outra empresa — o sistema recusa.',39),
 ('mutuo.transferencia.conta_entrada','Transferência','Conta de entrada','A conta onde o dinheiro entrou. Só aparecem contas ativas da empresa que recebe.','O lançamento fica nesta conta e casa com o crédito do extrato dela.','Banco da operacional','Escolher a conta errada — o extrato não casa.',40),
 ('mutuo.transferencia.extrato','Transferência','Usar o movimento do extrato','Se o PIX já veio no extrato e está pendente, escolha-o aqui.','Liga a transferência ao movimento que já está no extrato, sem criar nada em dobro.','PIX DEBITO 20.000 06/08','Registrar sem escolher o movimento que já está lá — fica para a conciliação ligar depois.',41),
 ('mutuo.transferencia.comprovante','Transferência','Comprovante (opcional)','Anexe o comprovante do PIX/TED, se tiver.','Fica no lançamento e no histórico para o contador.','comprovante-pix.pdf','—',42),
 ('mutuo.transferencia.observacao','Transferência','Observação (opcional)','Algo que ajude a lembrar desta transferência.','Aparece nos lançamentos das duas empresas.','capital de giro de agosto','—',43),
 ('mutuo.transferencia.forma','Transferência','Forma','Como o dinheiro foi: PIX, TED ou transferência entre bancos.','Vai no lançamento das duas empresas e ajuda a conciliação a achar o movimento certo no extrato.','PIX','Escolher PIX quando foi TED — a conciliação ainda acha pelo valor e data, mas a descrição fica errada.',49),
 ('mutuo.transferencia.outra','Transferência','É outra transferência','Marque só quando o sistema avisar que já existe uma transferência igual (mesmo valor, dia e contas) e esta for OUTRA, de verdade.','Sem a marca, o sistema recusa a repetida para o saldo a devolver não dobrar por duplo clique.','dois PIX de 5.000 no mesmo dia','Marcar para "forçar" um registro que já existe — o saldo fica em dobro.',50),
 ('mutuo.comunicado','Comunicado legal','Comunicado legal','Nada a preencher: o sistema gera um comunicado a cada evento (contrato, transferência, devolução) com a base legal.','Registra que a empresa foi informada dos pontos legais (IOF, contrato) — com versão e código de conferência (hash).','Comunicado de 06/08','Achar que o sistema calculou o IOF — não calcula; o contador calcula.',44),
 ('mutuo.comunicado.emitir','Comunicado legal','Emitir de novo','Toque para gerar o comunicado com os dados de hoje.','Útil para mandar ao contador ou ao jurídico um comunicado atualizado. Mesmo conteúdo = mesmo código de conferência.','—','—',45),
 ('mutuo.comunicado.enviado','Comunicado legal','Marcar como enviado','Toque depois de mandar o PDF ao contador ou ao jurídico.','Guarda quem marcou e quando. É opcional e não trava nada.','Enviado ao contador em 10/12','—',46),
 ('mutuo.historico_contador','Histórico para o contador','Histórico para o contador','Nada a preencher: transferências, devoluções, saldo devedor de cada dia e a soma dos saldos do mês, por par de empresas.','Base para o contador calcular o IOF. O sistema não aplica alíquota nem mostra imposto.','Agosto: soma dos saldos diários','Usar como valor de imposto — é só a base.',47),
 ('mutuo.historico_contador.exportar','Histórico para o contador','Baixar PDF / planilha','Toque para baixar o histórico em PDF ou planilha.','Para enviar ao contador.','historico-mutuo.xlsx','—',48)
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO UPDATE SET
  grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem, rota = EXCLUDED.rota, vertical = EXCLUDED.vertical, status = EXCLUDED.status;
