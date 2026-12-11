-- PS EHS · M23 Meio Ambiente — Fatia 5: Monitoramentos ambientais
-- Requisito blueprint 29bc3d8a: Monitoramentos ambientais (efluentes, emissões, água, ruído externo)
--   com parâmetro, limite legal ou da licença, laudo anexado e frequência; resultado fora do limite
--   abre não conformidade e plano de ação automaticamente. [CEO 21/11]
-- ESCOPO DESTA FATIA: cadastro do monitoramento + derivação da FLAG `fora_limite` (resultado > limite).
--   A abertura AUTOMÁTICA de não conformidade + plano de ação depende de um módulo de NC/plano de ação
--   que ainda NÃO existe no banco (nenhuma tabela nao_conformidade/plano_acao) e é transversal ao EHS
--   (também cobra o M2/PGR). Esta fatia entrega a marcação do resultado fora do limite; o acionamento
--   da NC fica para o módulo de NC (núcleo EHS) quando existir — dependência anotada no PR.
-- Aditiva: tabela/índices/funções NOVOS; RLS por empresa, REVOKE anon/PUBLIC; acesso só por RPC guardada.
-- Não altera dado existente de nenhuma empresa (sem UPDATE/DELETE em linhas já gravadas).
-- Code: aud8claudeps

-- 1) Tabela dos monitoramentos ambientais (um registro por medição de um parâmetro num ponto/data)
CREATE TABLE IF NOT EXISTS public.ehs_ma_monitoramento (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  unidade text,                               -- unidade/planta monitorada (nome)
  tipo text NOT NULL CHECK (tipo IN ('efluente','emissao','agua','ruido')),  -- meio monitorado
  parametro text NOT NULL,                    -- parâmetro medido (ex.: DBO, pH, NOx, material particulado, ruído)
  ponto text,                                 -- ponto de coleta/medição
  data_medicao date,                          -- data da coleta/medição
  valor_medido numeric(16,4) NOT NULL,        -- resultado medido
  unidade_medida text,                        -- unidade do resultado (ex.: mg/L, dB(A), µg/m³)
  limite numeric(16,4),                       -- limite máximo (teto) legal ou da licença; NULL = sem limite definido
  limite_fonte text CHECK (limite_fonte IS NULL OR limite_fonte IN ('legal','licenca')),  -- origem do limite
  licenca_ref text,                           -- referência da licença/condicionante que fixa o limite
  frequencia text CHECK (frequencia IS NULL OR frequencia IN
    ('continua','diaria','semanal','mensal','trimestral','semestral','anual','eventual')),  -- periodicidade exigida
  laudo_numero text,                          -- nº do laudo/relatório de ensaio
  laudo_url text,                             -- link para o laudo anexado
  responsavel text,                           -- laboratório/responsável pela medição
  observacao text,
  criado_por uuid, created_at timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid, updated_at timestamptz,
  deleted_at timestamptz, deleted_by uuid, delete_motivo text
);
CREATE INDEX IF NOT EXISTS ix_ehs_ma_monit_company ON public.ehs_ma_monitoramento(company_id, tipo) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_ehs_ma_monit_data ON public.ehs_ma_monitoramento(company_id, data_medicao) WHERE deleted_at IS NULL;

ALTER TABLE public.ehs_ma_monitoramento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ehs_ma_monitoramento FROM anon, PUBLIC;
-- Leitura direta (ex.: views futuras) sempre escopada por empresa; escrita só por RPC guardada.
GRANT SELECT ON public.ehs_ma_monitoramento TO authenticated;
DROP POLICY IF EXISTS ehs_ma_monit_sel_por_empresa ON public.ehs_ma_monitoramento;
CREATE POLICY ehs_ma_monit_sel_por_empresa ON public.ehs_ma_monitoramento
  FOR SELECT TO authenticated
  USING (company_id IN (SELECT get_user_company_ids()) OR is_admin());

