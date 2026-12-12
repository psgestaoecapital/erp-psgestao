-- RD-107 · Ato Conjunto RFB/CGIBS nº 11, de 09/12/2026 (DOU 11/12/2026 p.117)
-- Norma: ATO-CONJUNTO-RFB-CGIBS-11/2026 · RFB/CGIBS · 09/12/2026
-- Link oficial: https://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=11/12/2026&jornal=515&pagina=117
-- Vigência 11/12/2026 · Prazo ERP 01/01/2027.
--
-- O QUE A NORMA DIZ: imóvel sem valor de referência no CIB/Sinter em 31/12/2026 pode ter o VALOR INICIAL do
-- redutor de ajuste (que reduz a base de IBS/CBS na venda) fixado por ESTIMATIVA DE MERCADO, se o dono não
-- optar pelo valor de aquisição atualizado (art. 375 §2º Dec. 12.955/2026). Data-base: 31/12/2026. Comprovação:
-- laudo NBR 14653 (ART/RRT), ou IPTU 01/01/2027, ou ITBI/ITCMD mais recente + IPCA até 31/12/2026, ou valor de
-- referência do ITBI municipal, ou VTN do ITR (rural), ou transações equivalentes entre 01/07 e 31/12/2026.
-- Opção informada na 1ª alienação a partir de 01/01/2027 (NF-e ABI modelo 77) e é IRRETRATÁVEL. Revisão pelo
-- fisco: laudo inidôneo, valor >20% acima da referência, obra em andamento em 31/12/2026.
--
-- FATIA 1 (data model): registro por imóvel do método/valor inicial do redutor, data-base, comprovação, anexos
-- e marcações, com alertas derivados (obra em andamento; estimativa >20% acima da referência; valor a confirmar;
-- opção irretratável após a 1ª venda). A NF-e ABI (modelo 77) ainda NÃO existe no ERP: o dado fica pronto e o
-- valor legal não confirmado entra como "a confirmar" (valor_confirmado=false) e NÃO é aplicado.
--
-- ADITIVA: tabela/índices/funções NOVOS; RLS por empresa, REVOKE anon/PUBLIC; escrita só por RPC guardada.
-- Não altera dado existente de nenhuma empresa (sem UPDATE/DELETE em linhas já gravadas). Idempotente.
-- Code: auditor_pdca_1

