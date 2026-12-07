-- Produção · P2 do épico do CEO (07/12): MEDIR NO CELULAR + TEMPO PADRÃO.
-- Depende de: 20261209190045 (P1, passos).
--   * Medição no celular: iniciar/parar + peças (e pessoas) por PASSO → prod_passo_medicao.
--   * Tempo padrão do passo = média APARADA dos segundos por peça × (1 + folga). Folga padrão 12%, editável por SALA
--     (prod_setor_folga). Aparar: com 5 a 9 medições tira a maior e a menor; com 10 ou mais, 10% de cada ponta.
--   * Com menos de 5 medições o tempo é PROVISÓRIO (média simples × folga) e já entra no custo e no BI, marcado.
--     Com 5 ou mais, o gestor aprova em 1 toque; aprovado, o tempo do passo passa a ser o padrão.
--   * Quem aprova e mexe na folga: gestor de produção, supervisor ou MASTER (mesma regra de fn_prod_tempo_padrao_aprovar).
-- ADITIVA: 2 tabelas novas, colunas novas em prod_passo (status do padrão), funções novas com guarda.

-- ============================================================================================================
-- 1) Estrutura
-- ============================================================================================================
CREATE TABLE IF NOT EXISTS public.prod_passo_medicao (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  plant_id      uuid NOT NULL REFERENCES public.industrial_plants(id) ON DELETE CASCADE,
  passo_id      uuid NOT NULL REFERENCES public.prod_passo(id) ON DELETE CASCADE,
  segundos      numeric NOT NULL CHECK (segundos > 0 AND segundos <= 86400),
  pecas         numeric NOT NULL CHECK (pecas > 0),
  pessoas       numeric CHECK (pessoas IS NULL OR pessoas >= 0),
  seg_por_peca  numeric GENERATED ALWAYS AS (round(segundos / pecas, 4)) STORED,
  origem        text NOT NULL DEFAULT 'celular' CHECK (origem IN ('celular','manual')),
  observacao    text,
  medido_por    uuid,
  medido_em     timestamptz NOT NULL DEFAULT now(),
  excluida_em   timestamptz,
  excluida_por  uuid
);
CREATE INDEX IF NOT EXISTS ix_prod_passo_medicao_passo ON public.prod_passo_medicao (passo_id) WHERE excluida_em IS NULL;
ALTER TABLE public.prod_passo_medicao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_passo_medicao FROM PUBLIC, anon;
GRANT SELECT ON public.prod_passo_medicao TO authenticated;
DROP POLICY IF EXISTS prod_passo_medicao_sel ON public.prod_passo_medicao;
CREATE POLICY prod_passo_medicao_sel ON public.prod_passo_medicao FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.prod_setor_folga (
  setor_id      uuid PRIMARY KEY REFERENCES public.prod_setor(id) ON DELETE CASCADE,
  company_id    uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  folga_pct     numeric NOT NULL DEFAULT 12 CHECK (folga_pct >= 0 AND folga_pct <= 100),
  atualizado_por uuid,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.prod_setor_folga ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.prod_setor_folga FROM PUBLIC, anon;
GRANT SELECT ON public.prod_setor_folga TO authenticated;
DROP POLICY IF EXISTS prod_setor_folga_sel ON public.prod_setor_folga;
CREATE POLICY prod_setor_folga_sel ON public.prod_setor_folga FOR SELECT TO authenticated
  USING (company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin());

ALTER TABLE public.prod_passo ADD COLUMN IF NOT EXISTS padrao_status text CHECK (padrao_status IS NULL OR padrao_status IN ('provisorio','aprovado'));
ALTER TABLE public.prod_passo ADD COLUMN IF NOT EXISTS padrao_aprovado_por uuid;
ALTER TABLE public.prod_passo ADD COLUMN IF NOT EXISTS padrao_aprovado_em timestamptz;
ALTER TABLE public.prod_passo ADD COLUMN IF NOT EXISTS padrao_n_medicoes integer;
ALTER TABLE public.prod_passo ADD COLUMN IF NOT EXISTS padrao_folga_pct numeric;

-- ============================================================================================================
-- 2) Internas (sem EXECUTE para usuário)
-- ============================================================================================================

