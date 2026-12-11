-- PS EHS · M23 Meio Ambiente — Fatia 4: Inventário de resíduos (NBR 10004 / SINIR)
-- Requisito blueprint 0a448e1a: Resíduos: inventário por tipo e classe (NBR 10004), geração por
--   período, armazenamento temporário, MTR emitido no SINIR e Certificado de Destinação Final (CDF)
--   do destinador, com saldo gerado × destinado. [CEO 21/11]
-- Aditiva: tabela/índices/funções NOVOS; RLS por empresa, REVOKE anon/PUBLIC; acesso só por RPC guardada.
-- Não altera dado existente de nenhuma empresa (sem UPDATE/DELETE em linhas já gravadas).
-- Code: aud8claudeps

-- 1) Tabela do inventário de resíduos (um registro por resíduo/período de referência)
CREATE TABLE IF NOT EXISTS public.ehs_ma_residuo (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  unidade text,                               -- unidade/planta geradora (nome)
  nome text NOT NULL,                         -- descrição do resíduo
  classe text NOT NULL CHECK (classe IN ('I','IIA','IIB')),   -- NBR 10004: I perigoso, IIA não inerte, IIB inerte
  estado_fisico text NOT NULL DEFAULT 'solido' CHECK (estado_fisico IN ('solido','liquido','pastoso','gasoso')),
  acondicionamento text,                      -- como é acondicionado (tambor, bombona, big bag…)
  armazenamento text,                         -- local de armazenamento temporário
  destino text CHECK (destino IS NULL OR destino IN
    ('reciclagem','reutilizacao','compostagem','coprocessamento','incineracao','aterro','outro')),
  destinador text,                            -- empresa destinadora (transportador/receptor)
  referencia text,                            -- período de referência (ex.: ano 2026, mês 06/2026)
  unidade_medida text NOT NULL DEFAULT 'kg' CHECK (unidade_medida IN ('kg','t','L','m3','un')),
  gerado numeric(14,3) NOT NULL DEFAULT 0 CHECK (gerado >= 0),       -- quantidade gerada no período
  destinado numeric(14,3) NOT NULL DEFAULT 0 CHECK (destinado >= 0), -- quantidade destinada no período
  mtr_numero text,                            -- nº do MTR emitido no SINIR
  cdf_numero text,                            -- nº do Certificado de Destinação Final do destinador
  observacao text,
  criado_por uuid, created_at timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid, updated_at timestamptz,
  deleted_at timestamptz, deleted_by uuid, delete_motivo text,
  CONSTRAINT ehs_ma_residuo_destinado_ate_gerado CHECK (destinado <= gerado)
);
CREATE INDEX IF NOT EXISTS ix_ehs_ma_residuo_company ON public.ehs_ma_residuo(company_id, classe) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_ehs_ma_residuo_referencia ON public.ehs_ma_residuo(company_id, referencia) WHERE deleted_at IS NULL;

ALTER TABLE public.ehs_ma_residuo ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_ma_residuo FROM anon, PUBLIC;
-- Leitura direta (ex.: views futuras) sempre escopada por empresa; escrita só por RPC guardada.
GRANT SELECT ON public.ehs_ma_residuo TO authenticated;
DROP POLICY IF EXISTS ehs_ma_residuo_sel_por_empresa ON public.ehs_ma_residuo;
CREATE POLICY ehs_ma_residuo_sel_por_empresa ON public.ehs_ma_residuo
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Listar o inventário da empresa (SECURITY DEFINER guardada) com saldo e pendência de MTR/CDF derivados
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_residuo_listar(p_company_id uuid, p_incluir_excluidas boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'saldo_pendente')::boolean DESC,
                                       x->>'classe', x->>'nome'), '[]'::jsonb) INTO v FROM (
    SELECT jsonb_build_object(
      'id', r.id, 'unidade', r.unidade, 'nome', r.nome, 'classe', r.classe,
      'estado_fisico', r.estado_fisico, 'acondicionamento', r.acondicionamento,
      'armazenamento', r.armazenamento, 'destino', r.destino, 'destinador', r.destinador,
      'referencia', r.referencia, 'unidade_medida', r.unidade_medida,
      'gerado', r.gerado, 'destinado', r.destinado,
      'saldo', (r.gerado - r.destinado),
      'saldo_pendente', ((r.gerado - r.destinado) > 0),
      'mtr_numero', r.mtr_numero, 'cdf_numero', r.cdf_numero,
      -- destinou quantidade mas não registrou o MTR ou o CDF (pendência documental)
      'falta_mtr', (r.destinado > 0 AND NULLIF(btrim(coalesce(r.mtr_numero,'')),'') IS NULL),
      'falta_cdf', (r.destinado > 0 AND NULLIF(btrim(coalesce(r.cdf_numero,'')),'') IS NULL),
      'observacao', r.observacao,
      'excluida', (r.deleted_at IS NOT NULL)
    ) AS x
    FROM ehs_ma_residuo r
    WHERE r.company_id = p_company_id
      AND (p_incluir_excluidas OR r.deleted_at IS NULL)
  ) t;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_residuo_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_residuo_listar(uuid, boolean) TO authenticated;

