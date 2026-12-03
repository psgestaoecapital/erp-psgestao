-- GE › Financeiro › Permutas 2.0 — PR-2 BANCO: VÍNCULO AO FINANCEIRO POR ITEM (CEO 03/12, URGENTE).
-- Objetivo do CEO: tudo da permuta ligado ao financeiro, MAS cada item só entra no financeiro quando alguém AUTORIZA,
-- com botão por item — o financeiro sempre no controle.
--
-- O que esta migration faz (ADITIVA):
--   1) hub_permuta_vinculo_fin: uma linha por item da permuta (movimento, parcela, aditivo, reajuste, chaves) com a
--      decisão do financeiro: 'pendente' (nasce assim, por gatilho) → 'vinculado' (gerou o título/baixa na GE) ou
--      'nao_vincular' (com motivo). RLS por empresa, escrita só por RPC (fail-closed), REVOKE anon/PUBLIC.
--   2) Gatilhos AFTER INSERT nas tabelas de itens: todo item NOVO nasce 'pendente'. Itens que já existiam entram pela
--      RPC fn_permuta_vinculo_sincronizar, chamada pela tela por quem tem permissão do financeiro (nenhuma linha de
--      empresa real é escrita por esta migration).
--   3) RPCs SECURITY DEFINER com fn__guarda_empresa + permissão do financeiro (a mesma regra de quem lança título na GE:
--      acesso à empresa + categoria sensível 'financeiro' liberada + plano da GE ativo para gerar título):
--        fn_permuta_vinculo_listar(p_company_id, p_permuta_id?, p_decisao?)
--        fn_permuta_vinculo_decidir(p_id, p_decisao, p_motivo, p_titulo_tipo?)
--          'vinculado' CRIA o lançamento no financeiro da GE:
--            · movimento (nota que abateu o saldo) → baixa da nota a receber "por permuta" (compensação: origem_baixa
--              'permuta', SEM conta bancária, SEM entrada em banco), com o vínculo de volta no histórico do título;
--            · parcela em aberto → título a receber/pagar com o vencimento e o valor da parcela;
--            · aditivo fixo sem parcelas → título do saldo em aberto do aditivo;
--            · chaves → reusa fn_permuta_chaves_gerar_titulo (título que já existir é adotado, nunca duplica);
--            · reajuste (índice) → lançamento de atualização monetária (variação), só quando autorizado.
--          'nao_vincular' exige motivo. Desfazer ('pendente' a partir de 'vinculado') = ESTORNA o lançamento — cancela o
--          título (nunca apaga, RD-30) ou devolve só a parte da baixa por permuta — e exige motivo.
--      Todo erro volta em JSON com o POR QUÊ e O QUE FAZER (regra do CEO 01/12).
--   4b) fn_permuta_ficha(p_permuta_id): a ficha da unidade — abas contrato/aditivos e o extrato com saldo corrido.
--   4) fn_permuta_painel(p_company_ids[]): leitura única para a tela (KPIs do grupo e cartão por unidade): contrato em
--      índice e em R$, pago, saldo em índice e em R$ na cotação de hoje (com data e fonte da série), aditivos, a receber
--      por ano, parcelas vencidas, itens aguardando o financeiro, dias para as chaves.
--   5) Campos novos do fichário (todos NULL, aditivos): box e contato da unidade/parte, ordem e "pago por" do aditivo,
--      parcela ligada ao aditivo, parcela n/N e parcela em índice, histórico/acréscimo-desconto/"pago por" e parcela paga
--      no movimento. O CHECK de hub_permuta_movimento.ref_tipo passa a aceitar a nota da GE (nfse_emitida/nfe_emitida/
--      erp_receber) — hoje a tela já oferece a nota da GE "sem digitar" e o CHECK antigo recusava o vínculo.
--   6) "?" (RD-95) de cada campo/ação nova em erp_ajuda_campo.
--
-- RD-26: evolui o modelo hub_permuta* (não recria). RD-30: estorno nunca apaga título. RD-38: prova no corpo da PR
-- (BEGIN…ROLLBACK na DEMO Construtora). Empresa real: nenhuma escrita aqui.
--
-- ## Base legal (RD-104)
-- A baixa "por permuta" é compensação de créditos e débitos entre as mesmas partes (Código Civil, arts. 368 a 380): a nota
-- de serviço que abateu o saldo da permuta é quitada sem movimento de caixa. A atualização monetária pelo índice setorial
-- do contrato está prevista na Lei 10.931/2004, art. 46. Esta migration só MATERIALIZA no financeiro, item a item e com
-- autorização, o que o contrato já pactuou; não cria obrigação tributária nem lançamento fiscal. Confirmar com o
-- contador/jurídico antes do merge.

-- ── 0) Campos novos do fichário (aditivos, NULL) ─────────────────────────────────────────────────────────────────────
ALTER TABLE public.hub_permuta           ADD COLUMN IF NOT EXISTS unidade_box        text;
ALTER TABLE public.hub_permuta_parte     ADD COLUMN IF NOT EXISTS contato            text;
ALTER TABLE public.hub_permuta_aditivo   ADD COLUMN IF NOT EXISTS ordem              integer;
ALTER TABLE public.hub_permuta_aditivo   ADD COLUMN IF NOT EXISTS pago_por           text;
ALTER TABLE public.hub_permuta_parcela   ADD COLUMN IF NOT EXISTS aditivo_id         uuid REFERENCES public.hub_permuta_aditivo(id) ON DELETE SET NULL;
ALTER TABLE public.hub_permuta_parcela   ADD COLUMN IF NOT EXISTS total_parcelas     integer;
ALTER TABLE public.hub_permuta_parcela   ADD COLUMN IF NOT EXISTS valor_indice       numeric;
ALTER TABLE public.hub_permuta_movimento ADD COLUMN IF NOT EXISTS parcela_id         uuid REFERENCES public.hub_permuta_parcela(id) ON DELETE SET NULL;
ALTER TABLE public.hub_permuta_movimento ADD COLUMN IF NOT EXISTS historico          text;
ALTER TABLE public.hub_permuta_movimento ADD COLUMN IF NOT EXISTS acrescimo_desconto numeric;
ALTER TABLE public.hub_permuta_movimento ADD COLUMN IF NOT EXISTS pago_por           text;
CREATE INDEX IF NOT EXISTS ix_permuta_parcela_aditivo ON public.hub_permuta_parcela (aditivo_id) WHERE aditivo_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_permuta_mov_parcela    ON public.hub_permuta_movimento (parcela_id) WHERE parcela_id IS NOT NULL;

-- a nota da GE escolhida "sem digitar" (fn_permuta_notas_disponiveis devolve nfse_emitida/nfe_emitida) passa a ser aceita
ALTER TABLE public.hub_permuta_movimento DROP CONSTRAINT IF EXISTS hub_permuta_movimento_ref_tipo_check;
ALTER TABLE public.hub_permuta_movimento ADD CONSTRAINT hub_permuta_movimento_ref_tipo_check
  CHECK (ref_tipo IS NULL OR ref_tipo IN ('erp_pagar','obra_medicao','estoque_mov','nfse_emitida','nfe_emitida','erp_receber'));

