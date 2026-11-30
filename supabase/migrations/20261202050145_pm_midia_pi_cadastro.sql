-- P&M · Mídia (Z3 · req cc482b87 · fatia a) — CADASTRO do PI (pedido de inserção), SEM dinheiro.
-- PRIORIDADE 07/10 (Eng. Chefe, CEO 29/11). Esta fatia entrega SÓ a camada de dados do PI com os campos
-- das Normas-Padrão da atividade publicitária (veículo, praça, formato, período, valores
-- bruto/desconto/comissão/líquido, cliente, campanha, job). A autorização que gera o título a pagar na GE
-- (evento pm.pi_autorizado) é a fatia b (PRIORIDADE 08/10) — NÃO entra aqui: nada de financeiro nesta PR.
--
-- ADITIVA: tabela/policy/funções NOVAS, RLS por company_id, REVOKE anon/public, exclusão rastreável (RD-98),
-- rastro em audit_log_global. Nada existente é alterado. RD-52: arquivo + PR, acima da main
-- (última 20261202013245), faixa code-desenvolvedor-3 (segundos :45), dentro de agora + 2 dias.

CREATE TABLE IF NOT EXISTS public.agency_pi (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  numero          text,                                   -- código do PI (gerado por empresa no salvar)
  veiculo         text NOT NULL,                          -- veículo/meio (ex.: TV, rádio, portal) — texto livre (RD-38: sem catálogo ainda)
  praca           text,                                   -- praça (cidade/mercado)
  formato         text,                                   -- formato/inserção (ex.: 30", banner 300x250)
  periodo_inicio  date,
  periodo_fim     date,
  valor_bruto     numeric NOT NULL DEFAULT 0,             -- tabela bruta
  valor_desconto  numeric NOT NULL DEFAULT 0,             -- desconto negociado
  valor_comissao  numeric NOT NULL DEFAULT 0,             -- comissão de agência (BV)
  valor_liquido   numeric NOT NULL DEFAULT 0,             -- líquido a pagar ao veículo
  cliente_id      uuid REFERENCES public.agency_clientes(id)  ON DELETE SET NULL,
  campanha_id     uuid REFERENCES public.agency_campanhas(id) ON DELETE SET NULL,
  job_id          uuid REFERENCES public.agency_jobs(id)      ON DELETE SET NULL,
  observacao      text,
  criado_por      uuid,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz,
  excluido_em     timestamptz,                            -- RD-98: exclusão rastreável (soft delete)
  excluido_por    uuid,
  CONSTRAINT agency_pi_valores_nao_neg CHECK (
    valor_bruto >= 0 AND valor_desconto >= 0 AND valor_comissao >= 0 AND valor_liquido >= 0),
  CONSTRAINT agency_pi_periodo_ok CHECK (periodo_fim IS NULL OR periodo_inicio IS NULL OR periodo_fim >= periodo_inicio)
);
CREATE INDEX IF NOT EXISTS agency_pi_company_idx  ON public.agency_pi (company_id) WHERE excluido_em IS NULL;
CREATE INDEX IF NOT EXISTS agency_pi_cliente_idx  ON public.agency_pi (cliente_id);
CREATE INDEX IF NOT EXISTS agency_pi_campanha_idx ON public.agency_pi (campanha_id);
CREATE INDEX IF NOT EXISTS agency_pi_job_idx      ON public.agency_pi (job_id);

ALTER TABLE public.agency_pi ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agency_pi_access ON public.agency_pi;
CREATE POLICY agency_pi_access ON public.agency_pi FOR ALL
  USING      (company_id IN (SELECT get_user_company_ids()) OR is_admin())
  WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
REVOKE ALL ON TABLE public.agency_pi FROM anon, public;
GRANT SELECT ON TABLE public.agency_pi TO authenticated;

-- Salvar (criar/editar) um PI. Valida empresa, e que cliente/campanha/job (quando informados) são da MESMA
-- empresa. Gera o número do PI por empresa (PI-0001...) na criação. Rastro em auditoria.
CREATE OR REPLACE FUNCTION public.fn_pm_pi_salvar(
  p_company_id uuid,
  p_payload    jsonb,
  p_id         uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_uid       uuid := auth.uid();
  v_id        uuid;
  v_numero    text;
  v_seq       integer;
  v_cliente   uuid := NULLIF(p_payload->>'cliente_id','')::uuid;
  v_campanha  uuid := NULLIF(p_payload->>'campanha_id','')::uuid;
  v_job       uuid := NULLIF(p_payload->>'job_id','')::uuid;
  v_veiculo   text := NULLIF(btrim(p_payload->>'veiculo'),'');
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  IF v_veiculo IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'veiculo_obrigatorio'); END IF;
  IF v_cliente IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_clientes WHERE id = v_cliente AND company_id = p_company_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'cliente_invalido'); END IF;
  IF v_campanha IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_campanhas WHERE id = v_campanha AND company_id = p_company_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'campanha_invalida'); END IF;
  IF v_job IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM agency_jobs WHERE id = v_job AND company_id = p_company_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'job_invalido'); END IF;

  IF p_id IS NULL THEN
    SELECT count(*) + 1 INTO v_seq FROM agency_pi WHERE company_id = p_company_id;
    v_numero := 'PI-' || lpad(v_seq::text, 4, '0');
    INSERT INTO agency_pi (
      company_id, numero, veiculo, praca, formato, periodo_inicio, periodo_fim,
      valor_bruto, valor_desconto, valor_comissao, valor_liquido,
      cliente_id, campanha_id, job_id, observacao, criado_por)
    VALUES (
      p_company_id, v_numero, v_veiculo,
      NULLIF(btrim(p_payload->>'praca'),''), NULLIF(btrim(p_payload->>'formato'),''),
      NULLIF(p_payload->>'periodo_inicio','')::date, NULLIF(p_payload->>'periodo_fim','')::date,
      COALESCE(NULLIF(p_payload->>'valor_bruto','')::numeric, 0),
      COALESCE(NULLIF(p_payload->>'valor_desconto','')::numeric, 0),
      COALESCE(NULLIF(p_payload->>'valor_comissao','')::numeric, 0),
      COALESCE(NULLIF(p_payload->>'valor_liquido','')::numeric, 0),
      v_cliente, v_campanha, v_job, NULLIF(btrim(p_payload->>'observacao'),''), v_uid)
    RETURNING id, numero INTO v_id, v_numero;
  ELSE
    UPDATE agency_pi SET
      veiculo        = v_veiculo,
      praca          = NULLIF(btrim(p_payload->>'praca'),''),
      formato        = NULLIF(btrim(p_payload->>'formato'),''),
      periodo_inicio = NULLIF(p_payload->>'periodo_inicio','')::date,
      periodo_fim    = NULLIF(p_payload->>'periodo_fim','')::date,
      valor_bruto    = COALESCE(NULLIF(p_payload->>'valor_bruto','')::numeric, 0),
      valor_desconto = COALESCE(NULLIF(p_payload->>'valor_desconto','')::numeric, 0),
      valor_comissao = COALESCE(NULLIF(p_payload->>'valor_comissao','')::numeric, 0),
      valor_liquido  = COALESCE(NULLIF(p_payload->>'valor_liquido','')::numeric, 0),
      cliente_id     = v_cliente,
      campanha_id    = v_campanha,
      job_id         = v_job,
      observacao     = NULLIF(btrim(p_payload->>'observacao'),''),
      atualizado_em  = now()
    WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
    RETURNING id, numero INTO v_id, v_numero;
    IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  END IF;

  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (p_company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_pi', v_id::text, CASE WHEN p_id IS NULL THEN 'pi_criar' ELSE 'pi_editar' END,
            NULL, jsonb_build_object('numero', v_numero, 'veiculo', v_veiculo));
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'numero', v_numero);
END $function$;

