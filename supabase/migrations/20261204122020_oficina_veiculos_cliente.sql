-- Oficina · cadastro de veículos do cliente (reusa erp_frota=cliente / erp_unidade=veículo), criação automática pela
-- OS e base para a consulta de placa (pedido Jordana). Aditiva/idempotente, faixa 20. Não toca fiscal/financeiro.
-- Não altera fn_os_destino_financeiro (frota SEM cliente = própria; aqui a frota do cliente SEMPRE tem cliente_id).

-- ╔═══ colunas aditivas no veículo (erp_unidade). km = medidor_atual (já existe). ═══╗
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS versao text;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS motor text;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS combustivel text;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS cor text;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS ano_modelo integer;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS observacoes text;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS fonte_dado text;        -- 'manual' | 'os' | 'consulta'
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS consulta_em timestamptz;
ALTER TABLE public.erp_unidade ADD COLUMN IF NOT EXISTS consulta_resposta jsonb;

-- toggle da consulta de placa por empresa (desligada por padrão — nunca contratar nada sem autorização da sócia)
ALTER TABLE public.erp_oficina_parametros ADD COLUMN IF NOT EXISTS consulta_placa_ativa boolean DEFAULT false;

-- ╔═══ cache da consulta de placa (por empresa+placa; sem dado pessoal do proprietário) ═══╗
CREATE TABLE IF NOT EXISTS public.erp_oficina_placa_consulta (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  placa text NOT NULL,
  provedor text,
  consultado_em timestamptz NOT NULL DEFAULT now(),
  dados jsonb,
  UNIQUE (company_id, placa));
ALTER TABLE public.erp_oficina_placa_consulta ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.erp_oficina_placa_consulta'::regclass AND polname='erp_oficina_placa_consulta_all') THEN
    CREATE POLICY erp_oficina_placa_consulta_all ON public.erp_oficina_placa_consulta
      FOR ALL TO authenticated
      USING (company_id IN (SELECT get_user_company_ids()) OR is_admin())
      WITH CHECK (company_id IN (SELECT get_user_company_ids()) OR is_admin());
  END IF;
END $$;
REVOKE ALL ON public.erp_oficina_placa_consulta FROM anon;

-- ╔═══ (1) criação automática pela OS: BEFORE trigger cria/vincula o veículo e grava unidade_id ═══╗
-- cliente + placa válida: vincula ao veículo do MESMO cliente (atualiza km) ou cria; placa em OUTRO cliente NÃO é
-- movida (deixa unidade_id nulo e o front avisa); sem cliente/placa segue como hoje. Mantém os campos texto da OS.
CREATE OR REPLACE FUNCTION public.fn_oficina_os_auto_veiculo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_placa text; v_uid uuid; v_fid uuid; v_ano int;
BEGIN
  IF NEW.cliente_id IS NULL THEN RETURN NEW; END IF;
  v_placa := public.fn_placa_mercosul(NEW.placa);
  IF v_placa IS NULL OR length(v_placa) < 7 THEN RETURN NEW; END IF;
  v_ano := NULLIF(regexp_replace(COALESCE(NEW.ano::text,''), '\D', '', 'g'), '')::int;

  -- veículo já existe na frota DESTE cliente → vincula e atualiza o km
  SELECT u.id INTO v_uid FROM erp_unidade u JOIN erp_frota f ON f.id = u.frota_id
    WHERE u.company_id = NEW.company_id AND f.cliente_id = NEW.cliente_id
      AND public.fn_placa_mercosul(u.placa) = v_placa AND COALESCE(u.ativo, true) LIMIT 1;
  IF v_uid IS NOT NULL THEN
    NEW.unidade_id := v_uid;
    UPDATE erp_unidade SET medidor_atual = GREATEST(COALESCE(medidor_atual,0), COALESCE(NEW.km,0)),
      medidor_atualizado_em = now(), updated_at = now()
      WHERE id = v_uid AND COALESCE(NEW.km,0) > COALESCE(medidor_atual,0);
    RETURN NEW;
  END IF;

  -- placa em OUTRO cliente da empresa → não move sozinha (o front avisa e o usuário decide)
  IF EXISTS (SELECT 1 FROM erp_unidade u JOIN erp_frota f ON f.id = u.frota_id
      WHERE u.company_id = NEW.company_id AND f.cliente_id IS NOT NULL AND f.cliente_id <> NEW.cliente_id
        AND public.fn_placa_mercosul(u.placa) = v_placa AND COALESCE(u.ativo, true)) THEN
    RETURN NEW;
  END IF;

  -- cria a frota do cliente (se não houver) e o veículo com o que a OS tiver
  SELECT id INTO v_fid FROM erp_frota WHERE company_id = NEW.company_id AND cliente_id = NEW.cliente_id AND COALESCE(ativo,true) LIMIT 1;
  IF v_fid IS NULL THEN
    INSERT INTO erp_frota (company_id, nome, cliente_id, ativo)
    VALUES (NEW.company_id, COALESCE(NULLIF(btrim(NEW.cliente_nome),''), 'Veículos do cliente'), NEW.cliente_id, true)
    RETURNING id INTO v_fid;
  END IF;
  INSERT INTO erp_unidade (company_id, frota_id, placa, marca, modelo, ano, chassi, medidor_tipo, medidor_atual,
    medidor_atualizado_em, fonte_dado, ativo)
  VALUES (NEW.company_id, v_fid, v_placa, NULLIF(btrim(NEW.marca),''), NULLIF(btrim(NEW.modelo),''), v_ano,
    NULLIF(btrim(NEW.chassi),''), 'km', NEW.km, CASE WHEN NEW.km IS NOT NULL THEN now() END, 'os', true)
  RETURNING id INTO v_uid;
  NEW.unidade_id := v_uid;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_os_auto_veiculo() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_oficina_os_auto_veiculo ON public.erp_os;