-- 2.1) É gestor de produção? (serviço, sem sessão, conta como sim)
CREATE OR REPLACE FUNCTION public.fn__prod_eh_gestor(p_company_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
  SELECT auth.uid() IS NULL OR public.is_admin() OR EXISTS (
    SELECT 1 FROM public.user_companies uc WHERE uc.user_id = auth.uid() AND uc.company_id = p_company_id
       AND uc.role IN ('owner','socio','diretor','gerente','admin','adm','acesso_total','gestor_producao','producao','supervisor'));
$fn$;
REVOKE ALL ON FUNCTION public.fn__prod_eh_gestor(uuid) FROM PUBLIC, anon, authenticated;

-- 2.2) O cálculo do padrão de um passo (média aparada × folga)
CREATE OR REPLACE FUNCTION public.fn__prod_passo_padrao(p_passo_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_n int; v_corte int; v_media numeric; v_aparada numeric; v_folga numeric; v_setor uuid;
BEGIN
  SELECT count(*), avg(seg_por_peca) INTO v_n, v_media FROM prod_passo_medicao WHERE passo_id = p_passo_id AND excluida_em IS NULL;
  SELECT mo.setor_id INTO v_setor FROM prod_passo pa
    LEFT JOIN prod_montagem_origem mo ON mo.company_id = pa.company_id AND mo.plant_id = pa.plant_id AND mo.origem_produto_id = pa.origem_produto_id
   WHERE pa.id = p_passo_id;
  SELECT f.folga_pct INTO v_folga FROM prod_setor_folga f WHERE f.setor_id = v_setor;
  v_folga := COALESCE(v_folga, 12);
  IF v_n = 0 THEN RETURN jsonb_build_object('n', 0, 'folga_pct', v_folga, 'situacao', 'sem_medicao'); END IF;
  v_corte := CASE WHEN v_n >= 10 THEN floor(v_n * 0.1)::int WHEN v_n >= 5 THEN 1 ELSE 0 END;
  SELECT avg(s) INTO v_aparada FROM (
    SELECT seg_por_peca s, row_number() OVER (ORDER BY seg_por_peca, medido_em) rn FROM prod_passo_medicao
     WHERE passo_id = p_passo_id AND excluida_em IS NULL) x
   WHERE rn > v_corte AND rn <= v_n - v_corte;
  RETURN jsonb_build_object('n', v_n, 'media', round(v_media, 2), 'media_aparada', round(v_aparada, 2), 'aparadas_por_ponta', v_corte,
    'folga_pct', v_folga, 'padrao', round(v_aparada * (1 + v_folga / 100.0), 2),
    'situacao', CASE WHEN v_n >= 5 THEN 'pronto_para_aprovar' ELSE 'provisorio' END);
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_passo_padrao(uuid) FROM PUBLIC, anon, authenticated;

-- 2.3) Define o tempo do passo (s por peça) e reflete na etapa por trás
CREATE OR REPLACE FUNCTION public.fn__prod_passo_tempo_definir(p_company_id uuid, p_passo_id uuid, p_seg numeric, p_status text, p_n int, p_folga numeric)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_etapa uuid;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  UPDATE prod_passo SET tempo_seg = p_seg, qtd_pecas = 1, modo_tempo = 'seg_por_peca', padrao_status = p_status, padrao_n_medicoes = p_n,
         padrao_folga_pct = p_folga,
         padrao_aprovado_por = CASE WHEN p_status = 'aprovado' THEN auth.uid() END,
         padrao_aprovado_em = CASE WHEN p_status = 'aprovado' THEN now() END, updated_at = now()
   WHERE id = p_passo_id AND company_id = p_company_id
  RETURNING etapa_id INTO v_etapa;
  UPDATE prod_fluxo_etapa SET tempo_ciclo_seg = p_seg, updated_at = now() WHERE id = v_etapa;
END $fn$;
REVOKE ALL ON FUNCTION public.fn__prod_passo_tempo_definir(uuid, uuid, numeric, text, int, numeric) FROM PUBLIC, anon, authenticated;

