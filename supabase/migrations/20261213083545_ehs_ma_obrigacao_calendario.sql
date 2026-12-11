-- PS EHS · M23 Meio Ambiente — Fatia 3: Obrigações ambientais em calendário
-- Requisito blueprint 42dd11bc: Obrigações ambientais federais e estaduais em calendário:
--   CTF/APP e RAPP no IBAMA, declarações de resíduos exigidas pelo órgão estadual e relatórios
--   de condicionantes, com evidência de entrega. [CEO 21/11]
-- Aditiva: tabela/índices/funções NOVOS; RLS por empresa, REVOKE anon/PUBLIC; acesso só por RPC guardada.
-- Não altera dado existente de nenhuma empresa (sem UPDATE/DELETE em linhas já gravadas).
-- Code: aud8claudeps

-- 1) Tabela das obrigações ambientais (calendário de prazos com evidência de entrega)
CREATE TABLE IF NOT EXISTS public.ehs_ma_obrigacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  unidade text,                               -- unidade/planta a que a obrigação se refere (nome)
  nome text NOT NULL,                         -- descrição da obrigação (ex.: RAPP 2026)
  esfera text NOT NULL CHECK (esfera IN ('federal','estadual','municipal')),
  orgao text NOT NULL,                        -- órgão ao qual a obrigação é entregue (ex.: IBAMA, órgão estadual)
  periodicidade text NOT NULL DEFAULT 'anual'
    CHECK (periodicidade IN ('anual','semestral','trimestral','mensal','eventual')),
  referencia text,                            -- período de referência (ex.: ano 2026, 1º semestre/2026)
  prazo date NOT NULL,                        -- data-limite de entrega
  responsavel text,                           -- responsável pela entrega
  situacao text NOT NULL DEFAULT 'pendente'
    CHECK (situacao IN ('pendente','em_andamento','entregue','dispensada')),
  entregue_em date,                           -- data em que foi entregue (preenche ao marcar entregue)
  protocolo text,                             -- nº de protocolo/recibo da entrega (evidência)
  antecedencia_alerta_dias smallint NOT NULL DEFAULT 30 CHECK (antecedencia_alerta_dias BETWEEN 1 AND 365),
  observacao text,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  updated_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid,
  delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_ma_obrigacao_company ON public.ehs_ma_obrigacao(company_id, situacao) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_ehs_ma_obrigacao_prazo ON public.ehs_ma_obrigacao(company_id, prazo) WHERE deleted_at IS NULL;

ALTER TABLE public.ehs_ma_obrigacao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_ma_obrigacao FROM anon, PUBLIC;
-- Leitura direta (ex.: views futuras) sempre escopada por empresa; escrita só por RPC guardada.
GRANT SELECT ON public.ehs_ma_obrigacao TO authenticated;
DROP POLICY IF EXISTS ehs_ma_obrigacao_sel_por_empresa ON public.ehs_ma_obrigacao;
CREATE POLICY ehs_ma_obrigacao_sel_por_empresa ON public.ehs_ma_obrigacao
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Listar as obrigações da empresa (SECURITY DEFINER guardada) com alerta/atraso derivados
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_obrigacao_listar(p_company_id uuid, p_incluir_excluidas boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'atrasada')::boolean DESC,
                                       (x->>'alerta')::boolean DESC,
                                       (x->>'prazo') ASC NULLS LAST), '[]'::jsonb) INTO v FROM (
    SELECT jsonb_build_object(
      'id', o.id, 'unidade', o.unidade, 'nome', o.nome, 'esfera', o.esfera, 'orgao', o.orgao,
      'periodicidade', o.periodicidade, 'referencia', o.referencia, 'prazo', o.prazo,
      'responsavel', o.responsavel, 'situacao', o.situacao, 'entregue_em', o.entregue_em,
      'protocolo', o.protocolo, 'antecedencia_alerta_dias', o.antecedencia_alerta_dias,
      'observacao', o.observacao,
      'dias_para_prazo', (o.prazo - current_date),
      -- Atrasada: prazo já passou e não foi entregue nem dispensada
      'atrasada', (o.prazo < current_date AND o.situacao NOT IN ('entregue','dispensada')),
      -- Alerta: dentro da janela de antecedência e ainda não entregue/dispensada
      'alerta', (o.situacao NOT IN ('entregue','dispensada')
                 AND (o.prazo - current_date) BETWEEN 0 AND o.antecedencia_alerta_dias),
      'excluida', (o.deleted_at IS NOT NULL)
    ) AS x
    FROM ehs_ma_obrigacao o
    WHERE o.company_id = p_company_id
      AND (p_incluir_excluidas OR o.deleted_at IS NULL)
  ) t;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_obrigacao_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_obrigacao_listar(uuid, boolean) TO authenticated;

