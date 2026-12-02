-- ============================================================================
-- Mecânica 163: mecânico por serviço + campos simplificados na OS (pedido Jordana)
-- Empresa: MECANICA PESADA E BORRACHARIA 163 LTDA (cbbdafd2-2a9e-47df-8811-5a9df0235259)
--
-- Tudo por PARÂMETRO DE EMPRESA e padrão DESLIGADO — só a 163 liga. Gean, Vianz e
-- Triches (e todas as demais) não mudam em nada.
--
-- (1) Dois parâmetros novos em erp_oficina_parametros (aditivos, default false):
--     mecanico_por_servico  → rateio da comissão por serviço (não por OS inteira);
--     os_campos_simplificados → esconde 3 campos da tela de OS (colunas ficam no banco).
--     Ligados só para a 163.
-- (2) Tabela erp_os_item_mecanico: quais mecânicos fizeram CADA serviço da OS.
--     RLS por empresa (SELECT); escrita só por função SECURITY DEFINER com guarda.
-- (3) fn_oficina_servicos_por_mecanico: quando mecanico_por_servico ligado, o valor de
--     CADA serviço é dividido em partes iguais entre os mecânicos daquele serviço
--     (sobra de centavo vai para o primeiro, por ordem de nome); serviço sem mecânico
--     usa os mecânicos da OS inteira, senão "Sem mecânico indicado". Com o parâmetro
--     desligado, o comportamento é exatamente o de antes (rateio igual por OS).
--
-- Aditiva e idempotente. REVOKE anon. Faixa de segundos 20 (Jordana).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- (1) Parâmetros novos (aditivos, default false)
-- ----------------------------------------------------------------------------
ALTER TABLE public.erp_oficina_parametros
  ADD COLUMN IF NOT EXISTS mecanico_por_servico   boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS os_campos_simplificados boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.erp_oficina_parametros.mecanico_por_servico IS
  'Quando true, a comissão de serviços é rateada por serviço (mecânicos de cada item), não pela OS inteira.';
COMMENT ON COLUMN public.erp_oficina_parametros.os_campos_simplificados IS
  'Quando true, a tela de OS esconde Equipamento/Item, Problema relatado e Observações ao cliente (colunas ficam no banco).';

-- liga só para a 163 (idempotente)
UPDATE public.erp_oficina_parametros
   SET mecanico_por_servico = true, os_campos_simplificados = true, alterado_em = now()
 WHERE company_id = 'cbbdafd2-2a9e-47df-8811-5a9df0235259'
   AND (mecanico_por_servico IS DISTINCT FROM true OR os_campos_simplificados IS DISTINCT FROM true);

-- ----------------------------------------------------------------------------
-- (2) Tabela: mecânicos por SERVIÇO da OS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.erp_os_item_mecanico (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL,
  os_id         uuid NOT NULL REFERENCES public.erp_os(id) ON DELETE CASCADE,
  item_id       uuid NOT NULL REFERENCES public.erp_os_diagnostico_item(id) ON DELETE CASCADE,
  mecanico_nome text NOT NULL,
  mecanico_id   uuid,
  ativo         boolean NOT NULL DEFAULT true,
  criado_por    uuid,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_os_item_mecanico_item    ON public.erp_os_item_mecanico (item_id) WHERE ativo;
CREATE INDEX IF NOT EXISTS idx_os_item_mecanico_os      ON public.erp_os_item_mecanico (os_id)   WHERE ativo;
CREATE INDEX IF NOT EXISTS idx_os_item_mecanico_company ON public.erp_os_item_mecanico (company_id);
-- um mecânico (por nome normalizado) só entra uma vez por serviço
CREATE UNIQUE INDEX IF NOT EXISTS uq_os_item_mecanico_item_nome
  ON public.erp_os_item_mecanico (item_id, public.fn_texto_busca_norm(mecanico_nome)) WHERE ativo;

ALTER TABLE public.erp_os_item_mecanico ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='erp_os_item_mecanico' AND policyname='os_item_mecanico_sel') THEN
    CREATE POLICY os_item_mecanico_sel ON public.erp_os_item_mecanico
      FOR SELECT USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());
  END IF;
