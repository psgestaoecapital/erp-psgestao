-- PS EHS · M12 Incidentes · req ffccde35 "Custo do acidente: No financeiro" (onda E7, ausente)
-- Tela: /dashboard/ehs/incidentes
-- Todo acidente tem um CUSTO (afastamento, assistência médica, material danificado, reposição de mão de obra,
-- multa, reparo, outros). Esta fatia abre a camada de dados sobre o ehs_incidente já existente: tabela-filha
-- ehs_incidente_custo (itens de custo por categoria + valor) + CRUD guardado por RPC + um resumo com o total.
-- A integração "no financeiro" (lançar o custo como despesa) é NÚCLEO e NÃO é tocada aqui: esta fatia só REGISTRA
-- o custo do lado do EHS; o espelho no financeiro vem em fatia própria, coordenada com o dev do núcleo. A UI
-- (itens de custo no detalhe do incidente + total) entra na fatia 2.
-- Aditiva e idempotente: tabela/índices/funções/policy NOVOS; RLS por empresa, REVOKE anon/PUBLIC; escrita só por RPC
-- guardada (SECURITY DEFINER valida empresa e dono do incidente). RD-98: exclusão lógica com rastro. Seed só na DEMO.
-- Não altera/apaga dado de cliente real; não escreve em tabela do financeiro.
-- Code: auditor_pdca_1

-- 1) Item de custo de um incidente
CREATE TABLE IF NOT EXISTS public.ehs_incidente_custo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  incidente_id uuid NOT NULL REFERENCES public.ehs_incidente(id),
  categoria text NOT NULL CHECK (categoria IN
    ('afastamento','assistencia_medica','material_danificado','reposicao_mao_obra','multa','reparo','outros')),
  descricao text,
  valor numeric(14,2) NOT NULL DEFAULT 0 CHECK (valor >= 0),
  data_custo date NOT NULL DEFAULT current_date,
  ativo boolean NOT NULL DEFAULT true,
  criado_por uuid, criado_em timestamptz NOT NULL DEFAULT now(), atualizado_em timestamptz NOT NULL DEFAULT now(),
  excluido_em timestamptz, excluido_por uuid, excluido_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_incidente_custo_incidente
  ON public.ehs_incidente_custo(company_id, incidente_id) WHERE ativo;

ALTER TABLE public.ehs_incidente_custo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_incidente_custo FROM anon, PUBLIC;
-- valor é "custo" (RD-segurança): grant por coluna, escrita só via RPC guardada (sem INSERT/UPDATE/DELETE direto)
GRANT SELECT (id, company_id, incidente_id, categoria, descricao, valor, data_custo, ativo)
  ON public.ehs_incidente_custo TO authenticated;
DROP POLICY IF EXISTS ehs_incidente_custo_sel_por_empresa ON public.ehs_incidente_custo;
CREATE POLICY ehs_incidente_custo_sel_por_empresa ON public.ehs_incidente_custo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Salvar (incluir/editar) item de custo — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_custo_salvar(p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_inc uuid := NULLIF(p_dados->>'incidente_id','')::uuid;
  v_cat text := NULLIF(btrim(coalesce(p_dados->>'categoria','')),'');
  v_val numeric := coalesce(NULLIF(btrim(p_dados->>'valor'),'')::numeric, 0);
  v_dono uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_cat IS NULL OR v_cat NOT IN
     ('afastamento','assistencia_medica','material_danificado','reposicao_mao_obra','multa','reparo','outros') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'categoria_invalida'); END IF;
  IF v_val < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'valor_invalido'); END IF;

  IF v_id IS NULL THEN
    IF v_inc IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_obrigatorio'); END IF;
    SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = v_inc AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
    INSERT INTO ehs_incidente_custo (company_id, incidente_id, categoria, descricao, valor, data_custo, criado_por)
    VALUES (v_comp, v_inc, v_cat, NULLIF(btrim(coalesce(p_dados->>'descricao','')),''), v_val,
            coalesce(NULLIF(p_dados->>'data_custo','')::date, current_date), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    SELECT company_id INTO v_dono FROM ehs_incidente_custo WHERE id = v_id AND ativo;
    IF v_dono IS NULL OR v_dono <> v_comp THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
    UPDATE ehs_incidente_custo SET
      categoria = v_cat, descricao = NULLIF(btrim(coalesce(p_dados->>'descricao','')),''),
      valor = v_val, data_custo = coalesce(NULLIF(p_dados->>'data_custo','')::date, data_custo),
      atualizado_em = now()
    WHERE id = v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_custo_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_custo_salvar(jsonb) TO authenticated;

-- 3) Listar itens + total do incidente — SECURITY DEFINER guardada
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_custo_listar(p_company_id uuid, p_incidente_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb; v_total numeric; v_dono uuid;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT company_id INTO v_dono FROM ehs_incidente WHERE id = p_incidente_id AND ativo;
  IF v_dono IS NULL OR v_dono <> p_company_id THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'incidente_nao_encontrado'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'categoria', c.categoria, 'descricao', c.descricao, 'valor', c.valor, 'data_custo', c.data_custo
    ) ORDER BY c.data_custo DESC, c.criado_em DESC), '[]'::jsonb),
    coalesce(sum(c.valor), 0)
    INTO v, v_total
    FROM ehs_incidente_custo c
   WHERE c.company_id = p_company_id AND c.incidente_id = p_incidente_id AND c.ativo;
  RETURN jsonb_build_object('ok', true, 'itens', v, 'total', v_total);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_custo_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_custo_listar(uuid, uuid) TO authenticated;