-- 3) Incluir/editar a obrigação (SECURITY DEFINER guardada: valida empresa, usuário e cada campo)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_obrigacao_salvar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id     uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp   uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_nome   text := NULLIF(btrim(coalesce(p_dados->>'nome','')),'');
  v_esfera text := NULLIF(btrim(coalesce(p_dados->>'esfera','')),'');
  v_orgao  text := NULLIF(btrim(coalesce(p_dados->>'orgao','')),'');
  v_period text := coalesce(NULLIF(p_dados->>'periodicidade',''),'anual');
  v_prazo  date := NULLIF(p_dados->>'prazo','')::date;
  v_situ   text := coalesce(NULLIF(p_dados->>'situacao',''),'pendente');
  v_entreg date := NULLIF(p_dados->>'entregue_em','')::date;
  v_antec  smallint := coalesce(NULLIF(p_dados->>'antecedencia_alerta_dias','')::smallint, 30);
  v_result uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_nome IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio'); END IF;
  IF v_esfera IS NULL OR v_esfera NOT IN ('federal','estadual','municipal') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'esfera_invalida'); END IF;
  IF v_orgao IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'orgao_obrigatorio'); END IF;
  IF v_period NOT IN ('anual','semestral','trimestral','mensal','eventual') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'periodicidade_invalida'); END IF;
  IF v_prazo IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'prazo_obrigatorio'); END IF;
  IF v_situ NOT IN ('pendente','em_andamento','entregue','dispensada') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'situacao_invalida'); END IF;
  IF v_antec < 1 OR v_antec > 365 THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'antecedencia_de_1_a_365_dias'); END IF;
  -- Entregue exige a evidência mínima: a data da entrega
  IF v_situ = 'entregue' AND v_entreg IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'entregue_exige_data_de_entrega'); END IF;

  IF v_id IS NULL THEN
    INSERT INTO ehs_ma_obrigacao
      (company_id, unidade, nome, esfera, orgao, periodicidade, referencia, prazo, responsavel,
       situacao, entregue_em, protocolo, antecedencia_alerta_dias, observacao, criado_por)
    VALUES
      (v_comp, NULLIF(btrim(coalesce(p_dados->>'unidade','')),''), v_nome, v_esfera, v_orgao, v_period,
       NULLIF(btrim(coalesce(p_dados->>'referencia','')),''), v_prazo,
       NULLIF(btrim(coalesce(p_dados->>'responsavel','')),''), v_situ, v_entreg,
       NULLIF(btrim(coalesce(p_dados->>'protocolo','')),''), v_antec,
       NULLIF(btrim(coalesce(p_dados->>'observacao','')),''), auth.uid())
    RETURNING id INTO v_result;
  ELSE
    UPDATE ehs_ma_obrigacao SET
      unidade = NULLIF(btrim(coalesce(p_dados->>'unidade','')),''),
      nome = v_nome, esfera = v_esfera, orgao = v_orgao, periodicidade = v_period,
      referencia = NULLIF(btrim(coalesce(p_dados->>'referencia','')),''), prazo = v_prazo,
      responsavel = NULLIF(btrim(coalesce(p_dados->>'responsavel','')),''), situacao = v_situ,
      entregue_em = v_entreg, protocolo = NULLIF(btrim(coalesce(p_dados->>'protocolo','')),''),
      antecedencia_alerta_dias = v_antec, observacao = NULLIF(btrim(coalesce(p_dados->>'observacao','')),''),
      atualizado_por = auth.uid(), updated_at = now()
    WHERE id = v_id AND company_id = v_comp AND deleted_at IS NULL
    RETURNING id INTO v_result;
    IF v_result IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_result);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_obrigacao_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_obrigacao_salvar(jsonb) TO authenticated;