-- 1) Registro do redutor de ajuste por imóvel (um por imóvel/unidade)
CREATE TABLE IF NOT EXISTS public.fiscal_imovel_redutor_ajuste (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  -- Identificação do imóvel (texto livre; não aponta para dado de cliente real)
  descricao text NOT NULL,                       -- descrição/unidade (ex.: "Ed. Aurora - apto 702")
  matricula text,                                -- matrícula do registro de imóveis
  endereco text,
  obra_id uuid,                                  -- vínculo opcional com a obra/empreendimento
  -- Método do valor inicial do redutor (art. 375 §2º Dec. 12.955/2026)
  metodo text NOT NULL CHECK (metodo IN ('referencia_cib','aquisicao_atualizado','estimativa_mercado')),
  valor_inicial numeric(16,2) CHECK (valor_inicial IS NULL OR valor_inicial >= 0),   -- valor inicial do redutor
  valor_referencia numeric(16,2) CHECK (valor_referencia IS NULL OR valor_referencia >= 0), -- referência CIB/Sinter (p/ alerta >20%)
  data_base date NOT NULL DEFAULT DATE '2026-12-31',   -- data-base legal (31/12/2026)
  -- Tipo de comprovação do valor (quando por estimativa/laudo)
  tipo_comprovacao text CHECK (tipo_comprovacao IS NULL OR tipo_comprovacao IN
    ('laudo_nbr14653','iptu','itbi_itcmd_ipca','referencia_itbi','vtn_itr','transacoes_equivalentes')),
  -- Marcações da norma
  valor_confirmado boolean NOT NULL DEFAULT false,  -- false = "a confirmar" (não aplicado)
  obra_em_andamento boolean NOT NULL DEFAULT false, -- obra em andamento em 31/12/2026 (revisão do fisco)
  opcao_irretratavel boolean NOT NULL DEFAULT false,-- true após a 1ª alienação (irretratável)
  primeira_alienacao_em date,                       -- data da 1ª alienação a partir de 01/01/2027
  observacao text,
  criado_por uuid, created_at timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid, updated_at timestamptz,
  deleted_at timestamptz, deleted_by uuid, delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_fiscal_imovel_redutor_company
  ON public.fiscal_imovel_redutor_ajuste(company_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_fiscal_imovel_redutor_obra
  ON public.fiscal_imovel_redutor_ajuste(company_id, obra_id) WHERE deleted_at IS NULL;

ALTER TABLE public.fiscal_imovel_redutor_ajuste ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fiscal_imovel_redutor_ajuste FROM anon, PUBLIC;
GRANT SELECT ON public.fiscal_imovel_redutor_ajuste TO authenticated;
DROP POLICY IF EXISTS fiscal_imovel_redutor_sel_por_empresa ON public.fiscal_imovel_redutor_ajuste;
CREATE POLICY fiscal_imovel_redutor_sel_por_empresa ON public.fiscal_imovel_redutor_ajuste
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Listar os registros da empresa, com alertas derivados (SECURITY DEFINER guardada)
CREATE OR REPLACE FUNCTION public.fn_fiscal_imovel_redutor_listar(p_company_id uuid, p_incluir_excluidas boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'pendente_confirmacao')::boolean DESC, x->>'descricao'), '[]'::jsonb)
    INTO v FROM (
    SELECT jsonb_build_object(
      'id', r.id, 'descricao', r.descricao, 'matricula', r.matricula, 'endereco', r.endereco,
      'obra_id', r.obra_id, 'metodo', r.metodo,
      'valor_inicial', r.valor_inicial, 'valor_referencia', r.valor_referencia,
      'data_base', r.data_base, 'tipo_comprovacao', r.tipo_comprovacao,
      'valor_confirmado', r.valor_confirmado,
      'obra_em_andamento', r.obra_em_andamento,
      'opcao_irretratavel', r.opcao_irretratavel,
      'primeira_alienacao_em', r.primeira_alienacao_em,
      -- alertas derivados da norma
      'pendente_confirmacao', (NOT r.valor_confirmado),
      'alerta_obra_andamento', r.obra_em_andamento,
      'alerta_estimativa_acima_ref', (
        r.metodo = 'estimativa_mercado' AND r.valor_referencia IS NOT NULL AND r.valor_referencia > 0
        AND r.valor_inicial IS NOT NULL AND r.valor_inicial > r.valor_referencia * 1.20),
      'observacao', r.observacao,
      'excluida', (r.deleted_at IS NOT NULL)
    ) AS x
    FROM fiscal_imovel_redutor_ajuste r
    WHERE r.company_id = p_company_id
      AND (p_incluir_excluidas OR r.deleted_at IS NULL)
  ) t;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_imovel_redutor_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_imovel_redutor_listar(uuid, boolean) TO authenticated;