END$$;
REVOKE ALL ON public.erp_os_item_mecanico FROM PUBLIC, anon;
GRANT SELECT ON public.erp_os_item_mecanico TO authenticated;

-- ----------------------------------------------------------------------------
-- (2b) Funções de escrita/leitura dos mecânicos por serviço (SECURITY DEFINER + guarda)
-- ----------------------------------------------------------------------------
-- Lista os vínculos item→mecânico de uma OS (para a tela montar os chips por serviço)
CREATE OR REPLACE FUNCTION public.fn_os_item_mecanico_listar(p_os_id uuid)
 RETURNS TABLE(id uuid, item_id uuid, mecanico_nome text, mecanico_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_comp uuid;
BEGIN
  SELECT o.company_id INTO v_comp FROM erp_os o WHERE o.id = p_os_id;
  IF v_comp IS NULL OR NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RAISE EXCEPTION 'Sem acesso a esta OS';
  END IF;
  RETURN QUERY
  SELECT m.id, m.item_id, m.mecanico_nome, m.mecanico_id
  FROM erp_os_item_mecanico m
  WHERE m.os_id = p_os_id AND m.ativo
  ORDER BY m.item_id, public.fn_texto_busca_norm(m.mecanico_nome);
END $function$;
REVOKE ALL ON FUNCTION public.fn_os_item_mecanico_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_item_mecanico_listar(uuid) TO authenticated, service_role;

-- Define (substitui) a lista de mecânicos de UM serviço. p_nomes = nomes escolhidos
-- (cadastrados ou "incluir novo"). Dedup por nome normalizado; recusa e-mail/login.
CREATE OR REPLACE FUNCTION public.fn_os_item_mecanico_definir(p_item_id uuid, p_nomes text[])
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  v_item erp_os_diagnostico_item; v_os erp_os; v_uid uuid := auth.uid();
  v_nome text; v_norm text; v_vistos text[] := ARRAY[]::text[]; v_add int := 0;
BEGIN
  SELECT * INTO v_item FROM erp_os_diagnostico_item WHERE id = p_item_id;
  IF v_item IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'Serviço não encontrado.'); END IF;
  SELECT * INTO v_os FROM erp_os WHERE id = v_item.os_id;
  IF v_os IS NULL OR NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sem acesso a esta OS');
  END IF;
  IF v_item.tipo <> 'servico' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Mecânico só vale para item de serviço.');
  END IF;

  -- zera os vínculos atuais do serviço e regrava a lista pedida (idempotente)
  DELETE FROM erp_os_item_mecanico WHERE item_id = p_item_id AND company_id = v_os.company_id;

  IF p_nomes IS NOT NULL THEN
    FOREACH v_nome IN ARRAY p_nomes LOOP
      v_nome := initcap(btrim(coalesce(v_nome, '')));
      CONTINUE WHEN v_nome = '';
      IF v_nome ILIKE '%@%' THEN
        RETURN jsonb_build_object('ok', false, 'erro', 'Use o nome do mecânico, não e-mail/login.');
      END IF;
      v_norm := public.fn_texto_busca_norm(v_nome);
      CONTINUE WHEN v_norm = ANY(v_vistos);     -- dedup por nome normalizado
      v_vistos := v_vistos || v_norm;
      INSERT INTO erp_os_item_mecanico (company_id, os_id, item_id, mecanico_nome, criado_por)
        VALUES (v_os.company_id, v_os.id, p_item_id, v_nome, v_uid);
      v_add := v_add + 1;
    END LOOP;
  END IF;

  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (v_os.company_id, v_uid, 'erp_os', v_os.numero, 'MECANICOS_DO_SERVICO',
            jsonb_build_object('item_id', p_item_id, 'qtd', v_add));
  RETURN jsonb_build_object('ok', true, 'item_id', p_item_id, 'qtd', v_add);