-- 4) Excluir (lógico, rastro, motivo obrigatório — RD-98)
CREATE OR REPLACE FUNCTION public.fn_ehs_incidente_custo_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_incidente_custo WHERE id = p_id AND ativo;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_incidente_custo
     SET ativo = false, excluido_em = now(), excluido_por = auth.uid(), excluido_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_incidente_custo_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_incidente_custo_excluir(uuid, text) TO authenticated;

-- 5) "?" de ajuda (RD-95)
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.incidente.custo.categoria', '/dashboard/ehs/incidentes', 'Custo do acidente', 'Categoria do custo',
   'Escolha a natureza do custo: afastamento, assistência médica, material danificado, reposição de mão de obra, multa, reparo ou outros.',
   'Organiza o custo do acidente por tipo, para enxergar onde o acidente pesa e priorizar a prevenção.',
   'Assistência médica para o atendimento; material danificado para o equipamento quebrado.',
   'Jogar tudo em "outros" e perder a visão por tipo de custo.',
   'compliance', 100, 'publicado'),
  ('ehs.incidente.custo.valor', '/dashboard/ehs/incidentes', 'Custo do acidente', 'Valor (R$)',
   'Informe o valor do item de custo em reais.',
   'Soma no custo total do acidente; base para o retorno dos investimentos em segurança.',
   'R$ 1.200,00 do atendimento no pronto-socorro.',
   'Lançar o valor total do acidente numa linha só, em vez de separar por item.',
   'compliance', 101, 'publicado'),
  ('ehs.incidente.custo.data_custo', '/dashboard/ehs/incidentes', 'Custo do acidente', 'Data do custo',
   'Data em que o custo ocorreu (o atendimento, a compra do material, a multa).',
   'Situa o custo no tempo, para acompanhar o acidente ao longo dos meses.',
   'Data da nota do conserto do equipamento.',
   'Usar sempre a data do acidente para custos que vieram depois.',
   'compliance', 102, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 6) SEED só na DEMO (guardado por is_demo; idempotente)
INSERT INTO public.ehs_incidente_custo (company_id, incidente_id, categoria, descricao, valor, data_custo)
SELECT i.company_id, i.id, v.categoria, v.descricao, v.valor, coalesce(i.ocorrido_em::date, current_date)
FROM ehs_incidente i
JOIN companies c ON c.id = i.company_id
CROSS JOIN (VALUES
  ('assistencia_medica','Atendimento no pronto-socorro', 1200.00),
  ('afastamento','Salário dos dias de afastamento', 1800.00),
  ('material_danificado','Reposição de EPI e material', 350.00)
) AS v(categoria, descricao, valor)
WHERE c.is_demo = true AND i.ativo
  AND i.company_id = 'b0700000-0000-4000-a000-00000000000b'
  AND NOT EXISTS (SELECT 1 FROM ehs_incidente_custo x WHERE x.incidente_id = i.id)
  AND i.id = (SELECT id FROM ehs_incidente WHERE company_id = 'b0700000-0000-4000-a000-00000000000b' AND ativo ORDER BY criado_em LIMIT 1);

-- 7) PROVA RD-38
DO $$
DECLARE v_fn int; v_pol int; v_aj int; v_cols int; v_seed int; v_grant int;
BEGIN
  SELECT count(*) INTO v_fn FROM pg_proc WHERE proname IN
    ('fn_ehs_incidente_custo_salvar','fn_ehs_incidente_custo_listar','fn_ehs_incidente_custo_excluir');
  IF v_fn <> 3 THEN RAISE EXCEPTION 'RD-38: funcoes ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='ehs_incidente_custo'
     AND column_name IN ('company_id','incidente_id','categoria','valor','data_custo','ativo');
  IF v_cols <> 6 THEN RAISE EXCEPTION 'RD-38: colunas ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_pol FROM pg_policies WHERE schemaname='public' AND tablename='ehs_incidente_custo';
  IF v_pol < 1 THEN RAISE EXCEPTION 'RD-38: policy RLS ausente'; END IF;

  -- custo com GRANT por coluna (sem grant de tabela cheia): anon não tem, authenticated só SELECT por coluna
  SELECT count(*) INTO v_grant FROM information_schema.column_privileges
   WHERE table_schema='public' AND table_name='ehs_incidente_custo' AND grantee='authenticated' AND privilege_type='SELECT';
  IF v_grant < 1 THEN RAISE EXCEPTION 'RD-38: grant por coluna ausente'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo WHERE rota='/dashboard/ehs/incidentes' AND grupo='Custo do acidente';
  IF v_aj < 3 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  SELECT count(*) INTO v_seed FROM ehs_incidente_custo WHERE company_id='b0700000-0000-4000-a000-00000000000b';
  IF v_seed < 1 THEN RAISE EXCEPTION 'RD-38: seed DEMO nao gerou custo'; END IF;

  RAISE NOTICE 'RD-38 OK: 3 RPCs + tabela + policy + grant por coluna + % ajudas; DEMO com % custo(s)', v_aj, v_seed;
END $$;