-- 3) Incluir/editar o resíduo (SECURITY DEFINER guardada: valida empresa, usuário e cada campo)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_residuo_salvar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id      uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp    uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_nome    text := NULLIF(btrim(coalesce(p_dados->>'nome','')),'');
  v_classe  text := NULLIF(btrim(coalesce(p_dados->>'classe','')),'');
  v_estado  text := coalesce(NULLIF(p_dados->>'estado_fisico',''),'solido');
  v_destino text := NULLIF(btrim(coalesce(p_dados->>'destino','')),'');
  v_um      text := coalesce(NULLIF(p_dados->>'unidade_medida',''),'kg');
  v_ger     numeric := coalesce(NULLIF(p_dados->>'gerado','')::numeric, 0);
  v_dest    numeric := coalesce(NULLIF(p_dados->>'destinado','')::numeric, 0);
  v_result  uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  IF v_classe IS NULL OR v_classe NOT IN ('I','IIA','IIB') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'classe_invalida'); END IF;
  IF v_estado NOT IN ('solido','liquido','pastoso','gasoso') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'estado_fisico_invalido'); END IF;
  IF v_destino IS NOT NULL AND v_destino NOT IN
      ('reciclagem','reutilizacao','compostagem','coprocessamento','incineracao','aterro','outro') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'destino_invalido'); END IF;
  IF v_um NOT IN ('kg','t','L','m3','un') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'unidade_medida_invalida'); END IF;
  IF v_ger < 0 OR v_dest < 0 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'quantidade_nao_pode_ser_negativa'); END IF;
  IF v_dest > v_ger THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'destinado_nao_pode_exceder_o_gerado'); END IF;

  IF v_id IS NULL THEN
    INSERT INTO ehs_ma_residuo
      (company_id, unidade, nome, classe, estado_fisico, acondicionamento, armazenamento, destino,
       destinador, referencia, unidade_medida, gerado, destinado, mtr_numero, cdf_numero, observacao, criado_por)
    VALUES
      (v_comp, NULLIF(btrim(coalesce(p_dados->>'unidade','')),''), v_nome, v_classe, v_estado,
       NULLIF(btrim(coalesce(p_dados->>'acondicionamento','')),''),
       NULLIF(btrim(coalesce(p_dados->>'armazenamento','')),''), v_destino,
       NULLIF(btrim(coalesce(p_dados->>'destinador','')),''),
       NULLIF(btrim(coalesce(p_dados->>'referencia','')),''), v_um, v_ger, v_dest,
       NULLIF(btrim(coalesce(p_dados->>'mtr_numero','')),''),
       NULLIF(btrim(coalesce(p_dados->>'cdf_numero','')),''),
       NULLIF(btrim(coalesce(p_dados->>'observacao','')),''), auth.uid())
    RETURNING id INTO v_result;
  ELSE
    UPDATE ehs_ma_residuo SET
      unidade = NULLIF(btrim(coalesce(p_dados->>'unidade','')),''),
      nome = v_nome, classe = v_classe, estado_fisico = v_estado,
      acondicionamento = NULLIF(btrim(coalesce(p_dados->>'acondicionamento','')),''),
      armazenamento = NULLIF(btrim(coalesce(p_dados->>'armazenamento','')),''),
      destino = v_destino, destinador = NULLIF(btrim(coalesce(p_dados->>'destinador','')),''),
      referencia = NULLIF(btrim(coalesce(p_dados->>'referencia','')),''),
      unidade_medida = v_um, gerado = v_ger, destinado = v_dest,
      mtr_numero = NULLIF(btrim(coalesce(p_dados->>'mtr_numero','')),''),
      cdf_numero = NULLIF(btrim(coalesce(p_dados->>'cdf_numero','')),''),
      observacao = NULLIF(btrim(coalesce(p_dados->>'observacao','')),''),
      atualizado_por = auth.uid(), updated_at = now()
    WHERE id = v_id AND company_id = v_comp AND deleted_at IS NULL
    RETURNING id INTO v_result;
    IF v_result IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_result);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_residuo_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_residuo_salvar(jsonb) TO authenticated;

