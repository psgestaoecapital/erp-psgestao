-- PS EHS · M23 Meio Ambiente — Fatia 2: Licenças ambientais (ISO 14001 / CONAMA 237)
-- Requisito blueprint 16035ea0: Licenças ambientais (prévia, instalação, operação, autorizações e
--   outorga de água) por unidade: órgão, número, validade, condicionantes com prazo e responsável.
--   Alerta para pedir a renovação com pelo menos 120 dias de antecedência (Res. CONAMA 237, art. 18 §4º).
-- Aditiva: tabela/índices/funções NOVOS; RLS por empresa, REVOKE anon/PUBLIC; acesso só por RPC guardada.
-- Não altera dado existente de nenhuma empresa (sem UPDATE/DELETE em linhas já gravadas).
-- Code: aud8claudeps

-- 1) Tabela das licenças ambientais por unidade
CREATE TABLE IF NOT EXISTS public.ehs_ma_licenca (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  unidade text,                               -- unidade/planta a que a licença se refere (nome)
  tipo text NOT NULL CHECK (tipo IN ('previa','instalacao','operacao','autorizacao','outorga_agua')),
  orgao text NOT NULL,                        -- órgão ambiental emissor (ex.: IBAMA, CETESB, IEMA)
  numero text NOT NULL,                       -- número da licença/autorização
  emissao date,                               -- data de emissão
  validade date,                              -- data de validade (nulo = sem validade definida)
  responsavel text,                           -- responsável pela licença e pela renovação
  -- condicionantes: lista [{ "texto": ..., "prazo": "AAAA-MM-DD"|null, "responsavel": ... }]
  condicionantes jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Antecedência do alerta de renovação (CONAMA 237, art. 18 §4º: pedir renovação com 120 dias de antecedência)
  antecedencia_renovacao_dias smallint NOT NULL DEFAULT 120 CHECK (antecedencia_renovacao_dias BETWEEN 1 AND 365),
  situacao text NOT NULL DEFAULT 'ativa' CHECK (situacao IN ('ativa','em_renovacao','vencida','encerrada')),
  observacao text,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  updated_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid,
  delete_motivo text,
  CONSTRAINT ehs_ma_licenca_condicionantes_array CHECK (jsonb_typeof(condicionantes) = 'array')
);
CREATE INDEX IF NOT EXISTS ix_ehs_ma_licenca_company ON public.ehs_ma_licenca(company_id, situacao) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_ehs_ma_licenca_validade ON public.ehs_ma_licenca(company_id, validade) WHERE deleted_at IS NULL;

ALTER TABLE public.ehs_ma_licenca ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_ma_licenca FROM anon, PUBLIC;
-- Leitura direta (ex.: views futuras) sempre escopada por empresa; escrita só por RPC guardada.
GRANT SELECT ON public.ehs_ma_licenca TO authenticated;
DROP POLICY IF EXISTS ehs_ma_licenca_sel_por_empresa ON public.ehs_ma_licenca;
CREATE POLICY ehs_ma_licenca_sel_por_empresa ON public.ehs_ma_licenca
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Listar as licenças da empresa (SECURITY DEFINER guardada) com alerta de renovação derivado
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_licenca_listar(p_company_id uuid, p_incluir_excluidas boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'alerta_renovacao')::boolean DESC,
                                       (x->>'validade') ASC NULLS LAST,
                                       x->>'orgao'), '[]'::jsonb) INTO v FROM (
    SELECT jsonb_build_object(
      'id', l.id, 'unidade', l.unidade, 'tipo', l.tipo, 'orgao', l.orgao, 'numero', l.numero,
      'emissao', l.emissao, 'validade', l.validade, 'responsavel', l.responsavel,
      'condicionantes', l.condicionantes, 'antecedencia_renovacao_dias', l.antecedencia_renovacao_dias,
      'situacao', l.situacao, 'observacao', l.observacao,
      'dias_para_vencer', CASE WHEN l.validade IS NULL THEN NULL ELSE (l.validade - current_date) END,
      -- Alerta: validade conhecida, não encerrada e dentro da janela de antecedência (ou já vencida)
      'alerta_renovacao', (l.validade IS NOT NULL AND l.situacao <> 'encerrada'
                           AND (l.validade - current_date) <= l.antecedencia_renovacao_dias),
      'vencida', (l.validade IS NOT NULL AND l.validade < current_date),
      'excluida', (l.deleted_at IS NOT NULL)
    ) AS x
    FROM ehs_ma_licenca l
    WHERE l.company_id = p_company_id
      AND (p_incluir_excluidas OR l.deleted_at IS NULL)
  ) t;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_licenca_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_licenca_listar(uuid, boolean) TO authenticated;