-- ── 1) hub_permuta_vinculo_fin ───────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hub_permuta_vinculo_fin (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  permuta_id    uuid NOT NULL REFERENCES public.hub_permuta(id) ON DELETE CASCADE,
  item_tipo     text NOT NULL CHECK (item_tipo IN ('movimento','parcela','aditivo','reajuste','chaves')),
  item_id       uuid NOT NULL,                       -- id do item (para 'chaves', o próprio permuta_id)
  decisao       text NOT NULL DEFAULT 'pendente' CHECK (decisao IN ('pendente','vinculado','nao_vincular')),
  titulo_tipo   text CHECK (titulo_tipo IS NULL OR titulo_tipo IN ('receber','pagar','baixa_por_permuta')),
  titulo_id     uuid,                                -- erp_receber.id / erp_pagar.id gerado ou baixado
  valor         numeric,                             -- valor do item; na decisão, o valor efetivamente lançado
  decidido_por  uuid,
  decidido_em   timestamptz,
  motivo        text,
  historico     jsonb NOT NULL DEFAULT '[]'::jsonb,  -- trilha de cada decisão/estorno (quem, quando, de→para, motivo)
  criado_em     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hub_permuta_vinculo_fin_item_uq UNIQUE (item_tipo, item_id),
  CONSTRAINT hub_permuta_vinculo_fin_motivo_chk CHECK (decisao <> 'nao_vincular' OR length(btrim(COALESCE(motivo,''))) > 0),
  CONSTRAINT hub_permuta_vinculo_fin_titulo_chk CHECK (decisao <> 'vinculado' OR (titulo_tipo IS NOT NULL AND titulo_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_permuta_vinc_company ON public.hub_permuta_vinculo_fin (company_id, decisao);
CREATE INDEX IF NOT EXISTS ix_permuta_vinc_permuta ON public.hub_permuta_vinculo_fin (permuta_id);
COMMENT ON TABLE public.hub_permuta_vinculo_fin IS
  'Permutas 2.0: decisão do financeiro por item da permuta. Nasce pendente (gatilho); vinculado = gerou título/baixa na '
  'GE; nao_vincular exige motivo. Escrita só pelas RPCs fn_permuta_vinculo_* (SECURITY DEFINER, guarda de empresa e '
  'permissão do financeiro). Estorno nunca apaga título (RD-30).';

ALTER TABLE public.hub_permuta_vinculo_fin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hub_permuta_vinculo_fin FROM PUBLIC, anon, authenticated;
DROP POLICY IF EXISTS permuta_vinculo_fin_sel ON public.hub_permuta_vinculo_fin;
CREATE POLICY permuta_vinculo_fin_sel ON public.hub_permuta_vinculo_fin FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());
GRANT SELECT ON public.hub_permuta_vinculo_fin TO authenticated;
GRANT ALL ON public.hub_permuta_vinculo_fin TO service_role;

-- ── 2) Gatilho: todo item novo nasce 'pendente' ──────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn__permuta_vinculo_nasce()
 RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_tipo text; v_permuta uuid; v_valor numeric;
BEGIN
  IF TG_TABLE_NAME = 'hub_permuta' THEN
    v_tipo := 'chaves'; v_permuta := NEW.id; v_valor := NULL;
  ELSIF TG_TABLE_NAME = 'hub_permuta_movimento' THEN
    v_tipo := 'movimento'; v_permuta := NEW.permuta_id; v_valor := NEW.valor;
  ELSIF TG_TABLE_NAME = 'hub_permuta_parcela' THEN
    v_tipo := 'parcela'; v_permuta := NEW.permuta_id; v_valor := NEW.valor;
  ELSIF TG_TABLE_NAME = 'hub_permuta_aditivo' THEN
    v_tipo := 'aditivo'; v_permuta := NEW.permuta_id; v_valor := NEW.valor;
  ELSIF TG_TABLE_NAME = 'hub_permuta_reajuste' THEN
    v_tipo := 'reajuste'; v_permuta := NEW.permuta_id; v_valor := NEW.valor_reajuste;
  ELSE
    RETURN NEW;
  END IF;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  VALUES (NEW.company_id, v_permuta, v_tipo, NEW.id, v_valor)
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_vinculo_nasce() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_permuta_vinculo_nasce ON public.hub_permuta;
CREATE TRIGGER trg_permuta_vinculo_nasce AFTER INSERT ON public.hub_permuta
  FOR EACH ROW EXECUTE FUNCTION public.fn__permuta_vinculo_nasce();
DROP TRIGGER IF EXISTS trg_permuta_vinculo_nasce ON public.hub_permuta_movimento;
CREATE TRIGGER trg_permuta_vinculo_nasce AFTER INSERT ON public.hub_permuta_movimento
  FOR EACH ROW EXECUTE FUNCTION public.fn__permuta_vinculo_nasce();
DROP TRIGGER IF EXISTS trg_permuta_vinculo_nasce ON public.hub_permuta_parcela;
CREATE TRIGGER trg_permuta_vinculo_nasce AFTER INSERT ON public.hub_permuta_parcela
  FOR EACH ROW EXECUTE FUNCTION public.fn__permuta_vinculo_nasce();
DROP TRIGGER IF EXISTS trg_permuta_vinculo_nasce ON public.hub_permuta_aditivo;
CREATE TRIGGER trg_permuta_vinculo_nasce AFTER INSERT ON public.hub_permuta_aditivo
  FOR EACH ROW EXECUTE FUNCTION public.fn__permuta_vinculo_nasce();
DROP TRIGGER IF EXISTS trg_permuta_vinculo_nasce ON public.hub_permuta_reajuste;
CREATE TRIGGER trg_permuta_vinculo_nasce AFTER INSERT ON public.hub_permuta_reajuste
  FOR EACH ROW EXECUTE FUNCTION public.fn__permuta_vinculo_nasce();

-- ── 3) Helpers internos (o chamador guarda a empresa) ────────────────────────────────────────────────────────────────
-- erro padronizado: código + por quê + o que fazer (regra do CEO 01/12)
CREATE OR REPLACE FUNCTION public.fn__permuta_erro(p_codigo text, p_porque text, p_o_que_fazer text)
 RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('ok', false, 'erro', p_codigo, 'porque', p_porque, 'o_que_fazer', p_o_que_fazer,
                            'mensagem', p_porque || ' ' || p_o_que_fazer);
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_erro(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_erro(text, text, text) TO authenticated, service_role;

-- permissão do financeiro = mesma regra de quem lança título na GE: acesso à empresa + categoria sensível 'financeiro'
-- (as telas de Contas a Pagar/Receber são categoria 'financeiro' no module_catalog). Conexão de serviço e PS admin passam.
CREATE OR REPLACE FUNCTION public.fn__permuta_pode_financeiro(p_company_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN RETURN true; END IF;
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN RETURN false; END IF;
  RETURN COALESCE(public.fn_acesso_categoria_ok(p_company_id, auth.uid(), 'financeiro'), false);
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_pode_financeiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_pode_financeiro(uuid) TO authenticated, service_role;

-- rótulo da unidade: "Ed. Aurora · Apartamento 1601 · Box 12"
CREATE OR REPLACE FUNCTION public.fn__permuta_unidade_rotulo(p_permuta_id uuid)
 RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(NULLIF(concat_ws(' · ', NULLIF(btrim(h.unidade_edificio),''),
           NULLIF(btrim(concat_ws(' ', NULLIF(btrim(h.unidade_tipo),''), NULLIF(btrim(h.unidade_numero),''))),''),
           CASE WHEN NULLIF(btrim(h.unidade_box),'') IS NOT NULL THEN 'Box ' || btrim(h.unidade_box) END), ''), h.ativo_descr)
  FROM public.hub_permuta h WHERE h.id = p_permuta_id;
$function$;
REVOKE ALL ON FUNCTION public.fn__permuta_unidade_rotulo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_unidade_rotulo(uuid) TO authenticated, service_role;

-- ── 4) fn_permuta_vinculo_sincronizar: itens que já existiam entram como 'pendente' (ação de quem é do financeiro) ────
CREATE OR REPLACE FUNCTION public.fn_permuta_vinculo_sincronizar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_n int := 0; v_k int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__permuta_pode_financeiro(p_company_id) THEN
    RETURN public.fn__permuta_erro('sem_permissao_financeiro',
      'Só quem tem acesso ao financeiro desta empresa decide o que vai para o financeiro.',
      'Peça ao responsável da empresa para liberar a área Financeiro no seu acesso (Acessos › Funções).');
  END IF;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT h.company_id, h.id, 'chaves', h.id, NULL FROM public.hub_permuta h
   WHERE h.company_id = p_company_id AND h.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT m.company_id, m.permuta_id, 'movimento', m.id, m.valor FROM public.hub_permuta_movimento m
    JOIN public.hub_permuta h ON h.id = m.permuta_id AND h.deleted_at IS NULL
   WHERE m.company_id = p_company_id AND m.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT p.company_id, p.permuta_id, 'parcela', p.id, p.valor FROM public.hub_permuta_parcela p
    JOIN public.hub_permuta h ON h.id = p.permuta_id AND h.deleted_at IS NULL
   WHERE p.company_id = p_company_id AND p.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT a.company_id, a.permuta_id, 'aditivo', a.id, a.valor FROM public.hub_permuta_aditivo a
    JOIN public.hub_permuta h ON h.id = a.permuta_id AND h.deleted_at IS NULL
   WHERE a.company_id = p_company_id AND a.deleted_at IS NULL
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  INSERT INTO public.hub_permuta_vinculo_fin (company_id, permuta_id, item_tipo, item_id, valor)
  SELECT r.company_id, r.permuta_id, 'reajuste', r.id, r.valor_reajuste FROM public.hub_permuta_reajuste r
    JOIN public.hub_permuta h ON h.id = r.permuta_id AND h.deleted_at IS NULL
   WHERE r.company_id = p_company_id
  ON CONFLICT (item_tipo, item_id) DO NOTHING;
  GET DIAGNOSTICS v_k = ROW_COUNT; v_n := v_n + v_k;
  RETURN jsonb_build_object('ok', true, 'novos_pendentes', v_n);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_vinculo_sincronizar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_vinculo_sincronizar(uuid) TO authenticated, service_role;

-- ── 5) fn_permuta_vinculo_listar ─────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_vinculo_listar(
  p_company_id uuid, p_permuta_id uuid DEFAULT NULL, p_decisao text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_itens jsonb; v_tot jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__permuta_pode_financeiro(p_company_id) THEN
    RETURN public.fn__permuta_erro('sem_permissao_financeiro',
      'Só quem tem acesso ao financeiro desta empresa vê e decide os itens que vão para o financeiro.',
      'Peça ao responsável da empresa para liberar a área Financeiro no seu acesso (Acessos › Funções).');
  END IF;
  IF p_decisao IS NOT NULL AND p_decisao NOT IN ('pendente','vinculado','nao_vincular') THEN
    RETURN public.fn__permuta_erro('decisao_invalida', 'O filtro de decisão precisa ser pendente, vinculado ou não vincular.',
      'Escolha um dos três filtros na tela.');
  END IF;

  WITH base AS (
    SELECT v.*, h.contratante, h.lado_chaves, h.data_prevista_chaves,
           -- chaves ainda não decididas: mostra o saldo de hoje (o título nasce com ele)
           CASE WHEN v.item_tipo = 'chaves' AND v.decisao <> 'vinculado'
                THEN (SELECT sc.saldo_reais FROM public.fn__permuta_saldo_chaves(h.id) sc LIMIT 1) ELSE v.valor END AS valor_atual,
           public.fn__permuta_unidade_rotulo(h.id) AS unidade,
           CASE v.item_tipo
             WHEN 'movimento' THEN (SELECT concat_ws(' · ', COALESCE(NULLIF(btrim(m.historico),''),
                    CASE m.tipo WHEN 'servico' THEN 'Nota de serviço' WHEN 'material' THEN 'Material'
                                WHEN 'dinheiro' THEN 'Pagamento em dinheiro' ELSE 'Imóvel' END),
                    NULLIF(btrim(m.num_nota),''), ad.descricao)
                  FROM public.hub_permuta_movimento m LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = m.aditivo_id
                  WHERE m.id = v.item_id)
             WHEN 'parcela' THEN (SELECT concat_ws(' · ', COALESCE(NULLIF(btrim(p.descricao),''),
                    initcap(p.tipo) || COALESCE(' ' || p.numero || COALESCE('/' || p.total_parcelas, ''), '')), ad.descricao)
                  FROM public.hub_permuta_parcela p LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = p.aditivo_id
                  WHERE p.id = v.item_id)
             WHEN 'aditivo' THEN (SELECT a.descricao FROM public.hub_permuta_aditivo a WHERE a.id = v.item_id)
             WHEN 'reajuste' THEN (SELECT 'Atualização monetária ' || to_char(r.competencia, 'MM/YYYY')
                  FROM public.hub_permuta_reajuste r WHERE r.id = v.item_id)
             ELSE 'Saldo das chaves' END AS item_descr,
           CASE v.item_tipo
             WHEN 'movimento' THEN (SELECT m.data FROM public.hub_permuta_movimento m WHERE m.id = v.item_id)
             WHEN 'parcela'   THEN (SELECT p.vencimento FROM public.hub_permuta_parcela p WHERE p.id = v.item_id)
             WHEN 'aditivo'   THEN (SELECT a.data_base FROM public.hub_permuta_aditivo a WHERE a.id = v.item_id)
             WHEN 'reajuste'  THEN (SELECT r.competencia FROM public.hub_permuta_reajuste r WHERE r.id = v.item_id)
             ELSE h.data_prevista_chaves END AS item_data,
           CASE v.item_tipo
             WHEN 'movimento' THEN NOT EXISTS (SELECT 1 FROM public.hub_permuta_movimento m WHERE m.id = v.item_id AND m.deleted_at IS NULL)
             WHEN 'parcela'   THEN NOT EXISTS (SELECT 1 FROM public.hub_permuta_parcela p WHERE p.id = v.item_id AND p.deleted_at IS NULL)
             WHEN 'aditivo'   THEN NOT EXISTS (SELECT 1 FROM public.hub_permuta_aditivo a WHERE a.id = v.item_id AND a.deleted_at IS NULL)
             WHEN 'reajuste'  THEN NOT EXISTS (SELECT 1 FROM public.hub_permuta_reajuste r WHERE r.id = v.item_id)
             ELSE false END AS item_excluido,
           (SELECT p.baixada FROM public.hub_permuta_parcela p WHERE v.item_tipo = 'parcela' AND p.id = v.item_id) AS parcela_baixada,
           COALESCE(rc.descricao, pg.descricao) AS titulo_descricao,
           COALESCE(rc.status, pg.status)::text AS titulo_status,
           COALESCE(rc.valor, pg.valor) AS titulo_valor,
           COALESCE(rc.data_vencimento, pg.data_vencimento) AS titulo_vencimento,
           COALESCE(rc.numero_documento, pg.numero_documento, rc.numero_nf, pg.numero_nf)::text AS titulo_numero,
           (SELECT COALESCE(u.full_name, u.email) FROM public.users u WHERE u.id = v.decidido_por) AS decidido_por_nome
      FROM public.hub_permuta_vinculo_fin v
      JOIN public.hub_permuta h ON h.id = v.permuta_id AND h.deleted_at IS NULL
      LEFT JOIN public.erp_receber rc ON rc.id = v.titulo_id AND v.titulo_tipo IN ('receber','baixa_por_permuta')
      LEFT JOIN public.erp_pagar   pg ON pg.id = v.titulo_id AND v.titulo_tipo = 'pagar'
     WHERE v.company_id = p_company_id
       AND (p_permuta_id IS NULL OR v.permuta_id = p_permuta_id)
       AND (p_decisao IS NULL OR v.decisao = p_decisao)
  ), vivos AS (
    -- item excluído some da fila enquanto pendente; se já foi vinculado, continua visível para o financeiro estornar
    SELECT * FROM base WHERE NOT item_excluido OR decisao = 'vinculado'
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'id', id, 'permuta_id', permuta_id, 'unidade', unidade, 'contratante', contratante,
      'item_tipo', item_tipo, 'item_id', item_id, 'item_descr', item_descr, 'item_data', item_data,
      'item_excluido', item_excluido, 'parcela_baixada', parcela_baixada,
      'vencida', (item_tipo = 'parcela' AND NOT COALESCE(parcela_baixada, false) AND item_data < current_date),
      'valor', round(valor_atual, 2), 'decisao', decisao, 'motivo', motivo,
      'titulo_tipo', titulo_tipo, 'titulo_id', titulo_id, 'titulo_descricao', titulo_descricao,
      'titulo_status', titulo_status, 'titulo_valor', round(titulo_valor, 2), 'titulo_vencimento', titulo_vencimento,
      'titulo_numero', titulo_numero, 'titulo_rota',
        CASE WHEN titulo_tipo = 'pagar' THEN '/dashboard/financeiro/pagar'
             WHEN titulo_tipo IN ('receber','baixa_por_permuta') THEN '/dashboard/financeiro/receber' END,
      'lado_chaves', lado_chaves,
      'decidido_por', decidido_por_nome, 'decidido_em', decidido_em, 'criado_em', criado_em)
      ORDER BY unidade, item_data NULLS LAST, criado_em), '[]'::jsonb),
    jsonb_build_object(
      'pendentes',        count(*) FILTER (WHERE decisao = 'pendente'),
      'pendentes_valor',  round(COALESCE(sum(valor_atual) FILTER (WHERE decisao = 'pendente'), 0), 2),
      'vinculados',       count(*) FILTER (WHERE decisao = 'vinculado'),
      'vinculados_valor', round(COALESCE(sum(valor) FILTER (WHERE decisao = 'vinculado'), 0), 2),
      'nao_vincular',     count(*) FILTER (WHERE decisao = 'nao_vincular'))
    INTO v_itens, v_tot
  FROM vivos;
  RETURN jsonb_build_object('ok', true, 'itens', v_itens, 'totais', v_tot);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_vinculo_listar(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_vinculo_listar(uuid, uuid, text) TO authenticated, service_role;

-- ── 6) fn_permuta_vinculo_decidir ────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_vinculo_decidir(
  p_id uuid, p_decisao text, p_motivo text DEFAULT NULL, p_titulo_tipo text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v   public.hub_permuta_vinculo_fin%ROWTYPE;
  h   public.hub_permuta%ROWTYPE;
  m   public.hub_permuta_movimento%ROWTYPE;
  pc  public.hub_permuta_parcela%ROWTYPE;
  ad  public.hub_permuta_aditivo%ROWTYPE;
  rj  public.hub_permuta_reajuste%ROWTYPE;
  v_motivo text := NULLIF(btrim(COALESCE(p_motivo,'')), '');
  v_lado text; v_unid text; v_desc text; v_ref text; v_venc date; v_valor numeric; v_status text;
  v_titulo uuid; v_tab text; v_rec record; v_n int; v_res jsonb; v_email text;
  v_pago numeric; v_novo_pago numeric; v_hist jsonb;
BEGIN
  SELECT * INTO v FROM public.hub_permuta_vinculo_fin WHERE id = p_id FOR UPDATE;
  IF v.id IS NULL THEN
    RETURN public.fn__permuta_erro('vinculo_nao_encontrado', 'Este item não está mais na lista do financeiro.',
      'Atualize a tela; se o item foi excluído da permuta, ele saiu da fila.');
  END IF;
  PERFORM public.fn__guarda_empresa(v.company_id);
  IF NOT public.fn__permuta_pode_financeiro(v.company_id) THEN
    RETURN public.fn__permuta_erro('sem_permissao_financeiro',
      'Só quem tem acesso ao financeiro desta empresa decide o que vai para o financeiro.',
      'Peça ao responsável da empresa para liberar a área Financeiro no seu acesso (Acessos › Funções).');
  END IF;
  IF p_decisao NOT IN ('pendente','vinculado','nao_vincular') THEN
    RETURN public.fn__permuta_erro('decisao_invalida', 'A decisão precisa ser: enviar ao financeiro, não vincular ou desfazer.',
      'Use um dos botões do item.');
  END IF;
  IF p_titulo_tipo IS NOT NULL AND p_titulo_tipo NOT IN ('receber','pagar') THEN
    RETURN public.fn__permuta_erro('lado_invalido', 'O título só pode ser a receber ou a pagar.', 'Escolha "a receber" ou "a pagar".');
  END IF;
  SELECT * INTO h FROM public.hub_permuta WHERE id = v.permuta_id;
  IF h.id IS NULL OR h.deleted_at IS NOT NULL THEN
    RETURN public.fn__permuta_erro('permuta_excluida', 'A permuta deste item foi excluída.', 'Nada a decidir: o item saiu da fila.');
  END IF;
  v_unid  := public.fn__permuta_unidade_rotulo(h.id);
  v_email := public.fn_user_email_atual();

  -- mesma decisão de novo = nada muda (idempotente)
  IF p_decisao = v.decisao THEN
    RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', v.decisao, 'titulo_tipo', v.titulo_tipo,
      'titulo_id', v.titulo_id, 'idempotente', true);
  END IF;

  -- ── NÃO VINCULAR ────────────────────────────────────────────────────────────────────────────────────────────────────
  IF p_decisao = 'nao_vincular' THEN
    IF v.decisao = 'vinculado' THEN
      RETURN public.fn__permuta_erro('desfaca_antes', 'Este item já gerou um lançamento no financeiro.',
        'Primeiro clique em "Desfazer" (estorna o lançamento) e depois marque "Não vincular".');
    END IF;
    IF v_motivo IS NULL THEN
      RETURN public.fn__permuta_erro('motivo_obrigatorio', 'Para não levar um item ao financeiro é preciso dizer o motivo.',
        'Escreva o motivo (ex.: "já lançado à mão no financeiro", "histórico anterior ao sistema").');
    END IF;
    UPDATE public.hub_permuta_vinculo_fin SET decisao = 'nao_vincular', motivo = v_motivo, titulo_tipo = NULL,
      titulo_id = NULL, decidido_por = auth.uid(), decidido_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por', auth.uid(), 'email', v_email,
        'de', v.decisao, 'para', 'nao_vincular', 'motivo', v_motivo))
     WHERE id = v.id;
    RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', 'nao_vincular');
  END IF;

  -- ── DESFAZER (volta a pendente) ─────────────────────────────────────────────────────────────────────────────────────
  IF p_decisao = 'pendente' THEN
    IF v_motivo IS NULL THEN
      RETURN public.fn__permuta_erro('motivo_obrigatorio', 'Desfazer uma decisão do financeiro exige o motivo (fica no histórico).',
        'Escreva por que está desfazendo (ex.: "valor errado na nota").');
    END IF;
    IF v.decisao = 'vinculado' THEN
      IF v.titulo_tipo = 'baixa_por_permuta' THEN
        -- estorna SÓ a parte baixada por permuta; o título continua existindo (RD-30)
        SELECT * INTO v_rec FROM public.erp_receber WHERE id = v.titulo_id FOR UPDATE;
        IF v_rec.id IS NULL OR v_rec.deleted_at IS NOT NULL OR v_rec.status = 'cancelado' THEN
          RETURN public.fn__permuta_erro('titulo_indisponivel', 'A nota a receber desta baixa foi excluída ou cancelada no financeiro.',
            'Restaure a nota em Receitas a Receber ou fale com o financeiro antes de desfazer.');
        END IF;
        v_pago := COALESCE(v_rec.valor_pago, 0);
        IF v_pago + 0.005 < COALESCE(v.valor, 0) THEN
          RETURN public.fn__permuta_erro('baixa_ja_estornada', 'A nota já não tem o valor baixado por permuta (alguém estornou no financeiro).',
            'Confira a nota em Receitas a Receber; se estiver certa, marque "Não vincular" com o motivo.');
        END IF;
        v_novo_pago := round(v_pago - COALESCE(v.valor, 0), 2);
        UPDATE public.erp_receber SET
          valor_pago     = v_novo_pago,
          status         = CASE WHEN v_novo_pago <= 0 THEN 'aberto' ELSE 'parcial' END,
          data_pagamento = CASE WHEN v_novo_pago <= 0 THEN NULL ELSE data_pagamento END,
          origem_baixa   = CASE WHEN v_novo_pago <= 0 THEN NULL ELSE origem_baixa END,
          observacoes    = COALESCE(observacoes, '') || format(' [ESTORNO DA BAIXA POR PERMUTA %s: R$%s · %s · motivo: %s]',
                             to_char(current_date, 'DD/MM'), trim(to_char(v.valor, 'FM999999990.00')), v_unid, v_motivo),
          updated_at     = now()
         WHERE id = v_rec.id;
        INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
        VALUES (v_rec.id, v_email, 'ESTORNOU_BAIXA_PERMUTA',
          jsonb_build_object('motivo', v_motivo, 'valor_estornado', v.valor, 'vinculo_id', v.id, 'permuta_id', v.permuta_id), 'erp_receber');
      ELSE
        v_tab := CASE WHEN v.titulo_tipo = 'pagar' THEN 'erp_pagar' ELSE 'erp_receber' END;
        IF v_tab = 'erp_pagar' THEN
          SELECT id, status, valor_pago, deleted_at INTO v_rec FROM public.erp_pagar WHERE id = v.titulo_id FOR UPDATE;
        ELSE
          SELECT id, status, valor_pago, deleted_at INTO v_rec FROM public.erp_receber WHERE id = v.titulo_id FOR UPDATE;
        END IF;
        IF v_rec.id IS NOT NULL AND v_rec.deleted_at IS NULL AND v_rec.status::text <> 'cancelado' THEN
          IF COALESCE(v_rec.valor_pago, 0) > 0 OR v_rec.status::text IN ('pago','parcial') THEN
            RETURN public.fn__permuta_erro('titulo_com_baixa', 'O título deste item já tem recebimento/pagamento lançado no financeiro.',
              'Estorne a baixa em ' || CASE WHEN v_tab = 'erp_pagar' THEN 'Despesas a Pagar' ELSE 'Receitas a Receber' END
              || ' e depois clique em "Desfazer" aqui.');
          END IF;
          -- estorno = cancela o título (nunca apaga) e libera a referência para um novo envio
          IF v_tab = 'erp_pagar' THEN
            UPDATE public.erp_pagar SET status = 'cancelado',
              observacoes = COALESCE(observacoes || E'\n', '') || format('Estornado pela Permuta (%s) em %s: %s', v_unid, to_char(current_date,'DD/MM/YYYY'), v_motivo),
              ref_externa_id = CASE WHEN ref_externa_id IS NOT NULL THEN ref_externa_id || ':estornado:' || extract(epoch FROM clock_timestamp())::bigint END,
              updated_at = now()
             WHERE id = v_rec.id;
          ELSE
            UPDATE public.erp_receber SET status = 'cancelado',
              observacoes = COALESCE(observacoes || E'\n', '') || format('Estornado pela Permuta (%s) em %s: %s', v_unid, to_char(current_date,'DD/MM/YYYY'), v_motivo),
              ref_externa_id = CASE WHEN ref_externa_id IS NOT NULL THEN ref_externa_id || ':estornado:' || extract(epoch FROM clock_timestamp())::bigint END,
              updated_at = now()
             WHERE id = v_rec.id;
          END IF;
          INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
          VALUES (v_rec.id, v_email, 'ESTORNOU_TITULO_PERMUTA',
            jsonb_build_object('motivo', v_motivo, 'vinculo_id', v.id, 'permuta_id', v.permuta_id, 'item_tipo', v.item_tipo), v_tab);
        END IF;
      END IF;
    END IF;
    UPDATE public.hub_permuta_vinculo_fin SET decisao = 'pendente', motivo = v_motivo, titulo_tipo = NULL, titulo_id = NULL,
      decidido_por = auth.uid(), decidido_em = now(),
      historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por', auth.uid(), 'email', v_email,
        'de', v.decisao, 'para', 'pendente', 'motivo', v_motivo, 'titulo_tipo', v.titulo_tipo, 'titulo_id', v.titulo_id,
        'valor', v.valor))
     WHERE id = v.id;
    RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', 'pendente', 'estornado', v.decisao = 'vinculado');
  END IF;

  -- ── VINCULAR ────────────────────────────────────────────────────────────────────────────────────────────────────────
  -- gerar título na GE: mesma regra da GE (plano da Gestão Empresarial ativo)
  IF v.item_tipo <> 'movimento' AND NOT EXISTS (SELECT 1 FROM public.tenant_subscriptions
       WHERE company_id = v.company_id AND plan_id = 'v15_gestao_empresarial_pro' AND status = 'active') THEN
    RETURN public.fn__permuta_erro('sem_plano_ge', 'Esta empresa não tem o plano da Gestão Empresarial ativo, então não há financeiro para receber o título.',
      'Ative o plano da Gestão Empresarial para a empresa ou marque "Não vincular" com o motivo.');
  END IF;
  v_lado := COALESCE(p_titulo_tipo, CASE WHEN h.lado_chaves = 'a_pagar' THEN 'pagar' ELSE 'receber' END);

  IF v.item_tipo = 'movimento' THEN
    SELECT * INTO m FROM public.hub_permuta_movimento WHERE id = v.item_id;
    IF m.id IS NULL OR m.deleted_at IS NOT NULL THEN
      RETURN public.fn__permuta_erro('item_excluido', 'Este lançamento foi excluído da permuta.', 'Nada a enviar: atualize a tela.');
    END IF;
    IF COALESCE(m.valor, 0) <= 0 THEN
      RETURN public.fn__permuta_erro('valor_zerado', 'O lançamento está com valor zero.', 'Corrija o valor na ficha da unidade antes de enviar.');
    END IF;
    -- acha a nota a receber da GE: pela nota escolhida na tela; senão pelo número da nota
    IF m.ref_tipo = 'nfse_emitida' AND m.ref_id IS NOT NULL THEN
      SELECT * INTO v_rec FROM public.erp_receber
       WHERE company_id = v.company_id AND nfse_id = m.ref_id AND deleted_at IS NULL AND status <> 'cancelado'
       ORDER BY created_at LIMIT 1;
    ELSIF m.ref_tipo = 'erp_receber' AND m.ref_id IS NOT NULL THEN
      SELECT * INTO v_rec FROM public.erp_receber
       WHERE company_id = v.company_id AND id = m.ref_id AND deleted_at IS NULL AND status <> 'cancelado';
    ELSIF NULLIF(regexp_replace(COALESCE(m.num_nota,''), '\D', '', 'g'), '') IS NOT NULL THEN
      SELECT count(*) INTO v_n FROM public.erp_receber
       WHERE company_id = v.company_id AND deleted_at IS NULL AND status <> 'cancelado'
         AND regexp_replace(COALESCE(numero_nf, numero_documento, ''), '\D', '', 'g') = regexp_replace(m.num_nota, '\D', '', 'g');
      IF v_n > 1 THEN
        RETURN public.fn__permuta_erro('nota_ambigua', format('Há %s títulos a receber com o número da nota %s.', v_n, m.num_nota),
          'Edite o lançamento na ficha e escolha a nota da GE pela busca ("nota da GE"), para o sistema saber qual baixar.');
      END IF;
      SELECT * INTO v_rec FROM public.erp_receber
       WHERE company_id = v.company_id AND deleted_at IS NULL AND status <> 'cancelado'
         AND regexp_replace(COALESCE(numero_nf, numero_documento, ''), '\D', '', 'g') = regexp_replace(m.num_nota, '\D', '', 'g')
       LIMIT 1;
    END IF;
    IF v_rec.id IS NULL THEN
      RETURN public.fn__permuta_erro('nota_sem_titulo',
        format('A nota %s não tem título a receber no financeiro para ser baixada por permuta.', COALESCE(m.num_nota, '(sem número)')),
        'Lance a nota em Receitas a Receber (ou emita a NFS-e pela GE) e clique de novo; se a nota não passa pelo financeiro, marque "Não vincular" com o motivo.');
    END IF;
    v_valor := round(LEAST(m.valor, GREATEST(v_rec.valor - COALESCE(v_rec.valor_pago, 0), 0)), 2);
    IF v_valor <= 0 THEN
      RETURN public.fn__permuta_erro('titulo_ja_quitado', 'A nota a receber já está quitada no financeiro.',
        'Se ela foi quitada por esta permuta à mão, marque "Não vincular" com o motivo "já baixada no financeiro".');
    END IF;
    UPDATE public.erp_receber SET
      valor_pago      = round(COALESCE(valor_pago, 0) + v_valor, 2),
      status          = CASE WHEN round(COALESCE(valor_pago, 0) + v_valor, 2) >= valor - 0.01 THEN 'pago' ELSE 'parcial' END,
      data_pagamento  = COALESCE(m.data, current_date),
      forma_pagamento = 'Permuta',
      origem_baixa    = COALESCE(origem_baixa, 'permuta'),
      baixado_por     = COALESCE(baixado_por, auth.uid()),
      observacoes     = COALESCE(observacoes, '') || format(' [BAIXA POR PERMUTA %s: R$%s · %s · sem entrada em banco · vínculo %s]',
                          to_char(COALESCE(m.data, current_date), 'DD/MM'), trim(to_char(v_valor, 'FM999999990.00')), v_unid, v.id),
      updated_at      = now()
     WHERE id = v_rec.id;
    INSERT INTO public.erp_lancamento_log (lancamento_id, user_email, acao, campos_alterados, tabela_origem)
    VALUES (v_rec.id, v_email, 'BAIXA_POR_PERMUTA',
      jsonb_build_object('valor', v_valor, 'vinculo_id', v.id, 'permuta_id', v.permuta_id, 'movimento_id', m.id,
                         'conta_bancaria', NULL), 'erp_receber');
    v_titulo := v_rec.id; v_lado := 'baixa_por_permuta';

  ELSIF v.item_tipo = 'chaves' THEN
    IF h.lado_chaves IS NULL AND p_titulo_tipo IS NOT NULL THEN
      UPDATE public.hub_permuta SET lado_chaves = CASE WHEN p_titulo_tipo = 'pagar' THEN 'a_pagar' ELSE 'a_receber' END,
        atualizado_em = now() WHERE id = h.id;
    END IF;
    v_res := public.fn_permuta_chaves_gerar_titulo(h.id);
    IF COALESCE((v_res->>'ok')::boolean, false) THEN
      v_titulo := (v_res->>'titulo_id')::uuid; v_valor := (v_res->>'valor')::numeric;
    ELSIF v_res->>'erro' = 'titulo_ja_gerado' AND v_res->>'titulo_id' IS NOT NULL THEN
      -- título das chaves já gerado pelo botão antigo: adota (nunca duplica)
      v_titulo := (v_res->>'titulo_id')::uuid;
      SELECT valor INTO v_valor FROM public.erp_receber WHERE id = v_titulo;
      IF v_valor IS NULL THEN SELECT valor INTO v_valor FROM public.erp_pagar WHERE id = v_titulo; END IF;
    ELSIF v_res->>'erro' = 'lado_nao_definido' THEN
      RETURN public.fn__permuta_erro('lado_nao_definido', 'O sistema não adivinha se o saldo das chaves é a receber ou a pagar.',
        'Escolha "a receber" ou "a pagar" no botão do item e envie de novo.');
    ELSIF v_res->>'erro' = 'sem_indice_vigente' THEN
      RETURN public.fn__permuta_erro('sem_indice_vigente', 'Não há número-índice vigente para calcular o saldo das chaves.',
        'Lance o índice do mês em "Índices" e envie de novo.');
    ELSIF v_res->>'erro' = 'sem_saldo_chaves' THEN
      RETURN public.fn__permuta_erro('sem_saldo_chaves', 'Não há saldo a liquidar nas chaves desta unidade.',
        'Se a unidade está quitada, marque "Não vincular" com o motivo "quitada".');
    ELSIF v_res->>'erro' = 'sem_vencimento_chaves' THEN
      RETURN public.fn__permuta_erro('sem_vencimento_chaves', 'A data das chaves não foi informada.',
        'Informe a data prevista das chaves na ficha da unidade e envie de novo.');
    ELSE
      RETURN public.fn__permuta_erro(COALESCE(v_res->>'erro', 'falha_chaves'), 'Não foi possível gerar o título das chaves.',
        'Confira os dados das chaves na ficha da unidade e tente de novo.');
    END IF;
    v_lado := CASE WHEN EXISTS (SELECT 1 FROM public.erp_pagar WHERE id = v_titulo) THEN 'pagar' ELSE 'receber' END;

  ELSE
    -- parcela / aditivo / reajuste → um título novo na GE
    IF v.item_tipo = 'parcela' THEN
      SELECT * INTO pc FROM public.hub_permuta_parcela WHERE id = v.item_id;
      IF pc.id IS NULL OR pc.deleted_at IS NOT NULL THEN
        RETURN public.fn__permuta_erro('item_excluido', 'Esta parcela foi excluída da permuta.', 'Nada a enviar: atualize a tela.');
      END IF;
      IF pc.baixada THEN
        RETURN public.fn__permuta_erro('parcela_ja_quitada', 'Esta parcela já está quitada na permuta (pagamento anterior ao vínculo).',
          'Se o recebimento já está no financeiro, marque "Não vincular" com o motivo "já recebida"; senão, desmarque a baixa da parcela na ficha e envie de novo.');
      END IF;
      SELECT * INTO ad FROM public.hub_permuta_aditivo WHERE id = pc.aditivo_id;
      v_valor := round(pc.valor, 2); v_venc := pc.vencimento; v_status := 'aberto';
      v_desc := format('Permuta %s · %s', v_unid, concat_ws(' · ', COALESCE(NULLIF(btrim(pc.descricao),''),
                  'Parcela ' || COALESCE(pc.numero::text, '') || COALESCE('/' || pc.total_parcelas, '')), ad.descricao));
    ELSIF v.item_tipo = 'aditivo' THEN
      SELECT * INTO ad FROM public.hub_permuta_aditivo WHERE id = v.item_id;
      IF ad.id IS NULL OR ad.deleted_at IS NOT NULL THEN
        RETURN public.fn__permuta_erro('item_excluido', 'Este aditivo foi excluído da permuta.', 'Nada a enviar: atualize a tela.');
      END IF;
      IF ad.tipo = 'indexado' THEN
        RETURN public.fn__permuta_erro('aditivo_indexado', 'Aditivo indexado soma no saldo do contrato em índice e vai ao financeiro junto com o saldo das chaves.',
          'Envie o item "Saldo das chaves" desta unidade; para este aditivo, marque "Não vincular" com o motivo "entra pelas chaves".');
      END IF;
      IF EXISTS (SELECT 1 FROM public.hub_permuta_parcela WHERE aditivo_id = ad.id AND deleted_at IS NULL) THEN
        RETURN public.fn__permuta_erro('aditivo_com_parcelas', 'Este aditivo tem parcelas: cada parcela vai ao financeiro com o próprio vencimento.',
          'Envie as parcelas do aditivo uma a uma e marque este item como "Não vincular" com o motivo "vai pelas parcelas".');
      END IF;
      v_valor := round(ad.valor - COALESCE((SELECT sum(mm.valor) FROM public.hub_permuta_movimento mm
                   WHERE mm.aditivo_id = ad.id AND mm.deleted_at IS NULL), 0), 2);
      IF v_valor <= 0 THEN
        RETURN public.fn__permuta_erro('aditivo_quitado', 'Este aditivo já está quitado: não há saldo para lançar.',
          'Marque "Não vincular" com o motivo "aditivo quitado".');
      END IF;
      v_venc := GREATEST(COALESCE(ad.data_base, current_date), current_date); v_status := 'aberto';
      v_desc := format('Permuta %s · %s (saldo)', v_unid, ad.descricao);
    ELSE
      SELECT * INTO rj FROM public.hub_permuta_reajuste WHERE id = v.item_id;
      IF rj.id IS NULL THEN
        RETURN public.fn__permuta_erro('item_excluido', 'Este reajuste foi excluído da permuta.', 'Nada a enviar: atualize a tela.');
      END IF;
      IF COALESCE(rj.valor_reajuste, 0) = 0 THEN
        RETURN public.fn__permuta_erro('nada_a_lancar', 'O reajuste deste mês é zero.', 'Marque "Não vincular" com o motivo "reajuste zero".');
      END IF;
      v_valor := round(abs(rj.valor_reajuste), 2);
      IF rj.valor_reajuste < 0 THEN v_lado := CASE WHEN v_lado = 'pagar' THEN 'receber' ELSE 'pagar' END; END IF;
      v_venc := COALESCE(h.data_prevista_chaves, (date_trunc('month', rj.competencia) + interval '1 month - 1 day')::date);
      v_status := CASE WHEN v_lado = 'receber' THEN 'previsto' ELSE 'aberto' END;
      v_desc := format('Permuta %s · atualização monetária %s %s', v_unid, COALESCE(h.indice_reajuste, ''), to_char(rj.competencia, 'MM/YYYY'));
    END IF;

    v_ref := 'vinculo:' || v.id;
    IF v_lado = 'pagar' THEN
      INSERT INTO public.erp_pagar (company_id, fornecedor_id, fornecedor_nome, descricao, categoria, valor, data_emissao,
        data_vencimento, data_competencia, status, observacoes, ref_externa_id, ref_externa_sistema)
      VALUES (v.company_id, NULL, NULLIF(btrim(h.contratante),''), left(v_desc, 250), 'Permuta', v_valor, current_date,
        v_venc, date_trunc('month', v_venc)::date, v_status,
        format('Lançado pela Permuta (%s) com autorização do financeiro · vínculo %s', v_unid, v.id), v_ref, 'permuta_vinculo')
      RETURNING id INTO v_titulo;
    ELSE
      INSERT INTO public.erp_receber (company_id, cliente_id, cliente_nome, descricao, categoria, valor, data_emissao,
        data_vencimento, data_competencia, status, observacoes, ref_externa_id, ref_externa_sistema)
      VALUES (v.company_id, NULL, NULLIF(btrim(h.contratante),''), left(v_desc, 250), 'Permuta', v_valor, current_date,
        v_venc, date_trunc('month', v_venc)::date, v_status,
        format('Lançado pela Permuta (%s) com autorização do financeiro · vínculo %s', v_unid, v.id), v_ref, 'permuta_vinculo')
      RETURNING id INTO v_titulo;
    END IF;
  END IF;

  UPDATE public.hub_permuta_vinculo_fin SET decisao = 'vinculado', titulo_tipo = v_lado, titulo_id = v_titulo,
    valor = COALESCE(v_valor, valor), motivo = v_motivo, decidido_por = auth.uid(), decidido_em = now(),
    historico = historico || jsonb_build_array(jsonb_build_object('em', now(), 'por', auth.uid(), 'email', v_email,
      'de', v.decisao, 'para', 'vinculado', 'titulo_tipo', v_lado, 'titulo_id', v_titulo, 'valor', v_valor, 'motivo', v_motivo))
   WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'id', v.id, 'decisao', 'vinculado', 'titulo_tipo', v_lado, 'titulo_id', v_titulo,
    'valor', v_valor, 'tabela', CASE WHEN v_lado = 'pagar' THEN 'erp_pagar' ELSE 'erp_receber' END);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_vinculo_decidir(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_vinculo_decidir(uuid, text, text, text) TO authenticated, service_role;

-- ── 7) fn_permuta_painel: KPIs do grupo + cartão/ficha por unidade (uma chamada) ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_permuta_painel(p_company_ids uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_allowed uuid[]; v_out jsonb;
BEGIN
  SELECT array_agg(c) INTO v_allowed FROM unnest(COALESCE(p_company_ids, '{}')) c
   WHERE public.is_admin() OR c IN (SELECT public.get_user_company_ids());
  IF v_allowed IS NULL OR cardinality(v_allowed) = 0 THEN
    RETURN public.fn__permuta_erro('sem_acesso_empresa', 'Você não tem acesso às empresas escolhidas.',
      'Escolha outra empresa no topo da tela ou peça acesso ao responsável.');
  END IF;

  WITH h AS (
    SELECT pm.*, coalesce(ce.nome_fantasia, ce.razao_social) emp_nome,
           public.fn__permuta_unidade_rotulo(pm.id) unidade
      FROM public.hub_permuta pm JOIN public.companies ce ON ce.id = pm.company_id
     WHERE pm.company_id = ANY (v_allowed) AND pm.deleted_at IS NULL
  ), cot AS (   -- cotação de hoje do índice do contrato: número, competência e fonte da série
    SELECT h.id, s.numero_indice num_vig, s.competencia comp_vig, s.fonte fonte_vig, b.numero_indice num_base
      FROM h
      LEFT JOIN LATERAL (SELECT numero_indice, competencia, fonte FROM public.indice_economico_serie
                          WHERE company_id = h.company_id AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
                            AND competencia <= date_trunc('month', current_date)::date AND deleted_at IS NULL
                          ORDER BY competencia DESC LIMIT 1) s ON h.indice_reajuste IS NOT NULL
      LEFT JOIN LATERAL (SELECT numero_indice FROM public.indice_economico_serie
                          WHERE company_id = h.company_id AND upper(btrim(indice)) = upper(btrim(h.indice_reajuste))
                            AND competencia <= date_trunc('month', h.data_base)::date AND deleted_at IS NULL
                          ORDER BY competencia DESC LIMIT 1) b ON h.indice_reajuste IS NOT NULL AND h.data_base IS NOT NULL
  ), adi AS (
    SELECT a.permuta_id,
           sum(CASE WHEN a.tipo = 'indexado' THEN a.valor / NULLIF(public.fn__permuta_indice_num(a.company_id,
                 COALESCE(a.indice, hh.indice_reajuste), a.data_base), 0) END) un_idx,
           sum(CASE WHEN a.tipo = 'indexado' THEN a.valor END) rs_idx,
           sum(CASE WHEN a.tipo = 'fixo' THEN a.valor END) rs_fixo,
           count(*) n
      FROM public.hub_permuta_aditivo a JOIN h hh ON hh.id = a.permuta_id
     WHERE a.deleted_at IS NULL GROUP BY a.permuta_id
  ), mov AS (
    SELECT mv.permuta_id,
           sum(CASE WHEN ad.tipo = 'fixo' THEN NULL ELSE mv.valor END) pago_principal,
           sum(CASE WHEN ad.tipo = 'fixo' THEN mv.valor END) pago_fixo,
           sum(CASE WHEN ad.tipo = 'fixo' OR hh.indice_reajuste IS NULL THEN NULL ELSE
                 mv.valor / NULLIF(public.fn__permuta_indice_num(mv.company_id, hh.indice_reajuste,
                   CASE WHEN hh.regra_cotacao = 'mes_anterior' THEN (date_trunc('month', mv.data) - interval '1 month')::date
                        ELSE mv.data END), 0) END) un_pagas,
           max(mv.data) ultimo_pgto
      FROM public.hub_permuta_movimento mv JOIN h hh ON hh.id = mv.permuta_id
      LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = mv.aditivo_id AND ad.deleted_at IS NULL
     WHERE mv.deleted_at IS NULL GROUP BY mv.permuta_id
  ), par AS (
    SELECT p.permuta_id,
           count(*) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) n_vencidas,
           sum(p.valor) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) v_vencidas,
           min(p.vencimento) FILTER (WHERE NOT p.baixada AND p.vencimento < current_date) venc_mais_antiga,
           bool_or(NOT p.baixada AND p.aditivo_id IS NULL) tem_parcela_principal_aberta
      FROM public.hub_permuta_parcela p JOIN h ON h.id = p.permuta_id
     WHERE p.deleted_at IS NULL GROUP BY p.permuta_id
  ), vin AS (
    SELECT v.permuta_id, count(*) FILTER (WHERE v.decisao = 'pendente') n_pend,
           sum(CASE WHEN v.item_tipo = 'chaves' THEN (SELECT sc.saldo_reais FROM public.fn__permuta_saldo_chaves(v.permuta_id) sc LIMIT 1)
                    ELSE v.valor END) FILTER (WHERE v.decisao = 'pendente') v_pend
      FROM public.hub_permuta_vinculo_fin v JOIN h ON h.id = v.permuta_id GROUP BY v.permuta_id
  ), calc AS (
    SELECT h.*, cot.num_vig, cot.comp_vig, cot.fonte_vig, cot.num_base,
           COALESCE(adi.n, 0) n_aditivos,
           CASE WHEN h.indice_reajuste IS NOT NULL AND COALESCE(cot.num_base, 0) > 0
                THEN round(h.valor_permuta / cot.num_base, 6) END un_principal,
           COALESCE(adi.un_idx, 0) un_aditivos, COALESCE(adi.rs_idx, 0) rs_aditivos_idx, COALESCE(adi.rs_fixo, 0) rs_fixo,
           COALESCE(mov.pago_principal, 0) pago_principal, COALESCE(mov.pago_fixo, 0) pago_fixo,
           COALESCE(mov.un_pagas, 0) un_pagas, mov.ultimo_pgto,
           COALESCE(par.n_vencidas, 0) n_vencidas, COALESCE(par.v_vencidas, 0) v_vencidas, par.venc_mais_antiga,
           COALESCE(par.tem_parcela_principal_aberta, false) tem_parcela_principal_aberta,
           COALESCE(vin.n_pend, 0) n_pend, COALESCE(vin.v_pend, 0) v_pend
      FROM h LEFT JOIN cot ON cot.id = h.id LEFT JOIN adi ON adi.permuta_id = h.id LEFT JOIN mov ON mov.permuta_id = h.id
      LEFT JOIN par ON par.permuta_id = h.id LEFT JOIN vin ON vin.permuta_id = h.id
  ), un AS (
    SELECT c.*,
           CASE WHEN c.un_principal IS NOT NULL THEN round(c.un_principal + c.un_aditivos, 6) END un_contrato,
           CASE WHEN c.un_principal IS NOT NULL THEN round(c.un_principal + c.un_aditivos - c.un_pagas, 6) END saldo_un,
           round(c.rs_fixo - c.pago_fixo, 2) saldo_fixo
      FROM calc c
  ), fin AS (
    SELECT u.*,
           CASE WHEN u.saldo_un IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.saldo_un * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta - u.pago_principal, 2) END saldo_rs,
           CASE WHEN u.un_contrato IS NOT NULL AND COALESCE(u.num_vig, 0) > 0 THEN round(u.un_contrato * u.num_vig, 2)
                WHEN u.indice_reajuste IS NULL THEN round(u.valor_permuta, 2) END contrato_hoje_rs
      FROM un u
  ), anos AS (   -- a receber por ano: parcelas em aberto pelo vencimento + saldo do contrato sem parcela na data das chaves
    SELECT x.permuta_id, x.ano, round(sum(x.valor), 2) valor FROM (
      SELECT p.permuta_id, extract(year FROM p.vencimento)::int::text ano, p.valor
        FROM public.hub_permuta_parcela p JOIN fin ON fin.id = p.permuta_id
       WHERE p.deleted_at IS NULL AND NOT p.baixada
      UNION ALL
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'), fin.saldo_rs
        FROM fin WHERE NOT fin.tem_parcela_principal_aberta AND COALESCE(fin.saldo_rs, 0) > 0
      UNION ALL   -- aditivo fixo em aberto sem parcela lançada: entra no ano das chaves
      SELECT fin.id, COALESCE(extract(year FROM fin.data_prevista_chaves)::int::text, 'sem_data'),
             fin.saldo_fixo - COALESCE((SELECT sum(p2.valor) FROM public.hub_permuta_parcela p2
                                        WHERE p2.permuta_id = fin.id AND p2.aditivo_id IS NOT NULL AND NOT p2.baixada AND p2.deleted_at IS NULL), 0)
        FROM fin WHERE fin.saldo_fixo - COALESCE((SELECT sum(p2.valor) FROM public.hub_permuta_parcela p2
                                        WHERE p2.permuta_id = fin.id AND p2.aditivo_id IS NOT NULL AND NOT p2.baixada AND p2.deleted_at IS NULL), 0) > 0.005
    ) x GROUP BY x.permuta_id, x.ano
  ), cards AS (
    SELECT f.*, (SELECT jsonb_object_agg(a.ano, a.valor ORDER BY a.ano) FROM anos a WHERE a.permuta_id = f.id) por_ano,
           (SELECT jsonb_agg(jsonb_build_object('papel', pt.papel, 'nome', pt.nome, 'documento', pt.documento, 'contato', pt.contato)
                              ORDER BY pt.criado_em)
              FROM public.hub_permuta_parte pt WHERE pt.permuta_id = f.id AND pt.deleted_at IS NULL) partes
      FROM fin f
  )
  SELECT jsonb_build_object('ok', true, 'hoje', current_date,
    'kpis', jsonb_build_object(
      'contratos_ativos',   count(*) FILTER (WHERE COALESCE(saldo_rs, 0) + GREATEST(saldo_fixo, 0) > 0.005),
      'contratos',          count(*),
      'valor_contratado_hoje', round(COALESCE(sum(COALESCE(contrato_hoje_rs, 0) + rs_fixo), 0), 2),
      'recebido',           round(COALESCE(sum(pago_principal + pago_fixo), 0), 2),
      'saldo_a_receber',    round(COALESCE(sum(COALESCE(saldo_rs, 0) + GREATEST(saldo_fixo, 0)), 0), 2),
      'aguardando_financeiro', COALESCE(sum(n_pend), 0),
      'aguardando_financeiro_valor', round(COALESCE(sum(v_pend), 0), 2),
      'parcelas_vencidas',  COALESCE(sum(n_vencidas), 0),
      'parcelas_vencidas_valor', round(COALESCE(sum(v_vencidas), 0), 2),
      'a_receber_por_ano',  COALESCE((SELECT jsonb_object_agg(z.ano, z.valor ORDER BY z.ano) FROM
                              (SELECT a.ano, round(sum(a.valor), 2) valor FROM anos a GROUP BY a.ano) z), '{}'::jsonb)),
    'unidades', COALESCE(jsonb_agg(jsonb_build_object(
      'id', id, 'company_id', company_id, 'empresa', emp_nome, 'unidade', unidade, 'ativo_descr', ativo_descr,
      'edificio', unidade_edificio, 'tipo', unidade_tipo, 'numero', unidade_numero, 'box', unidade_box,
      'contratante', contratante, 'partes', COALESCE(partes, '[]'::jsonb), 'tipo_contrato', tipo_contrato,
      'indice', indice_reajuste, 'data_base', data_base, 'regra_cotacao', regra_cotacao,
      'cotacao_base', num_base, 'cotacao_hoje', num_vig, 'cotacao_competencia', comp_vig, 'cotacao_fonte', fonte_vig,
      'contrato_unidades', un_contrato, 'contrato_principal_unidades', un_principal,
      'contrato_base_rs', round(valor_permuta + rs_aditivos_idx, 2), 'contrato_hoje_rs', contrato_hoje_rs,
      'pago_rs', round(pago_principal, 2), 'pago_unidades', round(un_pagas, 6), 'ultimo_pagamento', ultimo_pgto,
      'saldo_unidades', saldo_un, 'saldo_rs', saldo_rs,
      'aditivos', n_aditivos, 'aditivos_fixos_rs', round(rs_fixo, 2), 'aditivos_fixos_pagos', round(pago_fixo, 2),
      'aditivos_fixos_saldo', saldo_fixo,
      'pct_pago', CASE WHEN COALESCE(un_contrato, 0) > 0 THEN least(100, round(100 * un_pagas / un_contrato, 1))
                       WHEN indice_reajuste IS NULL AND valor_permuta > 0 THEN least(100, round(100 * pago_principal / valor_permuta, 1))
                       ELSE 0 END,
      'a_receber_por_ano', COALESCE(por_ano, '{}'::jsonb),
      'parcelas_vencidas', n_vencidas, 'parcelas_vencidas_valor', round(v_vencidas, 2), 'vencida_desde', venc_mais_antiga,
      'aguardando_financeiro', n_pend, 'aguardando_financeiro_valor', round(v_pend, 2),
      'data_prevista_chaves', data_prevista_chaves,
      'dias_para_chaves', CASE WHEN data_prevista_chaves IS NOT NULL THEN data_prevista_chaves - current_date END,
      'lado_chaves', lado_chaves,
      'quitado', COALESCE(saldo_rs, 0) <= 0.005 AND saldo_fixo <= 0.005)
      ORDER BY emp_nome, unidade_edificio NULLS LAST, unidade_numero NULLS LAST, ativo_descr), '[]'::jsonb))
    INTO v_out
  FROM cards;
  RETURN v_out;
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_painel(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_painel(uuid[]) TO authenticated, service_role;

-- ── 9) Saldo das chaves sem dupla cobrança (CREATE OR REPLACE de fn__permuta_saldo_chaves, corpo vivo + 1 trecho) ─────
-- Antes: saldo das chaves = unidades restantes × índice vigente + TODO o saldo dos aditivos fixos. Agora que a parcela de
-- aditivo fixo vai ao financeiro com o próprio vencimento (item 'parcela'), o saldo das chaves desconta as parcelas de
-- aditivo fixo ainda em aberto. Sem parcela própria, o aditivo fixo continua no saldo das chaves (como antes).
-- Na DEMO 1603: antes R$ 309.621,56 (309.099,86 + 521,70 da parcela 2/2 do 5º aditivo); agora R$ 309.099,86 e a parcela
-- de R$ 521,70 vira título próprio, vencido em 20/11/26 — o total no financeiro é o mesmo, sem duplicar.
CREATE OR REPLACE FUNCTION public.fn__permuta_saldo_chaves(p_permuta_id uuid)
 RETURNS TABLE(indexado boolean, saldo_reais numeric, saldo_unidades numeric,
               numero_indice_vigente numeric, indice_nome text, reais_fixos_saldo numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  h public.hub_permuta%ROWTYPE;
  v_num_base numeric; v_num_vig numeric;
  v_un_principal numeric; v_un_aditivos numeric; v_un_contrato numeric;
  v_reais_fixos numeric; v_un_pagas numeric; v_reais_pagos_fixo numeric;
  v_reais_fixo_saldo numeric; v_saldo_un numeric; v_saldo_rs numeric;
BEGIN
  SELECT * INTO h FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF h.id IS NULL THEN RETURN; END IF;
  IF h.indice_reajuste IS NULL OR btrim(h.indice_reajuste) = '' THEN
    indexado := false; RETURN NEXT; RETURN;
  END IF;

  IF h.data_base IS NOT NULL THEN
    v_num_base := public.fn__permuta_indice_num(h.company_id, h.indice_reajuste, h.data_base);
  END IF;
  v_num_vig := public.fn__permuta_indice_num(h.company_id, h.indice_reajuste, current_date);
  v_un_principal := CASE WHEN COALESCE(v_num_base,0) > 0 THEN round(COALESCE(h.valor_permuta,0)/v_num_base, 6) END;

  SELECT
    COALESCE(sum(CASE WHEN a.tipo='indexado'
      THEN a.valor / NULLIF(public.fn__permuta_indice_num(h.company_id, COALESCE(a.indice, h.indice_reajuste), a.data_base),0)
      END), 0),
    COALESCE(sum(CASE WHEN a.tipo='fixo' THEN a.valor END), 0)
  INTO v_un_aditivos, v_reais_fixos
  FROM public.hub_permuta_aditivo a WHERE a.permuta_id = p_permuta_id AND a.deleted_at IS NULL;

  v_un_contrato := COALESCE(v_un_principal,0) + COALESCE(v_un_aditivos,0);

  SELECT
    COALESCE(sum(CASE WHEN ad.tipo = 'fixo' THEN NULL ELSE
           m.valor / NULLIF(public.fn__permuta_indice_num(h.company_id, h.indice_reajuste,
             CASE WHEN h.regra_cotacao='mes_anterior'
                  THEN (date_trunc('month', m.data) - interval '1 month')::date
                  ELSE m.data END), 0) END), 0),
    COALESCE(sum(CASE WHEN ad.tipo = 'fixo' THEN m.valor END), 0)
    INTO v_un_pagas, v_reais_pagos_fixo
  FROM public.hub_permuta_movimento m
  LEFT JOIN public.hub_permuta_aditivo ad ON ad.id = m.aditivo_id AND ad.deleted_at IS NULL
  WHERE m.permuta_id = p_permuta_id AND m.deleted_at IS NULL;

  v_reais_fixo_saldo := COALESCE(v_reais_fixos,0) - COALESCE(v_reais_pagos_fixo,0);
  -- Permutas 2.0 (PR-2): parcela de aditivo FIXO em aberto vai ao financeiro por conta própria (título da parcela, com o
  -- vencimento dela). Para não cobrar duas vezes, o saldo das chaves deixa de incluir o que já tem parcela própria.
  v_reais_fixo_saldo := GREATEST(v_reais_fixo_saldo - COALESCE((SELECT sum(p.valor)
      FROM public.hub_permuta_parcela p
      JOIN public.hub_permuta_aditivo a ON a.id = p.aditivo_id AND a.tipo = 'fixo' AND a.deleted_at IS NULL
     WHERE p.permuta_id = p_permuta_id AND p.deleted_at IS NULL AND NOT p.baixada), 0), 0);
  v_saldo_un := round(v_un_contrato - COALESCE(v_un_pagas,0), 6);
  v_saldo_rs := CASE WHEN COALESCE(v_num_vig,0) > 0
                     THEN round(v_saldo_un * v_num_vig + v_reais_fixo_saldo, 2) END;

  indexado := true; saldo_reais := v_saldo_rs; saldo_unidades := v_saldo_un;
  numero_indice_vigente := v_num_vig; indice_nome := h.indice_reajuste; reais_fixos_saldo := v_reais_fixo_saldo;
  RETURN NEXT;
END $function$;
REVOKE ALL ON FUNCTION public.fn__permuta_saldo_chaves(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__permuta_saldo_chaves(uuid) TO authenticated, service_role;

-- ── 10) fn_permuta_ficha: a ficha da unidade (cabeçalho, abas contrato/aditivos e o extrato com saldo corrido) ─────────
-- Uma leitura só para a tela "Ficha da unidade": cabeçalho = o cartão do painel; abas = contrato + cada aditivo (pela
-- ordem); linhas = contrato/aditivo, pagamentos, parcelas, atualizações e chaves em ordem de data, com o saldo DEPOIS de
-- cada linha (em índice e em R$ na cotação da data) e a decisão do financeiro do item. Só leitura; os botões chamam
-- fn_permuta_vinculo_decidir. pode_financeiro diz se a tela mostra os botões.
CREATE OR REPLACE FUNCTION public.fn_permuta_ficha(p_permuta_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE h public.hub_permuta%ROWTYPE; v_num_base numeric; v_idx boolean; v_unid jsonb; v_abas jsonb; v_linhas jsonb;
BEGIN
  SELECT * INTO h FROM public.hub_permuta WHERE id = p_permuta_id AND deleted_at IS NULL;
  IF h.id IS NULL THEN
    RETURN public.fn__permuta_erro('permuta_nao_encontrada', 'Esta unidade não está mais nas permutas (foi excluída).',
      'Volte para a lista e atualize a tela.');
  END IF;
  IF NOT (public.is_admin() OR h.company_id IN (SELECT public.get_user_company_ids())) THEN
    RETURN public.fn__permuta_erro('sem_acesso_empresa', 'Você não tem acesso à empresa desta permuta.',
      'Peça acesso ao responsável da empresa.');
  END IF;
  IF h.indice_reajuste IS NOT NULL AND h.data_base IS NOT NULL THEN
    v_num_base := public.fn__permuta_indice_num(h.company_id, h.indice_reajuste, h.data_base);
  END IF;
  v_idx := COALESCE(v_num_base, 0) > 0;

  SELECT u INTO v_unid FROM jsonb_array_elements(public.fn_permuta_painel(ARRAY[h.company_id])->'unidades') u
   WHERE u->>'id' = h.id::text;

  WITH adi AS (
    SELECT a.*, row_number() OVER (ORDER BY a.ordem NULLS LAST, a.criado_em) rn,
           CASE WHEN a.tipo = 'indexado' THEN public.fn__permuta_indice_num(a.company_id, COALESCE(a.indice, h.indice_reajuste), a.data_base) END cot,
           COALESCE((SELECT sum(mm.valor) FROM public.hub_permuta_movimento mm WHERE mm.aditivo_id = a.id AND mm.deleted_at IS NULL), 0) pago
      FROM public.hub_permuta_aditivo a WHERE a.permuta_id = h.id AND a.deleted_at IS NULL
  )
  SELECT jsonb_build_array(jsonb_build_object('chave', 'contrato', 'titulo', 'Contrato', 'tipo', CASE WHEN v_idx THEN 'indexado' ELSE 'fixo' END,
           'valor', round(h.valor_permuta, 2), 'unidades', CASE WHEN v_idx THEN round(h.valor_permuta / v_num_base, 6) END,
           'data_base', h.data_base, 'indice', h.indice_reajuste))
         || COALESCE(jsonb_agg(jsonb_build_object('chave', a.id, 'titulo', COALESCE(a.ordem::text || 'º aditivo', 'Aditivo ' || a.rn),
           'descricao', a.descricao, 'tipo', a.tipo, 'valor', round(a.valor, 2),
           'unidades', CASE WHEN a.tipo = 'indexado' AND a.cot > 0 THEN round(a.valor / a.cot, 6) END,
           'pago', round(a.pago, 2), 'saldo', CASE WHEN a.tipo = 'fixo' THEN round(a.valor - a.pago, 2) END,
           'quitado', a.tipo = 'fixo' AND a.valor - a.pago <= 0.005,
           'pago_por', a.pago_por, 'data_base', a.data_base, 'indice', COALESCE(a.indice, h.indice_reajuste), 'obs', a.obs)
           ORDER BY a.rn), '[]'::jsonb)
    INTO v_abas FROM adi a;

  WITH adi AS (
    SELECT a.id, a.tipo, a.descricao, a.valor, a.data_base, a.criado_em,
           CASE WHEN a.tipo = 'indexado' THEN public.fn__permuta_indice_num(a.company_id, COALESCE(a.indice, h.indice_reajuste), a.data_base) END cot
      FROM public.hub_permuta_aditivo a WHERE a.permuta_id = h.id AND a.deleted_at IS NULL
  ), l AS (
    -- contrato assinado
    SELECT 'contrato'::text aba, 0 ord, h.data_base data, h.criado_em criado, 'contrato'::text tipo, 'Contrato assinado'::text descricao,
           NULL::text nota, h.valor_permuta valor, NULL::numeric acrescimo, NULL::text pago_por,
           CASE WHEN v_idx THEN v_num_base END cotacao,
           CASE WHEN v_idx THEN round(h.valor_permuta / v_num_base, 6) ELSE 0 END du, CASE WHEN v_idx THEN 0 ELSE h.valor_permuta END drs,
           NULL::boolean baixada, NULL::text item_tipo, NULL::uuid item_id, v_idx idx
    UNION ALL   -- cada aditivo abre a própria aba
    SELECT a.id::text, 0, a.data_base, a.criado_em, 'aditivo', a.descricao, NULL, a.valor, NULL, NULL, a.cot,
           CASE WHEN a.tipo = 'indexado' AND a.cot > 0 THEN round(a.valor / a.cot, 6) ELSE 0 END,
           CASE WHEN a.tipo = 'indexado' THEN 0 ELSE a.valor END,
           NULL, 'aditivo', a.id, a.tipo = 'indexado'
      FROM adi a
    UNION ALL   -- pagamentos (nota, material, serviço, dinheiro, imóvel)
    SELECT COALESCE(m.aditivo_id::text, 'contrato'), 1, m.data, m.criado_em, 'pagamento',
           COALESCE(NULLIF(btrim(m.historico), ''), CASE m.tipo WHEN 'servico' THEN 'Nota de serviço' WHEN 'material' THEN 'Material'
                    WHEN 'dinheiro' THEN 'Pagamento em dinheiro' ELSE 'Imóvel' END),
           NULLIF(btrim(m.num_nota), ''), m.valor, m.acrescimo_desconto, m.pago_por, x.cot,
           CASE WHEN x.idx AND x.cot > 0 THEN -m.valor / x.cot ELSE 0 END,
           CASE WHEN x.idx THEN 0 ELSE -m.valor END,
           NULL, 'movimento', m.id, x.idx
      FROM public.hub_permuta_movimento m
      LEFT JOIN adi a ON a.id = m.aditivo_id
      CROSS JOIN LATERAL (SELECT (CASE WHEN a.id IS NOT NULL THEN a.tipo = 'indexado' ELSE v_idx END) idx) i
      CROSS JOIN LATERAL (SELECT i.idx,
             CASE WHEN i.idx THEN public.fn__permuta_indice_num(h.company_id, h.indice_reajuste,
                    CASE WHEN h.regra_cotacao = 'mes_anterior' THEN (date_trunc('month', m.data) - interval '1 month')::date ELSE m.data END) END cot) x
     WHERE m.permuta_id = h.id AND m.deleted_at IS NULL
    UNION ALL   -- parcelas do cronograma (não mexem no saldo: o pagamento é que abate)
    SELECT COALESCE(p.aditivo_id::text, 'contrato'), 2, p.vencimento, p.criado_em, 'parcela',
           COALESCE(NULLIF(btrim(p.descricao), ''), 'Parcela ' || COALESCE(p.numero::text, '') || COALESCE('/' || p.total_parcelas, '')),
           NULL, p.valor, NULL, NULL, p.valor_indice, 0, 0, p.baixada, 'parcela', p.id,
           (CASE WHEN p.aditivo_id IS NOT NULL THEN (SELECT a.tipo = 'indexado' FROM adi a WHERE a.id = p.aditivo_id) ELSE v_idx END)
      FROM public.hub_permuta_parcela p WHERE p.permuta_id = h.id AND p.deleted_at IS NULL
    UNION ALL   -- atualização monetária lançada (contrato sem índice: soma no saldo em R$)
    SELECT 'contrato', 1, r.competencia, r.criado_em, 'reajuste',
           'Atualização monetária ' || to_char(r.competencia, 'MM/YYYY'), NULL, r.valor_reajuste, NULL, NULL, r.indice_valor,
           0, CASE WHEN v_idx THEN 0 ELSE r.valor_reajuste END, NULL, 'reajuste', r.id, v_idx
      FROM public.hub_permuta_reajuste r WHERE r.permuta_id = h.id
    UNION ALL   -- saldo das chaves (o que sobra vira cobrança na entrega)
    SELECT 'contrato', 3, h.data_prevista_chaves, now(), 'chaves', 'Saldo das chaves', NULL,
           (SELECT sc.saldo_reais FROM public.fn__permuta_saldo_chaves(h.id) sc LIMIT 1), NULL, NULL, NULL, 0, 0,
           NULL, 'chaves', h.id, v_idx
  ), s AS (
    SELECT l.*,
           sum(du)  OVER w AS saldo_un,
           sum(drs) OVER w AS saldo_rs_fixo,
           row_number() OVER (ORDER BY l.data NULLS LAST, l.ord, l.criado) seq
      FROM l
    WINDOW w AS (PARTITION BY l.aba ORDER BY l.data NULLS LAST, l.ord, l.criado ROWS UNBOUNDED PRECEDING)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'aba', s.aba, 'tipo', s.tipo, 'data', s.data, 'descricao', s.descricao, 'nota', s.nota,
           'valor', round(s.valor, 2), 'acrescimo', round(s.acrescimo, 2), 'pago_por', s.pago_por,
           'cotacao', s.cotacao, 'unidades', CASE WHEN s.idx AND s.du <> 0 THEN round(s.du, 6) END,
           'saldo_unidades', CASE WHEN s.idx THEN round(s.saldo_un, 6) END,
           'saldo_rs', CASE WHEN s.tipo = 'chaves' THEN round(s.valor, 2)
                            WHEN s.idx THEN round(s.saldo_un * COALESCE(public.fn__permuta_indice_num(h.company_id, h.indice_reajuste,
                                   LEAST(COALESCE(s.data, current_date), current_date)), 0), 2)
                            ELSE round(s.saldo_rs_fixo, 2) END,
           'baixada', s.baixada,
           'vencida', s.tipo = 'parcela' AND NOT COALESCE(s.baixada, false) AND s.data < current_date,
           'futura', s.data > current_date,
           'item_tipo', s.item_tipo, 'item_id', s.item_id,
           'vinculo', CASE WHEN v.id IS NOT NULL THEN jsonb_build_object('id', v.id, 'decisao', v.decisao, 'motivo', v.motivo,
               'valor', round(v.valor, 2), 'titulo_tipo', v.titulo_tipo, 'titulo_id', v.titulo_id,
               'titulo_status', COALESCE(rc.status, pg.status)::text,
               'titulo_rota', CASE WHEN v.titulo_tipo = 'pagar' THEN '/dashboard/financeiro/pagar'
                                   WHEN v.titulo_tipo IN ('receber','baixa_por_permuta') THEN '/dashboard/financeiro/receber' END,
               'decidido_em', v.decidido_em,
               'decidido_por', (SELECT COALESCE(u.full_name, u.email) FROM public.users u WHERE u.id = v.decidido_por)) END)
           ORDER BY s.seq), '[]'::jsonb)
    INTO v_linhas
    FROM s
    LEFT JOIN public.hub_permuta_vinculo_fin v ON v.item_tipo = s.item_tipo AND v.item_id = s.item_id
    LEFT JOIN public.erp_receber rc ON rc.id = v.titulo_id AND v.titulo_tipo IN ('receber','baixa_por_permuta')
    LEFT JOIN public.erp_pagar   pg ON pg.id = v.titulo_id AND v.titulo_tipo = 'pagar';

  RETURN jsonb_build_object('ok', true, 'hoje', current_date,
    'pode_financeiro', public.fn__permuta_pode_financeiro(h.company_id),
    'unidade', v_unid, 'abas', v_abas, 'linhas', v_linhas);