-- 4) Excluir (soft delete rastreável, motivo obrigatório)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_residuo_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_ma_residuo WHERE id = p_id AND deleted_at IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_ma_residuo
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_residuo_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_residuo_excluir(uuid, text) TO authenticated;

-- 5) Tela em system_screens (entrega só conta se o usuário a enxerga) — sub-rota do módulo já existente
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('S.ehs.meio_ambiente.residuos', '/dashboard/ehs/meio-ambiente/residuos', 'compliance', 'PS EHS · Inventário de resíduos',
   'M23 fatia 4: inventário de resíduos por tipo e classe (NBR 10004: I perigoso, IIA não inerte, IIB inerte), com geração por período, acondicionamento e armazenamento temporário, destino e destinador, nº do MTR (SINIR) e do Certificado de Destinação Final (CDF), e saldo gerado × destinado. Destaca saldo pendente e falta de MTR/CDF.',
   'ehs_meio_ambiente', 'parcial', 'media', false,
   'Fatia 4 de M23; integra as licenças (fatia 2), as obrigações (fatia 3) e os monitoramentos da próxima fatia.')
ON CONFLICT (id) DO UPDATE SET descricao_funcional = EXCLUDED.descricao_funcional, estado_real = EXCLUDED.estado_real;

INSERT INTO public.feature_catalog (id, module_id, area, titulo, status, percentual_pronto, prioridade, descricao_executiva, descricao_tecnica)
VALUES ('F.ehs.meio_ambiente.residuos', 'ehs_meio_ambiente', 'compliance', 'Inventário de resíduos',
        'parcial', 20, 'alta',
        'Inventário de resíduos por classe (NBR 10004) com geração, destinação, MTR (SINIR), CDF e saldo gerado × destinado, parte do M23 Meio Ambiente.',
        'ehs_ma_residuo + fn_ehs_ma_residuo_listar/salvar/excluir; tela /dashboard/ehs/meio-ambiente/residuos')
ON CONFLICT (id) DO NOTHING;