-- 4) Excluir (soft delete rastreável, motivo obrigatório)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_obrigacao_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_ma_obrigacao WHERE id = p_id AND deleted_at IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_ma_obrigacao
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_obrigacao_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_obrigacao_excluir(uuid, text) TO authenticated;

-- 5) Tela em system_screens (entrega só conta se o usuário a enxerga) — sub-rota do módulo já existente
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('S.ehs.meio_ambiente.obrigacoes', '/dashboard/ehs/meio-ambiente/obrigacoes', 'compliance', 'PS EHS · Obrigações ambientais',
   'M23 fatia 3: calendário de obrigações ambientais federais, estaduais e municipais (CTF/APP e RAPP no IBAMA, declarações de resíduos do órgão estadual, relatórios de condicionantes) com prazo, periodicidade, responsável, situação e evidência de entrega (protocolo e data). Alerta de prazo próximo e destaque de obrigação atrasada.',
   'ehs_meio_ambiente', 'parcial', 'media', false,
   'Fatia 3 de M23; integra as licenças (fatia 2) e os resíduos/monitoramentos das próximas fatias.')
ON CONFLICT (id) DO UPDATE SET descricao_funcional = EXCLUDED.descricao_funcional, estado_real = EXCLUDED.estado_real;

INSERT INTO public.feature_catalog (id, module_id, area, titulo, status, percentual_pronto, prioridade, descricao_executiva, descricao_tecnica)
VALUES ('F.ehs.meio_ambiente.obrigacoes', 'ehs_meio_ambiente', 'compliance', 'Obrigações ambientais em calendário',
        'parcial', 20, 'alta',
        'Calendário das obrigações ambientais (CTF/APP, RAPP, declarações estaduais, relatórios de condicionantes) com prazo, responsável e comprovante de entrega, parte do M23 Meio Ambiente.',
        'ehs_ma_obrigacao + fn_ehs_ma_obrigacao_listar/salvar/excluir; tela /dashboard/ehs/meio-ambiente/obrigacoes')
ON CONFLICT (id) DO NOTHING;