-- 2) Listar os monitoramentos da empresa (SECURITY DEFINER guardada) com a flag `fora_limite` derivada
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_monitoramento_listar(p_company_id uuid, p_incluir_excluidas boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso');
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'fora_limite')::boolean DESC,
                                       x->>'data_medicao' DESC NULLS LAST,
                                       x->>'tipo', x->>'parametro'), '[]'::jsonb) INTO v FROM (
    SELECT jsonb_build_object(
      'id', m.id, 'unidade', m.unidade, 'tipo', m.tipo, 'parametro', m.parametro,
      'ponto', m.ponto, 'data_medicao', m.data_medicao, 'valor_medido', m.valor_medido,
      'unidade_medida', m.unidade_medida, 'limite', m.limite, 'limite_fonte', m.limite_fonte,
      'licenca_ref', m.licenca_ref, 'frequencia', m.frequencia,
      'laudo_numero', m.laudo_numero, 'laudo_url', m.laudo_url, 'responsavel', m.responsavel,
      -- resultado acima do limite = fora do limite; exige abrir não conformidade (módulo de NC, quando existir)
      'fora_limite', (m.limite IS NOT NULL AND m.valor_medido > m.limite),
      -- laudo ainda não anexado para o resultado registrado
      'falta_laudo', (NULLIF(btrim(coalesce(m.laudo_url,'')),'') IS NULL
                      AND NULLIF(btrim(coalesce(m.laudo_numero,'')),'') IS NULL),
      'observacao', m.observacao,
      'excluida', (m.deleted_at IS NOT NULL)
    ) AS x
    FROM ehs_ma_monitoramento m
    WHERE m.company_id = p_company_id
      AND (p_incluir_excluidas OR m.deleted_at IS NULL)
  ) t;
  RETURN jsonb_build_object('ok', true, 'itens', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_monitoramento_listar(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_monitoramento_listar(uuid, boolean) TO authenticated;

-- 3) Incluir/editar o monitoramento (SECURITY DEFINER guardada: valida empresa, usuário e cada campo)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_monitoramento_salvar(p_dados jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE
  v_id       uuid := NULLIF(p_dados->>'id','')::uuid;
  v_comp     uuid := NULLIF(p_dados->>'company_id','')::uuid;
  v_tipo     text := NULLIF(btrim(coalesce(p_dados->>'tipo','')),'');
  v_param    text := NULLIF(btrim(coalesce(p_dados->>'parametro','')),'');
  v_valor    numeric := NULLIF(p_dados->>'valor_medido','')::numeric;
  v_limite   numeric := NULLIF(p_dados->>'limite','')::numeric;
  v_fonte    text := NULLIF(btrim(coalesce(p_dados->>'limite_fonte','')),'');
  v_freq     text := NULLIF(btrim(coalesce(p_dados->>'frequencia','')),'');
  v_data     date := NULLIF(p_dados->>'data_medicao','')::date;
  v_result   uuid;
BEGIN
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'empresa_obrigatoria'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_tipo IS NULL OR v_tipo NOT IN ('efluente','emissao','agua','ruido') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'tipo_invalido'); END IF;
  IF v_param IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'parametro_obrigatorio'); END IF;
  IF v_valor IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'valor_medido_obrigatorio'); END IF;
  IF v_fonte IS NOT NULL AND v_fonte NOT IN ('legal','licenca') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'limite_fonte_invalida'); END IF;
  IF v_freq IS NOT NULL AND v_freq NOT IN
      ('continua','diaria','semanal','mensal','trimestral','semestral','anual','eventual') THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'frequencia_invalida'); END IF;

  IF v_id IS NULL THEN
    INSERT INTO ehs_ma_monitoramento
      (company_id, unidade, tipo, parametro, ponto, data_medicao, valor_medido, unidade_medida,
       limite, limite_fonte, licenca_ref, frequencia, laudo_numero, laudo_url, responsavel, observacao, criado_por)
    VALUES
      (v_comp, NULLIF(btrim(coalesce(p_dados->>'unidade','')),''), v_tipo, v_param,
       NULLIF(btrim(coalesce(p_dados->>'ponto','')),''), v_data, v_valor,
       NULLIF(btrim(coalesce(p_dados->>'unidade_medida','')),''), v_limite, v_fonte,
       NULLIF(btrim(coalesce(p_dados->>'licenca_ref','')),''), v_freq,
       NULLIF(btrim(coalesce(p_dados->>'laudo_numero','')),''),
       NULLIF(btrim(coalesce(p_dados->>'laudo_url','')),''),
       NULLIF(btrim(coalesce(p_dados->>'responsavel','')),''),
       NULLIF(btrim(coalesce(p_dados->>'observacao','')),''), auth.uid())
    RETURNING id INTO v_result;
  ELSE
    UPDATE ehs_ma_monitoramento SET
      unidade = NULLIF(btrim(coalesce(p_dados->>'unidade','')),''),
      tipo = v_tipo, parametro = v_param,
      ponto = NULLIF(btrim(coalesce(p_dados->>'ponto','')),''),
      data_medicao = v_data, valor_medido = v_valor,
      unidade_medida = NULLIF(btrim(coalesce(p_dados->>'unidade_medida','')),''),
      limite = v_limite, limite_fonte = v_fonte,
      licenca_ref = NULLIF(btrim(coalesce(p_dados->>'licenca_ref','')),''),
      frequencia = v_freq,
      laudo_numero = NULLIF(btrim(coalesce(p_dados->>'laudo_numero','')),''),
      laudo_url = NULLIF(btrim(coalesce(p_dados->>'laudo_url','')),''),
      responsavel = NULLIF(btrim(coalesce(p_dados->>'responsavel','')),''),
      observacao = NULLIF(btrim(coalesce(p_dados->>'observacao','')),''),
      atualizado_por = auth.uid(), updated_at = now()
    WHERE id = v_id AND company_id = v_comp AND deleted_at IS NULL
    RETURNING id INTO v_result;
    IF v_result IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_result);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_monitoramento_salvar(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_monitoramento_salvar(jsonb) TO authenticated;

-- 4) Excluir (soft delete rastreável, motivo obrigatório)
CREATE OR REPLACE FUNCTION public.fn_ehs_ma_monitoramento_excluir(p_id uuid, p_motivo text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $fn$
DECLARE v_comp uuid; v_mot text := NULLIF(btrim(coalesce(p_motivo,'')),'');
BEGIN
  SELECT company_id INTO v_comp FROM ehs_ma_monitoramento WHERE id = p_id AND deleted_at IS NULL;
  IF v_comp IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'registro_nao_encontrado'); END IF;
  IF NOT (v_comp IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_mot IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'motivo_obrigatorio'); END IF;
  UPDATE ehs_ma_monitoramento
     SET deleted_at = now(), deleted_by = auth.uid(), delete_motivo = v_mot
   WHERE id = p_id;
  RETURN jsonb_build_object('ok', true);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_ehs_ma_monitoramento_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ehs_ma_monitoramento_excluir(uuid, text) TO authenticated;