-- 6) "?" de ajuda (RD-95) — um por campo/ação da tela de resíduos
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.meio_ambiente.residuo.novo', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Novo resíduo',
   'Clique para cadastrar um resíduo no inventário, com classe, geração e destinação.',
   'Monta o inventário de resíduos exigido para o licenciamento e para as declarações aos órgãos.',
   'Óleo lubrificante usado (classe I), gerado 200 kg no mês, destinado a coprocessamento.',
   'Lançar só o que foi destinado e esquecer de registrar o que foi gerado: o saldo fica errado.',
   'compliance', 1, 'publicado'),
  ('ehs.meio_ambiente.residuo.unidade', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Unidade',
   'A unidade, planta ou endereço gerador do resíduo.',
   'Separa o inventário por local quando a empresa tem mais de uma unidade.',
   'Planta Matriz; Filial Anápolis.',
   'Deixar em branco quando há várias unidades: não dá para saber de qual local é o resíduo.',
   'compliance', 2, 'publicado'),
  ('ehs.meio_ambiente.residuo.nome', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Resíduo',
   'A descrição do resíduo.',
   'Identifica o resíduo no inventário e nas declarações.',
   'Óleo lubrificante usado; sucata metálica; lodo de ETE; lâmpadas fluorescentes.',
   'Usar um nome genérico como "lixo": descreva o resíduo para classificá-lo corretamente.',
   'compliance', 3, 'publicado'),
  ('ehs.meio_ambiente.residuo.classe', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Classe (NBR 10004)',
   'A classe conforme a NBR 10004: I (perigoso), IIA (não inerte) ou IIB (inerte).',
   'A classe define o cuidado no armazenamento, transporte e destinação do resíduo.',
   'Óleo usado e lâmpadas = classe I; papel/plástico = IIA; entulho inerte = IIB.',
   'Classificar como inerte (IIB) um resíduo que na verdade é perigoso (I).',
   'compliance', 4, 'publicado'),
  ('ehs.meio_ambiente.residuo.estado_fisico', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Estado físico',
   'Se o resíduo é sólido, líquido, pastoso ou gasoso.',
   'Influencia o acondicionamento e a forma de transporte e destinação.',
   'Óleo usado = líquido; sucata = sólido; lodo = pastoso.',
   'Marcar sólido um resíduo líquido, o que muda o acondicionamento exigido.',
   'compliance', 5, 'publicado'),
  ('ehs.meio_ambiente.residuo.acondicionamento', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Acondicionamento',
   'Como o resíduo é acondicionado.',
   'Mostra que o resíduo está guardado de forma segura até a destinação.',
   'Tambor de 200 L; bombona; big bag; caçamba identificada.',
   'Não registrar o acondicionamento de um resíduo perigoso, exigido pela fiscalização.',
   'compliance', 6, 'publicado'),
  ('ehs.meio_ambiente.residuo.armazenamento', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Armazenamento',
   'O local de armazenamento temporário do resíduo na unidade.',
   'Indica onde o resíduo fica até ser destinado, para inspeção e controle.',
   'Central de resíduos; baia coberta identificada; abrigo de resíduos perigosos.',
   'Armazenar resíduo perigoso sem local definido e sem registro.',
   'compliance', 7, 'publicado'),
  ('ehs.meio_ambiente.residuo.destino', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Destino',
   'Para onde o resíduo é destinado: reciclagem, reutilização, compostagem, coprocessamento, incineração, aterro ou outro.',
   'Comprova a destinação ambientalmente adequada, exigida pela Política Nacional de Resíduos.',
   'Óleo usado → coprocessamento; sucata → reciclagem; rejeito → aterro licenciado.',
   'Mandar para aterro comum um resíduo que exige destinação específica (classe I).',
   'compliance', 8, 'publicado'),
  ('ehs.meio_ambiente.residuo.destinador', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Destinador',
   'A empresa que recebe/transporta o resíduo para a destinação final.',
   'Identifica o responsável pela destinação e emissor do Certificado de Destinação Final.',
   'Transportadora licenciada; receptor com licença de operação para o resíduo.',
   'Entregar o resíduo a um destinador sem licença: a destinação deixa de ser válida.',
   'compliance', 9, 'publicado'),
  ('ehs.meio_ambiente.residuo.referencia', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Período de referência',
   'O período a que a geração e a destinação se referem.',
   'Permite acompanhar a geração ao longo do tempo e montar as declarações por período.',
   'Ano 2026; mês 06/2026.',
   'Somar meses diferentes num único registro: separe por período de referência.',
   'compliance', 10, 'publicado'),
  ('ehs.meio_ambiente.residuo.unidade_medida', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Unidade de medida',
   'A unidade das quantidades: kg, t (tonelada), L, m³ ou unidades.',
   'Garante que gerado e destinado estão na mesma medida para o saldo fazer sentido.',
   'Óleo em litros (L); sucata em quilos (kg) ou toneladas (t).',
   'Lançar gerado em kg e destinado em toneladas: o saldo fica incoerente.',
   'compliance', 11, 'publicado'),
  ('ehs.meio_ambiente.residuo.gerado', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Gerado',
   'A quantidade de resíduo gerada no período de referência.',
   'É a base do inventário e do saldo a destinar.',
   '200 (kg) no mês.',
   'Esquecer de atualizar o gerado quando o período muda.',
   'compliance', 12, 'publicado'),
  ('ehs.meio_ambiente.residuo.destinado', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Destinado',
   'A quantidade já destinada no período (não pode passar do gerado).',
   'Com o gerado, calcula o saldo que ainda está armazenado esperando destinação.',
   '150 (kg) destinados de 200 gerados → saldo 50.',
   'Lançar destinado maior que o gerado: o sistema recusa, pois o saldo ficaria negativo.',
   'compliance', 13, 'publicado'),
  ('ehs.meio_ambiente.residuo.mtr_numero', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'MTR (SINIR)',
   'O número do Manifesto de Transporte de Resíduos emitido no SINIR.',
   'É o documento que acompanha o transporte do resíduo até o destino.',
   'MTR 2026000123456 emitido no SINIR.',
   'Destinar o resíduo sem registrar o MTR: fica a pendência documental destacada na lista.',
   'compliance', 14, 'publicado'),
  ('ehs.meio_ambiente.residuo.cdf_numero', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'CDF',
   'O número do Certificado de Destinação Final emitido pelo destinador.',
   'Comprova que o resíduo teve destinação final adequada.',
   'CDF 789/2026 do receptor.',
   'Considerar o resíduo destinado sem ter o CDF: sem o certificado falta a prova da destinação.',
   'compliance', 15, 'publicado'),
  ('ehs.meio_ambiente.residuo.saldo', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Saldo (gerado × destinado)',
   'Não preenche: é o gerado menos o destinado, calculado automaticamente.',
   'Mostra quanto do resíduo ainda está armazenado esperando destinação.',
   'Gerado 200, destinado 150 → saldo 50 a destinar.',
   'Ignorar um saldo alto por muito tempo: resíduo não pode ficar armazenado além do permitido.',
   'compliance', 16, 'publicado'),
  ('ehs.meio_ambiente.residuo.observacao', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Observação',
   'Notas livres sobre o resíduo (código IBAMA, número do processo, etc.).',
   'Guarda o contexto que não cabe nos outros campos.',
   'Código do resíduo na lista do órgão; contrato de destinação nº 2026/45.',
   'Escrever aqui dados que têm campo próprio (MTR, CDF): use os campos certos.',
   'compliance', 17, 'publicado'),
  ('ehs.meio_ambiente.residuo.editar', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Editar',
   'Abre o resíduo para atualizar quantidades, destinação ou documentos (MTR/CDF).',
   'Mantém o inventário e o saldo em dia conforme o resíduo é destinado.',
   'Registrar a destinação do mês e o número do CDF recebido.',
   'Criar um resíduo novo a cada destinação em vez de atualizar o registro do período.',
   'compliance', 18, 'publicado'),
  ('ehs.meio_ambiente.residuo.excluir', '/dashboard/ehs/meio-ambiente/residuos', 'Inventário de resíduos', 'Excluir',
   'Remove o resíduo do inventário; exige um motivo e fica rastreável (quem e por quê).',
   'Nada some de verdade: o registro é removido com motivo, para auditoria.',
   'Registro em duplicidade → excluir com motivo "duplicado".',
   'Excluir sem motivo claro: o motivo é obrigatório e fica no histórico.',
   'compliance', 19, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 7) Seed de demonstração — SÓ em empresa DEMO (is_demo = true), idempotente (nunca dado de cliente)