-- ============================================================================================================
-- 3) RPCs da tela Medir (guarda de planta em todas)
-- ============================================================================================================

-- 3.1) Passos de um produto (comuns das origens + próprios) com as medições e o padrão
CREATE OR REPLACE FUNCTION public.fn_prod_medir_passos(p_company_id uuid, p_plant_id uuid, p_produto_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', pa.id, 'nome', pa.nome, 'comum', pa.produto_id IS NULL, 'ordem', pa.ordem, 'pessoas', pa.pessoas, 'passagem', pa.passagem,
      'origem_produto_id', pa.origem_produto_id, 'origem_codigo', o.codigo, 'origem_nome', o.nome,
      'seg_por_peca', pa.seg_por_peca, 'padrao_status', pa.padrao_status, 'padrao_aprovado_em', pa.padrao_aprovado_em,
      'calculo', public.fn__prod_passo_padrao(pa.id),
      'ultimas', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'segundos', m.segundos, 'pecas', m.pecas, 'pessoas', m.pessoas,
                    'seg_por_peca', m.seg_por_peca, 'medido_em', m.medido_em, 'minha', m.medido_por = auth.uid()) ORDER BY m.medido_em DESC), '[]'::jsonb)
                    FROM (SELECT * FROM prod_passo_medicao WHERE passo_id = pa.id AND excluida_em IS NULL ORDER BY medido_em DESC LIMIT 20) m))
      ORDER BY o.codigo, (pa.produto_id IS NOT NULL), pa.ordem), '[]'::jsonb) INTO v
    FROM prod_passo pa JOIN prod_produto o ON o.id = pa.origem_produto_id
   WHERE pa.company_id = p_company_id AND pa.plant_id = p_plant_id AND pa.excluido_em IS NULL AND NOT pa.passagem
     AND (pa.produto_id = p_produto_id OR (pa.produto_id IS NULL AND pa.origem_produto_id IN (
          SELECT e.origem_produto_id FROM prod_estrutura e WHERE e.company_id = p_company_id AND e.plant_id = p_plant_id
             AND e.produto_id = p_produto_id AND e.ativo)));
  RETURN jsonb_build_object('ok', true, 'passos', v, 'gestor', public.fn__prod_eh_gestor(p_company_id));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_medir_passos(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_medir_passos(uuid, uuid, uuid) TO authenticated, service_role;

-- 3.2) Grava uma medição. Enquanto o padrão não é aprovado, o tempo provisório já vale para custo e BI.
CREATE OR REPLACE FUNCTION public.fn_prod_medicao_registrar(p_company_id uuid, p_plant_id uuid, p_passo_id uuid,
  p_segundos numeric, p_pecas numeric, p_pessoas numeric DEFAULT NULL, p_origem text DEFAULT 'celular', p_observacao text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_status text; v_calc jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT padrao_status INTO v_status FROM prod_passo WHERE id = p_passo_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Passo não encontrado nesta planta.'); END IF;
  IF p_segundos IS NULL OR p_segundos <= 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Inicie e pare o cronômetro antes de salvar.'); END IF;
  IF p_segundos > 86400 THEN RETURN jsonb_build_object('ok', false, 'erro', 'A medição passou de 24 horas: confira o cronômetro.'); END IF;
  IF p_pecas IS NULL OR p_pecas <= 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'Informe quantas peças saíram no tempo medido.'); END IF;
  IF p_pessoas IS NOT NULL AND p_pessoas < 0 THEN RETURN jsonb_build_object('ok', false, 'erro', 'O número de pessoas não pode ser negativo.'); END IF;
  INSERT INTO prod_passo_medicao (company_id, plant_id, passo_id, segundos, pecas, pessoas, origem, observacao, medido_por)
  VALUES (p_company_id, p_plant_id, p_passo_id, p_segundos, p_pecas, p_pessoas,
          CASE WHEN p_origem IN ('celular','manual') THEN p_origem ELSE 'celular' END, left(p_observacao, 300), auth.uid());
  v_calc := public.fn__prod_passo_padrao(p_passo_id);
  IF v_status IS DISTINCT FROM 'aprovado' THEN
    PERFORM public.fn__prod_passo_tempo_definir(p_company_id, p_passo_id, (v_calc->>'padrao')::numeric, 'provisorio', (v_calc->>'n')::int, (v_calc->>'folga_pct')::numeric);
  END IF;
  RETURN jsonb_build_object('ok', true, 'calculo', v_calc, 'padrao_status', COALESCE(v_status, 'provisorio'));
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_medicao_registrar(uuid, uuid, uuid, numeric, numeric, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_medicao_registrar(uuid, uuid, uuid, numeric, numeric, numeric, text, text) TO authenticated, service_role;

-- 3.3) Tira uma medição (a própria, ou qualquer uma se for gestor); o provisório é recalculado
CREATE OR REPLACE FUNCTION public.fn_prod_medicao_excluir(p_company_id uuid, p_plant_id uuid, p_medicao_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; v_status text; v_calc jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  SELECT * INTO r FROM prod_passo_medicao WHERE id = p_medicao_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluida_em IS NULL;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'erro', 'Medição não encontrada.'); END IF;
  IF r.medido_por IS DISTINCT FROM auth.uid() AND NOT public.fn__prod_eh_gestor(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só quem mediu ou o gestor de produção tira a medição.');
  END IF;
  UPDATE prod_passo_medicao SET excluida_em = now(), excluida_por = auth.uid() WHERE id = p_medicao_id;
  SELECT padrao_status INTO v_status FROM prod_passo WHERE id = r.passo_id;
  v_calc := public.fn__prod_passo_padrao(r.passo_id);
  IF v_status IS DISTINCT FROM 'aprovado' AND (v_calc->>'n')::int > 0 THEN
    PERFORM public.fn__prod_passo_tempo_definir(p_company_id, r.passo_id, (v_calc->>'padrao')::numeric, 'provisorio', (v_calc->>'n')::int, (v_calc->>'folga_pct')::numeric);
  END IF;
  RETURN jsonb_build_object('ok', true, 'calculo', v_calc);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_medicao_excluir(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_medicao_excluir(uuid, uuid, uuid) TO authenticated, service_role;

-- 3.4) Aprovação do gestor em 1 toque (5 medições ou mais)
CREATE OR REPLACE FUNCTION public.fn_prod_passo_padrao_aprovar(p_company_id uuid, p_plant_id uuid, p_passo_id uuid)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_calc jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER aprova o tempo padrão.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_passo WHERE id = p_passo_id AND company_id = p_company_id AND plant_id = p_plant_id AND excluido_em IS NULL) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Passo não encontrado nesta planta.');
  END IF;
  v_calc := public.fn__prod_passo_padrao(p_passo_id);
  IF (v_calc->>'n')::int < 5 THEN
    RETURN jsonb_build_object('ok', false, 'erro', format('São precisas 5 medições para aprovar (tem %s).', v_calc->>'n'));
  END IF;
  PERFORM public.fn__prod_passo_tempo_definir(p_company_id, p_passo_id, (v_calc->>'padrao')::numeric, 'aprovado', (v_calc->>'n')::int, (v_calc->>'folga_pct')::numeric);
  RETURN jsonb_build_object('ok', true, 'calculo', v_calc);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_passo_padrao_aprovar(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_passo_padrao_aprovar(uuid, uuid, uuid) TO authenticated, service_role;

-- 3.5) Folga da sala (padrão 12%), só gestor. Recalcula o provisório dos passos da sala; o aprovado fica como está.
CREATE OR REPLACE FUNCTION public.fn_prod_setor_folga_salvar(p_company_id uuid, p_plant_id uuid, p_setor_id uuid, p_folga_pct numeric)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE r record; v_calc jsonb; n int := 0;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  PERFORM public.fn__guarda_empresa(p_company_id);
  IF NOT public.fn__prod_eh_gestor(p_company_id) THEN RETURN jsonb_build_object('ok', false, 'erro', 'Só gestor de produção, supervisor ou MASTER muda a folga.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM prod_setor WHERE id = p_setor_id AND company_id = p_company_id AND plant_id = p_plant_id) THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'Sala não encontrada nesta planta.'); END IF;
  IF p_folga_pct IS NULL OR p_folga_pct < 0 OR p_folga_pct > 100 THEN RETURN jsonb_build_object('ok', false, 'erro', 'A folga vai de 0% a 100%.'); END IF;
  INSERT INTO prod_setor_folga (setor_id, company_id, folga_pct, atualizado_por) VALUES (p_setor_id, p_company_id, p_folga_pct, auth.uid())
  ON CONFLICT (setor_id) DO UPDATE SET folga_pct = EXCLUDED.folga_pct, atualizado_por = auth.uid(), updated_at = now();
  FOR r IN SELECT pa.id FROM prod_passo pa JOIN prod_montagem_origem mo ON mo.company_id = pa.company_id AND mo.plant_id = pa.plant_id AND mo.origem_produto_id = pa.origem_produto_id
            WHERE mo.setor_id = p_setor_id AND pa.excluido_em IS NULL AND pa.padrao_status = 'provisorio' LOOP
    v_calc := public.fn__prod_passo_padrao(r.id);
    IF (v_calc->>'n')::int > 0 THEN
      PERFORM public.fn__prod_passo_tempo_definir(p_company_id, r.id, (v_calc->>'padrao')::numeric, 'provisorio', (v_calc->>'n')::int, p_folga_pct);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', true, 'recalculados', n);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_setor_folga_salvar(uuid, uuid, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_setor_folga_salvar(uuid, uuid, uuid, numeric) TO authenticated, service_role;

-- 3.6) Salas da planta com a folga (para a tela)
CREATE OR REPLACE FUNCTION public.fn_prod_setor_folgas(p_company_id uuid, p_plant_id uuid)
 RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v jsonb;