-- 3) Incluir/editar a licença (SECURITY DEFINER guardada: valida empresa, usuário e cada campo)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_licenca_salvar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id    uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp  uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_tipo  text := NULLIF(btrim(coalesce(p_dados->>'tipo','')),'');
  v_orgao text := NULLIF(btrim(coalesce(p_dados->>'orgao','')),'');
  v_num   text := NULLIF(btrim(coalesce(p_dados->>'numero','')),'');
  v_situ  text := coalesce(NULLIF(p_dados->>'situacao',''),'ativa');
  v_cond  jsonb := coalesce(p_dados->'condicionantes','[]'::jsonb);
  v_antec smallint := coalesce(NULLIF(p_dados->>'antecedencia_renovacao_dias','')::smallint, 120);
  v_result uuid;
  v_c jsonb;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_tipo IS NULL OR v_tipo NOT IN ('previa','instalacao','operacao','autorizacao','outorga_agua') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido'); END IF;
  IF v_orgao IS NULL OR v_num IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'orgao_e_numero_obrigatorios'); END IF;
  IF v_situ NOT IN ('ativa','em_renovacao','vencida','encerrada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao_invalida'); END IF;
  IF v_antec < 1 OR v_antec > 365 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'antecedencia_de_1_a_365_dias'); END IF;
  IF jsonb_typeof(v_cond) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'condicionantes_formato'); END IF;
  FOR v_c IN SELECT * FROM jsonb_array_elements(v_cond) LOOP
    IF NULLIF(btrim(coalesce(v_c->>'texto','')),'') IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'condicionante_sem_texto'); END IF;
  END LOOP;

  IF v_id IS NULL THEN
    INSERT INTO ehs_ma_licenca
      (company_id, unidade, tipo, orgao, numero, emissao, validade, responsavel,
       condicionantes, antecedencia_renovacao_dias, situacao, observacao, criado_por)
    VALUES
      (v_comp, NULLIF(btrim(coalesce(p_dados->>'unidade','')),''), v_tipo, v_orgao, v_num,
       NULLIF(p_dados->>'emissao','')::date, NULLIF(p_dados->>'validade','')::date,
       NULLIF(btrim(coalesce(p_dados->>'responsavel','')),''), v_cond, v_antec, v_situ,
       NULLIF(btrim(coalesce(p_dados->>'observacao','')),''), auth.uid())
    RETURNING id INTO v_result;
  ELSE
    UPDATE ehs_ma_licenca SET
      unidade = NULLIF(btrim(coalesce(p_dados->>'unidade','')),''),
      tipo = v_tipo, orgao = v_orgao, numero = v_num,
      emissao = NULLIF(p_dados->>'emissao','')::date, validade = NULLIF(p_dados->>'validade','')::date,
      responsavel = NULLIF(btrim(coalesce(p_dados->>'responsavel','')),''),
      condicionantes = v_cond, antecedencia_renovacao_dias = v_antec, situacao = v_situ,
      observacao = NULLIF(btrim(coalesce(p_dados->>'observacao','')),''),
      atualizado_por = auth.uid(), updated_at = now()
    WHERE id = v_id AND company_id = v_comp AND deleted_at IS NULL
    RETURNING id INTO v_result;
    IF v_result IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_result);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_licenca_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_licenca_salvar(jsonb) TO authenticated;

-- 4) Excluir (soft delete rastreável, motivo obrigatório)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_licenca_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_ma_licenca WHERE id = p_id AND deleted_at IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_ma_licenca
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = v_mot, situacao = 'encerrada'
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_licenca_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_licenca_excluir(uuid, text) TO authenticated;

-- 5) Tela em system_screens (entrega só conta se o usuário a enxerga) — sub-rota do módulo já existente
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('S.ehs.meio_ambiente.licencas', '/dashboard/ehs/meio-ambiente/licencas', 'compliance', 'PS EHS · Licenças ambientais',
   'M23 fatia 2: licenças ambientais (prévia, instalação, operação, autorização, outorga de água) por unidade — órgão, número, validade, condicionantes com prazo e responsável, e alerta de renovação com 120 dias de antecedência (CONAMA 237 art. 18 §4º).',
   'ehs_meio_ambiente', 'parcial', 'media', false,
   'Fatia 2 de M23; resíduos e monitoramentos entram nas fatias seguintes.')
ON CONFLICT (id) DO UPDATE SET descricao_funcional = EXCLUDED.descricao_funcional, estado_real = EXCLUDED.estado_real;