INSERT INTO public.ehs_ma_residuo
  (company_id, unidade, nome, classe, estado_fisico, acondicionamento, armazenamento, destino, destinador,
   referencia, unidade_medida, gerado, destinado, mtr_numero, cdf_numero)
SELECT d.company_id, d.unidade, d.nome, d.classe, d.estado_fisico, d.acondicionamento, d.armazenamento,
       d.destino, d.destinador, d.referencia, d.unidade_medida, d.gerado, d.destinado, d.mtr_numero, d.cdf_numero
FROM (VALUES
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'Óleo lubrificante usado', 'I', 'liquido',
   'Tambor de 200 L', 'Central de resíduos perigosos', 'coprocessamento', 'Receptor licenciado',
   'Ano 2026', 'kg', 200.000, 150.000, 'MTR 2026000123456', NULL::text),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'Sucata metálica', 'IIB', 'solido',
   'Caçamba identificada', 'Baia coberta', 'reciclagem', 'Cooperativa de reciclagem',
   'Ano 2026', 'kg', 1200.000, 1200.000, 'MTR 2026000123789', 'CDF 789/2026'),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'Lodo de estação de tratamento de efluentes', 'IIA', 'pastoso',
   'Big bag', 'Abrigo coberto', 'aterro', 'Aterro licenciado',
   'Ano 2026', 'kg', 800.000, 0.000, NULL::text, NULL::text)
) AS d(company_id, unidade, nome, classe, estado_fisico, acondicionamento, armazenamento, destino, destinador,
       referencia, unidade_medida, gerado, destinado, mtr_numero, cdf_numero)
WHERE EXISTS (SELECT 1 FROM public.companies c WHERE c.id = d.company_id AND c.is_demo = true)
  AND NOT EXISTS (
    SELECT 1 FROM public.ehs_ma_residuo r
     WHERE r.company_id = d.company_id AND r.nome = d.nome AND r.referencia IS NOT DISTINCT FROM d.referencia);