END $function$;
REVOKE ALL ON FUNCTION public.fn_permuta_ficha(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_permuta_ficha(uuid) TO authenticated, service_role;

-- ── 8) "?" (RD-95) de cada campo/ação nova ───────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.fin.coluna','/dashboard/gestao-empresarial/permutas','Financeiro','Coluna Financeiro',
   'Mostra, item a item, se ele já foi para o financeiro da GE: aguardando, vinculado (com o título) ou não vinculado (com o motivo).',
   'Garante que nada da permuta entra no financeiro sem autorização: cada item só vira título ou baixa quando alguém do financeiro clica.',
   'Parcela 2/2 do 5º aditivo · "Aguardando o financeiro" → clique em "Enviar ao financeiro".',
   'Achar que lançar na permuta já lança no financeiro — só entra quando alguém autoriza o item.',
   'gestao_empresarial',400,1,'publicado'),
  ('ge.permutas.fin.enviar','/dashboard/gestao-empresarial/permutas','Financeiro','Enviar ao financeiro',
   'Clique para autorizar o item. Nota que abateu o saldo: baixa a nota a receber "por permuta" (sem entrada em banco). Parcela/aditivo: cria o título a receber ou a pagar. Chaves: gera o título do saldo das chaves. Reajuste: lança a atualização monetária.',
   'Leva o item ao financeiro da GE sem redigitar, com o vínculo de volta para a permuta.',
   'Parcela de R$ 521,70 vencida em 20/11/26 → vira um título a receber de R$ 521,70 com esse vencimento.',
   'Enviar uma parcela que já foi recebida antes do sistema — marque "Não vincular" com o motivo, para não lançar em dobro.',
   'gestao_empresarial',410,1,'publicado'),
  ('ge.permutas.fin.nao_vincular','/dashboard/gestao-empresarial/permutas','Financeiro','Não vincular',
   'Marque quando o item NÃO deve ir ao financeiro e escreva o motivo (obrigatório).',
   'Tira o item da fila do financeiro com a justificativa registrada (quem, quando e por quê).',
   'Pagamentos antigos do fichário importado: "histórico anterior ao sistema".',
   'Deixar o motivo em branco — o sistema não aceita.',
   'gestao_empresarial',420,1,'publicado'),
  ('ge.permutas.fin.desfazer','/dashboard/gestao-empresarial/permutas','Financeiro','Desfazer',
   'Volta o item para "aguardando". Se ele já tinha ido ao financeiro, o lançamento é ESTORNADO (o título é cancelado ou a baixa por permuta é devolvida) — nunca apagado. Motivo obrigatório.',
   'Corrige um envio errado mantendo o histórico completo.',
   'Nota enviada com o valor errado: "Desfazer" com o motivo "valor errado", corrige a nota e envia de novo.',
   'Desfazer um título que já foi recebido no financeiro — estorne o recebimento lá primeiro.',
   'gestao_empresarial',430,1,'publicado'),
  ('ge.permutas.fin.lado','/dashboard/gestao-empresarial/permutas','Financeiro','A receber ou a pagar',
   'Escolha em qual conta o título nasce: a receber (a empresa recebe) ou a pagar (a empresa paga). Vem sugerido pelo lado das chaves do contrato.',
   'Define se o item vai para Receitas a Receber ou Despesas a Pagar.',
   'Aditivo pago pelo proprietário à construtora: a receber.',
   'Trocar o lado sem conferir o contrato — o título nasce na conta errada.',
   'gestao_empresarial',440,1,'publicado'),
  ('ge.permutas.fin.fila','/dashboard/gestao-empresarial/permutas','Financeiro','Aguardando o financeiro',
   'Lista todos os itens de todas as permutas que ainda não foram decididos. Marque vários e decida de uma vez.',
   'É a fila de trabalho do financeiro: o que falta autorizar, com o total em R$.',
   'Filtre por unidade 1603 e tipo "parcela" para enviar as parcelas do aditivo.',
   'Decidir em lote sem conferir o total — o total dos marcados aparece antes de confirmar.',
   'gestao_empresarial',450,1,'publicado'),
  ('ge.permutas.fin.lote','/dashboard/gestao-empresarial/permutas','Financeiro','Decidir em lote',
   'Marque os itens e escolha "Enviar ao financeiro" ou "Não vincular" (com um motivo para todos).',
   'Agiliza a decisão de muitos itens, como os pagamentos antigos de um fichário importado.',
   '42 pagamentos de 2019 a 2023 → "Não vincular" com o motivo "histórico anterior ao sistema".',
   'Esperar que um erro em um item pare os outros — cada item é decidido sozinho e o resultado de cada um aparece na tela.',
   'gestao_empresarial',460,1,'publicado'),
  ('ge.permutas.unidade.box','/dashboard/gestao-empresarial/permutas','Unidade','Box',
   'Número do box/garagem da unidade, se houver.',
   'Identifica a unidade completa no cartão e no fichário (edifício · apto · box).',
   'Box 12.','Colocar o box junto do número do apartamento — use o campo próprio.',
   'gestao_empresarial',470,1,'publicado'),
  ('ge.permutas.parte.contato','/dashboard/gestao-empresarial/permutas','Unidade','Contato',
   'Telefone ou e-mail do proprietário/parte.',
   'Deixa à mão com quem falar sobre a unidade (cobrança, chaves).',
   '(48) 99999-0000 · maria@email.com','Colocar o CPF aqui — o documento tem campo próprio.',
   'gestao_empresarial',480,1,'publicado'),
  ('ge.permutas.aditivo.ordem','/dashboard/gestao-empresarial/permutas','Aditivos','Nº do aditivo',
   'Número do aditivo no contrato (1, 2, 3…).',
   'Mostra as abas na ordem certa: Contrato, 1º aditivo, 2º aditivo…',
   '5 (para o 5º aditivo).','Renumerar aditivos que foram cancelados — mantenha o número do contrato.',
   'gestao_empresarial',490,1,'publicado'),
  ('ge.permutas.pago_por','/dashboard/gestao-empresarial/permutas','Aditivos','Pago por',
   'Quem pagou, quando não foi a própria parte do contrato (um terceiro).',
   'Registra pagamentos feitos por terceiros sem perder de quem é a dívida.',
   'Pago por: imobiliária X, em nome do proprietário.','Trocar o proprietário do contrato só porque outra pessoa pagou.',
   'gestao_empresarial',500,1,'publicado'),
  ('ge.permutas.parcela.n_de_n','/dashboard/gestao-empresarial/permutas','Extrato','Parcela n/N',
   'Número da parcela e o total de parcelas (ex.: 2/2).',
   'Mostra no extrato quantas parcelas faltam.',
   'Parcela 2/2 do 5º aditivo.','Colocar só o total — informe o número da parcela também.',
   'gestao_empresarial',510,1,'publicado'),
  ('ge.permutas.parcela.indice','/dashboard/gestao-empresarial/permutas','Extrato','Parcela em índice',
   'Valor contratado da parcela em unidades do índice (quando o contrato é indexado).',
   'Permite conferir a parcela pela cotação do índice no dia do pagamento.',
   '12,345678 INCC.','Colocar o valor em R$ neste campo — use a coluna de R$.',
   'gestao_empresarial',520,1,'publicado'),
  ('ge.permutas.mov.historico','/dashboard/gestao-empresarial/permutas','Extrato','Histórico',
   'O que foi o pagamento: Entrada, Parcela n/N, Chaves…',
   'Dá nome a cada linha do extrato.',
   'Entrada.','Deixar em branco — a linha fica só com o tipo.',
   'gestao_empresarial',530,1,'publicado'),
  ('ge.permutas.mov.acrescimo','/dashboard/gestao-empresarial/permutas','Extrato','Acréscimo / desconto',
   'Diferença paga a mais (juros, multa) ou a menos (desconto) nesse pagamento, em R$. Use negativo para desconto.',
   'Explica por que o valor pago difere da parcela contratada.',
   '-50,00 (desconto por pagar antes).','Somar o acréscimo no valor pago e também neste campo — conta em dobro.',
   'gestao_empresarial',540,1,'publicado'),
  ('ge.permutas.painel.saldo','/dashboard/gestao-empresarial/permutas','Painel','Saldo a receber',
   'Calculado: saldo em índice × cotação de hoje, mais o saldo dos aditivos em dinheiro.',
   'Mostra quanto ainda falta receber das permutas, já corrigido pelo índice.',
   '237,454226 INCC × 1.301,724 = R$ 309.099,86.','Somar com o valor do contrato na data-base — o saldo já está na cotação de hoje.',
   'gestao_empresarial',550,1,'publicado'),
  ('ge.permutas.painel.por_ano','/dashboard/gestao-empresarial/permutas','Painel','A receber por ano',
   'Calculado: parcelas em aberto pelo ano do vencimento; o saldo do contrato sem parcela entra no ano das chaves.',
   'Ajuda a planejar o caixa dos próximos anos.',
   '2026: R$ 521,70 · 2027: R$ 309.099,86.','Esperar o saldo de contrato sem data de chaves num ano — ele aparece como "sem data".',
   'gestao_empresarial',560,1,'publicado'),
  ('ge.permutas.painel.cotacao','/dashboard/gestao-empresarial/permutas','Painel','Cotação de hoje',
   'Calculado: o último número-índice lançado na série do índice do contrato até hoje, com a data e a fonte.',
   'É a cotação usada para levar o saldo em índice para R$.',
   'INCC-M 1.301,724 (06/2026 · fonte FGV).','Esquecer de lançar o índice do mês — a cotação fica a do último mês lançado.',
   'gestao_empresarial',570,1,'publicado'),
  ('ge.permutas.painel.contratos','/dashboard/gestao-empresarial/permutas','Painel','Contratos ativos',
   'Calculado: quantas unidades ainda têm saldo a receber, de quantas existem.',
   'Mostra o tamanho da carteira de permutas em andamento.',
   '5 de 7 (2 já quitadas).','Contar unidade quitada como ativa: ela sai da conta quando o saldo zera.',
   'gestao_empresarial',580,1,'publicado'),
  ('ge.permutas.painel.contratado','/dashboard/gestao-empresarial/permutas','Painel','Valor contratado hoje',
   'Calculado: o contrato de cada unidade em índice × cotação de hoje, mais os aditivos em dinheiro.',
   'Mostra quanto valem hoje, juntos, todos os contratos de permuta.',
   '636,386621 INCC × 1.301,724 = R$ 828.399,74.','Comparar com o valor da data-base: este já está corrigido pelo índice.',
   'gestao_empresarial',590,1,'publicado'),
  ('ge.permutas.painel.recebido','/dashboard/gestao-empresarial/permutas','Painel','Recebido',
   'Calculado: a soma do que já foi pago em notas, serviços, materiais e dinheiro, incluindo os aditivos.',
   'Mostra o quanto da permuta já foi quitado até hoje.',
   'R$ 365.921,91 na unidade 1601.','Esperar que o recebido apareça no banco: pagamento por permuta não passa pelo banco.',
   'gestao_empresarial',600,1,'publicado'),
  ('ge.permutas.painel.vencidas','/dashboard/gestao-empresarial/permutas','Painel','Parcelas vencidas',
   'Calculado: parcelas do cronograma com vencimento passado e ainda não baixadas.',
   'Aponta o que já devia ter sido pago, para cobrar.',
   '1 parcela · R$ 521,70 desde 20/11/26.','Baixar a parcela sem lançar o pagamento no extrato: o saldo não muda.',
   'gestao_empresarial',610,1,'publicado'),
  ('ge.permutas.painel.cartao','/dashboard/gestao-empresarial/permutas','Painel','Cartão da unidade',
   'Resumo de uma unidade: contrato, quanto já foi pago, saldo em índice e em R$, vencidas e itens aguardando o financeiro. Toque para abrir a ficha.',
   'Dá a visão de cada unidade sem abrir o extrato.',
   'Ed. Aurora · Apartamento 1603 · 62% pago.','Procurar a unidade pelo nome do cliente: o cartão mostra a unidade e as partes abaixo.',
   'gestao_empresarial',620,1,'publicado'),
  ('ge.permutas.painel.chaves','/dashboard/gestao-empresarial/permutas','Painel','Chaves',
   'Calculado: quantos dias faltam (ou passaram) da data prevista das chaves.',
   'Lembra quando o saldo restante vira cobrança.',
   'Chaves em 30/06/2027 · faltam 209 dias.','Deixar a data prevista em branco: o saldo vai para "sem data" no a receber por ano.',
   'gestao_empresarial',630,1,'publicado'),
  ('ge.permutas.ficha.abas','/dashboard/gestao-empresarial/permutas','Ficha','Contrato e aditivos',
   'Escolha o contrato principal ou um aditivo para ver só os lançamentos dele.',
   'Separa o que é do contrato do que é de cada aditivo, como no fichário em papel.',
   '1º aditivo · R$ 10.720,22 · quitado.','Procurar um pagamento de aditivo na aba Contrato: ele fica na aba do aditivo.',
   'gestao_empresarial',640,1,'publicado'),
  ('ge.permutas.ficha.extrato','/dashboard/gestao-empresarial/permutas','Ficha','Extrato da unidade',
   'Linha do tempo de tudo o que aconteceu: contrato, pagamentos, parcelas e reajustes, com o saldo depois de cada um.',
   'É o fichário da unidade: mostra de onde veio cada centavo do saldo.',
   '20/01/2025 · NFS 1001 · R$ 191.743,74 · saldo 479,911957 INCC.','Editar o pagamento direto no financeiro: o extrato da permuta não acompanha.',
   'gestao_empresarial',650,1,'publicado'),
  ('ge.permutas.ficha.grafico','/dashboard/gestao-empresarial/permutas','Ficha','Evolução do saldo',
   'Calculado: o saldo em R$ depois de cada lançamento do extrato.',
   'Mostra de relance se o saldo está caindo como o combinado.',
   'De R$ 694 mil em 2023 para R$ 446 mil hoje.','Ler queda do gráfico como pagamento: reajuste negativo do índice também derruba o saldo.',
   'gestao_empresarial',660,1,'publicado'),
  ('ge.permutas.ficha.apresentar','/dashboard/gestao-empresarial/permutas','Ficha','Apresentar',
   'Abre a ficha em tela cheia, sem botões, para mostrar ao cliente ou na reunião.',
   'Facilita a conversa com o permutante sem expor o resto do sistema.',
   'Reunião com a Família Andrade.','Usar o modo apresentar para lançar: nele os botões ficam escondidos.',
   'gestao_empresarial',670,1,'publicado'),
  ('ge.permutas.fin.filtro','/dashboard/gestao-empresarial/permutas','Financeiro','Filtros da fila',
   'Filtre a fila por unidade e por tipo de item (pagamento, parcela, chaves, aditivo, reajuste).',
   'Ajuda o financeiro a decidir um bloco de itens parecidos de uma vez.',
   'Só parcelas do Ed. Aurora.','Esquecer um filtro ligado e achar que a fila está vazia.',
   'gestao_empresarial',680,1,'publicado'),
  ('ge.permutas.fin.total','/dashboard/gestao-empresarial/permutas','Financeiro','Total selecionado',
   'Calculado: a soma em R$ dos itens marcados na fila.',
   'Mostra quanto vai entrar no financeiro antes de confirmar.',
   '3 itens · R$ 11.335,04.','Confirmar sem conferir o total: cada item vira título ou baixa de verdade.',
   'gestao_empresarial',690,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