BEGIN
  PERFORM public.fn_prod_assert_planta(p_company_id, p_plant_id);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'nome', s.nome, 'folga_pct', COALESCE(f.folga_pct, 12), 'padrao', f.setor_id IS NULL)
           ORDER BY s.ordem NULLS LAST, s.nome), '[]'::jsonb) INTO v
    FROM prod_setor s LEFT JOIN prod_setor_folga f ON f.setor_id = s.id
   WHERE s.company_id = p_company_id AND s.plant_id = p_plant_id AND COALESCE(s.ativo, true)
     AND EXISTS (SELECT 1 FROM prod_montagem_origem mo WHERE mo.setor_id = s.id);
  RETURN jsonb_build_object('ok', true, 'salas', v);
END $fn$;
REVOKE ALL ON FUNCTION public.fn_prod_setor_folgas(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_prod_setor_folgas(uuid, uuid) TO authenticated, service_role;

-- ============================================================================================================
-- 4) Menu e "?" (RD-95)
-- ============================================================================================================
INSERT INTO public.module_catalog (id, nome, rota, grupo, subgrupo, icone, ordem, ativo, is_shared, ramos_aplicaveis, surface_in_groups) VALUES
  ('producao_medir', 'Medir', '/dashboard/produtividade/medir', 'industrial', 'producao', 'Timer', 1, true, true, NULL, ARRAY[]::text[])
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.system_screens
  (id, rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento, rpcs_chamadas, auditavel_robo, motivo_nao_auditavel)