-- 5) Tela em system_screens (entrega só conta se o usuário a enxerga) — sub-rota do módulo já existente
INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('S.ehs.meio_ambiente.monitoramentos', '/dashboard/ehs/meio-ambiente/monitoramentos', 'compliance',
   'PS EHS · Monitoramentos ambientais',
   'M23 fatia 5: monitoramentos ambientais (efluentes, emissões, água e ruído externo) com parâmetro, ponto e data da medição, valor medido, limite legal ou da licença, laudo anexado e frequência exigida. Destaca os resultados fora do limite (que exigem abertura de não conformidade) e a falta de laudo.',
   'ehs_meio_ambiente', 'parcial', 'media', false,
   'Fatia 5 de M23; a abertura automática de não conformidade e plano de ação depende do módulo de NC/plano de ação do EHS (ainda inexistente).')
ON CONFLICT (id) DO UPDATE SET descricao_funcional = EXCLUDED.descricao_funcional, estado_real = EXCLUDED.estado_real;

INSERT INTO public.feature_catalog (id, module_id, area, titulo, status, percentual_pronto, prioridade, descricao_executiva, descricao_tecnica)
VALUES ('F.ehs.meio_ambiente.monitoramentos', 'ehs_meio_ambiente', 'compliance', 'Monitoramentos ambientais',
        'parcial', 20, 'alta',
        'Monitoramentos ambientais (efluentes, emissões, água, ruído) com parâmetro, limite legal/licença, laudo e frequência, marcando os resultados fora do limite, parte do M23 Meio Ambiente.',
        'ehs_ma_monitoramento + fn_ehs_ma_monitoramento_listar/salvar/excluir; tela /dashboard/ehs/meio-ambiente/monitoramentos; flag fora_limite derivada (resultado > limite). Abertura automática de NC depende do módulo de NC/plano de ação (a construir).')
ON CONFLICT (id) DO NOTHING;