-- Excluir (rastreável, RD-98) — nunca apaga a linha; marca excluido_em/por.
CREATE OR REPLACE FUNCTION public.fn_pm_pi_excluir(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_pi agency_pi%ROWTYPE;
BEGIN
  SELECT * INTO v_pi FROM agency_pi WHERE id = p_id AND excluido_em IS NULL;
  IF v_pi.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  IF NOT (v_pi.company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  UPDATE agency_pi SET excluido_em = now(), excluido_por = v_uid WHERE id = p_id;
  IF v_uid IS NOT NULL THEN
    INSERT INTO audit_log_global (company_id, user_id, user_email, tabela, registro_id, acao, valor_anterior, valor_novo)
    VALUES (v_pi.company_id, v_uid, COALESCE((SELECT email FROM users WHERE id = v_uid), ''),
            'agency_pi', p_id::text, 'pi_excluir',
            jsonb_build_object('numero', v_pi.numero, 'veiculo', v_pi.veiculo), NULL);
  END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Listar PIs da empresa (não excluídos) com os nomes de cliente/campanha/job para a tela.
CREATE OR REPLACE FUNCTION public.fn_pm_pi_listar(p_company_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_arr jsonb;
BEGIN
  IF NOT (p_company_id IN (SELECT get_user_company_ids()) OR is_admin()) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'sem_acesso'); END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'id', pi.id, 'numero', pi.numero, 'veiculo', pi.veiculo, 'praca', pi.praca, 'formato', pi.formato,
           'periodo_inicio', pi.periodo_inicio, 'periodo_fim', pi.periodo_fim,
           'valor_bruto', pi.valor_bruto, 'valor_desconto', pi.valor_desconto,
           'valor_comissao', pi.valor_comissao, 'valor_liquido', pi.valor_liquido,
           'cliente_id', pi.cliente_id, 'cliente_nome', cli.nome,
           'campanha_id', pi.campanha_id, 'campanha_nome', cmp.nome,
           'job_id', pi.job_id, 'job_titulo', j.titulo,
           'observacao', pi.observacao, 'criado_em', pi.criado_em)
           ORDER BY pi.criado_em DESC), '[]'::jsonb)
    INTO v_arr
  FROM agency_pi pi
  LEFT JOIN agency_clientes  cli ON cli.id = pi.cliente_id
  LEFT JOIN agency_campanhas cmp ON cmp.id = pi.campanha_id
  LEFT JOIN agency_jobs      j   ON j.id   = pi.job_id
  WHERE pi.company_id = p_company_id AND pi.excluido_em IS NULL;
  RETURN jsonb_build_object('ok', true, 'pis', v_arr);
