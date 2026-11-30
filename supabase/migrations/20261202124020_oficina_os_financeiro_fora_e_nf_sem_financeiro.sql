-- OS (oficina) · pedido da Jordana:
--  (1) liberar emissão de NF-e/NFS-e pela OS SEM exigir financeiro gerado (a trava era só de tela — os botões só
--      apareciam na OS faturada; back-end fn_os_nfe/nfse_preparar NUNCA tiveram a trava). A mudança de tela libera a
--      emissão em OS pronta/entregue; as demais validações (cliente/itens/parâmetros fiscais) continuam no preparar.
--  (2) "Financeiro por fora da OS" — espelho de erp_os_nf_fora: tabela + marcar/desmarcar (só gestão), que baixa o
--      estoque uma única vez (idempotente) e recalcula o painel custo/lucro (sem inventar receita — lucro segue como
--      hoje quando falta título).
--  (3) situação do financeiro por OS na lista: estende fn_os_nf_situacao (ADITIVO, mantém TODOS os campos atuais).
--  (4) convivência: bloquear o faturamento normal (fn_os_faturar / fn_os_vincular_financeiro) quando houver marcação
--      "por fora" — mensagem clara; desfazer a marcação primeiro.
-- ADITIVO. Não toca provider nem endpoints de emissão. Gean/tablet e OS já faturadas inalterados.