END $function$;
REVOKE ALL ON FUNCTION public.fn_os_item_mecanico_definir(uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_item_mecanico_definir(uuid, text[]) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (3) Rateio: por serviço quando o parâmetro está ligado; senão, igual por OS (como antes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_oficina_servicos_por_mecanico(p_company_id uuid, p_de date, p_ate date)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v jsonb; v_fora uuid[] := ARRAY[]::uuid[]; v_por_servico boolean := false;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  IF to_regclass('public.erp_os_fin_fora') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(array_agg(os_id), ARRAY[]::uuid[]) FROM public.erp_os_fin_fora WHERE company_id = $1'
      INTO v_fora USING p_company_id;
  END IF;
  SELECT COALESCE(mecanico_por_servico, false) INTO v_por_servico
    FROM erp_oficina_parametros WHERE company_id = p_company_id;

  IF v_por_servico THEN
    -- ===== RATEIO POR SERVIÇO =====
    WITH os_periodo AS (
      SELECT o.id, o.numero,
             (o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date AS data_entrega,
             CASE WHEN COALESCE(o.titulos_gerados,false) OR o.lancamento_id IS NOT NULL THEN 'gerado'
                  WHEN o.id = ANY(v_fora) THEN 'por_fora' ELSE 'pendente' END AS financeiro
      FROM erp_os o
      WHERE o.company_id = p_company_id AND NOT COALESCE(o.excluida,false)
        AND o.entregue_em IS NOT NULL
        AND (o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_de AND p_ate
    ), serv_itens AS (
      SELECT i.id AS item_id, i.os_id, ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2) AS valor
      FROM erp_os_diagnostico_item i
      WHERE i.company_id = p_company_id AND i.tipo = 'servico' AND i.aprovado IS TRUE
        AND i.os_id IN (SELECT id FROM os_periodo)
    ), serv_os AS (
      SELECT os_id, SUM(valor) AS total_servico FROM serv_itens GROUP BY os_id
    ), item_mec AS (
      SELECT im.item_id, initcap(btrim(im.mecanico_nome)) AS nome
      FROM erp_os_item_mecanico im
      WHERE im.company_id = p_company_id AND im.ativo AND btrim(coalesce(im.mecanico_nome,'')) <> ''
        AND im.os_id IN (SELECT id FROM os_periodo)
    ), os_mec AS (
      SELECT m.os_id, initcap(btrim(m.mecanico_nome)) AS nome
      FROM erp_os_mecanico m
      WHERE m.company_id = p_company_id AND m.ativo AND btrim(coalesce(m.mecanico_nome,'')) <> ''
        AND m.os_id IN (SELECT id FROM os_periodo)
    ), eff AS (
      -- mecânicos do próprio serviço
      SELECT s.item_id, s.os_id, s.valor, im.nome
      FROM serv_itens s JOIN item_mec im ON im.item_id = s.item_id
      UNION ALL
      -- serviço sem mecânico → mecânicos da OS inteira
      SELECT s.item_id, s.os_id, s.valor, om.nome
      FROM serv_itens s JOIN os_mec om ON om.os_id = s.os_id
      WHERE NOT EXISTS (SELECT 1 FROM item_mec im WHERE im.item_id = s.item_id)
      UNION ALL
      -- nem no serviço nem na OS → "Sem mecânico indicado"
      SELECT s.item_id, s.os_id, s.valor, 'Sem mecânico indicado'
      FROM serv_itens s
      WHERE NOT EXISTS (SELECT 1 FROM item_mec im WHERE im.item_id = s.item_id)
        AND NOT EXISTS (SELECT 1 FROM os_mec om WHERE om.os_id = s.os_id)
    ), dist AS (
      SELECT item_id, os_id, nome,
             row_number() OVER (PARTITION BY item_id ORDER BY nome) AS rn,
             count(*)     OVER (PARTITION BY item_id) AS n,
             round(valor*100)::bigint AS cents
      FROM eff
    ), rateio_item AS (
      -- partes iguais; a sobra de centavo vai para o(s) primeiro(s) por ordem de nome
      SELECT os_id, nome,
             (((cents / n) + CASE WHEN rn <= (cents % n) THEN 1 ELSE 0 END)::numeric) / 100.0 AS rateio
      FROM dist
    ), rateio AS (
      SELECT r.os_id, op.numero, op.data_entrega, op.financeiro, r.nome,
             COALESCE(so.total_servico,0) AS total_servico_os,
             ROUND(SUM(r.rateio),2) AS rateio
      FROM rateio_item r
      JOIN os_periodo op ON op.id = r.os_id
      LEFT JOIN serv_os so ON so.os_id = r.os_id
      GROUP BY r.os_id, op.numero, op.data_entrega, op.financeiro, r.nome, so.total_servico
    ), por_mec AS (
      SELECT nome, COUNT(DISTINCT os_id) AS qtd_os, ROUND(SUM(rateio),2) AS total_servicos
      FROM rateio GROUP BY nome
    )
    SELECT jsonb_build_object(
      'ok', true, 'de', p_de, 'ate', p_ate, 'por_servico', true,
      'mecanicos', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'mecanico', pm.nome, 'qtd_os', pm.qtd_os, 'total_servicos', pm.total_servicos,
          'os', (SELECT jsonb_agg(jsonb_build_object(
                   'numero', r2.numero, 'data_entrega', r2.data_entrega,
                   'servico_total_os', r2.total_servico_os, 'rateio', r2.rateio, 'financeiro', r2.financeiro)
                   ORDER BY r2.data_entrega DESC, r2.numero)
                 FROM rateio r2 WHERE r2.nome = pm.nome)
        ) ORDER BY pm.total_servicos DESC, pm.nome)
        FROM por_mec pm
      ), '[]'::jsonb),
      'total_rateado', COALESCE((SELECT ROUND(SUM(rateio),2) FROM rateio), 0),
      'total_servicos_os', COALESCE((SELECT ROUND(SUM(t),2) FROM (
          SELECT DISTINCT os_id, total_servico_os AS t FROM rateio) q), 0)
    ) INTO v;
    RETURN v;
  END IF;

  -- ===== RATEIO IGUAL POR OS (comportamento original, inalterado) =====
  WITH os_periodo AS (
    SELECT o.id, o.numero,
           (o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date AS data_entrega,
           CASE WHEN COALESCE(o.titulos_gerados,false) OR o.lancamento_id IS NOT NULL THEN 'gerado'
                WHEN o.id = ANY(v_fora) THEN 'por_fora' ELSE 'pendente' END AS financeiro
    FROM erp_os o
    WHERE o.company_id = p_company_id AND NOT COALESCE(o.excluida,false)
      AND o.entregue_em IS NOT NULL
      AND (o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN p_de AND p_ate
  ), serv AS (
    SELECT i.os_id, COALESCE(SUM(ROUND(COALESCE(i.preco,0)*COALESCE(i.quantidade,1),2)),0) AS total_servico
    FROM erp_os_diagnostico_item i
    WHERE i.company_id = p_company_id AND i.tipo = 'servico' AND i.aprovado IS TRUE
      AND i.os_id IN (SELECT id FROM os_periodo)
    GROUP BY i.os_id
  ), mecs AS (
    SELECT m.os_id, initcap(btrim(m.mecanico_nome)) AS nome
    FROM erp_os_mecanico m
    WHERE m.company_id = p_company_id AND m.ativo AND btrim(coalesce(m.mecanico_nome,'')) <> ''
      AND m.os_id IN (SELECT id FROM os_periodo)
  ), mec_cnt AS (
    SELECT os_id, COUNT(*) AS n FROM mecs GROUP BY os_id
  ), rateio AS (
    SELECT op.id AS os_id, op.numero, op.data_entrega, op.financeiro, m.nome,
           COALESCE(s.total_servico,0) AS total_servico_os,
           ROUND(COALESCE(s.total_servico,0) / NULLIF(c.n,0), 2) AS rateio
    FROM os_periodo op
    JOIN mecs m ON m.os_id = op.id
    JOIN mec_cnt c ON c.os_id = op.id
    LEFT JOIN serv s ON s.os_id = op.id
  ), por_mec AS (
    SELECT nome, COUNT(*) AS qtd_os, ROUND(SUM(rateio),2) AS total_servicos
    FROM rateio GROUP BY nome
  )
  SELECT jsonb_build_object(
    'ok', true, 'de', p_de, 'ate', p_ate,
    'mecanicos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'mecanico', pm.nome, 'qtd_os', pm.qtd_os, 'total_servicos', pm.total_servicos,
        'os', (SELECT jsonb_agg(jsonb_build_object(
                 'numero', r2.numero, 'data_entrega', r2.data_entrega,
                 'servico_total_os', r2.total_servico_os, 'rateio', r2.rateio, 'financeiro', r2.financeiro)
                 ORDER BY r2.data_entrega DESC, r2.numero)
               FROM rateio r2 WHERE r2.nome = pm.nome)
      ) ORDER BY pm.total_servicos DESC, pm.nome)
      FROM por_mec pm
    ), '[]'::jsonb),
    'total_rateado', COALESCE((SELECT ROUND(SUM(rateio),2) FROM rateio), 0),
    'total_servicos_os', COALESCE((SELECT ROUND(SUM(t),2) FROM (
        SELECT DISTINCT os_id, total_servico_os AS t FROM rateio) q), 0)
  ) INTO v;
  RETURN v;
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_servicos_por_mecanico(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_servicos_por_mecanico(uuid, date, date) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- (4) Ajuda RD-95 dos campos novos (idempotente)
-- ----------------------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, status)
VALUES
 ('oficina.param.mecanico_por_servico', '/dashboard/oficina/tempario', 'Oficina', 'oficina',
  'Comissão por serviço',
  'Ligue para dividir a comissão dos serviços entre os mecânicos de cada serviço, em vez de dividir a OS inteira igualmente.',
  'Quando ligado, cada serviço da OS passa a aceitar um ou mais mecânicos e o valor do serviço é dividido igualmente entre eles no relatório Serviços por mecânico.',
  'Ligado: uma troca de óleo feita só pelo João conta 100% para o João, mesmo que outro mecânico tenha feito outro serviço da mesma OS.',
  'Esquecer de indicar o mecânico no serviço: aí o valor cai nos mecânicos da OS inteira ou em "Sem mecânico indicado".', 1, 'publicado'),
 ('oficina.param.os_campos_simplificados', '/dashboard/oficina/tempario', 'Oficina', 'oficina',
  'OS simplificada',
  'Ligue para esconder da tela de OS os campos Equipamento/Item, Problema relatado e Observações ao cliente.',
  'Deixa a OS mais enxuta para oficinas que não usam esses campos. As Observações internas continuam. Os dados antigos continuam salvos no banco.',
  'Ligado: a tela de OS mostra só o essencial; a impressão e a NFS-e saem normais sem esses campos.',
  'Confundir com Observações internas — essa permanece sempre visível.', 2, 'publicado'),
 ('oficina.os.item_mecanico', '/dashboard/os', 'Oficina', 'oficina',
  'Mecânico do serviço',
  'Escolha um ou mais mecânicos que fizeram este serviço (ou inclua um novo nome).',
  'Divide a comissão deste serviço igualmente entre os mecânicos escolhidos. Sem ninguém aqui, o valor usa os mecânicos da OS inteira.',
  'Dois mecânicos num serviço de R$ 100,00 → R$ 50,00 para cada.',
  'Deixar vazio sem querer: o serviço cai em "Sem mecânico indicado" no relatório.', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