-- 6) "?" de ajuda (RD-95) — um por campo/ação da tela de monitoramentos
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.meio_ambiente.monitoramento.novo', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Novo monitoramento',
   'Clique para registrar uma medição ambiental, com parâmetro, resultado, limite e laudo.',
   'Monta o histórico de monitoramentos exigido pela licença e pela legislação ambiental.',
   'DBO do efluente da ETE em 05/2026: 48 mg/L, limite 60 mg/L da licença.',
   'Registrar só quando dá problema: o monitoramento tem frequência e deve ser lançado sempre.',
   'compliance', 1, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.unidade', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Unidade',
   'A unidade, planta ou endereço onde a medição foi feita.',
   'Separa os monitoramentos por local quando a empresa tem mais de uma unidade.',
   'Planta Matriz; Filial Anápolis.',
   'Deixar em branco quando há várias unidades: não dá para saber de qual local é a medição.',
   'compliance', 2, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.tipo', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Meio monitorado',
   'O meio monitorado: efluente, emissão atmosférica, água (captação/corpo receptor) ou ruído externo.',
   'Organiza os monitoramentos por meio e aplica o grupo de parâmetros certo.',
   'Efluente da ETE; emissão da caldeira; água do poço; ruído na divisa.',
   'Classificar um ensaio de efluente como emissão atmosférica.',
   'compliance', 3, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.parametro', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Parâmetro',
   'O parâmetro medido.',
   'Identifica o que foi medido para comparar com o limite correspondente.',
   'DBO, DQO, pH, óleos e graxas (efluente); material particulado, NOx (emissão); nível de ruído em dB(A).',
   'Usar um nome genérico como "análise": informe o parâmetro específico.',
   'compliance', 4, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.ponto', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Ponto de medição',
   'O ponto de coleta ou de medição.',
   'Mostra onde a amostra foi coletada, exigido no laudo e na fiscalização.',
   'Saída da ETE; chaminé da caldeira; divisa norte do terreno; poço de monitoramento PM-02.',
   'Não identificar o ponto: o resultado perde a rastreabilidade.',
   'compliance', 5, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.data_medicao', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Data da medição',
   'A data da coleta ou medição.',
   'Permite acompanhar a frequência exigida e a evolução dos resultados no tempo.',
   '05/06/2026.',
   'Lançar a data do laudo em vez da data da coleta: use a data da medição.',
   'compliance', 6, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.valor_medido', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Valor medido',
   'O resultado medido do parâmetro, na unidade de medida informada.',
   'É comparado com o limite para apontar se o resultado está fora do limite.',
   '48 (mg/L) de DBO; 72 (dB(A)) de ruído.',
   'Informar o valor numa unidade diferente da do limite: a comparação fica errada.',
   'compliance', 7, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.unidade_medida', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Unidade de medida',
   'A unidade do resultado e do limite.',
   'Garante que o valor medido e o limite estão na mesma medida para a comparação fazer sentido.',
   'mg/L (efluente); dB(A) (ruído); µg/m³ (emissão).',
   'Medir em mg/L e cadastrar o limite em outra unidade: padronize a unidade.',
   'compliance', 8, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.limite', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Limite',
   'O limite máximo permitido para o parâmetro (teto).',
   'Quando o resultado passa do limite, a medição é marcada como fora do limite.',
   'DBO limite 60 mg/L; ruído diurno 70 dB(A).',
   'Deixar o limite em branco quando ele existe: sem o limite não dá para apontar o resultado fora.',
   'compliance', 9, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.limite_fonte', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Origem do limite',
   'De onde vem o limite: da legislação (legal) ou de uma condicionante da licença (licença).',
   'Mostra em que norma ou licença o limite está baseado, para defesa junto ao órgão.',
   'Legal (Resolução CONAMA); licença (condicionante da LO).',
   'Marcar como legal um limite que na verdade é uma condicionante específica da licença.',
   'compliance', 10, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.licenca_ref', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Licença/condicionante',
   'A referência da licença ou condicionante que fixa o limite e a frequência.',
   'Liga o monitoramento à exigência da licença ambiental.',
   'LO 123/2025, condicionante 4.2.',
   'Não referenciar a licença quando o limite vem dela: perde-se o vínculo com a exigência.',
   'compliance', 11, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.frequencia', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Frequência',
   'A periodicidade exigida do monitoramento: contínua, diária, semanal, mensal, trimestral, semestral, anual ou eventual.',
   'Permite controlar se o monitoramento está sendo feito na frequência exigida.',
   'Efluente mensal; emissão anual; ruído semestral.',
   'Cadastrar frequência diferente da exigida na licença.',
   'compliance', 12, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.laudo_numero', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Laudo (número)',
   'O número do laudo ou relatório de ensaio da medição.',
   'Identifica o documento que comprova o resultado.',
   'Laudo 2026/0456 do laboratório.',
   'Registrar o resultado sem o laudo: fica a pendência de laudo destacada na lista.',
   'compliance', 13, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.laudo_url', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Laudo (anexo)',
   'O link para o laudo anexado (PDF do laboratório).',
   'Guarda a prova do resultado para a fiscalização e para a renovação da licença.',
   'Link do PDF do laudo no repositório de documentos.',
   'Dizer que o laudo existe sem anexá-lo: anexe o arquivo para ter a prova.',
   'compliance', 14, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.responsavel', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Responsável/laboratório',
   'O laboratório ou responsável técnico pela medição.',
   'Identifica quem fez a medição; órgãos exigem laboratório acreditado.',
   'Laboratório acreditado ISO/IEC 17025; responsável técnico.',
   'Não informar o laboratório num ensaio que exige acreditação.',
   'compliance', 15, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.fora_limite', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Fora do limite',
   'Não preenche: é calculado automaticamente quando o valor medido passa do limite.',
   'Aponta o resultado que exige abrir uma não conformidade e um plano de ação.',
   'DBO medida 75 mg/L com limite 60 mg/L → fora do limite.',
   'Ignorar um resultado fora do limite: ele exige ação corretiva registrada.',
   'compliance', 16, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.observacao', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Observação',
   'Notas livres sobre a medição (método de ensaio, condições de coleta, etc.).',
   'Guarda o contexto que não cabe nos outros campos.',
   'Coleta composta de 24 h; método SMEWW; chuva no dia da coleta.',
   'Escrever aqui dados que têm campo próprio (laudo, limite): use os campos certos.',
   'compliance', 17, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.editar', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Editar',
   'Abre a medição para atualizar o resultado, o limite ou anexar o laudo.',
   'Mantém o histórico de monitoramentos em dia conforme os laudos chegam.',
   'Anexar o laudo recebido e conferir o valor medido.',
   'Criar uma medição nova em vez de anexar o laudo da medição já registrada.',
   'compliance', 18, 'publicado'),
  ('ehs.meio_ambiente.monitoramento.excluir', '/dashboard/ehs/meio-ambiente/monitoramentos', 'Monitoramentos ambientais', 'Excluir',
   'Remove a medição; exige um motivo e fica rastreável (quem e por quê).',
   'Nada some de verdade: o registro é removido com motivo, para auditoria.',
   'Medição lançada em duplicidade → excluir com motivo "duplicado".',
   'Excluir sem motivo claro: o motivo é obrigatório e fica no histórico.',
   'compliance', 19, 'publicado')