CREATE TRIGGER trg_oficina_os_auto_veiculo
  BEFORE INSERT OR UPDATE OF cliente_id, placa, km ON public.erp_os
  FOR EACH ROW EXECUTE FUNCTION public.fn_oficina_os_auto_veiculo();

-- ╔═══ (2)/(3) CRUD do veículo + listagem por cliente ═══╗
CREATE OR REPLACE FUNCTION public.fn_oficina_veiculos_cliente_listar(p_company_id uuid, p_cliente_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', u.id, 'placa', u.placa, 'marca', u.marca, 'modelo', u.modelo, 'versao', u.versao,
    'ano', u.ano, 'ano_modelo', u.ano_modelo, 'cor', u.cor, 'combustivel', u.combustivel, 'motor', u.motor,
    'chassi', u.chassi, 'renavam', u.renavam, 'km_atual', u.medidor_atual, 'km_em', u.medidor_atualizado_em,
    'observacoes', u.observacoes, 'fonte_dado', COALESCE(u.fonte_dado,'manual'), 'ativo', COALESCE(u.ativo,true),
    'consulta_em', u.consulta_em) ORDER BY COALESCE(u.ativo,true) DESC, u.placa), '[]'::jsonb)
    INTO v_lista FROM erp_unidade u JOIN erp_frota f ON f.id = u.frota_id
    WHERE u.company_id = p_company_id AND f.cliente_id = p_cliente_id;
  RETURN jsonb_build_object('ok', true, 'veiculos', v_lista);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_veiculos_cliente_listar(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_veiculos_cliente_listar(uuid, uuid) TO authenticated, service_role;

-- salvar (incluir/editar). p_veiculo: { id?, placa, marca, modelo, versao, ano, ano_modelo, cor, combustivel, motor,
-- chassi, renavam, km_atual, observacoes, fonte_dado? }. Corrigir NÃO reescreve OS antigas (só o cadastro).
CREATE OR REPLACE FUNCTION public.fn_oficina_veiculo_salvar(p_company_id uuid, p_cliente_id uuid, p_veiculo jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_fid uuid; v_placa text; v_fonte text; v_outro uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_placa := public.fn_placa_mercosul(p_veiculo->>'placa');
  IF v_placa IS NULL OR length(v_placa) < 7 THEN RETURN jsonb_build_object('ok', false, 'erro', 'placa_invalida', 'msg', 'Informe uma placa válida.'); END IF;
  v_id := nullif(p_veiculo->>'id','')::uuid;
  v_fonte := COALESCE(NULLIF(p_veiculo->>'fonte_dado',''), 'manual');

  -- placa em OUTRO cliente da empresa → recusa (não move sozinha)
  SELECT u.id INTO v_outro FROM erp_unidade u JOIN erp_frota f ON f.id=u.frota_id
    WHERE u.company_id=p_company_id AND f.cliente_id IS NOT NULL AND f.cliente_id <> p_cliente_id
      AND public.fn_placa_mercosul(u.placa)=v_placa AND COALESCE(u.ativo,true)
      AND (v_id IS NULL OR u.id <> v_id) LIMIT 1;
  IF v_outro IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'placa_outro_cliente', 'msg', 'Esta placa já está no cadastro de outro cliente desta empresa.'); END IF;

  IF v_id IS NOT NULL THEN
    UPDATE erp_unidade SET
      placa=v_placa, marca=NULLIF(btrim(p_veiculo->>'marca'),''), modelo=NULLIF(btrim(p_veiculo->>'modelo'),''),
      versao=NULLIF(btrim(p_veiculo->>'versao'),''), ano=nullif(p_veiculo->>'ano','')::int, ano_modelo=nullif(p_veiculo->>'ano_modelo','')::int,
      cor=NULLIF(btrim(p_veiculo->>'cor'),''), combustivel=NULLIF(btrim(p_veiculo->>'combustivel'),''), motor=NULLIF(btrim(p_veiculo->>'motor'),''),
      chassi=NULLIF(btrim(p_veiculo->>'chassi'),''), renavam=NULLIF(btrim(p_veiculo->>'renavam'),''),
      medidor_atual=nullif(p_veiculo->>'km_atual','')::numeric, medidor_atualizado_em=CASE WHEN nullif(p_veiculo->>'km_atual','') IS NOT NULL THEN now() ELSE medidor_atualizado_em END,
      observacoes=NULLIF(btrim(p_veiculo->>'observacoes'),''), fonte_dado=v_fonte, updated_at=now()
    WHERE id=v_id AND company_id=p_company_id
      AND frota_id IN (SELECT id FROM erp_frota WHERE company_id=p_company_id AND cliente_id=p_cliente_id);
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  ELSE
    -- mesma placa no MESMO cliente → não duplica (atualiza a existente)
    SELECT u.id INTO v_id FROM erp_unidade u JOIN erp_frota f ON f.id=u.frota_id
      WHERE u.company_id=p_company_id AND f.cliente_id=p_cliente_id AND public.fn_placa_mercosul(u.placa)=v_placa LIMIT 1;
    SELECT id INTO v_fid FROM erp_frota WHERE company_id=p_company_id AND cliente_id=p_cliente_id AND COALESCE(ativo,true) LIMIT 1;
    IF v_fid IS NULL THEN
      INSERT INTO erp_frota(company_id, nome, cliente_id, ativo)
      VALUES (p_company_id, (SELECT COALESCE(NULLIF(btrim(nome_fantasia),''), razao_social, 'Veículos do cliente') FROM erp_clientes WHERE id=p_cliente_id), p_cliente_id, true)
      RETURNING id INTO v_fid;
    END IF;
    IF v_id IS NOT NULL THEN
      RETURN public.fn_oficina_veiculo_salvar(p_company_id, p_cliente_id, p_veiculo || jsonb_build_object('id', v_id));
    END IF;
    INSERT INTO erp_unidade(company_id, frota_id, placa, marca, modelo, versao, ano, ano_modelo, cor, combustivel, motor,
      chassi, renavam, medidor_tipo, medidor_atual, medidor_atualizado_em, observacoes, fonte_dado, ativo)
    VALUES (p_company_id, v_fid, v_placa, NULLIF(btrim(p_veiculo->>'marca'),''), NULLIF(btrim(p_veiculo->>'modelo'),''),
      NULLIF(btrim(p_veiculo->>'versao'),''), nullif(p_veiculo->>'ano','')::int, nullif(p_veiculo->>'ano_modelo','')::int,
      NULLIF(btrim(p_veiculo->>'cor'),''), NULLIF(btrim(p_veiculo->>'combustivel'),''), NULLIF(btrim(p_veiculo->>'motor'),''),
      NULLIF(btrim(p_veiculo->>'chassi'),''), NULLIF(btrim(p_veiculo->>'renavam'),''), 'km',
      nullif(p_veiculo->>'km_atual','')::numeric, CASE WHEN nullif(p_veiculo->>'km_atual','') IS NOT NULL THEN now() END,
      NULLIF(btrim(p_veiculo->>'observacoes'),''), v_fonte, true)
    RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'placa', v_placa);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_veiculo_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_veiculo_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_oficina_veiculo_inativar(p_company_id uuid, p_unidade_id uuid, p_ativo boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  UPDATE erp_unidade SET ativo = COALESCE(p_ativo,false), updated_at=now() WHERE id=p_unidade_id AND company_id=p_company_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'nao_encontrado'); END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_veiculo_inativar(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_veiculo_inativar(uuid, uuid, boolean) TO authenticated, service_role;

-- histórico de OS do veículo (por unidade_id OU pela placa, p/ OS antigas só-texto)
CREATE OR REPLACE FUNCTION public.fn_oficina_veiculo_historico_os(p_company_id uuid, p_unidade_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_placa text; v_lista jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT public.fn_placa_mercosul(placa) INTO v_placa FROM erp_unidade WHERE id=p_unidade_id AND company_id=p_company_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'numero', o.numero, 'status', o.status,
      'data_abertura', o.data_abertura, 'total', o.total, 'km', o.km) ORDER BY o.data_abertura DESC NULLS LAST, o.numero DESC), '[]'::jsonb)
    INTO v_lista FROM erp_os o
    WHERE o.company_id=p_company_id AND (o.unidade_id=p_unidade_id OR (v_placa IS NOT NULL AND public.fn_placa_mercosul(o.placa)=v_placa));
  RETURN jsonb_build_object('ok', true, 'historico', v_lista);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_veiculo_historico_os(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_veiculo_historico_os(uuid, uuid) TO authenticated, service_role;

-- (5) sugestões de importação: placas usadas em OS do cliente que ainda não estão no cadastro
CREATE OR REPLACE FUNCTION public.fn_oficina_veiculo_importar_sugestoes(p_company_id uuid, p_cliente_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_lista jsonb;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT COALESCE(jsonb_agg(x ORDER BY x->>'placa'), '[]'::jsonb) INTO v_lista FROM (
    SELECT DISTINCT ON (public.fn_placa_mercosul(o.placa)) jsonb_build_object(
      'placa', public.fn_placa_mercosul(o.placa), 'marca', o.marca, 'modelo', o.modelo, 'ano', o.ano, 'km', o.km) AS x
    FROM erp_os o
    WHERE o.company_id=p_company_id AND o.cliente_id=p_cliente_id
      AND public.fn_placa_mercosul(o.placa) IS NOT NULL AND length(public.fn_placa_mercosul(o.placa)) >= 7
      AND NOT EXISTS (SELECT 1 FROM erp_unidade u JOIN erp_frota f ON f.id=u.frota_id
        WHERE u.company_id=p_company_id AND f.cliente_id=p_cliente_id AND public.fn_placa_mercosul(u.placa)=public.fn_placa_mercosul(o.placa))
    ORDER BY public.fn_placa_mercosul(o.placa), o.data_abertura DESC NULLS LAST
  ) s;
  RETURN jsonb_build_object('ok', true, 'sugestoes', v_lista);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_veiculo_importar_sugestoes(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_veiculo_importar_sugestoes(uuid, uuid) TO authenticated, service_role;

-- status da placa (aviso de conflito no front): livre | mesmo_cliente | outro_cliente (+ nome do dono)
CREATE OR REPLACE FUNCTION public.fn_oficina_placa_status(p_company_id uuid, p_placa text, p_cliente_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_placa text; v_cli uuid; v_nome text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_placa := public.fn_placa_mercosul(p_placa);
  IF v_placa IS NULL OR length(v_placa) < 7 THEN RETURN jsonb_build_object('ok', true, 'status', 'livre'); END IF;
  SELECT f.cliente_id INTO v_cli FROM erp_unidade u JOIN erp_frota f ON f.id=u.frota_id
    WHERE u.company_id=p_company_id AND public.fn_placa_mercosul(u.placa)=v_placa AND COALESCE(u.ativo,true) LIMIT 1;
  IF v_cli IS NULL THEN RETURN jsonb_build_object('ok', true, 'status', 'livre'); END IF;
  IF v_cli = p_cliente_id THEN RETURN jsonb_build_object('ok', true, 'status', 'mesmo_cliente'); END IF;
  SELECT COALESCE(NULLIF(btrim(nome_fantasia),''), razao_social) INTO v_nome FROM erp_clientes WHERE id=v_cli;
  RETURN jsonb_build_object('ok', true, 'status', 'outro_cliente', 'dono_nome', v_nome);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_placa_status(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_placa_status(uuid, text, uuid) TO authenticated, service_role;

-- ╔═══ (4) suporte à consulta de placa: cache 30 dias + limite por empresa ═══╗
-- lê o cache (edge usa antes de chamar o provedor); null = precisa consultar. Também diz se a consulta está ligada.
CREATE OR REPLACE FUNCTION public.fn_oficina_placa_consulta_ler(p_company_id uuid, p_placa text)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_placa text; v_ativa boolean; v_row record; v_usos int;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_placa := public.fn_placa_mercosul(p_placa);
  SELECT COALESCE(consulta_placa_ativa,false) INTO v_ativa FROM erp_oficina_parametros WHERE company_id=p_company_id;
  SELECT * INTO v_row FROM erp_oficina_placa_consulta WHERE company_id=p_company_id AND placa=v_placa;
  -- cache válido por 30 dias
  IF v_row.id IS NOT NULL AND v_row.consultado_em > now() - interval '30 days' THEN
    RETURN jsonb_build_object('ok', true, 'ativa', v_ativa, 'cache', true, 'placa', v_placa, 'provedor', v_row.provedor, 'dados', v_row.dados);
  END IF;
  SELECT count(*) INTO v_usos FROM erp_oficina_placa_consulta WHERE company_id=p_company_id AND consultado_em > now() - interval '30 days';
  RETURN jsonb_build_object('ok', true, 'ativa', v_ativa, 'cache', false, 'placa', v_placa, 'usos_30d', v_usos, 'limite_30d', 300);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_placa_consulta_ler(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_placa_consulta_ler(uuid, text) TO authenticated, service_role;

-- grava o cache (chamado pela edge com service_role; só dados do veículo, sem proprietário)
CREATE OR REPLACE FUNCTION public.fn_oficina_placa_consulta_gravar(p_company_id uuid, p_placa text, p_provedor text, p_dados jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_placa text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_placa := public.fn_placa_mercosul(p_placa);
  INSERT INTO erp_oficina_placa_consulta (company_id, placa, provedor, consultado_em, dados)
  VALUES (p_company_id, v_placa, p_provedor, now(), p_dados)
  ON CONFLICT (company_id, placa) DO UPDATE SET provedor=EXCLUDED.provedor, consultado_em=now(), dados=EXCLUDED.dados;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.fn_oficina_placa_consulta_gravar(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_oficina_placa_consulta_gravar(uuid, text, text, jsonb) TO authenticated, service_role;

-- ╔═══ MENU + system_screens (a tela aparece no menu da oficina — RD-96) ═══╗
INSERT INTO public.module_catalog (id, nome, grupo, rota, ordem, ativo, layer, is_shared, dependencies, subgrupo)
VALUES ('oficina_veiculos', 'Veículos', 'oficina', '/dashboard/oficina/veiculos', 25, true, '3_specific', true, ARRAY['oficina_os']::text[], 'oficina_operacao')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens (rota, area, titulo, modulo, views_consumidas, rpcs_chamadas, estado_real, prioridade_monitoramento, auditavel_robo)
SELECT '/dashboard/oficina/veiculos', 'oficina', 'Veículos', 'oficina_veiculos',
  ARRAY['erp_frota','erp_unidade','erp_clientes','erp_os']::text[],
  ARRAY['fn_oficina_veiculos_cliente_listar','fn_oficina_veiculo_salvar','fn_oficina_veiculo_inativar','fn_oficina_veiculo_historico_os','fn_oficina_veiculo_importar_sugestoes','fn_oficina_placa_status','fn_oficina_placa_consulta_ler']::text[],
  'pronto', 'media', true
WHERE NOT EXISTS (SELECT 1 FROM public.system_screens WHERE rota = '/dashboard/oficina/veiculos');

-- ╔═══ AJUDA "?" RD-95 ═══╗
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Oficina · Veículos', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/oficina/veiculos', 'oficina', 'publicado'
FROM (VALUES
 ('oficina.veic.cliente','Cliente','Escolha o cliente dono dos veículos.','Agrupa os veículos por cliente.','Transportadora X.','Cadastrar veículo sem cliente.',10),
 ('oficina.veic.placa','Placa','A placa do veículo (padrão Mercosul).','Identifica o veículo; cria sozinho pela OS.','ABC1D23.','Repetir a placa no mesmo cliente.',11),
 ('oficina.veic.marca','Marca','Marca do veículo.','Aparece na OS.','VW.','—',12),
 ('oficina.veic.modelo','Modelo','Modelo do veículo.','Aparece na OS.','Gol.','—',13),
 ('oficina.veic.versao','Versão/características','Versão ou características (ex.: 1.6 MSI Comfortline).','Detalha o veículo.','1.6 MSI.','—',14),
 ('oficina.veic.ano','Ano de fabricação','Ano em que o veículo foi fabricado.','Histórico do veículo.','2020.','Confundir com ano do modelo.',15),
 ('oficina.veic.ano_modelo','Ano do modelo','Ano do modelo do veículo.','Histórico do veículo.','2021.','—',16),
 ('oficina.veic.cor','Cor','Cor do veículo.','Identificação.','Prata.','—',17),
 ('oficina.veic.combustivel','Combustível','Tipo de combustível.','Identificação.','Flex.','—',18),
 ('oficina.veic.motor','Motor','Motor do veículo.','Identificação técnica.','1.0 turbo.','—',19),
 ('oficina.veic.chassi','Chassi','Chassi (17 caracteres).','Identificação única.','9BWZZZ...','—',20),
 ('oficina.veic.renavam','Renavam','Código Renavam.','Identificação do documento.','12345678901.','—',21),
 ('oficina.veic.km','Km atual','Quilometragem atual.','Atualiza sozinho pela OS (maior km).','45000.','—',22),
 ('oficina.veic.obs','Observações','Notas livres sobre o veículo.','Informações extras do veículo.','Para-choque amassado.','—',27),
 ('oficina.veic.fonte','De onde veio o dado','OS (criado pela ordem), consulta (placa) ou digitado.','Mostra a origem de cada veículo.','OS.','—',23),
 ('oficina.veic.consulta','Buscar dados por placa','Preenche o que o provedor devolver (quando ligado).','Agiliza o cadastro; nunca trava se falhar.','Clique e confira.','Esperar que preencha tudo sempre.',24),
 ('oficina.veic.importar','Importar do histórico','Sugere as placas já usadas em OS deste cliente.','Traz os veículos antigos sem redigitar.','Confirme as placas.','Achar que importa sozinho.',25),
 ('oficina.os.veiculo','Veículo da OS','Escolha um veículo do cliente ou informe uma placa nova.','Preenche placa, marca, modelo, ano e km.','ABC1D23 · Gol.','—',26)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