-- ╔══════════════════════ (2) TABELA erp_os_fin_fora (espelho de erp_os_nf_fora) ══════════════════════╗
CREATE TABLE IF NOT EXISTS public.erp_os_fin_fora (
  os_id       uuid PRIMARY KEY REFERENCES public.erp_os(id) ON DELETE CASCADE,
  company_id  uuid NOT NULL,
  observacao  text,
  valor       numeric,            -- opcional (valor do adiantamento/título por fora, só informativo)
  marcado_por uuid,
  marcado_em  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.erp_os_fin_fora ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.erp_os_fin_fora'::regclass AND polname = 'erp_os_fin_fora_ler') THEN
    CREATE POLICY erp_os_fin_fora_ler ON public.erp_os_fin_fora
      FOR SELECT USING (is_admin() OR (company_id IN (SELECT get_user_company_ids())));
  END IF;
END $$;

-- grants iguais ao modelo: authenticated só lê (RLS por empresa); escrita só pelas funções SECURITY DEFINER.
REVOKE ALL ON TABLE public.erp_os_fin_fora FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.erp_os_fin_fora TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.erp_os_fin_fora TO service_role;

-- ╔══════════════════════ (2) fn_os_fin_fora_marcar / _desmarcar (espelho de erp_os_nf_fora) ══════════════════════╗
CREATE OR REPLACE FUNCTION public.fn_os_fin_fora_marcar(p_os_id uuid, p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid; v_os record; v_baixados int := 0;
BEGIN
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id AND NOT COALESCE(excluida, false);
  IF v_os IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS não encontrada'); END IF;
  v_company := v_os.company_id;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  IF NOT is_admin() AND public.fn_oficina_papel(v_company) = 'OFICINA_MECANICO' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só a gestão da oficina marca o financeiro fora da OS.');
  END IF;
  -- se a OS já tem financeiro gerado normal, não cabe "por fora" (o botão nem aparece; aqui é a trava de verdade)
  IF COALESCE(v_os.titulos_gerados, false) OR v_os.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Esta OS já tem financeiro gerado — não há o que marcar por fora.', 'ja_gerado', true);
  END IF;

  INSERT INTO erp_os_fin_fora (os_id, company_id, observacao, valor, marcado_por, marcado_em)
  VALUES (p_os_id, v_company, NULLIF(btrim(p_dados->>'observacao'), ''), NULLIF(p_dados->>'valor', '')::numeric, auth.uid(), now())
  ON CONFLICT (os_id) DO UPDATE SET
    observacao = EXCLUDED.observacao, valor = EXCLUDED.valor, marcado_por = EXCLUDED.marcado_por, marcado_em = EXCLUDED.marcado_em;

  -- mesmo efeito de estoque do vínculo de financeiro: baixa única e idempotente (não baixa de novo se já houve)
  v_baixados := public.fn_os_estoque_baixar_interno(p_os_id);
  -- recalcula o painel custo/lucro; sem título a receita segue nula (lucro = custo_incompleto como hoje, nunca inventado)
  PERFORM public.fn_os_snapshot_custo_lucro(p_os_id, false);

  RETURN jsonb_build_object('ok', true, 'itens_estoque_baixados', v_baixados);
END $function$;

REVOKE ALL ON FUNCTION public.fn_os_fin_fora_marcar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_fin_fora_marcar(uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_os_fin_fora_desmarcar(p_os_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_company uuid;
BEGIN
  SELECT company_id INTO v_company FROM erp_os_fin_fora WHERE os_id = p_os_id;
  IF v_company IS NULL THEN RETURN jsonb_build_object('ok', true); END IF;
  IF NOT (v_company IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  IF NOT is_admin() AND public.fn_oficina_papel(v_company) = 'OFICINA_MECANICO' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só a gestão da oficina desfaz a marcação.');
  END IF;
  -- desfazer só remove a MARCAÇÃO; o estoque já baixado NÃO é estornado automaticamente (evita estorno sem regra;
  -- se a peça voltar ao estoque, isso é um ajuste manual de estoque, decisão do operador).
  DELETE FROM erp_os_fin_fora WHERE os_id = p_os_id;
  RETURN jsonb_build_object('ok', true);
END $function$;

REVOKE ALL ON FUNCTION public.fn_os_fin_fora_desmarcar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_fin_fora_desmarcar(uuid) TO authenticated, service_role;

-- ╔══════════════════════ (3) fn_os_nf_situacao — ADITIVO (mantém TODOS os campos; acrescenta financeiro) ══════════════════════╗
CREATE OR REPLACE FUNCTION public.fn_os_nf_situacao(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;

  WITH nfe AS (
    SELECT n.os_id,
           jsonb_agg(jsonb_build_object('id', n.id, 'numero', n.numero) ORDER BY n.criado_em) FILTER (WHERE n.status = 'autorizada') AS aut,
           bool_or(n.status IN ('processando', 'pendente', 'enviada')) AS proc,
           bool_or(n.status IN ('rejeitada', 'erro')) AS rej
      FROM erp_nfe_emitidas n
     WHERE n.company_id = p_company_id AND n.os_id IS NOT NULL
     GROUP BY n.os_id
  ), nfse AS (
    SELECT n.os_id,
           jsonb_agg(jsonb_build_object('id', n.id, 'numero', n.numero) ORDER BY n.criado_em) FILTER (WHERE n.status = 'autorizada') AS aut,
           bool_or(n.status IN ('processando', 'pendente', 'enviada')) AS proc,
           bool_or(n.status IN ('rejeitada', 'erro')) AS rej
      FROM erp_nfse_emitidas n
     WHERE n.company_id = p_company_id AND n.os_id IS NOT NULL
     GROUP BY n.os_id
  )
  SELECT jsonb_build_object(
    'ok', true,
    'data_corte', (SELECT c.data_corte FROM erp_os_nf_controle c WHERE c.company_id = p_company_id),
    'itens', COALESCE(jsonb_agg(jsonb_build_object(
      'os_id', o.id,
      -- data que vale para o corte: entrega; sem entrega, conclusão; sem as duas, abertura
      'data_ref', COALESCE((o.entregue_em AT TIME ZONE 'America/Sao_Paulo')::date, o.data_conclusao, o.data_abertura, o.created_at::date),
      'tem_valor', (COALESCE(o.total, 0) > 0 OR COALESCE(o.valor_servico, 0) > 0 OR COALESCE(o.valor_materiais, 0) > 0),
      'nfe', COALESCE(a.aut, '[]'::jsonb),
      'nfse', COALESCE(b.aut, '[]'::jsonb),
      'processando', COALESCE(a.proc, false) OR COALESCE(b.proc, false),
      'rejeitada', COALESCE(a.rej, false) OR COALESCE(b.rej, false),
      'fora', CASE WHEN f.os_id IS NULL THEN NULL ELSE jsonb_build_object(
        'tipo', f.tipo, 'numero', f.numero, 'data_nota', f.data_nota, 'chave', f.chave, 'pdf_url', f.pdf_url,
        'observacao', f.observacao, 'nfe_id', f.nfe_id, 'nfse_id', f.nfse_id, 'marcado_em', f.marcado_em) END,
      -- NOVO (ADITIVO): situação do FINANCEIRO desta OS, para a tag/filtro de Financeiro na lista.
      'financeiro', CASE
        WHEN COALESCE(o.titulos_gerados, false) OR o.lancamento_id IS NOT NULL THEN 'gerado'
        WHEN ff.os_id IS NOT NULL THEN 'por_fora'
        ELSE 'pendente' END,
      'fin_gerado', CASE WHEN (COALESCE(o.titulos_gerados, false) OR o.lancamento_id IS NOT NULL)
        THEN jsonb_build_object('lancamento_id', o.lancamento_id, 'valor', rec.valor, 'numero', rec.numero_documento) ELSE NULL END,
      'fin_fora', CASE WHEN ff.os_id IS NULL THEN NULL ELSE jsonb_build_object(
        'observacao', ff.observacao, 'valor', ff.valor, 'marcado_em', ff.marcado_em, 'marcado_por', ff.marcado_por) END
    )), '[]'::jsonb)
  ) INTO v
  FROM erp_os o
  LEFT JOIN nfe a ON a.os_id = o.id
  LEFT JOIN nfse b ON b.os_id = o.id
  LEFT JOIN erp_os_nf_fora f ON f.os_id = o.id
  LEFT JOIN erp_os_fin_fora ff ON ff.os_id = o.id
  LEFT JOIN erp_receber rec ON rec.id = o.lancamento_id AND rec.company_id = o.company_id
  WHERE o.company_id = p_company_id
    AND NOT COALESCE(o.excluida, false)
    AND (o.status IN ('pronta', 'entregue') OR a.os_id IS NOT NULL OR b.os_id IS NOT NULL OR f.os_id IS NOT NULL OR ff.os_id IS NOT NULL);

  RETURN v;
END $function$;

REVOKE ALL ON FUNCTION public.fn_os_nf_situacao(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_nf_situacao(uuid) TO authenticated, service_role;

-- ╔══════════════════════ (4) convivência: bloquear faturamento normal quando houver "por fora" ══════════════════════╗
CREATE OR REPLACE FUNCTION public.fn_os_faturar(p_os_id uuid, p_conta_bancaria_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_os record; v_res jsonb; v_first uuid; v_baixados int := 0;
BEGIN
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS não encontrada'); END IF;
  IF NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa');
  END IF;
  IF coalesce(v_os.titulos_gerados, false) OR v_os.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Esta OS já foi faturada.', 'ja_faturada', true);
  END IF;
  -- NOVO: financeiro marcado "por fora da OS" bloqueia o faturamento normal (desfaça a marcação primeiro).
  IF EXISTS (SELECT 1 FROM erp_os_fin_fora WHERE os_id = p_os_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Financeiro desta OS está marcado como "por fora da OS". Para faturar normalmente, desfaça a marcação primeiro.',
      'fin_por_fora', true);
  END IF;
  IF v_os.status NOT IN ('entregue', 'pronta', 'concluida', 'concluída', 'finalizada') THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Só OS pronta/entregue pode ser faturada (situação atual: ' || coalesce(v_os.status, '?') || ').');
  END IF;

  IF v_os.pedido_id IS NOT NULL THEN
    -- caminho PEDIDO: fn_faturar já cuida do estoque e da conta (vem das parcelas, #1211). Não duplicar aqui.
    v_res := public.fn_faturar(v_os.pedido_id, NULL);
    IF NOT coalesce((v_res->>'ok')::boolean, false) THEN
      RAISE EXCEPTION 'Falha ao faturar o pedido da OS: %', coalesce(v_res->>'erro', v_res::text);
    END IF;
    v_first := (v_res->'receber_ids'->>0)::uuid;
    UPDATE erp_os SET titulos_gerados = true, lancamento_id = v_first, updated_at = now() WHERE id = p_os_id;
    RETURN jsonb_build_object('ok', true, 'via', 'pedido', 'os_numero', v_os.numero,
      'qtd_titulos', v_res->'qtd_titulos_receber', 'receber_ids', v_res->'receber_ids', 'lancamento_id', v_first);
  ELSE
    -- OS-FIN (#9): garante o total a partir dos itens aprovados antes do gate (OS só-peças destrava).
    PERFORM public.fn_os_recalcular_total_interno(p_os_id);
    SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;

    IF coalesce(v_os.total, 0) <= 0 THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'OS sem valor para faturar (total zerado).');
    END IF;
    INSERT INTO erp_receber (company_id, cliente_id, cliente_nome, descricao, valor, data_vencimento,
      numero_documento, observacoes, ref_externa_id, ref_externa_sistema, conta_bancaria_id)
    VALUES (v_os.company_id, v_os.cliente_id, v_os.cliente_nome,
      v_os.numero || ' — ' || coalesce(nullif(btrim(v_os.defeito_relatado), ''), 'serviço'),
      v_os.total, CURRENT_DATE, v_os.numero,
      'Faturamento da OS ' || v_os.numero || ' (oficina)', v_os.id::text, 'oficina_os', p_conta_bancaria_id)
    RETURNING id INTO v_first;
    UPDATE erp_os SET titulos_gerados = true, lancamento_id = v_first, updated_at = now() WHERE id = p_os_id;

    -- BAIXA AUTOMÁTICA (Part 4 · #9726 item 3): peças de NF vinculadas a ESTA OS saem do estoque, pela baixa
    -- única e idempotente. Se o botão "Baixar estoque" já baixou (modo 'baixar_estoque'), não repete.
    v_baixados := public.fn_os_estoque_baixar_interno(p_os_id);

    -- OS-FIN (#7): agora que há título (receita), recalcula o painel custo/lucro na hora.
    PERFORM public.fn_os_snapshot_custo_lucro(p_os_id, false);

    RETURN jsonb_build_object('ok', true, 'via', 'avulsa', 'os_numero', v_os.numero,
      'valor', v_os.total, 'receber_id', v_first, 'lancamento_id', v_first, 'itens_estoque_baixados', v_baixados);
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.fn_os_faturar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_faturar(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_os_vincular_financeiro(p_os_id uuid, p_receber_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_os record; v_baixados int := 0; v_receber_ok boolean;
BEGIN
  SELECT * INTO v_os FROM erp_os WHERE id = p_os_id;
  IF v_os IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'OS não encontrada'); END IF;
  IF NOT (v_os.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem acesso a esta empresa'); END IF;
  IF coalesce(v_os.titulos_gerados, false) OR v_os.lancamento_id IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Esta OS já foi faturada.', 'ja_faturada', true); END IF;
  -- NOVO: financeiro marcado "por fora da OS" bloqueia o vínculo normal (desfaça a marcação primeiro).
  IF EXISTS (SELECT 1 FROM erp_os_fin_fora WHERE os_id = p_os_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Financeiro desta OS está marcado como "por fora da OS". Para gerar o financeiro normal, desfaça a marcação primeiro.',
      'fin_por_fora', true); END IF;
  IF v_os.status NOT IN ('entregue','pronta','concluida','concluída','finalizada') THEN
    RETURN jsonb_build_object('ok', false, 'erro',
      'Só OS pronta/entregue pode ser faturada (situação atual: ' || coalesce(v_os.status,'?') || ').'); END IF;

  -- o receber tem que existir e ser da MESMA empresa (o form acabou de criar)
  SELECT EXISTS(SELECT 1 FROM erp_receber WHERE id = p_receber_id AND company_id = v_os.company_id) INTO v_receber_ok;
  IF NOT v_receber_ok THEN RETURN jsonb_build_object('ok', false, 'erro', 'Lançamento financeiro não encontrado.'); END IF;

  -- amarra o receber a esta OS (rastreabilidade) sem sobrescrever um vínculo já existente
  UPDATE erp_receber SET ref_externa_id = v_os.id::text, ref_externa_sistema = 'oficina_os'
    WHERE id = p_receber_id AND (ref_externa_id IS NULL OR btrim(ref_externa_id) = '');
  UPDATE erp_os SET titulos_gerados = true, lancamento_id = p_receber_id, updated_at = now() WHERE id = p_os_id;

  -- baixa de estoque (baixa única e idempotente · #9726 item 3): peças de NF vinculadas a ESTA OS saem do estoque.
  v_baixados := public.fn_os_estoque_baixar_interno(p_os_id);

  -- agora que há título (receita), recalcula o painel custo/lucro
  PERFORM public.fn_os_snapshot_custo_lucro(p_os_id, false);

  RETURN jsonb_build_object('ok', true, 'via', 'receita_form', 'os_numero', v_os.numero,
    'receber_id', p_receber_id, 'lancamento_id', p_receber_id, 'itens_estoque_baixados', v_baixados);
END $function$;

REVOKE ALL ON FUNCTION public.fn_os_vincular_financeiro(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_os_vincular_financeiro(uuid, uuid) TO authenticated, service_role;

-- ╔══════════════════════ AJUDA "?" RD-95 (tags/botão/filtro novos) ══════════════════════╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Ordem de Serviço', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/os', 'oficina', 'publicado'
FROM (VALUES
 ('os.financeiro.por_fora','Financeiro por fora da OS',
  'Use quando o financeiro desta OS foi lançado por fora (ex.: adiantamento, recebimento avulso) e você não vai gerar o título pela OS.',
  'Tira a OS do "Financeiro pendente" e baixa o estoque das peças uma única vez — igual ao gerar financeiro, mas sem criar título. A nota fiscal pode ser emitida normalmente.',
  'Cliente pagou adiantado no caixa: marque "Financeiro por fora" com a observação do recibo.',
  'Marcar por fora e depois tentar gerar o financeiro normal — desfaça a marcação primeiro.', 80),
 ('os.lista.financeiro','Financeiro da OS (lista)',
  'Etiqueta de situação do financeiro de cada OS: pendente (âmbar), gerado (verde) ou por fora (azul).',
  'Mostra, de relance, quais OS já têm o financeiro resolvido e quais ainda faltam — ao lado das etiquetas de nota fiscal.',
  'Verde "Financeiro gerado" com o valor do título; azul "Financeiro por fora" com a observação.',
  'Confundir financeiro com nota fiscal — são controles separados (uma OS pode ter nota sem financeiro e vice-versa).', 81),
 ('os.filtro.financeiro','Filtro de Financeiro',
  'Filtra a lista pela situação do financeiro: Todas, Financeiro pendente, Financeiro gerado ou Por fora.',
  'Combina com os filtros de status e de nota fiscal para achar rapidamente o que falta faturar.',
  'Filtrar "Financeiro pendente" para ver o que ainda precisa de título.',
  'Esquecer que o filtro de nota fiscal continua ativo ao mesmo tempo.', 82)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