-- 3) Incluir/editar o registro (SECURITY DEFINER guardada: valida empresa, usuário e cada campo)
CREATE OR REPLACE FUNCTION public.fn_fiscal_imovel_redutor_salvar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id    uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp  uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_desc  text := NULLIF(btrim(coalesce(p_dados->>'descricao','')),'');
  v_metodo text := NULLIF(btrim(coalesce(p_dados->>'metodo','')),'');
  v_tipo  text := NULLIF(btrim(coalesce(p_dados->>'tipo_comprovacao','')),'');
  v_vini  numeric := NULLIF(p_dados->>'valor_inicial','')::numeric;
  v_vref  numeric := NULLIF(p_dados->>'valor_referencia','')::numeric;
  v_confirmado boolean := coalesce((p_dados->>'valor_confirmado')::boolean, false);
  v_obra_and boolean := coalesce((p_dados->>'obra_em_andamento')::boolean, false);
  v_result uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_desc IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'descricao_obrigatoria'); END IF;
  IF v_metodo IS NULL OR v_metodo NOT IN ('referencia_cib','aquisicao_atualizado','estimativa_mercado') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'metodo_invalido'); END IF;
  IF v_tipo IS NOT NULL AND v_tipo NOT IN
      ('laudo_nbr14653','iptu','itbi_itcmd_ipca','referencia_itbi','vtn_itr','transacoes_equivalentes') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_comprovacao_invalido'); END IF;
  IF v_vini IS NOT NULL AND v_vini < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'valor_inicial_negativo'); END IF;
  IF v_vref IS NOT NULL AND v_vref < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'valor_referencia_negativo'); END IF;

  IF v_id IS NULL THEN
    INSERT INTO fiscal_imovel_redutor_ajuste
      (company_id, descricao, matricula, endereco, obra_id, metodo, valor_inicial, valor_referencia,
       data_base, tipo_comprovacao, valor_confirmado, obra_em_andamento, opcao_irretratavel,
       primeira_alienacao_em, observacao, criado_por)
    VALUES
      (v_comp, v_desc, NULLIF(btrim(coalesce(p_dados->>'matricula','')),''),
       NULLIF(btrim(coalesce(p_dados->>'endereco','')),''), NULLIF(p_dados->>'obra_id','')::uuid,
       v_metodo, v_vini, v_vref,
       coalesce(NULLIF(p_dados->>'data_base','')::date, DATE '2026-12-31'), v_tipo,
       v_confirmado, v_obra_and,
       coalesce((p_dados->>'opcao_irretratavel')::boolean, false),
       NULLIF(p_dados->>'primeira_alienacao_em','')::date,
       NULLIF(btrim(coalesce(p_dados->>'observacao','')),''), auth.uid())
    RETURNING id INTO v_result;
  ELSE
    UPDATE fiscal_imovel_redutor_ajuste SET
      descricao = v_desc,
      matricula = NULLIF(btrim(coalesce(p_dados->>'matricula','')),''),
      endereco = NULLIF(btrim(coalesce(p_dados->>'endereco','')),''),
      obra_id = NULLIF(p_dados->>'obra_id','')::uuid,
      metodo = v_metodo, valor_inicial = v_vini, valor_referencia = v_vref,
      data_base = coalesce(NULLIF(p_dados->>'data_base','')::date, data_base),
      tipo_comprovacao = v_tipo, valor_confirmado = v_confirmado, obra_em_andamento = v_obra_and,
      opcao_irretratavel = coalesce((p_dados->>'opcao_irretratavel')::boolean, opcao_irretratavel),
      primeira_alienacao_em = NULLIF(p_dados->>'primeira_alienacao_em','')::date,
      observacao = NULLIF(btrim(coalesce(p_dados->>'observacao','')),''),
      atualizado_por = auth.uid(), updated_at = now()
    WHERE id = v_id AND company_id = v_comp AND deleted_at IS NULL
    RETURNING id INTO v_result;
    IF v_result IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_result);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_imovel_redutor_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_imovel_redutor_salvar(jsonb) TO authenticated;

-- 4) Excluir (soft delete rastreável, motivo obrigatório)
CREATE OR REPLACE FUNCTION public.fn_fiscal_imovel_redutor_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM fiscal_imovel_redutor_ajuste WHERE id = p_id AND deleted_at IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE fiscal_imovel_redutor_ajuste
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_fiscal_imovel_redutor_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fiscal_imovel_redutor_excluir(uuid, text) TO authenticated;

-- 5) Tela em system_screens (sub-rota do módulo fiscal já existente) e feature_catalog
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('S.fiscal.redutor_imovel', '/dashboard/fiscal/redutor-imovel', 'gestao_empresarial',
   'Redutor de ajuste do imóvel (IBS/CBS)',
   'RD-107 · Ato Conjunto RFB/CGIBS 11/2026: valor inicial do redutor de ajuste do IBS/CBS por imóvel (método referência CIB / aquisição atualizada / estimativa de mercado), data-base 31/12/2026, comprovação (laudo NBR 14653, IPTU, ITBI/ITCMD+IPCA, referência ITBI, VTN do ITR, transações equivalentes), com alertas de obra em andamento e estimativa >20% acima da referência, e marcação de opção irretratável após a 1ª venda. Valor não confirmado entra como "a confirmar" e não é aplicado.',
   'fiscal_hub', 'parcial', 'alta', false,
   'Fatia 1 (data model + RPCs). A NF-e ABI modelo 77 ainda não existe no ERP; o dado fica pronto.')