ON CONFLICT (chave) DO NOTHING;

-- 7) Seed de demonstração — SÓ em empresa DEMO (is_demo = true), idempotente (nunca dado de cliente)
INSERT INTO public.ehs_ma_monitoramento
  (company_id, unidade, tipo, parametro, ponto, data_medicao, valor_medido, unidade_medida,
   limite, limite_fonte, licenca_ref, frequencia, laudo_numero, laudo_url, responsavel)
SELECT d.company_id, d.unidade, d.tipo, d.parametro, d.ponto, d.data_medicao, d.valor_medido, d.unidade_medida,
       d.limite, d.limite_fonte, d.licenca_ref, d.frequencia, d.laudo_numero, d.laudo_url, d.responsavel
FROM (VALUES
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'efluente', 'DBO', 'Saída da ETE',
   DATE '2026-11-05', 48.0000, 'mg/L', 60.0000, 'licenca', 'LO 123/2025, cond. 4.2', 'mensal',
   'Laudo 2026/0456', NULL::text, 'Laboratório acreditado'),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'ruido', 'Nível de ruído (diurno)', 'Divisa norte',
   DATE '2026-11-10', 75.0000, 'dB(A)', 70.0000, 'legal', 'NBR 10151', 'semestral',
   'Laudo 2026/0461', NULL::text, 'Laboratório acreditado'),
  ('b0700000-0000-4000-a000-000000000005'::uuid, 'Planta Modelo', 'emissao', 'Material particulado', 'Chaminé da caldeira',
   DATE '2026-10-20', 30.0000, 'mg/Nm³', 50.0000, 'licenca', 'LO 123/2025, cond. 5.1', 'anual',
   NULL::text, NULL::text, 'Laboratório acreditado')
) AS d(company_id, unidade, tipo, parametro, ponto, data_medicao, valor_medido, unidade_medida,
       limite, limite_fonte, licenca_ref, frequencia, laudo_numero, laudo_url, responsavel)
WHERE EXISTS (SELECT 1 FROM public.companies c WHERE c.id = d.company_id AND c.is_demo = true)
  AND NOT EXISTS (
    SELECT 1 FROM public.ehs_ma_monitoramento m
     WHERE m.company_id = d.company_id AND m.tipo = d.tipo AND m.parametro = d.parametro
       AND m.data_medicao IS NOT DISTINCT FROM d.data_medicao AND m.ponto IS NOT DISTINCT FROM d.ponto);