INSERT INTO public.feature_catalog (id, module_id, area, titulo, status, percentual_pronto, prioridade, descricao_executiva, descricao_tecnica)
VALUES ('F.ehs.meio_ambiente.licencas', 'ehs_meio_ambiente', 'compliance', 'Licenças ambientais',
        'parcial', 20, 'alta',
        'Registro das licenças ambientais por unidade com condicionantes e alerta de renovação (CONAMA 237), parte do M23 Meio Ambiente.',
        'ehs_ma_licenca + fn_ehs_ma_licenca_listar/salvar/excluir; tela /dashboard/ehs/meio-ambiente/licencas')
ON CONFLICT (id) DO NOTHING;

-- 6) "?" de ajuda (RD-95) — um por campo/ação da tela de licenças
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.meio_ambiente.licenca.nova', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Nova licença',
   'Clique para cadastrar uma licença ou autorização ambiental da unidade.',
   'Mantém o controle das licenças vigentes e dos prazos de renovação, evitando operar sem licença.',
   'Licença de Operação (LO) nº 123/2026 do órgão estadual, válida até 31/12/2029.',
   'Só lembrar da licença quando ela já venceu: o cadastro serve para avisar antes.',
   'compliance', 1, 'publicado'),
  ('ehs.meio_ambiente.licenca.unidade', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Unidade',
   'A unidade, planta ou endereço a que a licença se refere.',
   'Separa as licenças por local quando a empresa tem mais de uma unidade.',
   'Planta Matriz; Filial Anápolis; Unidade de abate.',
   'Deixar em branco quando há várias unidades: não dá para saber qual local está licenciado.',
   'compliance', 2, 'publicado'),
  ('ehs.meio_ambiente.licenca.tipo', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Tipo de licença',
   'O tipo: prévia (LP), instalação (LI), operação (LO), autorização ou outorga de água.',
   'Cada tipo tem uma finalidade no licenciamento; a operação exige a LO vigente.',
   'Para operar a fábrica: Licença de Operação (LO). Para captar água: Outorga de água.',
   'Confundir Licença de Instalação (para construir) com a de Operação (para funcionar).',
   'compliance', 3, 'publicado'),
  ('ehs.meio_ambiente.licenca.orgao', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Órgão emissor',
   'O órgão ambiental que emitiu a licença (federal, estadual ou municipal).',
   'Identifica a autoridade e para onde pedir a renovação.',
   'Órgão ambiental estadual; órgão federal; secretaria municipal de meio ambiente.',
   'Trocar o órgão emissor pelo nome do responsável interno.',
   'compliance', 4, 'publicado'),
  ('ehs.meio_ambiente.licenca.numero', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Número',
   'O número da licença ou autorização, como consta no documento.',
   'Permite localizar o processo e comprovar a regularidade em uma fiscalização.',
   'LO 00123/2026; Outorga 456/2025.',
   'Digitar só o ano ou um número aproximado: use o número exato do documento.',
   'compliance', 5, 'publicado'),
  ('ehs.meio_ambiente.licenca.emissao', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Data de emissão',
   'A data em que a licença foi emitida.',
   'Registra o início da vigência e ajuda a conferir o prazo total concedido.',
   '15/01/2026.',
   'Preencher a data em que você cadastrou, não a data do documento.',
   'compliance', 6, 'publicado'),
  ('ehs.meio_ambiente.licenca.validade', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Validade',
   'A data até quando a licença é válida (deixe em branco se não houver validade definida).',
   'É o que dispara o alerta de renovação; a renovação deve ser pedida com antecedência.',
   '31/12/2029.',
   'Deixar sem validade uma licença que tem prazo: o alerta de renovação não vai aparecer.',
   'compliance', 7, 'publicado'),
  ('ehs.meio_ambiente.licenca.responsavel', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Responsável',
   'Quem responde pela licença e pela renovação dela.',
   'Garante que alguém é avisado quando o prazo se aproxima.',
   'Coordenador de meio ambiente; consultoria ambiental contratada.',
   'Deixar sem responsável: o alerta aparece mas ninguém assume a renovação.',
   'compliance', 8, 'publicado'),
  ('ehs.meio_ambiente.licenca.condicionantes', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Condicionantes',
   'As exigências da licença, cada uma com o prazo de cumprimento e o responsável.',
   'As condicionantes são obrigações da licença; perder o prazo pode suspendê-la.',
   'Entregar relatório de automonitoramento semestral — prazo 30/06 — responsável consultoria.',
   'Cadastrar a licença e esquecer as condicionantes, que têm prazo próprio.',
   'compliance', 9, 'publicado'),
  ('ehs.meio_ambiente.licenca.antecedencia', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Antecedência do alerta (dias)',
   'Com quantos dias de antecedência o sistema deve avisar para renovar (padrão 120).',
   'A Res. CONAMA 237 (art. 18 §4º) garante a renovação se pedida com 120 dias de antecedência.',
   '120 dias (padrão legal); use mais dias se o órgão costuma demorar.',
   'Reduzir para poucos dias: pode não dar tempo de renovar e a licença vence.',
   'compliance', 10, 'publicado'),
  ('ehs.meio_ambiente.licenca.situacao', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Situação',
   'O estado da licença: ativa, em renovação, vencida ou encerrada.',
   'Mostra rapidamente o que está regular e o que precisa de ação.',
   'Pedido de renovação protocolado → situação "em renovação".',
   'Manter "ativa" uma licença já vencida: a situação deve refletir a realidade.',
   'compliance', 11, 'publicado'),
  ('ehs.meio_ambiente.licenca.observacao', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Observação',
   'Notas livres sobre a licença (histórico, número do processo de renovação, etc.).',
   'Guarda o contexto que não cabe nos outros campos.',
   'Renovação protocolada sob processo 2026/000987 em 10/09/2026.',
   'Escrever aqui dados que têm campo próprio (número, validade): use os campos certos.',
   'compliance', 12, 'publicado'),
  ('ehs.meio_ambiente.licenca.alerta', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Alerta de renovação',
   'Não preenche: aparece sozinho quando a validade está dentro da janela de antecedência ou já venceu.',
   'Avisa a tempo de pedir a renovação e manter a operação regular (CONAMA 237 art. 18 §4º).',
   'Validade 31/12 e antecedência 120 dias → alerta a partir de 02/09.',
   'Ignorar o alerta: ele existe justamente para a renovação não perder o prazo.',
   'compliance', 13, 'publicado'),
  ('ehs.meio_ambiente.licenca.editar', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Editar',
   'Abre a licença para ajustar dados, condicionantes ou situação.',
   'Mantém o cadastro atualizado quando a licença é renovada ou alterada.',
   'Atualizar a validade e o número após a renovação.',
   'Criar uma licença nova a cada renovação em vez de atualizar a existente, duplicando o registro.',
   'compliance', 14, 'publicado'),
  ('ehs.meio_ambiente.licenca.excluir', '/dashboard/ehs/meio-ambiente/licencas', 'Licenças ambientais', 'Excluir',
   'Remove a licença do controle; exige um motivo e fica rastreável (quem e por quê).',
   'Nada some de verdade: o registro é encerrado com motivo, para auditoria.',
   'Licença substituída por outra → excluir com motivo "substituída pela LO 456/2027".',
   'Excluir sem motivo claro: o motivo é obrigatório e fica no histórico.',
   'compliance', 15, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 7) Seed de demonstração — SÓ em empresa DEMO (is_demo = true), idempotente (nunca dado de cliente)