ON CONFLICT (id) DO UPDATE SET descricao_funcional = EXCLUDED.descricao_funcional, estado_real = EXCLUDED.estado_real;

INSERT INTO public.feature_catalog (id, module_id, area, titulo, status, percentual_pronto, prioridade, descricao_executiva, descricao_tecnica)
VALUES ('F.fiscal.redutor_imovel', 'fiscal_hub', 'gestao_empresarial', 'Redutor de ajuste do imóvel (IBS/CBS)',
        'parcial', 20, 'alta',
        'Registro por imóvel do valor inicial do redutor de ajuste do IBS/CBS (Ato Conjunto RFB/CGIBS 11/2026), com método, data-base, comprovação e alertas.',
        'fiscal_imovel_redutor_ajuste + fn_fiscal_imovel_redutor_listar/salvar/excluir; tela /dashboard/fiscal/redutor-imovel')
ON CONFLICT (id) DO NOTHING;

-- 6) "?" de ajuda (RD-95) — um por campo/ação da tela
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('fiscal.redutor_imovel.novo', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Novo imóvel',
   'Clique para cadastrar o valor inicial do redutor de ajuste de um imóvel, com o método e a comprovação.',
   'Prepara o redutor que diminui a base de IBS/CBS na venda do imóvel, conforme o Ato Conjunto RFB/CGIBS 11/2026.',
   'Apartamento 702 do Ed. Aurora, por estimativa de mercado, laudo NBR 14653.',
   'Cadastrar o valor como confirmado antes de ter o laudo ou a referência: deixe "a confirmar" até comprovar.',
   'construcao', 1, 'publicado'),
  ('fiscal.redutor_imovel.descricao', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Descrição do imóvel',
   'Identifique o imóvel ou a unidade (edifício, número, torre).',
   'Mostra na lista qual imóvel tem o redutor registrado.',
   'Ed. Aurora - apto 702', 'Deixar genérico demais e não achar o imóvel depois.', 'construcao', 2, 'publicado'),
  ('fiscal.redutor_imovel.matricula', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Matrícula',
   'Número da matrícula do imóvel no cartório de registro de imóveis.',
   'Liga o redutor ao registro oficial do imóvel, exigido na comprovação.',
   '123.456 do 2º RI', 'Confundir matrícula com a inscrição de IPTU.', 'construcao', 3, 'publicado'),
  ('fiscal.redutor_imovel.metodo', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Método do valor inicial',
   'Escolha como o valor inicial do redutor foi definido: referência do CIB, valor de aquisição atualizado ou estimativa de mercado.',
   'Define a regra legal usada (art. 375 §2º do Decreto 12.955/2026) e quais comprovantes são exigidos.',
   'Estimativa de mercado, quando não há valor de referência no CIB em 31/12/2026.',
   'Marcar estimativa sem guardar o laudo que a sustenta.', 'construcao', 4, 'publicado'),
  ('fiscal.redutor_imovel.valor_inicial', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Valor inicial',
   'Valor inicial do redutor na data-base de 31/12/2026, em reais.',
   'É o valor que reduz a base de IBS/CBS quando o imóvel for vendido.',
   'R$ 480.000,00', 'Informar o valor de venda em vez do valor inicial do redutor.', 'construcao', 5, 'publicado'),
  ('fiscal.redutor_imovel.valor_referencia', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Valor de referência (CIB)',
   'Valor de referência do imóvel no CIB/Sinter, se houver. Deixe em branco quando não existir.',
   'Serve para o alerta quando a estimativa fica mais de 20% acima da referência (sujeita à revisão do fisco).',
   'R$ 400.000,00', 'Preencher com a estimativa em vez da referência oficial.', 'construcao', 6, 'publicado'),
  ('fiscal.redutor_imovel.data_base', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Data-base',
   'Data-base do valor inicial. A norma fixa 31/12/2026.',
   'Garante que o valor foi apurado na data exigida pela norma.',
   '31/12/2026', 'Usar a data da venda em vez da data-base legal.', 'construcao', 7, 'publicado'),
  ('fiscal.redutor_imovel.tipo_comprovacao', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Tipo de comprovação',
   'Qual documento sustenta o valor: laudo NBR 14653, IPTU 01/01/2027, ITBI/ITCMD + IPCA, referência do ITBI, VTN do ITR (rural) ou transações equivalentes.',
   'Registra a prova exigida pela norma e que deve ser guardada até a prescrição.',
   'Laudo NBR 14653 com ART/RRT.', 'Marcar o tipo e não anexar o documento correspondente.', 'construcao', 8, 'publicado'),
  ('fiscal.redutor_imovel.valor_confirmado', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Valor confirmado',
   'Marque só quando o valor estiver comprovado. Enquanto não, ele fica "a confirmar" e não é aplicado.',
   'Impede que um valor sem comprovação seja usado no cálculo e induza o cliente a erro (RD-107).',
   'Deixe desmarcado até ter o laudo.', 'Confirmar sem a prova guardada.', 'construcao', 9, 'publicado'),
  ('fiscal.redutor_imovel.obra_em_andamento', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Obra em andamento em 31/12/2026',
   'Marque se o imóvel estava com obra em andamento em 31/12/2026.',
   'Gera o alerta de que o valor pode ser revisto pelo fisco nesse caso.',
   'Marcado para unidades ainda em construção.', 'Esquecer de marcar em unidades na planta.', 'construcao', 10, 'publicado'),
  ('fiscal.redutor_imovel.opcao_irretratavel', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Opção irretratável',
   'Fica marcada após a 1ª alienação a partir de 01/01/2027: a opção do método passa a ser irretratável.',
   'Avisa que o método já não pode ser trocado, só retificado por erro de fato antes de fiscalização.',
   'Marcada depois da primeira venda da unidade.', 'Tentar trocar o método depois da 1ª venda.', 'construcao', 11, 'publicado'),
  ('fiscal.redutor_imovel.excluir', '/dashboard/fiscal/redutor-imovel', 'Redutor de ajuste do imóvel', 'Excluir',
   'Remove o registro do redutor, com motivo obrigatório (exclusão rastreável).',
   'Mantém o histórico de quem removeu e por quê.',
   'Cadastro em duplicidade.', 'Excluir sem informar o motivo.', 'construcao', 12, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 7) PROVA RD-38 — falha a migration se a estrutura esperada divergir