-- 6) "?" de ajuda (RD-95) — um por campo/ação da tela de obrigações
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.meio_ambiente.obrigacao.nova', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Nova obrigação',
   'Clique para cadastrar uma obrigação ambiental com órgão, prazo e periodicidade.',
   'Monta o calendário das entregas ambientais e avisa antes do prazo, evitando multa por atraso.',
   'RAPP 2026 (Relatório Anual de Atividades Potencialmente Poluidoras) ao IBAMA, prazo 31/03.',
   'Só lembrar da obrigação depois do prazo: o cadastro serve para avisar com antecedência.',
   'compliance', 1, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.unidade', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Unidade',
   'A unidade, planta ou endereço a que a obrigação se refere.',
   'Separa as obrigações por local quando a empresa tem mais de uma unidade.',
   'Planta Matriz; Filial Anápolis.',
   'Deixar em branco quando há várias unidades: não dá para saber de qual local é a entrega.',
   'compliance', 2, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.nome', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Obrigação',
   'O nome da obrigação, como o órgão a chama.',
   'Identifica o que precisa ser entregue e facilita achar na lista.',
   'CTF/APP (Cadastro Técnico Federal); RAPP; Declaração estadual de resíduos; Relatório de condicionantes da LO.',
   'Usar uma sigla que só você entende: escreva o nome completo ao menos uma vez.',
   'compliance', 3, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.esfera', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Esfera',
   'Se a obrigação é federal, estadual ou municipal.',
   'Mostra a qual nível de governo a entrega pertence e ajuda a organizar o calendário.',
   'RAPP e CTF/APP são federais (IBAMA); declaração de resíduos costuma ser estadual.',
   'Marcar federal uma declaração que o órgão estadual exige.',
   'compliance', 4, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.orgao', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Órgão',
   'O órgão ao qual a obrigação é entregue.',
   'Identifica o destino da entrega e para onde enviar o comprovante.',
   'IBAMA; órgão ambiental estadual; secretaria municipal de meio ambiente.',
   'Trocar o órgão pelo nome do responsável interno pela entrega.',
   'compliance', 5, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.periodicidade', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Periodicidade',
   'Com que frequência a obrigação se repete: anual, semestral, trimestral, mensal ou eventual.',
   'Indica que a entrega volta a acontecer e ajuda a planejar o calendário do próximo período.',
   'RAPP é anual; automonitoramento de efluentes costuma ser semestral.',
   'Marcar eventual uma obrigação que na verdade é anual e vai voltar todo ano.',
   'compliance', 6, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.referencia', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Período de referência',
   'O período a que a entrega se refere (ano ou competência).',
   'Separa a entrega de cada período quando a obrigação se repete.',
   'Ano 2026; 1º semestre/2026.',
   'Deixar sem referência numa obrigação que se repete: não dá para saber de que período é.',
   'compliance', 7, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.prazo', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Prazo',
   'A data-limite para entregar a obrigação.',
   'É o que dispara o alerta de prazo próximo e marca a obrigação como atrasada se passar sem entrega.',
   '31/03/2026 (RAPP).',
   'Pôr a data em que você pretende entregar em vez do prazo legal: use o prazo exigido pelo órgão.',
   'compliance', 8, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.responsavel', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Responsável',
   'Quem responde por preparar e entregar a obrigação.',
   'Garante que alguém é avisado quando o prazo se aproxima.',
   'Coordenação de meio ambiente; consultoria ambiental contratada.',
   'Deixar sem responsável: o alerta aparece mas ninguém assume a entrega.',
   'compliance', 9, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.situacao', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Situação',
   'O estado da obrigação: pendente, em andamento, entregue ou dispensada.',
   'Mostra rapidamente o que ainda falta entregar e o que já foi cumprido.',
   'Relatório protocolado no órgão → situação "entregue".',
   'Manter "pendente" uma obrigação já entregue: a situação deve refletir a realidade.',
   'compliance', 10, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.entregue_em', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Data da entrega',
   'A data em que a obrigação foi efetivamente entregue (obrigatória ao marcar como entregue).',
   'É a evidência de que a entrega ocorreu e quando, para comprovar em fiscalização.',
   '28/03/2026.',
   'Marcar entregue sem informar a data: o sistema pede a data como comprovação.',
   'compliance', 11, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.protocolo', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Protocolo / recibo',
   'O número do protocolo ou recibo que o órgão devolve ao receber a entrega.',
   'É a prova da entrega que você apresenta ao órgão numa fiscalização.',
   'Recibo RAPP 2026 nº 12345/2026.',
   'Marcar entregue sem guardar o protocolo: sem o recibo falta a prova da entrega.',
   'compliance', 12, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.antecedencia', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Antecedência do alerta (dias)',
   'Com quantos dias de antecedência do prazo o sistema deve avisar (padrão 30).',
   'Dá tempo de preparar e entregar a obrigação antes do prazo.',
   '30 dias (padrão); use mais dias para relatórios que levam tempo para montar.',
   'Reduzir para poucos dias: pode não dar tempo de preparar a entrega.',
   'compliance', 13, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.observacao', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Observação',
   'Notas livres sobre a obrigação (link do sistema do órgão, histórico, etc.).',
   'Guarda o contexto que não cabe nos outros campos.',
   'Entrega feita pelo sistema do IBAMA; usuário e senha com a consultoria.',
   'Escrever aqui dados que têm campo próprio (prazo, protocolo): use os campos certos.',
   'compliance', 14, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.alerta', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Alerta de prazo',
   'Não preenche: aparece sozinho quando o prazo está dentro da janela de antecedência ou já passou.',
   'Avisa a tempo de entregar a obrigação e evita a multa por atraso.',
   'Prazo 31/03 e antecedência 30 dias → alerta a partir de 01/03.',
   'Ignorar o alerta: ele existe justamente para a entrega não perder o prazo.',
   'compliance', 15, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.editar', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Editar',
   'Abre a obrigação para ajustar prazo, situação ou dados da entrega.',
   'Mantém o calendário atualizado quando a obrigação é entregue ou o prazo muda.',
   'Marcar como entregue, informando a data e o protocolo.',
   'Criar uma obrigação nova a cada período em vez de abrir a próxima entrega de forma organizada.',
   'compliance', 16, 'publicado'),
  ('ehs.meio_ambiente.obrigacao.excluir', '/dashboard/ehs/meio-ambiente/obrigacoes', 'Obrigações ambientais', 'Excluir',
   'Remove a obrigação do calendário; exige um motivo e fica rastreável (quem e por quê).',
   'Nada some de verdade: o registro é removido com motivo, para auditoria.',
   'Obrigação cadastrada em duplicidade → excluir com motivo "duplicada".',
   'Excluir sem motivo claro: o motivo é obrigatório e fica no histórico.',
   'compliance', 17, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 7) Seed de demonstração — SÓ em empresa DEMO (is_demo = true), idempotente (nunca dado de cliente)