INSERT INTO public.ehs_ma_licenca
  (company_id, unidade, tipo, orgao, numero, emissao, validade, responsavel, condicionantes, situacao)
SELECT d.company_id, d.unidade, d.tipo, d.orgao, d.numero, d.emissao::date, d.validade::date, d.responsavel,
       d.condicionantes::jsonb, 'ativa'
FROM (VALUES
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'operacao', 'Órgão ambiental estadual', 'LO 00123/2026',
   '2026-01-15', (current_date + 220)::text, 'Coordenação de meio ambiente',
   '[{"texto":"Entregar relatório de automonitoramento de efluentes semestral","prazo":null,"responsavel":"Consultoria ambiental"},{"texto":"Manter sistema de tratamento de efluentes em operação","prazo":null,"responsavel":"Utilidades"}]'),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'outorga_agua', 'Órgão gestor de recursos hídricos', 'Outorga 456/2025',
   '2025-03-10', (current_date + 90)::text, 'Coordenação de meio ambiente',
   '[{"texto":"Instalar medidor de vazão no ponto de captação","prazo":null,"responsavel":"Manutenção"}]'),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'instalacao', 'Órgão ambiental estadual', 'LI 00098/2024',
   '2024-06-01', (current_date - 30)::text, 'Coordenação de meio ambiente',
   '[]')
) AS d(company_id, unidade, tipo, orgao, numero, emissao, validade, responsavel, condicionantes)
WHERE EXISTS (SELECT 1 FROM public.companies c WHERE c.id = d.company_id AND c.is_demo = true)
  AND NOT EXISTS (
    SELECT 1 FROM public.ehs_ma_licenca l
     WHERE l.company_id = d.company_id AND l.numero = d.numero);