VALUES
  ('prod_medir', '/dashboard/produtividade/medir', 'industria', 'Medir',
   'Medição no celular por passo: iniciar/parar, peças e pessoas. Tempo padrão = média aparada × (1 + folga da sala, padrão 12%). Com menos de 5 medições o tempo é provisório (já entra no custo e no BI); com 5 ou mais o gestor aprova em 1 toque. Folga editável por sala.',
   'produtividade', 'pronto', 'alta',
   ARRAY['fn_prod_custo_produtos','fn_prod_medir_passos','fn_prod_medicao_registrar','fn_prod_medicao_excluir','fn_prod_passo_padrao_aprovar','fn_prod_setor_folgas','fn_prod_setor_folga_salvar']::text[], true, NULL)
ON CONFLICT (id) DO UPDATE SET
  rota = EXCLUDED.rota, titulo = EXCLUDED.titulo, descricao_funcional = EXCLUDED.descricao_funcional, modulo = EXCLUDED.modulo,
  estado_real = EXCLUDED.estado_real, prioridade_monitoramento = EXCLUDED.prioridade_monitoramento, rpcs_chamadas = EXCLUDED.rpcs_chamadas,
  auditavel_robo = EXCLUDED.auditavel_robo, motivo_nao_auditavel = EXCLUDED.motivo_nao_auditavel, atualizado_em = now();

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Medir', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/produtividade/medir', 'industria', 'publicado'
FROM (VALUES
  ('producao.medir.tela', 'Medir', 'Escolha o produto, toque no passo, inicie e pare o cronômetro e diga quantas peças saíram.', 'Transforma medições de chão de fábrica em tempo padrão.', 'Pistão: 3 peças em 2:15', 'Medir com a linha parada ou fora do ritmo normal.', 1),
  ('producao.medir.planta', 'Planta', 'Escolha a planta.', 'Os passos são da planta.', 'Planta principal', 'Medir na planta errada.', 2),
  ('producao.medir.produto', 'Produto', 'O produto cujos passos você vai medir. Os passos comuns da origem aparecem junto.', 'Achar o passo certo rápido.', 'Coxão mole', 'Medir o passo comum em cada produto: ele é um só por origem.', 3),
  ('producao.medir.passo', 'Passo', 'Toque no passo que vai medir.', 'Cada passo tem as próprias medições e o próprio padrão.', 'Refile', 'Medir dois passos juntos no mesmo cronômetro.', 4),
  ('producao.medir.cronometro', 'Cronômetro', 'Toque em Iniciar quando a primeira peça começar e em Parar quando a última terminar.', 'Mede o tempo real do passo.', '2:15', 'Esquecer de parar: confira o tempo antes de salvar.', 5),
  ('producao.medir.pecas', 'Peças', 'Quantas peças saíram no tempo medido.', 'Divide o tempo pelas peças (segundos por peça).', '3', 'Contar caixas em vez de peças.', 6),
  ('producao.medir.pessoas', 'Pessoas', 'Quantas pessoas fizeram o passo durante a medição.', 'Confere com a alocação do passo.', '1', 'Contar quem só passou pela mesa.', 7),
  ('producao.medir.salvar', 'Salvar medição', 'Grava a medição. Antes de 5 medições o tempo fica provisório e já entra no custo.', 'Cada medição melhora o padrão.', 'Salvar', 'Salvar com o cronômetro zerado.', 8),
  ('producao.medir.padrao', 'Tempo padrão', 'Calculado: média aparada dos segundos por peça × (1 + folga da sala).', 'É o tempo usado no custo e no BI.', '15,0 s × 1,12 = 16,8 s', 'Aprovar com medições de um dia atípico.', 9),
  ('producao.medir.situacao', 'Situação', 'Sem medição, provisório (menos de 5) ou pronto para aprovar (5 ou mais); aprovado depois do gestor.', 'Saber se o tempo já é confiável.', 'Provisório · 2 de 5', 'Tratar o provisório como definitivo.', 10),
  ('producao.medir.aprovar', 'Aprovar padrão', 'Gestor: aprova o tempo padrão calculado com 5 medições ou mais.', 'O tempo do passo passa a ser o padrão aprovado.', 'Aprovar', 'Aprovar sem olhar as medições muito diferentes.', 11),
  ('producao.medir.medicoes', 'Medições', 'As últimas medições do passo. Quem mediu (ou o gestor) pode tirar uma medição errada.', 'Conferir antes de aprovar.', '12 s · 1 peça', 'Deixar medição errada: ela puxa a média.', 12),
  ('producao.medir.excluir', 'Tirar medição', 'Tira a medição da conta (fica registrada como excluída).', 'Corrigir um erro de cronômetro.', 'Tirar', 'Tirar medições só porque estão altas.', 13),
  ('producao.medir.folga', 'Folga da sala', 'Percentual somado ao tempo médio para fadiga, necessidades e pequenas paradas. Padrão 12%.', 'O padrão fica realista para o dia inteiro.', '12%', 'Usar folga para esconder um passo lento.', 14)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