END $function$;

REVOKE EXECUTE ON FUNCTION public.fn_pm_pi_salvar(uuid, jsonb, uuid) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_pm_pi_excluir(uuid)             FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.fn_pm_pi_listar(uuid)              FROM anon, public;
GRANT  EXECUTE ON FUNCTION public.fn_pm_pi_salvar(uuid, jsonb, uuid) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_pm_pi_excluir(uuid)             TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.fn_pm_pi_listar(uuid)              TO authenticated, service_role;

-- RD-95: "?" de cada campo da tela /dashboard/pm/midia (cadastro do PI). Idempotente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.midia.pi','/dashboard/pm/midia','Mídia (PI)','Pedido de inserção','A lista dos PIs da agência. Cada PI é um pedido de veiculação num veículo, com valores e período.','Organiza a compra de mídia por veículo e campanha. Nesta etapa é só o cadastro; a autorização que gera o título a pagar vem depois.','PI-0001 · Portal Exemplo · outubro.','Confundir PI com proposta ao cliente: o PI é a compra de mídia no veículo.','pm',1,'publicado'),
 ('pm.midia.pi.veiculo','/dashboard/pm/midia','PI','Veículo','O meio onde a mídia será veiculada: emissora, portal, rádio, OOH.','Identifica para quem a agência compra a inserção.','Portal G1; Rádio Jovem Pan; TV local.','Escrever o formato ("banner") no lugar do veículo.','pm',2,'publicado'),
 ('pm.midia.pi.praca','/dashboard/pm/midia','PI','Praça','A cidade ou o mercado onde a mídia roda.','Separa a mesma campanha por região.','São Paulo capital; Interior SP.','Deixar vazio quando a negociação é por praça.','pm',3,'publicado'),
 ('pm.midia.pi.formato','/dashboard/pm/midia','PI','Formato','O formato ou a inserção contratada.','Descreve o que foi comprado no veículo.','Spot 30"; Banner 300x250; Página dupla.','Misturar vários formatos num só PI quando têm valores diferentes.','pm',4,'publicado'),
 ('pm.midia.pi.periodo_inicio','/dashboard/pm/midia','PI','Início','O primeiro dia da veiculação.','Define o período da inserção.','01/10/2026.','Pôr a data do pedido em vez do início da veiculação.','pm',5,'publicado'),
 ('pm.midia.pi.periodo_fim','/dashboard/pm/midia','PI','Fim','O último dia da veiculação (não pode ser antes do início).','Fecha o período da inserção.','31/10/2026.','Fim anterior ao início — o sistema recusa.','pm',6,'publicado'),
 ('pm.midia.pi.valor_bruto','/dashboard/pm/midia','PI','Valor bruto','O valor de tabela do veículo, antes do desconto.','Base do cálculo do líquido e da comissão.','10.000,00.','Já informar o líquido no bruto.','pm',7,'publicado'),
 ('pm.midia.pi.valor_desconto','/dashboard/pm/midia','PI','Desconto','O desconto negociado com o veículo, em R$.','Abate do bruto para chegar ao líquido.','2.000,00.','Informar o desconto em % neste campo (é em R$).','pm',8,'publicado'),
 ('pm.midia.pi.valor_comissao','/dashboard/pm/midia','PI','Comissão de agência','A comissão da agência (BV) sobre a compra, em R$.','Registra o ganho da agência na mídia.','1.600,00.','Esquecer a comissão quando o veículo a repassa.','pm',9,'publicado'),
 ('pm.midia.pi.valor_liquido','/dashboard/pm/midia','PI','Valor líquido','O valor a pagar ao veículo (bruto menos desconto).','É o valor que vira título a pagar quando o PI for autorizado (etapa seguinte).','8.000,00.','Informar valor negativo.','pm',10,'publicado'),
 ('pm.midia.pi.cliente','/dashboard/pm/midia','PI','Cliente','O cliente da agência para quem a mídia é comprada.','Liga o PI ao cliente para o resultado por cliente.','Café Serra Azul.','Deixar sem cliente quando a mídia é de um cliente específico.','pm',11,'publicado'),
 ('pm.midia.pi.campanha','/dashboard/pm/midia','PI','Campanha','A campanha a que a inserção pertence (opcional).','Agrupa custo e resultado por campanha.','Outubro Rosa.','—','pm',12,'publicado'),
 ('pm.midia.pi.job','/dashboard/pm/midia','PI','Job','O job de produção ligado a esta inserção (opcional).','Permite levar o custo da mídia à margem do job depois.','Job 24150 · spot de rádio.','—','pm',13,'publicado'),
 ('pm.midia.pi.observacao','/dashboard/pm/midia','PI','Observações','Combinados da negociação, condições, o que lembrar.','Contexto para quem autoriza e paga.','Bônus de 2 inserções; faturar em 2 parcelas.','Pôr aqui valores que têm campo próprio.','pm',14,'publicado'),
 ('pm.midia.pi.novo','/dashboard/pm/midia','PI','Novo PI','Abre o formulário para cadastrar um novo pedido de inserção.','Cria o PI com os campos das Normas-Padrão.','—','—','pm',15,'publicado'),
 ('pm.midia.pi.excluir','/dashboard/pm/midia','PI','Excluir','Remove o PI (exclusão rastreável — fica o histórico).','Tira da lista um PI cadastrado por engano.','—','Excluir um PI já autorizado — trate a autorização antes (etapa seguinte).','pm',16,'publicado')
ON CONFLICT (chave) DO NOTHING;