DO $$
DECLARE v_cols int; v_fn int; v_scr int; v_aj int;
BEGIN
  SELECT count(*) INTO v_cols FROM information_schema.columns
   WHERE table_schema='public' AND table_name='fiscal_imovel_redutor_ajuste'
     AND column_name IN ('company_id','metodo','valor_inicial','data_base','tipo_comprovacao','valor_confirmado','obra_em_andamento','opcao_irretratavel');
  IF v_cols <> 8 THEN RAISE EXCEPTION 'RD-38: colunas esperadas ausentes (achou %)', v_cols; END IF;

  SELECT count(*) INTO v_fn FROM pg_proc
   WHERE proname IN ('fn_fiscal_imovel_redutor_listar','fn_fiscal_imovel_redutor_salvar','fn_fiscal_imovel_redutor_excluir');
  IF v_fn <> 3 THEN RAISE EXCEPTION 'RD-38: funcoes RPC esperadas ausentes (achou %)', v_fn; END IF;

  SELECT count(*) INTO v_scr FROM public.system_screens WHERE id='S.fiscal.redutor_imovel';
  IF v_scr <> 1 THEN RAISE EXCEPTION 'RD-38: system_screens nao registrado'; END IF;

  SELECT count(*) INTO v_aj FROM public.erp_ajuda_campo WHERE rota='/dashboard/fiscal/redutor-imovel';
  IF v_aj < 12 THEN RAISE EXCEPTION 'RD-38: ajuda (RD-95) incompleta (achou %)', v_aj; END IF;

  RAISE NOTICE 'RD-38 OK: fiscal_imovel_redutor_ajuste criada; 3 RPCs; system_screens ok; % chaves de ajuda', v_aj;
END $$;