INSERT INTO public.ehs_ma_obrigacao
  (company_id, unidade, nome, esfera, orgao, periodicidade, referencia, prazo, responsavel, situacao, entregue_em, protocolo)
SELECT d.company_id, d.unidade, d.nome, d.esfera, d.orgao, d.periodicidade, d.referencia,
       d.prazo::date, d.responsavel, d.situacao, d.entregue_em::date, d.protocolo
FROM (VALUES
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'RAPP (Relatório Anual de Atividades)', 'federal',
   'IBAMA', 'anual', 'Ano 2025', (current_date + 20)::text, 'Coordenação de meio ambiente', 'pendente', NULL::text, NULL::text),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'CTF/APP — renovação do Cadastro Técnico Federal', 'federal',
   'IBAMA', 'anual', 'Ano 2026', (current_date - 5)::text, 'Coordenação de meio ambiente', 'pendente', NULL::text, NULL::text),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'Declaração anual de resíduos', 'estadual',
   'Órgão ambiental estadual', 'anual', 'Ano 2025', (current_date + 75)::text, 'Consultoria ambiental', 'em_andamento', NULL::text, NULL::text),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'Relatório semestral de condicionantes da LO', 'estadual',
   'Órgão ambiental estadual', 'semestral', '1º semestre/2026', (current_date - 40)::text, 'Coordenação de meio ambiente',
   'entregue', (current_date - 42)::text, 'Protocolo 2026/000987')
) AS d(company_id, unidade, nome, esfera, orgao, periodicidade, referencia, prazo, responsavel, situacao, entregue_em, protocolo)
WHERE EXISTS (SELECT 1 FROM public.companies c WHERE c.id = d.company_id AND c.is_demo = true)
  AND NOT EXISTS (
    SELECT 1 FROM public.ehs_ma_obrigacao o
     WHERE o.company_id = d.company_id AND o.nome = d.nome AND o.referencia IS NOT DISTINCT FROM d.referencia);
