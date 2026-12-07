-- SPEC v2 (CEO 28/11) · PARTE 1 · PR-F1 — "Frota que se alimenta sozinha" (todas as empresas: Hub e Indústria).
-- A tela de Frota da Indústria reexporta a do Hub, então tudo aqui vale para todas as empresas. Nenhuma tela nova de frota
-- e nenhuma tabela paralela: só colunas novas nas tabelas que já existem e extensão (superset) das funções que já existem.
--
-- 1.1 Km atual automático: fn_hub_frota_indicadores passa a partir do ÚLTIMO km conhecido (qualquer fonte, com a data) e
--     soma o km do rastreador (frota_km_dia, ligado pelo fn_frota_rastreio_casamento) depois dessa data. O odômetro do
--     rastreador NUNCA é usado como km do caminhão (RXP2E44: rastreador 105.834 × caminhão 285.409). Fonte nova
--     "km informado" (km_informado/km_informado_em) para quem não tem rastreador. Devolve km_fonte e km_atualizado_em.
-- 1.2 Manutenção por item: especificacao + intervalo_dias (+ ultimo_data) no plano; especificacao + litros no registro;
--     fn_hub_frota_manutencao_registrar aceita itens[] numa transação e passa a aceitar o "km" que a tela envia
--     (DEFEITO PROVADO 28/11: a tela mandava "km" e a função lia só "km_na_manutencao" → todo registro falhava com
--     "Informe o km", por isso 0 registros de manutenção em todas as empresas).
-- 1.3 Custos e combustível pela fonte do financeiro de cada empresa (nunca as duas): fn_frota_fonte_financeiro,
--     tradutor único fn_frota_despesas_fonte (ramo GE: erp_pagar; ramo ATAK: notas de entrada T130/T132 de combustível),
--     importador fn_frota_importar_despesas (upsert por ref_externa, placa casada ou sugerida), erp_pagar.veiculo_id.
-- 1.4 Ficha em % (o que falta para os alertas e o custo funcionarem) dentro do indicador; a visão Tabela grava pelo
--     fn_hub_frota_veiculo_salvar, que agora só altera as chaves que recebe (salvar uma linha não apaga o resto).
-- 1.5 Campos mínimos: km_informado, km_informado_em, uso, financiamento_parcela, financiamento_fim; tipos de documento
--     tacografo, licenca_sanitaria, antt.
-- 1.6 Avisos pelo sino (erp_notificacao_usuario): 1 aviso por item por mudança de cor, rotina diária.
--
-- Segurança: toda função SECURITY DEFINER com SET search_path, guarda de empresa (fn__guarda_empresa) e
-- REVOKE … FROM PUBLIC, anon. Rotinas sem parâmetro (cron) só para service_role. Nenhum dado de cliente é apagado:
-- a importação só INSERE custos novos (origem <> 'manual') e atualiza os que ela mesma criou (mesma ref_externa).

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 1. Colunas novas (aditivas, nullable ou com default)
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
ALTER TABLE public.erp_hub_frota_veiculo ADD COLUMN IF NOT EXISTS km_informado numeric;
ALTER TABLE public.erp_hub_frota_veiculo ADD COLUMN IF NOT EXISTS km_informado_em date;
ALTER TABLE public.erp_hub_frota_veiculo ADD COLUMN IF NOT EXISTS uso text;
ALTER TABLE public.erp_hub_frota_veiculo ADD COLUMN IF NOT EXISTS financiamento_parcela numeric;
ALTER TABLE public.erp_hub_frota_veiculo ADD COLUMN IF NOT EXISTS financiamento_fim date;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_hub_frota_veiculo_km_informado_check') THEN
    ALTER TABLE public.erp_hub_frota_veiculo ADD CONSTRAINT erp_hub_frota_veiculo_km_informado_check CHECK (km_informado IS NULL OR km_informado >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_hub_frota_veiculo_uso_check') THEN
    ALTER TABLE public.erp_hub_frota_veiculo ADD CONSTRAINT erp_hub_frota_veiculo_uso_check
      CHECK (uso IS NULL OR uso IN ('entrega', 'boiadeiro', 'obra', 'transferencia', 'apoio', 'outro'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_hub_frota_veiculo_fin_parcela_check') THEN
    ALTER TABLE public.erp_hub_frota_veiculo ADD CONSTRAINT erp_hub_frota_veiculo_fin_parcela_check CHECK (financiamento_parcela IS NULL OR financiamento_parcela >= 0);
  END IF;
END $$;

-- Documento: tipos novos (mantém os 4 de hoje).
ALTER TABLE public.erp_hub_frota_documento DROP CONSTRAINT IF EXISTS erp_hub_frota_documento_tipo_check;
ALTER TABLE public.erp_hub_frota_documento ADD CONSTRAINT erp_hub_frota_documento_tipo_check
  CHECK (tipo IN ('ipva', 'seguro', 'licenciamento', 'outro', 'tacografo', 'licenca_sanitaria', 'antt'));

-- Plano: especificação, prazo em dias (vence pelo que vier primeiro) e a data da última vez. O km passa a ser opcional
-- quando o item vence só por tempo (ex.: equipamento de frio a cada 180 dias) — um dos dois é obrigatório.
ALTER TABLE public.erp_hub_frota_manutencao_plano ADD COLUMN IF NOT EXISTS especificacao text;
ALTER TABLE public.erp_hub_frota_manutencao_plano ADD COLUMN IF NOT EXISTS intervalo_dias integer;
ALTER TABLE public.erp_hub_frota_manutencao_plano ADD COLUMN IF NOT EXISTS ultimo_data date;
ALTER TABLE public.erp_hub_frota_manutencao_plano ALTER COLUMN intervalo_km DROP NOT NULL;
ALTER TABLE public.erp_hub_frota_manutencao_plano DROP CONSTRAINT IF EXISTS erp_hub_frota_manutencao_plano_intervalo_km_check;
ALTER TABLE public.erp_hub_frota_manutencao_plano ADD CONSTRAINT erp_hub_frota_manutencao_plano_intervalo_km_check
  CHECK (intervalo_km IS NULL OR intervalo_km > 0);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_hub_frota_manutencao_plano_intervalo_dias_check') THEN
    ALTER TABLE public.erp_hub_frota_manutencao_plano ADD CONSTRAINT erp_hub_frota_manutencao_plano_intervalo_dias_check
      CHECK (intervalo_dias IS NULL OR intervalo_dias > 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_hub_frota_manutencao_plano_km_ou_dias_check') THEN
    ALTER TABLE public.erp_hub_frota_manutencao_plano ADD CONSTRAINT erp_hub_frota_manutencao_plano_km_ou_dias_check
      CHECK (intervalo_km IS NOT NULL OR intervalo_dias IS NOT NULL);
  END IF;
END $$;

ALTER TABLE public.erp_hub_frota_manutencao_registro ADD COLUMN IF NOT EXISTS especificacao text;
ALTER TABLE public.erp_hub_frota_manutencao_registro ADD COLUMN IF NOT EXISTS litros numeric;

-- Custo: litros/hodômetro (combustível), de onde veio, a referência no sistema de origem, a placa como veio no texto e
-- a marca de "placa parecida, aguardando confirmação". Custo da frota sem veículo (título sem placa) = veiculo_id nulo.
ALTER TABLE public.erp_hub_frota_custo ADD COLUMN IF NOT EXISTS litros numeric;
ALTER TABLE public.erp_hub_frota_custo ADD COLUMN IF NOT EXISTS hodometro numeric;
ALTER TABLE public.erp_hub_frota_custo ADD COLUMN IF NOT EXISTS origem text NOT NULL DEFAULT 'manual';
ALTER TABLE public.erp_hub_frota_custo ADD COLUMN IF NOT EXISTS ref_externa text;
ALTER TABLE public.erp_hub_frota_custo ADD COLUMN IF NOT EXISTS placa_texto text;
ALTER TABLE public.erp_hub_frota_custo ADD COLUMN IF NOT EXISTS sugerido boolean NOT NULL DEFAULT false;
ALTER TABLE public.erp_hub_frota_custo ALTER COLUMN veiculo_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_hub_frota_custo_ref_externa
  ON public.erp_hub_frota_custo (company_id, origem, ref_externa) WHERE ref_externa IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_hub_frota_custo_veic_data
  ON public.erp_hub_frota_custo (company_id, veiculo_id, data_custo) WHERE excluido_em IS NULL;

-- Contas a pagar (GE): veículo opcional do lançamento de frota.
ALTER TABLE public.erp_pagar ADD COLUMN IF NOT EXISTS veiculo_id uuid REFERENCES public.erp_hub_frota_veiculo(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_erp_pagar_veiculo ON public.erp_pagar (veiculo_id) WHERE veiculo_id IS NOT NULL;

-- ATAK: índice parcial casado com o filtro EXATO do ramo ATAK (notas de entrada T130/T132 por DATA_MOVTO) — evita o heap
-- scan do domínio compra_gado inteiro (mesma técnica do idx_ind_atak_compra_gado_item, P0 27/11).
CREATE INDEX IF NOT EXISTS idx_ind_atak_compra_t130_t132
  ON public.ind_atak_fato (company_id, (raw->>'DATA_MOVTO'))
  WHERE dominio = 'compra_gado' AND raw->>'COD_TIPO_MV' IN ('T130', 'T132');

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 2. Auxiliares (SECURITY INVOKER: chamadas de dentro das funções guardadas; direto, ficam sob a RLS de quem chama)
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════

-- Placa como está escrita no texto (normalizada, SEM converter antiga ↔ Mercosul): é ela que mostra a diferença
-- "TPP9C33 × TPT9C33" para a pessoa confirmar.
CREATE OR REPLACE FUNCTION public.fn__frota_placa_literal(p text)
 RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'public'
AS $function$
  SELECT upper(regexp_replace((regexp_match(upper(coalesce(p, '')),
           '(?:^|[^A-Z0-9])([A-Z]{3}[ -]?[0-9][A-Z0-9][0-9]{2})(?:[^A-Z0-9]|$)'))[1], '[^A-Z0-9]', '', 'g'));
$function$;
REVOKE ALL ON FUNCTION public.fn__frota_placa_literal(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__frota_placa_literal(text) TO authenticated, service_role;

-- Hodômetros CONFIÁVEIS dos abastecimentos/custos (km digitado no posto erra: 1646779, 41308, 1111…).
-- Uma leitura vale se (a) outra leitura do mesmo veículo a confirma (até 1.500 km + 1.000 km por dia de distância) e
-- (b) nenhuma leitura confirmada POSTERIOR é mais de 1.500 km menor que ela. Janela de 400 dias.
CREATE OR REPLACE FUNCTION public.fn__frota_hodometros_validos(p_company_id uuid)
 RETURNS TABLE(veiculo_id uuid, data date, hodometro numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH ch AS (
    SELECT c.id, c.veiculo_id, c.hodometro AS h, c.data_custo AS d
      FROM public.erp_hub_frota_custo c
     WHERE c.company_id = p_company_id AND c.excluido_em IS NULL AND c.veiculo_id IS NOT NULL AND NOT c.sugerido
       AND c.hodometro >= 100 AND c.data_custo >= current_date - 400
  ), conf AS (
    SELECT a.* FROM ch a
     WHERE EXISTS (SELECT 1 FROM ch b WHERE b.veiculo_id = a.veiculo_id AND b.id <> a.id
                     AND abs(b.h - a.h) <= 1500 + 1000 * abs(b.d - a.d))
  )
  SELECT a.veiculo_id, a.d, a.h FROM conf a
   WHERE NOT EXISTS (SELECT 1 FROM conf b WHERE b.veiculo_id = a.veiculo_id AND b.d > a.d AND b.h < a.h - 1500);
$function$;
REVOKE ALL ON FUNCTION public.fn__frota_hodometros_validos(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__frota_hodometros_validos(uuid) TO authenticated, service_role;

-- Km por dia do RASTREADOR por veículo (via casamento por placa/vínculo manual). Nunca o odômetro do rastreador.
CREATE OR REPLACE FUNCTION public.fn__frota_km_gps(p_company_id uuid)
 RETURNS TABLE(veiculo_id uuid, dia date, km numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  SELECT ca.veiculo_id, k.dia, sum(k.km)
    FROM public.fn_frota_rastreio_casamento(p_company_id) ca
    JOIN public.frota_km_dia k ON k.company_id = p_company_id AND k.imei = ca.imei
   WHERE ca.veiculo_id IS NOT NULL AND k.km > 0
   GROUP BY 1, 2;
$function$;
REVOKE ALL ON FUNCTION public.fn__frota_km_gps(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn__frota_km_gps(uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 3. 1.3 — Fonte do financeiro e tradutor único
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════

-- Cada empresa usa a fonte onde faz o financeiro (decisão do CEO 28/11 12:02): conexão ativa com o ERP de origem
-- (atak_conexao_config) → 'atak'; senão → 'ge' (contas a pagar da Gestão Empresarial). Nunca as duas.
CREATE OR REPLACE FUNCTION public.fn_frota_fonte_financeiro(p_company_id uuid)
 RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN CASE WHEN EXISTS (SELECT 1 FROM public.atak_conexao_config a WHERE a.company_id = p_company_id AND a.ativo)
              THEN 'atak' ELSE 'ge' END;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_fonte_financeiro(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_fonte_financeiro(uuid) TO authenticated, service_role;

-- Tradutor único: mesmas colunas para qualquer fonte, um ramo por fonte (UNION ALL). Fonte nova = ramo novo.
-- O ramo só roda para a fonte da empresa (o WHERE de cada ramo compara com v_fonte).
CREATE OR REPLACE FUNCTION public.fn_frota_despesas_fonte(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(data date, fornecedor text, descricao text, valor numeric, litros numeric, hodometro numeric,
               placa_texto text, categoria text, origem text, ref text, veiculo_id uuid)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_fonte text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fonte := public.fn_frota_fonte_financeiro(p_company_id);
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN RAISE EXCEPTION 'Informe o período (de / até).'; END IF;
  RETURN QUERY
  -- Ramo ATAK: abastecimentos das notas de entrada (T130/T132), produto combustível/ARLA. Placa e KM vêm da observação
  -- que o posto imprime na nota ("PLACA: RXL0D29 KM: 889441 …").
  SELECT left(f.raw->>'DATA_MOVTO', 10)::date,
         nullif(btrim(f.raw->>'NOME_CADASTRO'), ''),
         concat_ws(' · ', nullif(btrim(f.raw->>'DESC_PRODUTO_EST'), ''), 'NF ' || nullif(f.raw->>'NUM_DOCTO', '')),
         nullif(f.raw->>'VALOR_LIQUIDO_ITEM', '')::numeric,
         nullif(f.raw->>'QTDE_PRI', '')::numeric,
         CASE WHEN x.km_txt IS NOT NULL AND length(x.km_txt) BETWEEN 3 AND 8 THEN x.km_txt::numeric END,
         coalesce(public.fn__frota_placa_literal(f.raw->>'PLACA1'), public.fn__frota_placa_literal(f.raw->>'OBSERVACAO')),
         'combustivel'::text, 'atak'::text, f.chave_fato, NULL::uuid
    FROM public.ind_atak_fato f
    CROSS JOIN LATERAL (SELECT replace((regexp_match(upper(coalesce(f.raw->>'OBSERVACAO', '')),
                          '(?:^|[^A-Z])(?:KM|QUILOMETRAGEM)\s*:\s*([0-9][0-9.]*)'))[1], '.', '') AS km_txt) x
   WHERE v_fonte = 'atak'
     AND f.company_id = p_company_id AND f.dominio = 'compra_gado'
     AND f.raw->>'COD_TIPO_MV' IN ('T130', 'T132')
     AND f.raw->>'DATA_MOVTO' >= p_de::text AND f.raw->>'DATA_MOVTO' < (p_ate + 1)::text
     AND upper(coalesce(f.raw->>'DESC_PRODUTO_EST', '')) ~ '^(OLEO )?DIESEL|^GASOLINA|^ARLA|^ETANOL'
     AND coalesce(f.raw->>'STATUS', '') <> 'C'
  UNION ALL
  -- Ramo GE: contas a pagar das categorias de frota (combustível, manutenção de veículos, pneus) ou cujo fornecedor casa
  -- com frota_custo_regra. Lançamento feito pela tela de Frota (erp_hub_frota_custo.pagar_id) não entra de novo.
  SELECT g.dt, g.fornecedor_nome, g.descricao, g.valor, NULL::numeric, NULL::numeric,
         coalesce(public.fn__frota_placa_literal(g.descricao), public.fn__frota_placa_literal(g.observacoes)),
         g.cat, 'ge'::text, g.id::text, g.vid
    FROM (
      SELECT p.id, coalesce(p.data_competencia, p.data_emissao, p.data_vencimento) AS dt, p.fornecedor_nome::text,
             p.descricao::text, p.valor, p.observacoes,
             (SELECT v.id FROM public.erp_hub_frota_veiculo v WHERE v.id = p.veiculo_id AND v.company_id = p_company_id) AS vid,
             CASE
               WHEN coalesce(pc.descricao, p.categoria) ~* 'combust|diesel|gasolin|etanol|arla' THEN 'combustivel'
               WHEN coalesce(pc.descricao, p.categoria) ~* 'pneu' THEN 'pneu'
               WHEN coalesce(pc.descricao, p.categoria) ~* 'manuten[cç][aã]o\s+(de\s+)?(ve[ií]cul|frota|caminh|autom|moto)' THEN 'manutencao'
               ELSE (SELECT r.categoria FROM public.frota_custo_regra r
                      WHERE r.ativo AND (r.company_id IS NULL OR r.company_id = p_company_id)
                        AND (CASE r.campo WHEN 'documento' THEN p.numero_documento ELSE p.fornecedor_nome END) ~* r.padrao
                      ORDER BY (r.company_id IS NULL), r.ordem LIMIT 1)
             END AS cat
        FROM public.erp_pagar p
        LEFT JOIN public.erp_plano_contas pc ON pc.company_id = p.company_id AND pc.codigo = p.categoria
       WHERE v_fonte = 'ge'
         AND p.company_id = p_company_id AND p.deleted_at IS NULL
         AND coalesce(p.status, '') NOT IN ('cancelado', 'cancelada', 'estornado')
         AND coalesce(p.data_competencia, p.data_emissao, p.data_vencimento) BETWEEN p_de AND p_ate
         AND NOT EXISTS (SELECT 1 FROM public.erp_hub_frota_custo c WHERE c.pagar_id = p.id)
    ) g
   WHERE g.cat IS NOT NULL AND g.cat <> 'excluir';
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_despesas_fonte(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_despesas_fonte(uuid, date, date) TO authenticated, service_role;

-- Importador: lê SÓ o tradutor. Upsert por (empresa, origem, ref_externa). Veículo, nesta ordem:
--   1) o do lançamento (erp_pagar.veiculo_id); 2) placa do texto igual à cadastrada; 3) a placa que a pessoa já confirmou
--   antes para esse mesmo texto; 4) placa igual pela conversão antiga ↔ Mercosul (QHW3455 = QHW3E55) de EXATAMENTE 1
--   veículo: liga SOZINHO (decisão do CEO 28/11); 5) "sugerido" (a pessoa confirma): diferente em 1 caractere de
--   EXATAMENTE 1 veículo; 6) sem veículo = custo da frota no mês.
-- Sem período: carga inicial desde 01/01/2026 na 1ª vez da empresa; depois D-7..hoje. Nada apagado; decisões da pessoa
-- (veículo confirmado/recusado, custo excluído) nunca são desfeitas por uma nova importação.
CREATE OR REPLACE FUNCTION public.fn_frota_importar_despesas(p_company_id uuid, p_de date DEFAULT NULL, p_ate date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v_de date; v_ate date; v_ins int := 0; v_upd int := 0; v_fonte text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fonte := public.fn_frota_fonte_financeiro(p_company_id);
  v_ate := coalesce(p_ate, current_date);
  v_de := coalesce(p_de, CASE WHEN EXISTS (SELECT 1 FROM public.erp_hub_frota_custo c
                                            WHERE c.company_id = p_company_id AND c.origem = v_fonte)
                              THEN current_date - 7 ELSE date '2026-01-01' END);
  WITH src AS (
    SELECT * FROM public.fn_frota_despesas_fonte(p_company_id, v_de, v_ate) s WHERE s.valor IS NOT NULL AND s.valor >= 0
  ), cad AS (
    SELECT v.id, upper(regexp_replace(v.placa, '[^A-Za-z0-9]', '', 'g')) AS pn, public.fn_frota_placa_canonica(v.placa) AS canon
      FROM public.erp_hub_frota_veiculo v WHERE v.company_id = p_company_id AND v.excluido_em IS NULL
  ), alias AS (
    SELECT DISTINCT ON (c.placa_texto) c.placa_texto, c.veiculo_id
      FROM public.erp_hub_frota_custo c
     WHERE c.company_id = p_company_id AND c.origem <> 'manual' AND NOT c.sugerido AND c.veiculo_id IS NOT NULL
       AND c.placa_texto IS NOT NULL AND c.excluido_em IS NULL
     ORDER BY c.placa_texto, c.criado_em DESC
  ), pl AS (  -- casamento por placa DISTINTA (poucas dezenas), nunca por linha
    SELECT t.placa_texto,
           (SELECT CASE WHEN count(*) = 1 THEN (array_agg(cad.id))[1] END FROM cad WHERE cad.pn = t.placa_texto) AS exata,
           (SELECT a.veiculo_id FROM alias a WHERE a.placa_texto = t.placa_texto) AS aprendida,
           (SELECT CASE WHEN count(*) = 1 THEN (array_agg(cad.id))[1] END FROM cad
             WHERE cad.canon = public.fn_frota_placa_canonica(t.placa_texto)) AS conversao,
           (SELECT CASE WHEN count(*) = 1 THEN (array_agg(cad.id))[1] END FROM cad
             WHERE public.fn_frota_placa_dif(cad.canon, public.fn_frota_placa_canonica(t.placa_texto)) = 1) AS um_caractere
      FROM (SELECT DISTINCT s.placa_texto FROM src s WHERE s.placa_texto IS NOT NULL) t
  ), m AS (
    SELECT s.*,
           coalesce(s.veiculo_id, pl.exata, pl.aprendida, pl.conversao, pl.um_caractere) AS vid,
           (s.veiculo_id IS NULL AND pl.exata IS NULL AND pl.aprendida IS NULL AND pl.conversao IS NULL
              AND pl.um_caractere IS NOT NULL) AS sug
      FROM src s LEFT JOIN pl ON pl.placa_texto = s.placa_texto
  ), up AS (
    INSERT INTO public.erp_hub_frota_custo AS c
      (company_id, veiculo_id, categoria, descricao, valor, fornecedor_nome, data_custo, litros, hodometro,
       origem, ref_externa, placa_texto, sugerido, documento)
    SELECT p_company_id, m.vid, m.categoria, m.descricao, m.valor, m.fornecedor, m.data, m.litros, m.hodometro,
           m.origem, m.ref, m.placa_texto, coalesce(m.sug, false), NULL
      FROM m
    ON CONFLICT (company_id, origem, ref_externa) WHERE ref_externa IS NOT NULL DO UPDATE SET
      valor = EXCLUDED.valor, litros = EXCLUDED.litros, hodometro = EXCLUDED.hodometro, data_custo = EXCLUDED.data_custo,
      descricao = EXCLUDED.descricao, fornecedor_nome = EXCLUDED.fornecedor_nome, categoria = EXCLUDED.categoria,
      placa_texto = EXCLUDED.placa_texto,
      -- só preenche veículo quando ainda não havia e o casamento novo é CERTO (lançamento, placa exata ou já confirmada)
      veiculo_id = CASE WHEN c.veiculo_id IS NULL AND NOT c.sugerido AND EXCLUDED.veiculo_id IS NOT NULL AND NOT EXCLUDED.sugerido
                        THEN EXCLUDED.veiculo_id ELSE c.veiculo_id END
    RETURNING (xmax = 0) AS inserido
  )
  SELECT count(*) FILTER (WHERE inserido), count(*) FILTER (WHERE NOT inserido) INTO v_ins, v_upd FROM up;
  IF v_ins + v_upd > 0 THEN
    INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
      VALUES (p_company_id, auth.uid(), 'erp_hub_frota_custo', NULL, 'importar_despesas',
              jsonb_build_object('fonte', v_fonte, 'de', v_de, 'ate', v_ate, 'novos', v_ins, 'atualizados', v_upd));
  END IF;
  RETURN jsonb_build_object('fonte', v_fonte, 'de', v_de, 'ate', v_ate, 'novos', v_ins, 'atualizados', v_upd);
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_importar_despesas(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_importar_despesas(uuid, date, date) TO authenticated, service_role;

-- Rotina diária (cron): todas as empresas com veículo na frota. Só service_role.
CREATE OR REPLACE FUNCTION public.fn_frota_importar_despesas_diario()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c record; n int := 0;
BEGIN
  FOR c IN SELECT DISTINCT v.company_id FROM public.erp_hub_frota_veiculo v WHERE v.excluido_em IS NULL LOOP
    BEGIN
      PERFORM public.fn_frota_importar_despesas(c.company_id, NULL, NULL);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'frota importar despesas % falhou: %', c.company_id, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_importar_despesas_diario() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_frota_importar_despesas_diario() TO service_role;

-- Confirmar / recusar a placa sugerida. Vale para todos os custos pendentes com o MESMO texto de placa (a pessoa decide
-- uma vez por placa), e a confirmação ensina o importador (próximos abastecimentos com esse texto já entram certos).
CREATE OR REPLACE FUNCTION public.fn_frota_custo_sugestao_decidir(p_custo_id uuid, p_aceitar boolean, p_veiculo_id uuid DEFAULT NULL)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c record; v_veic uuid; n int;
BEGIN
  SELECT * INTO c FROM public.erp_hub_frota_custo WHERE id = p_custo_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Custo não encontrado (ou excluído).'; END IF;
  PERFORM public.fn__guarda_empresa(c.company_id);
  IF p_aceitar THEN
    v_veic := coalesce(p_veiculo_id, c.veiculo_id);
    IF NOT EXISTS (SELECT 1 FROM public.erp_hub_frota_veiculo v WHERE v.id = v_veic AND v.company_id = c.company_id AND v.excluido_em IS NULL) THEN
      RAISE EXCEPTION 'Escolha o veículo desta empresa para este custo.';
    END IF;
  END IF;
  UPDATE public.erp_hub_frota_custo x
     SET veiculo_id = CASE WHEN p_aceitar THEN v_veic ELSE NULL END, sugerido = false
   WHERE x.company_id = c.company_id AND x.excluido_em IS NULL AND x.sugerido
     AND (x.id = c.id OR (c.placa_texto IS NOT NULL AND x.placa_texto = c.placa_texto));
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (c.company_id, auth.uid(), 'erp_hub_frota_custo', c.id::text, CASE WHEN p_aceitar THEN 'placa_confirmada' ELSE 'placa_recusada' END,
            jsonb_build_object('placa_texto', c.placa_texto, 'veiculo_id', v_veic, 'custos', n));
  RETURN n;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_custo_sugestao_decidir(uuid, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_frota_custo_sugestao_decidir(uuid, boolean, uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 4. 1.1 + 1.2 + 1.4 — Indicadores (superset: todas as chaves de antes continuam, com o mesmo significado)
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fn_hub_frota_indicadores(p_company_id uuid, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_fonte text;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_fonte := public.fn_frota_fonte_financeiro(p_company_id);
  RETURN (
    WITH v AS (
      SELECT x.*, upper(regexp_replace(x.placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n
        FROM public.erp_hub_frota_veiculo x
       WHERE x.company_id = p_company_id AND x.excluido_em IS NULL AND (p_veiculo_id IS NULL OR x.id = p_veiculo_id)
    ),
    viag AS (
      SELECT upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n, km_inicial, km_final,
             coalesce(periodo_fim, periodo_inicio)::date AS dia
        FROM public.erp_viagem
       WHERE company_id = p_company_id AND excluido_em IS NULL AND placa IS NOT NULL
    ),
    km_viag AS (
      SELECT placa_n,
             max(GREATEST(km_inicial, km_final)) AS km_max, max(dia) AS dia,
             sum(CASE WHEN km_inicial IS NOT NULL AND km_final IS NOT NULL AND km_final >= km_inicial
                      THEN km_final - km_inicial END) AS km_perc
        FROM viag GROUP BY placa_n
    ),
    abast AS (
      SELECT upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS placa_n, hodometro, litros, valor, data
        FROM public.erp_viagem_lancamento
       WHERE company_id = p_company_id AND excluido_em IS NULL AND placa IS NOT NULL
         AND (tipo = 'abastecimento' OR tipo_despesa = 'combustivel')
    ),
    km_abast AS (
      SELECT placa_n, max(hodometro) AS km_max, max(data) FILTER (WHERE hodometro IS NOT NULL) AS dia,
             sum(litros) AS litros, sum(valor) AS custo_comb FROM abast GROUP BY placa_n
    ),
    km_reg AS (
      SELECT veiculo_id, max(km_na_manutencao) AS km_max, max(data) AS dia
        FROM public.erp_hub_frota_manutencao_registro
       WHERE company_id = p_company_id AND excluido_em IS NULL GROUP BY veiculo_id
    ),
    -- custos por veículo: sugeridos (placa parecida, aguardando confirmação) ainda NÃO são do veículo
    custos AS (
      SELECT veiculo_id,
             sum(valor) FILTER (WHERE categoria <> 'combustivel') AS custo_manut,
             sum(valor) FILTER (WHERE categoria = 'combustivel') AS custo_comb,
             sum(litros) FILTER (WHERE categoria = 'combustivel') AS litros
        FROM public.erp_hub_frota_custo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND veiculo_id IS NOT NULL AND NOT sugerido
       GROUP BY veiculo_id
    ),
    hod AS (SELECT * FROM public.fn__frota_hodometros_validos(p_company_id)),
    hod_tot AS (
      SELECT h.veiculo_id, max(h.hodometro) - min(h.hodometro) AS km_span_total FROM hod h GROUP BY h.veiculo_id
    ),
    hod_ult AS (
      SELECT DISTINCT ON (veiculo_id) veiculo_id, hodometro AS km, data AS dia FROM hod ORDER BY veiculo_id, data DESC, hodometro DESC
    ),
    -- consumo pelos hodômetros: (último − primeiro) ÷ litros abastecidos depois do primeiro, nos últimos 120 dias
    hod_cons AS (
      SELECT h.veiculo_id, max(h.hodometro) - min(h.hodometro) AS km_span, min(h.data) AS d0, max(h.data) AS d1
        FROM hod h WHERE h.data >= current_date - 120 GROUP BY h.veiculo_id HAVING count(*) >= 2
    ),
    lit_cons AS (
      SELECT hc.veiculo_id, hc.km_span, sum(c.litros) AS litros
        FROM hod_cons hc
        JOIN public.erp_hub_frota_custo c ON c.company_id = p_company_id AND c.veiculo_id = hc.veiculo_id AND NOT c.sugerido
         AND c.excluido_em IS NULL AND c.categoria = 'combustivel' AND c.litros > 0 AND c.data_custo > hc.d0 AND c.data_custo <= hc.d1
       GROUP BY hc.veiculo_id, hc.km_span
    ),
    gps AS (SELECT * FROM public.fn__frota_km_gps(p_company_id)),
    -- todas as leituras de km com data; a BASE é a mais recente (empate: km informado, depois o maior km)
    leituras AS (
      SELECT v.id AS veiculo_id, v.km_inicial AS km, v.criado_em::date AS dia, 'inicial'::text AS fonte FROM v
      UNION ALL SELECT v.id, v.km_informado, coalesce(v.km_informado_em, v.atualizado_em::date), 'informado' FROM v WHERE v.km_informado IS NOT NULL
      UNION ALL SELECT v.id, kv.km_max, kv.dia, 'viagem' FROM v JOIN km_viag kv ON kv.placa_n = v.placa_n WHERE kv.km_max IS NOT NULL AND kv.dia IS NOT NULL
      UNION ALL SELECT v.id, ka.km_max, ka.dia, 'abastecimento' FROM v JOIN km_abast ka ON ka.placa_n = v.placa_n WHERE ka.km_max IS NOT NULL AND ka.dia IS NOT NULL
      UNION ALL SELECT hu.veiculo_id, hu.km, hu.dia, 'abastecimento' FROM hod_ult hu
      UNION ALL SELECT kr.veiculo_id, kr.km_max, kr.dia, 'manutencao' FROM km_reg kr WHERE kr.km_max IS NOT NULL
    ),
    -- km atual = a maior entre (leitura + km do rastreador depois da data da leitura). Sem rastreador = a maior leitura
    -- (igual a antes). O km informado é correção explícita: leituras ANTERIORES a ele deixam de valer.
    cand AS (
      SELECT l.veiculo_id, l.km, l.dia, l.fonte,
             coalesce((SELECT sum(g.km) FROM gps g WHERE g.veiculo_id = l.veiculo_id AND g.dia > l.dia), 0) AS gps_depois
        FROM leituras l
        JOIN v ON v.id = l.veiculo_id
       WHERE l.km IS NOT NULL
         AND (v.km_informado IS NULL OR l.dia >= coalesce(v.km_informado_em, v.atualizado_em::date))
    ),
    melhor AS (
      SELECT DISTINCT ON (veiculo_id) veiculo_id, km + gps_depois AS km_atual, dia, fonte, gps_depois
        FROM cand
       ORDER BY veiculo_id, km + gps_depois DESC, dia DESC, (fonte = 'informado') DESC
    ),
    km_calc AS (
      SELECT v.id,
             mk.km_atual, mk.dia AS base_dia, mk.fonte AS base_fonte, coalesce(mk.gps_depois, 0) AS km_gps,
             (SELECT max(g.dia) FROM gps g WHERE g.veiculo_id = v.id) AS gps_dia,
             (SELECT sum(g.km) FROM gps g WHERE g.veiculo_id = v.id) AS gps_total,
             kv.km_perc, ka.litros AS litros_viag, ka.custo_comb AS comb_viag,
             cu.custo_manut, cu.custo_comb AS comb_custo, cu.litros AS litros_custo,
             lc.km_span, lc.litros AS litros_span, ht.km_span_total
        FROM v
        LEFT JOIN melhor mk ON mk.veiculo_id = v.id
        LEFT JOIN km_viag kv ON kv.placa_n = v.placa_n
        LEFT JOIN km_abast ka ON ka.placa_n = v.placa_n
        LEFT JOIN km_reg kr ON kr.veiculo_id = v.id
        LEFT JOIN custos cu ON cu.veiculo_id = v.id
        LEFT JOIN lit_cons lc ON lc.veiculo_id = v.id
        LEFT JOIN hod_tot ht ON ht.veiculo_id = v.id
    ),
    base AS (
      SELECT v.id, v.placa, v.modelo, v.marca, v.ano, v.tipo, v.combustivel, v.km_inicial, v.km_informado, v.km_informado_em,
             v.capacidade_kg, v.valor_aquisicao, v.data_entrada, v.vida_util_anos, v.valor_residual, v.uso,
             v.financiamento_parcela, v.financiamento_fim,
             coalesce(k.km_atual, v.km_inicial) AS km_atual,
             CASE WHEN k.km_gps > 0 THEN 'rastreador' ELSE coalesce(k.base_fonte, 'inicial') END AS km_fonte,
             CASE WHEN k.km_gps > 0 THEN GREATEST(k.base_dia, k.gps_dia) ELSE k.base_dia END AS km_atualizado_em,
             coalesce(k.km_perc, 0) + CASE WHEN coalesce(k.km_span_total, 0) > 0 THEN k.km_span_total ELSE coalesce(k.gps_total, 0) END AS km_percorrido,
             coalesce(k.litros_viag, 0) + coalesce(k.litros_custo, 0) AS litros,
             coalesce(k.comb_viag, 0) + coalesce(k.comb_custo, 0) AS custo_combustivel,
             coalesce(k.custo_manut, 0) AS custo_manutencao,
             CASE WHEN coalesce(k.litros_viag, 0) > 0 THEN round(coalesce(k.km_perc, 0) / k.litros_viag, 2)
                  WHEN coalesce(k.litros_span, 0) > 0 AND k.km_span > 0 THEN round(k.km_span / k.litros_span, 2) END AS consumo_km_l
        FROM v
        JOIN km_calc k ON k.id = v.id
    ),
    pl0 AS (
      SELECT p.*, b.km_atual,
             CASE WHEN p.intervalo_km IS NOT NULL THEN p.ultimo_km + p.intervalo_km END AS proxima_km,
             CASE WHEN p.intervalo_km IS NOT NULL THEN (p.ultimo_km + p.intervalo_km) - b.km_atual END AS km_para,
             CASE WHEN p.intervalo_dias IS NOT NULL THEN coalesce(p.ultimo_data, p.criado_em::date) + p.intervalo_dias END AS proxima_data
        FROM public.erp_hub_frota_manutencao_plano p
        JOIN base b ON b.id = p.veiculo_id
       WHERE p.company_id = p_company_id AND p.excluido_em IS NULL
    ),
    pl1 AS (
      SELECT pl0.*, (pl0.proxima_data - current_date) AS dias_para,
             CASE WHEN pl0.km_para <= 0 OR (pl0.proxima_data - current_date) <= 0 THEN 'vermelho'
                  WHEN pl0.km_para <= 0.2 * pl0.intervalo_km OR (pl0.proxima_data - current_date) <= 0.2 * pl0.intervalo_dias THEN 'amarelo'
                  ELSE 'verde' END AS status,
             -- ordem: o que vence antes (km e dias na mesma régua: fração do intervalo que falta)
             LEAST(coalesce(pl0.km_para / nullif(pl0.intervalo_km, 0), 99),
                   coalesce((pl0.proxima_data - current_date)::numeric / nullif(pl0.intervalo_dias, 0), 99)) AS urgencia
        FROM pl0
    ),
    pl AS (
      SELECT veiculo_id,
             jsonb_agg(jsonb_build_object(
               'id', id, 'tipo', tipo, 'intervalo_km', intervalo_km, 'ultimo_km', ultimo_km,
               'proxima_km', proxima_km, 'km_para_proxima', km_para, 'status', status,
               'especificacao', especificacao, 'intervalo_dias', intervalo_dias,
               'ultimo_data', ultimo_data, 'proxima_data', proxima_data, 'dias_para_proxima', dias_para
             ) ORDER BY urgencia, tipo) AS planos,
             count(*) FILTER (WHERE status = 'vermelho') AS vencidos,
             count(*) FILTER (WHERE status = 'amarelo') AS amarelos
        FROM pl1 GROUP BY veiculo_id
    ),
    docs AS (
      SELECT d.veiculo_id,
             jsonb_agg(jsonb_build_object(
               'id', d.id, 'tipo', d.tipo, 'vencimento', d.vencimento, 'valor', d.valor, 'anexo_path', d.anexo_path,
               'dias', d.vencimento - current_date,
               'status', CASE WHEN d.vencimento < current_date THEN 'vermelho'
                              WHEN d.vencimento <= current_date + 30 THEN 'amarelo'
                              ELSE 'verde' END
             ) ORDER BY d.vencimento) AS documentos,
             count(*) FILTER (WHERE d.vencimento < current_date) AS docs_vencidos,
             count(*) FILTER (WHERE d.vencimento >= current_date AND d.vencimento <= current_date + 30) AS docs_amarelos,
             array_agg(DISTINCT d.tipo) AS tipos
        FROM public.erp_hub_frota_documento d
       WHERE d.company_id = p_company_id AND d.excluido_em IS NULL
       GROUP BY d.veiculo_id
    ),
    veic AS (
      SELECT b.*, pl.planos, coalesce(pl.vencidos, 0) AS vencidos, coalesce(pl.amarelos, 0) AS amarelos,
             CASE WHEN coalesce(pl.vencidos, 0) > 0 THEN 'vermelho'
                  WHEN coalesce(pl.amarelos, 0) > 0 THEN 'amarelo'
                  WHEN pl.planos IS NOT NULL THEN 'verde'
                  ELSE 'sem_plano' END AS status_geral,
             dc.documentos, coalesce(dc.docs_vencidos, 0) AS docs_vencidos, coalesce(dc.docs_amarelos, 0) AS docs_amarelos,
             CASE WHEN coalesce(dc.docs_vencidos, 0) > 0 THEN 'vermelho'
                  WHEN coalesce(dc.docs_amarelos, 0) > 0 THEN 'amarelo'
                  WHEN dc.documentos IS NOT NULL THEN 'verde'
                  ELSE 'sem_doc' END AS status_docs,
             (b.custo_manutencao + b.custo_combustivel) AS custo_total,
             CASE WHEN b.km_percorrido > 0 THEN round((b.custo_manutencao + b.custo_combustivel) / b.km_percorrido, 2) END AS custo_por_km,
             -- ficha (1.4): o que falta para os alertas e o custo funcionarem
             (SELECT jsonb_agg(jsonb_build_object('chave', f.chave, 'rotulo', f.rotulo, 'ok', f.ok) ORDER BY f.ordem)
                FROM (VALUES
                  (1, 'km', 'Km atualizado nos últimos 60 dias', b.km_atualizado_em IS NOT NULL AND b.km_atualizado_em >= current_date - 60),
                  (2, 'plano', 'Plano de manutenção', pl.planos IS NOT NULL),
                  (3, 'ipva', 'IPVA', coalesce('ipva' = ANY (dc.tipos), false)),
                  (4, 'licenciamento', 'Licenciamento', coalesce('licenciamento' = ANY (dc.tipos), false)),
                  (5, 'seguro', 'Seguro', coalesce('seguro' = ANY (dc.tipos), false)),
                  (6, 'valor_vida', 'Valor de aquisição e vida útil', b.valor_aquisicao IS NOT NULL AND b.vida_util_anos IS NOT NULL),
                  (7, 'capacidade', 'Capacidade de carga', CASE WHEN b.uso = 'entrega' THEN b.capacidade_kg IS NOT NULL END)
                ) AS f(ordem, chave, rotulo, ok)
               WHERE f.ok IS NOT NULL) AS ficha_itens
        FROM base b
        LEFT JOIN pl ON pl.veiculo_id = b.id
        LEFT JOIN docs dc ON dc.veiculo_id = b.id
    ),
    soltos AS (
      SELECT coalesce(sum(valor) FILTER (WHERE veiculo_id IS NULL), 0) AS sem_veiculo,
             coalesce(sum(valor) FILTER (WHERE sugerido), 0) AS valor_sugerido,
             count(*) FILTER (WHERE sugerido) AS sugeridos,
             count(DISTINCT placa_texto) FILTER (WHERE sugerido) AS placas_sugeridas
        FROM public.erp_hub_frota_custo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND p_veiculo_id IS NULL
    )
    SELECT jsonb_build_object(
      'resumo', jsonb_build_object(
        'total_veiculos', (SELECT count(*) FROM veic),
        'veiculos_vencidos', (SELECT count(*) FROM veic WHERE vencidos > 0),
        'documentos_vencidos', (SELECT count(*) FROM veic WHERE docs_vencidos > 0),
        'consumo_medio_frota', (SELECT round(sum(km_percorrido) / nullif(sum(litros), 0), 2) FROM veic WHERE litros > 0 AND km_percorrido > 0),
        'custo_total_frota', (SELECT coalesce(sum(custo_total), 0) FROM veic) + (SELECT sem_veiculo + valor_sugerido FROM soltos),
        'custo_por_km_frota', (SELECT round(sum(custo_total) / nullif(sum(km_percorrido), 0), 2) FROM veic WHERE km_percorrido > 0),
        'custo_sem_veiculo', (SELECT sem_veiculo FROM soltos),
        'custos_sugeridos', (SELECT sugeridos FROM soltos),
        'placas_sugeridas', (SELECT placas_sugeridas FROM soltos),
        'fonte_custos', v_fonte
      ),
      'veiculos', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'id', x.id, 'placa', x.placa, 'modelo', x.modelo, 'marca', x.marca, 'ano', x.ano, 'tipo', x.tipo,
          'km_atual', x.km_atual, 'km_percorrido', x.km_percorrido, 'litros', x.litros, 'consumo_km_l', x.consumo_km_l,
          'custo_manutencao', x.custo_manutencao, 'custo_combustivel', x.custo_combustivel,
          'custo_total', x.custo_total, 'custo_por_km', x.custo_por_km,
          'status_geral', x.status_geral, 'vencidos', x.vencidos, 'amarelos', x.amarelos,
          'planos', coalesce(x.planos, '[]'::jsonb),
          'status_docs', x.status_docs, 'docs_vencidos', x.docs_vencidos, 'docs_amarelos', x.docs_amarelos,
          'documentos', coalesce(x.documentos, '[]'::jsonb),
          'km_fonte', x.km_fonte, 'km_atualizado_em', x.km_atualizado_em,
          'km_inicial', x.km_inicial, 'km_informado', x.km_informado, 'km_informado_em', x.km_informado_em,
          'combustivel', x.combustivel, 'capacidade_kg', x.capacidade_kg, 'valor_aquisicao', x.valor_aquisicao,
          'data_entrada', x.data_entrada, 'vida_util_anos', x.vida_util_anos, 'valor_residual', x.valor_residual,
          'uso', x.uso, 'financiamento_parcela', x.financiamento_parcela, 'financiamento_fim', x.financiamento_fim,
          'ficha_pct', CASE WHEN jsonb_array_length(coalesce(x.ficha_itens, '[]'::jsonb)) > 0 THEN
                         round(100.0 * (SELECT count(*) FROM jsonb_array_elements(x.ficha_itens) e WHERE (e->>'ok')::boolean)
                               / jsonb_array_length(x.ficha_itens)) END,
          'ficha', coalesce(x.ficha_itens, '[]'::jsonb)
        ) ORDER BY x.vencidos DESC, x.amarelos DESC, x.docs_vencidos DESC, x.placa)
        FROM veic x
      ), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_indicadores(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_indicadores(uuid, uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 5. 1.2 — Registrar manutenção (superset): itens[] numa transação, "km" da tela aceito, especificação e litros
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fn_hub_frota_manutencao_registrar(p_veiculo_id uuid, p_dados jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v record; v_id uuid; v_primeiro uuid; v_tipo text; v_km numeric; v_data date; v_itens jsonb; it jsonb;
        v_total numeric; v_valor numeric; v_esp text; v_n int := 0; v_tem_valor_item boolean;
BEGIN
  SELECT * INTO v FROM public.erp_hub_frota_veiculo WHERE id = p_veiculo_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Veículo não encontrado (ou excluído).'; END IF;
  PERFORM public.fn__guarda_empresa(v.company_id);
  -- a tela manda "km"; integrações antigas mandam "km_na_manutencao" — os dois valem
  v_km := coalesce(nullif(p_dados->>'km_na_manutencao', ''), nullif(p_dados->>'km', ''))::numeric;
  IF v_km IS NULL OR v_km < 0 THEN RAISE EXCEPTION 'Informe o km do veículo na hora da manutenção.'; END IF;
  v_data := coalesce(nullif(p_dados->>'data', '')::date, current_date);
  IF jsonb_typeof(p_dados->'itens') = 'array' AND jsonb_array_length(p_dados->'itens') > 0 THEN
    v_itens := p_dados->'itens';
  ELSE
    v_itens := jsonb_build_array(jsonb_build_object('tipo', p_dados->>'tipo', 'especificacao', p_dados->>'especificacao',
                                                    'litros', p_dados->>'litros', 'valor', p_dados->>'valor'));
  END IF;
  v_total := nullif(p_dados->>'valor', '')::numeric;
  v_tem_valor_item := EXISTS (SELECT 1 FROM jsonb_array_elements(v_itens) e WHERE nullif(e->>'valor', '') IS NOT NULL);
  FOR it IN SELECT * FROM jsonb_array_elements(v_itens) LOOP
    v_tipo := btrim(coalesce(it->>'tipo', ''));
    IF v_tipo = '' THEN RAISE EXCEPTION 'Informe o tipo da manutenção feita.'; END IF;
    v_esp := nullif(btrim(it->>'especificacao'), '');
    -- valor por item quando informado; senão o total vai no 1º item (os demais ficam sem valor, sem contar 2×)
    v_valor := CASE WHEN v_tem_valor_item THEN nullif(it->>'valor', '')::numeric
                    WHEN v_n = 0 THEN v_total END;
    INSERT INTO public.erp_hub_frota_manutencao_registro (company_id, veiculo_id, tipo, data, km_na_manutencao, valor, fornecedor,
                                                         descricao, anexo_path, especificacao, litros)
    VALUES (v.company_id, v.id, v_tipo, v_data, v_km, v_valor, nullif(btrim(p_dados->>'fornecedor'), ''),
            nullif(btrim(p_dados->>'descricao'), ''), nullif(btrim(p_dados->>'anexo_path'), ''), v_esp,
            nullif(it->>'litros', '')::numeric)
    RETURNING id INTO v_id;
    IF v_primeiro IS NULL THEN v_primeiro := v_id; END IF;
    -- o alerta daquele tipo zera e recomeça a contar a partir deste km e desta data; a especificação do plano é atualizada
    UPDATE public.erp_hub_frota_manutencao_plano
       SET ultimo_km = v_km, ultimo_data = v_data, especificacao = coalesce(v_esp, especificacao), atualizado_em = now()
     WHERE veiculo_id = v.id AND lower(tipo) = lower(v_tipo) AND excluido_em IS NULL;
    INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
      VALUES (v.company_id, auth.uid(), 'erp_hub_frota_manutencao_registro', v_id::text, 'registrar',
              jsonb_build_object('tipo', v_tipo, 'km', v_km, 'especificacao', v_esp));
    v_n := v_n + 1;
  END LOOP;
  RETURN v_primeiro;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_manutencao_registrar(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_manutencao_registrar(uuid, jsonb) TO authenticated, service_role;

-- Plano v2 (jsonb): especificação, prazo em dias e data da última vez. A antiga (posicional) continua para compatibilidade.
CREATE OR REPLACE FUNCTION public.fn_hub_frota_manutencao_plano_salvar_v2(p_veiculo_id uuid, p_dados jsonb)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE v record; v_id uuid; v_tipo text; v_ikm numeric; v_idias int; v_ukm numeric; v_udata date; v_km_atual numeric; v_pid uuid;
BEGIN
  SELECT * INTO v FROM public.erp_hub_frota_veiculo WHERE id = p_veiculo_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Veículo não encontrado (ou excluído).'; END IF;
  PERFORM public.fn__guarda_empresa(v.company_id);
  v_pid := nullif(p_dados->>'id', '')::uuid;
  v_tipo := btrim(coalesce(p_dados->>'tipo', ''));
  v_ikm := nullif(p_dados->>'intervalo_km', '')::numeric;
  v_idias := nullif(p_dados->>'intervalo_dias', '')::integer;
  v_ukm := nullif(p_dados->>'ultimo_km', '')::numeric;
  v_udata := nullif(p_dados->>'ultimo_data', '')::date;
  IF v_tipo = '' THEN RAISE EXCEPTION 'Informe o item da manutenção (ex.: Óleo do motor, Pneus).'; END IF;
  IF coalesce(v_ikm, 0) <= 0 AND coalesce(v_idias, 0) <= 0 THEN
    RAISE EXCEPTION 'Informe a cada quantos km ou a cada quantos dias a manutenção deve ser feita.';
  END IF;
  IF v_ikm IS NOT NULL AND v_ikm <= 0 THEN v_ikm := NULL; END IF;
  IF v_idias IS NOT NULL AND v_idias <= 0 THEN v_idias := NULL; END IF;
  IF v_pid IS NULL THEN
    IF v_ukm IS NULL THEN
      SELECT (public.fn_hub_frota_indicadores(v.company_id, v.id)->'veiculos'->0->>'km_atual')::numeric INTO v_km_atual;
    END IF;
    INSERT INTO public.erp_hub_frota_manutencao_plano (company_id, veiculo_id, tipo, intervalo_km, intervalo_dias, ultimo_km, ultimo_data,
                                                      especificacao, observacao)
    VALUES (v.company_id, v.id, v_tipo, v_ikm, v_idias, coalesce(v_ukm, v_km_atual, v.km_inicial), coalesce(v_udata, current_date),
            nullif(btrim(p_dados->>'especificacao'), ''), nullif(btrim(p_dados->>'observacao'), ''))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.erp_hub_frota_manutencao_plano SET
      tipo = v_tipo, intervalo_km = v_ikm, intervalo_dias = v_idias,
      ultimo_km = coalesce(v_ukm, ultimo_km), ultimo_data = coalesce(v_udata, ultimo_data),
      especificacao = CASE WHEN p_dados ? 'especificacao' THEN nullif(btrim(p_dados->>'especificacao'), '') ELSE especificacao END,
      observacao = CASE WHEN p_dados ? 'observacao' THEN nullif(btrim(p_dados->>'observacao'), '') ELSE observacao END,
      atualizado_em = now()
     WHERE id = v_pid AND veiculo_id = v.id AND excluido_em IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Plano não encontrado (ou excluído).'; END IF;
  END IF;
  RETURN v_id;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_manutencao_plano_salvar_v2(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_manutencao_plano_salvar_v2(uuid, jsonb) TO authenticated, service_role;

-- Tirar um item do plano (RD-98: incluir/editar/excluir visíveis). Exclusão lógica com motivo.
CREATE OR REPLACE FUNCTION public.fn_hub_frota_manutencao_plano_excluir(p_id uuid, p_motivo text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE p record;
BEGIN
  SELECT * INTO p FROM public.erp_hub_frota_manutencao_plano WHERE id = p_id AND excluido_em IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item do plano não encontrado (ou já excluído).'; END IF;
  PERFORM public.fn__guarda_empresa(p.company_id);
  UPDATE public.erp_hub_frota_manutencao_plano SET excluido_em = now(), excluido_por = auth.uid() WHERE id = p_id;
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (p.company_id, auth.uid(), 'erp_hub_frota_manutencao_plano', p_id::text, 'excluir',
            jsonb_build_object('tipo', p.tipo, 'motivo', nullif(btrim(p_motivo), '')));
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_manutencao_plano_excluir(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_manutencao_plano_excluir(uuid, text) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 6. 1.4 / 1.5 — Salvar veículo (superset): só altera as chaves que recebe (a Tabela salva uma linha/coluna sem apagar o
--    resto) + campos novos. A tela de cadastro manda todas as chaves, então para ela nada muda.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fn_hub_frota_veiculo_salvar(p_company_id uuid, p_id uuid, p_dados jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_placa text; v_crlv text; v_ant record; v_kmi numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_crlv := nullif(btrim(p_dados->>'crlv_path'), '');
  IF NOT public.fn__frota_anexo_ok(p_company_id, v_crlv) THEN RAISE EXCEPTION 'Anexo fora da pasta desta empresa.'; END IF;
  IF p_dados ? 'uso' AND nullif(p_dados->>'uso', '') IS NOT NULL
     AND p_dados->>'uso' NOT IN ('entrega', 'boiadeiro', 'obra', 'transferencia', 'apoio', 'outro') THEN
    RAISE EXCEPTION 'Uso do veículo inválido: escolha entrega, boiadeiro, obra, transferência, apoio ou outro.';
  END IF;
  v_kmi := nullif(p_dados->>'km_informado', '')::numeric;
  IF v_kmi IS NOT NULL AND v_kmi < 0 THEN RAISE EXCEPTION 'O km informado não pode ser negativo.'; END IF;
  IF p_id IS NULL THEN
    v_placa := upper(regexp_replace(coalesce(p_dados->>'placa', ''), '[^A-Za-z0-9]', '', 'g'));
    IF length(v_placa) < 6 THEN RAISE EXCEPTION 'Informe a placa do veículo (ex.: ABC1D23 ou ABC1234).'; END IF;
    INSERT INTO public.erp_hub_frota_veiculo (company_id, placa, modelo, marca, ano, tipo, chassi, renavam, km_inicial, observacao,
                                              versao, cor, combustivel, cambio, potencia_cv, lugares, ncm, valor_aquisicao,
                                              data_entrada, fornecedor_nome, crlv_path, tem_manual, tem_chave_reserva,
                                              capacidade_kg, vida_util_anos, valor_residual,
                                              km_informado, km_informado_em, uso, financiamento_parcela, financiamento_fim)
    VALUES (p_company_id, v_placa,
            nullif(btrim(p_dados->>'modelo'), ''), nullif(btrim(p_dados->>'marca'), ''),
            nullif(p_dados->>'ano', '')::integer, coalesce(nullif(p_dados->>'tipo', ''), 'carro'),
            nullif(btrim(p_dados->>'chassi'), ''), nullif(btrim(p_dados->>'renavam'), ''),
            coalesce(nullif(p_dados->>'km_inicial', '')::numeric, 0), nullif(btrim(p_dados->>'observacao'), ''),
            nullif(btrim(p_dados->>'versao'), ''), nullif(btrim(p_dados->>'cor'), ''),
            nullif(btrim(p_dados->>'combustivel'), ''), nullif(btrim(p_dados->>'cambio'), ''),
            nullif(p_dados->>'potencia_cv', '')::integer, nullif(p_dados->>'lugares', '')::integer,
            nullif(btrim(p_dados->>'ncm'), ''), nullif(p_dados->>'valor_aquisicao', '')::numeric,
            nullif(p_dados->>'data_entrada', '')::date, nullif(btrim(p_dados->>'fornecedor_nome'), ''),
            v_crlv, coalesce((p_dados->>'tem_manual')::boolean, false), coalesce((p_dados->>'tem_chave_reserva')::boolean, false),
            nullif(p_dados->>'capacidade_kg', '')::numeric, nullif(p_dados->>'vida_util_anos', '')::integer,
            nullif(p_dados->>'valor_residual', '')::numeric,
            v_kmi, CASE WHEN v_kmi IS NOT NULL THEN coalesce(nullif(p_dados->>'km_informado_em', '')::date, current_date) END,
            nullif(p_dados->>'uso', ''), nullif(p_dados->>'financiamento_parcela', '')::numeric,
            nullif(p_dados->>'financiamento_fim', '')::date)
    RETURNING id INTO v_id;
    INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
      VALUES (p_company_id, auth.uid(), 'erp_hub_frota_veiculo', v_id::text, 'criar', jsonb_build_object('placa', v_placa));
  ELSE
    SELECT * INTO v_ant FROM public.erp_hub_frota_veiculo WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Veículo não encontrado (ou já excluído).'; END IF;
    IF p_dados ? 'placa' THEN
      v_placa := upper(regexp_replace(coalesce(p_dados->>'placa', ''), '[^A-Za-z0-9]', '', 'g'));
      IF length(v_placa) < 6 THEN RAISE EXCEPTION 'Informe a placa do veículo (ex.: ABC1D23 ou ABC1234).'; END IF;
    ELSE
      v_placa := v_ant.placa;
    END IF;
    UPDATE public.erp_hub_frota_veiculo SET
      placa = v_placa,
      modelo = CASE WHEN p_dados ? 'modelo' THEN nullif(btrim(p_dados->>'modelo'), '') ELSE modelo END,
      marca = CASE WHEN p_dados ? 'marca' THEN nullif(btrim(p_dados->>'marca'), '') ELSE marca END,
      ano = CASE WHEN p_dados ? 'ano' THEN nullif(p_dados->>'ano', '')::integer ELSE ano END,
      tipo = coalesce(nullif(p_dados->>'tipo', ''), tipo),
      chassi = CASE WHEN p_dados ? 'chassi' THEN nullif(btrim(p_dados->>'chassi'), '') ELSE chassi END,
      renavam = CASE WHEN p_dados ? 'renavam' THEN nullif(btrim(p_dados->>'renavam'), '') ELSE renavam END,
      km_inicial = coalesce(nullif(p_dados->>'km_inicial', '')::numeric, km_inicial),
      observacao = CASE WHEN p_dados ? 'observacao' THEN nullif(btrim(p_dados->>'observacao'), '') ELSE observacao END,
      versao = CASE WHEN p_dados ? 'versao' THEN nullif(btrim(p_dados->>'versao'), '') ELSE versao END,
      cor = CASE WHEN p_dados ? 'cor' THEN nullif(btrim(p_dados->>'cor'), '') ELSE cor END,
      combustivel = CASE WHEN p_dados ? 'combustivel' THEN nullif(btrim(p_dados->>'combustivel'), '') ELSE combustivel END,
      cambio = CASE WHEN p_dados ? 'cambio' THEN nullif(btrim(p_dados->>'cambio'), '') ELSE cambio END,
      potencia_cv = CASE WHEN p_dados ? 'potencia_cv' THEN nullif(p_dados->>'potencia_cv', '')::integer ELSE potencia_cv END,
      lugares = CASE WHEN p_dados ? 'lugares' THEN nullif(p_dados->>'lugares', '')::integer ELSE lugares END,
      ncm = CASE WHEN p_dados ? 'ncm' THEN nullif(btrim(p_dados->>'ncm'), '') ELSE ncm END,
      valor_aquisicao = CASE WHEN p_dados ? 'valor_aquisicao' THEN nullif(p_dados->>'valor_aquisicao', '')::numeric ELSE valor_aquisicao END,
      data_entrada = CASE WHEN p_dados ? 'data_entrada' THEN nullif(p_dados->>'data_entrada', '')::date ELSE data_entrada END,
      fornecedor_nome = CASE WHEN p_dados ? 'fornecedor_nome' THEN nullif(btrim(p_dados->>'fornecedor_nome'), '') ELSE fornecedor_nome END,
      crlv_path = coalesce(v_crlv, crlv_path),
      tem_manual = coalesce((p_dados->>'tem_manual')::boolean, tem_manual),
      tem_chave_reserva = coalesce((p_dados->>'tem_chave_reserva')::boolean, tem_chave_reserva),
      capacidade_kg = CASE WHEN p_dados ? 'capacidade_kg' THEN nullif(p_dados->>'capacidade_kg', '')::numeric ELSE capacidade_kg END,
      vida_util_anos = CASE WHEN p_dados ? 'vida_util_anos' THEN nullif(p_dados->>'vida_util_anos', '')::integer ELSE vida_util_anos END,
      valor_residual = CASE WHEN p_dados ? 'valor_residual' THEN nullif(p_dados->>'valor_residual', '')::numeric ELSE valor_residual END,
      -- km informado: a data é a de hoje quando o número muda (ou a data enviada); apagar o número apaga a data
      km_informado = CASE WHEN p_dados ? 'km_informado' THEN v_kmi ELSE km_informado END,
      km_informado_em = CASE WHEN NOT (p_dados ? 'km_informado') THEN km_informado_em
                             WHEN v_kmi IS NULL THEN NULL
                             WHEN nullif(p_dados->>'km_informado_em', '') IS NOT NULL THEN (p_dados->>'km_informado_em')::date
                             WHEN v_kmi IS DISTINCT FROM km_informado THEN current_date
                             ELSE km_informado_em END,
      uso = CASE WHEN p_dados ? 'uso' THEN nullif(p_dados->>'uso', '') ELSE uso END,
      financiamento_parcela = CASE WHEN p_dados ? 'financiamento_parcela' THEN nullif(p_dados->>'financiamento_parcela', '')::numeric ELSE financiamento_parcela END,
      financiamento_fim = CASE WHEN p_dados ? 'financiamento_fim' THEN nullif(p_dados->>'financiamento_fim', '')::date ELSE financiamento_fim END,
      atualizado_em = now()
     WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Veículo não encontrado (ou já excluído).'; END IF;
    INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
      VALUES (p_company_id, auth.uid(), 'erp_hub_frota_veiculo', v_id::text, 'editar',
              jsonb_build_object('placa', v_placa, 'campos', (SELECT jsonb_agg(k) FROM jsonb_object_keys(p_dados) k)));
  END IF;
  RETURN v_id;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_veiculo_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_veiculo_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- Custo manual (superset): litros e hodômetro opcionais (quem não tem financeiro no sistema lança o combustível aqui e
-- o consumo/km passam a se calcular). Custo importado editado aqui mantém a origem.
CREATE OR REPLACE FUNCTION public.fn_hub_frota_custo_salvar(p_company_id uuid, p_id uuid, p_dados jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_id uuid; v_veic uuid; v_valor numeric; v_anexo text; v_lit numeric; v_hod numeric;
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  v_veic := nullif(p_dados->>'veiculo_id', '')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.erp_hub_frota_veiculo WHERE id = v_veic AND company_id = p_company_id AND excluido_em IS NULL) THEN
    RAISE EXCEPTION 'Veículo não encontrado nesta empresa (ou excluído).';
  END IF;
  v_valor := nullif(p_dados->>'valor', '')::numeric;
  IF v_valor IS NULL OR v_valor < 0 THEN RAISE EXCEPTION 'Informe o valor do custo (zero ou mais).'; END IF;
  v_lit := nullif(p_dados->>'litros', '')::numeric;
  v_hod := nullif(p_dados->>'hodometro', '')::numeric;
  IF (v_lit IS NOT NULL AND v_lit < 0) OR (v_hod IS NOT NULL AND v_hod < 0) THEN RAISE EXCEPTION 'Litros e hodômetro não podem ser negativos.'; END IF;
  v_anexo := nullif(btrim(p_dados->>'anexo_path'), '');
  IF NOT public.fn__frota_anexo_ok(p_company_id, v_anexo) THEN RAISE EXCEPTION 'Anexo fora da pasta desta empresa.'; END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.erp_hub_frota_custo (company_id, veiculo_id, categoria, descricao, valor, fornecedor_nome, data_custo,
                                            documento, anexo_path, entra_base_fiscal, observacao, litros, hodometro)
    VALUES (p_company_id, v_veic, coalesce(nullif(btrim(p_dados->>'categoria'), ''), 'outro'), nullif(btrim(p_dados->>'descricao'), ''),
            v_valor, nullif(btrim(p_dados->>'fornecedor_nome'), ''), coalesce(nullif(p_dados->>'data_custo', '')::date, current_date),
            nullif(btrim(p_dados->>'documento'), ''), v_anexo, coalesce((p_dados->>'entra_base_fiscal')::boolean, false),
            nullif(btrim(p_dados->>'observacao'), ''), v_lit, v_hod)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.erp_hub_frota_custo SET
      veiculo_id = v_veic, sugerido = false, categoria = coalesce(nullif(btrim(p_dados->>'categoria'), ''), categoria),
      descricao = nullif(btrim(p_dados->>'descricao'), ''), valor = v_valor,
      fornecedor_nome = nullif(btrim(p_dados->>'fornecedor_nome'), ''),
      data_custo = coalesce(nullif(p_dados->>'data_custo', '')::date, data_custo),
      documento = nullif(btrim(p_dados->>'documento'), ''), anexo_path = v_anexo,
      entra_base_fiscal = coalesce((p_dados->>'entra_base_fiscal')::boolean, entra_base_fiscal),
      observacao = nullif(btrim(p_dados->>'observacao'), ''),
      litros = CASE WHEN p_dados ? 'litros' THEN v_lit ELSE litros END,
      hodometro = CASE WHEN p_dados ? 'hodometro' THEN v_hod ELSE hodometro END
     WHERE id = p_id AND company_id = p_company_id AND excluido_em IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Custo não encontrado (ou excluído).'; END IF;
  END IF;
  INSERT INTO audit_log_global (company_id, user_id, tabela, registro_id, acao, valor_novo)
    VALUES (p_company_id, auth.uid(), 'erp_hub_frota_custo', v_id::text, 'salvar_custo', jsonb_build_object('valor', v_valor, 'categoria', p_dados->>'categoria'));
  RETURN v_id;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_custo_salvar(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_custo_salvar(uuid, uuid, jsonb) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 7. Relatório de consumo (superset): litros também dos custos (combustível importado/manual) e km também do
--    rastreador (km por dia) e dos hodômetros dos abastecimentos quando não há viagem.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fn_hub_frota_relatorio_consumo(p_company_id uuid, p_de date, p_ate date, p_veiculo_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fn__guarda_empresa(p_company_id);
  RETURN (
    WITH v AS (
      SELECT id, placa, modelo, upper(regexp_replace(placa, '[^A-Za-z0-9]', '', 'g')) AS pn
        FROM public.erp_hub_frota_veiculo
       WHERE company_id = p_company_id AND excluido_em IS NULL AND (p_veiculo_id IS NULL OR id = p_veiculo_id)
    ),
    km_viag AS (
      SELECT upper(regexp_replace(e.placa, '[^A-Za-z0-9]', '', 'g')) AS pn,
             date_trunc('month', e.periodo_inicio)::date AS mes,
             sum(e.km_final - e.km_inicial) AS km
        FROM public.erp_viagem e
       WHERE e.company_id = p_company_id AND e.excluido_em IS NULL AND e.status <> 'cancelada'
         AND e.placa IS NOT NULL AND e.km_inicial IS NOT NULL AND e.km_final >= e.km_inicial
         AND (p_de IS NULL OR e.periodo_inicio >= p_de) AND (p_ate IS NULL OR e.periodo_inicio <= p_ate)
       GROUP BY 1, 2
    ),
    km_gps AS (
      SELECT v.pn, date_trunc('month', g.dia)::date AS mes, sum(g.km) AS km
        FROM public.fn__frota_km_gps(p_company_id) g JOIN v ON v.id = g.veiculo_id
       WHERE (p_de IS NULL OR g.dia >= p_de) AND (p_ate IS NULL OR g.dia <= p_ate)
       GROUP BY 1, 2
    ),
    hod_mes AS (
      SELECT v.pn, date_trunc('month', h.data)::date AS mes, max(h.hodometro) AS hmax, min(h.hodometro) AS hmin
        FROM public.fn__frota_hodometros_validos(p_company_id) h JOIN v ON v.id = h.veiculo_id
       GROUP BY 1, 2
    ),
    km_hod AS (
      SELECT pn, mes, hmax - coalesce(lag(hmax) OVER (PARTITION BY pn ORDER BY mes), hmin) AS km
        FROM hod_mes
    ),
    km AS (
      -- por veículo e mês: viagens; sem viagem, o rastreador; sem os dois, o hodômetro dos abastecimentos
      SELECT coalesce(a.pn, b.pn, c.pn) AS pn, coalesce(a.mes, b.mes, c.mes) AS mes,
             coalesce(a.km, b.km, c.km) AS km
        FROM km_viag a
        FULL JOIN km_gps b ON b.pn = a.pn AND b.mes = a.mes
        FULL JOIN (SELECT * FROM km_hod WHERE (p_de IS NULL OR mes >= date_trunc('month', p_de)::date)
                                          AND (p_ate IS NULL OR mes <= p_ate)) c
               ON c.pn = coalesce(a.pn, b.pn) AND c.mes = coalesce(a.mes, b.mes)
    ),
    lit AS (
      SELECT pn, mes, sum(litros) AS litros FROM (
        SELECT upper(regexp_replace(l.placa, '[^A-Za-z0-9]', '', 'g')) AS pn, date_trunc('month', l.data)::date AS mes, l.litros
          FROM public.erp_viagem_lancamento l
         WHERE l.company_id = p_company_id AND l.excluido_em IS NULL AND l.placa IS NOT NULL AND l.litros > 0
           AND (l.tipo = 'abastecimento' OR l.tipo_despesa = 'combustivel')
           AND (p_de IS NULL OR l.data >= p_de) AND (p_ate IS NULL OR l.data <= p_ate)
        UNION ALL
        SELECT v.pn, date_trunc('month', c.data_custo)::date, c.litros
          FROM public.erp_hub_frota_custo c JOIN v ON v.id = c.veiculo_id
         WHERE c.company_id = p_company_id AND c.excluido_em IS NULL AND NOT c.sugerido AND c.categoria = 'combustivel' AND c.litros > 0
           AND (p_de IS NULL OR c.data_custo >= p_de) AND (p_ate IS NULL OR c.data_custo <= p_ate)
      ) s GROUP BY 1, 2
    ),
    mensal AS (
      SELECT COALESCE(k.pn, t.pn) AS pn, COALESCE(k.mes, t.mes) AS mes,
             COALESCE(k.km, 0) AS km, COALESCE(t.litros, 0) AS litros
        FROM km k FULL JOIN lit t ON t.pn = k.pn AND t.mes = k.mes
    ),
    por_veic AS (
      SELECT v.id, v.placa, v.modelo, COALESCE(sum(m.km), 0) AS km, COALESCE(sum(m.litros), 0) AS litros
        FROM v LEFT JOIN mensal m ON m.pn = v.pn
       GROUP BY v.id, v.placa, v.modelo
    )
    SELECT jsonb_build_object(
      'de', p_de, 'ate', p_ate,
      'total', (SELECT jsonb_build_object('km', sum(km), 'litros', sum(litros),
                                          'consumo_km_l', round(sum(km) / NULLIF(sum(litros), 0), 2))
                  FROM por_veic),
      'veiculos', COALESCE((SELECT jsonb_agg(jsonb_build_object('veiculo_id', id, 'placa', placa, 'modelo', modelo,
                                 'km', km, 'litros', litros, 'consumo_km_l', round(km / NULLIF(litros, 0), 2))
                                 ORDER BY placa)
                              FROM por_veic), '[]'::jsonb),
      'serie', COALESCE((SELECT jsonb_agg(jsonb_build_object('mes', to_char(m.mes, 'YYYY-MM'), 'placa', v.placa,
                                 'km', m.km, 'litros', m.litros, 'consumo_km_l', round(m.km / NULLIF(m.litros, 0), 2))
                                 ORDER BY m.mes, v.placa)
                              FROM mensal m JOIN v ON v.pn = m.pn), '[]'::jsonb)
    )
  );
END
$function$;
REVOKE ALL ON FUNCTION public.fn_hub_frota_relatorio_consumo(uuid, date, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_hub_frota_relatorio_consumo(uuid, date, date, uuid) TO authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 8. 1.6 — Avisos pelo sino: quem cuida da frota = quem cadastrou/lançou na frota da empresa e ainda tem acesso a ela.
--    1 aviso por item por mudança de cor (amarelo / vermelho; documento nos 30 dias / vencido). O registro da
--    manutenção ou a renovação do documento "zeram" o item, e a próxima mudança de cor avisa de novo.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.fn_frota_avisos_gerar()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE c record; it record; u uuid; n int := 0; j jsonb; v_link text;
BEGIN
  FOR c IN SELECT DISTINCT v.company_id FROM public.erp_hub_frota_veiculo v WHERE v.excluido_em IS NULL LOOP
    BEGIN
      j := public.fn_hub_frota_indicadores(c.company_id, NULL);
      v_link := CASE WHEN EXISTS (SELECT 1 FROM public.atak_conexao_config a WHERE a.company_id = c.company_id AND a.ativo)
                     THEN '/dashboard/industrial/logistica/frota' ELSE '/dashboard/projetos/frota' END;
      FOR it IN
        SELECT 'frota_plano'::text AS origem_tipo, (p->>'id')::uuid AS origem_id, 'frota_plano_' || (p->>'status') AS tipo,
               format('%s · %s %s', x->>'placa', p->>'tipo', CASE p->>'status' WHEN 'vermelho' THEN 'vencida' ELSE 'perto de vencer' END) AS titulo,
               concat_ws(' · ',
                 CASE WHEN p->>'km_para_proxima' IS NOT NULL THEN
                   CASE WHEN (p->>'km_para_proxima')::numeric <= 0 THEN format('passou %s km', round(-(p->>'km_para_proxima')::numeric))
                        ELSE format('faltam %s km', round((p->>'km_para_proxima')::numeric)) END END,
                 CASE WHEN p->>'dias_para_proxima' IS NOT NULL THEN
                   CASE WHEN (p->>'dias_para_proxima')::int <= 0 THEN format('venceu há %s dia(s)', -(p->>'dias_para_proxima')::int)
                        ELSE format('faltam %s dia(s)', (p->>'dias_para_proxima')::int) END END) AS mensagem,
               (SELECT pl.atualizado_em FROM public.erp_hub_frota_manutencao_plano pl WHERE pl.id = (p->>'id')::uuid) AS desde
          FROM jsonb_array_elements(j->'veiculos') x, jsonb_array_elements(x->'planos') p
         WHERE p->>'status' IN ('amarelo', 'vermelho')
        UNION ALL
        SELECT 'frota_documento', (d->>'id')::uuid, 'frota_doc_' || (d->>'status'),
               format('%s · %s %s', x->>'placa',
                      CASE d->>'tipo' WHEN 'ipva' THEN 'IPVA' WHEN 'seguro' THEN 'Seguro' WHEN 'licenciamento' THEN 'Licenciamento'
                                      WHEN 'tacografo' THEN 'Tacógrafo' WHEN 'licenca_sanitaria' THEN 'Licença sanitária'
                                      WHEN 'antt' THEN 'ANTT' ELSE 'Documento' END, CASE d->>'status' WHEN 'vermelho' THEN 'vencido' ELSE 'vence em 30 dias' END),
               format('vencimento %s', to_char((d->>'vencimento')::date, 'DD/MM/YYYY')),
               (SELECT coalesce(dd.renovado_em, dd.criado_em) FROM public.erp_hub_frota_documento dd WHERE dd.id = (d->>'id')::uuid)
          FROM jsonb_array_elements(j->'veiculos') x, jsonb_array_elements(x->'documentos') d
         WHERE d->>'status' IN ('amarelo', 'vermelho')
      LOOP
        FOR u IN
          SELECT DISTINCT r.uid FROM (
            SELECT criado_por AS uid FROM public.erp_hub_frota_veiculo WHERE company_id = c.company_id
            UNION SELECT criado_por FROM public.erp_hub_frota_manutencao_plano WHERE company_id = c.company_id
            UNION SELECT criado_por FROM public.erp_hub_frota_manutencao_registro WHERE company_id = c.company_id
            UNION SELECT criado_por FROM public.erp_hub_frota_documento WHERE company_id = c.company_id
          ) r
          JOIN public.user_companies uc ON uc.user_id = r.uid AND uc.company_id = c.company_id
         WHERE r.uid IS NOT NULL
        LOOP
          IF NOT EXISTS (SELECT 1 FROM public.erp_notificacao_usuario nn
                          WHERE nn.destinatario_id = u AND nn.origem_id = it.origem_id AND nn.tipo = it.tipo
                            AND nn.criado_em >= coalesce(it.desde, '-infinity'::timestamptz)) THEN
            INSERT INTO public.erp_notificacao_usuario (company_id, destinatario_id, tipo, titulo, mensagem, link, origem_tipo, origem_id, autor_id)
            VALUES (c.company_id, u, it.tipo, it.titulo, it.mensagem, v_link, it.origem_tipo, it.origem_id, NULL);
            n := n + 1;
          END IF;
        END LOOP;
      END LOOP;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'frota avisos % falhou: %', c.company_id, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END
$function$;
REVOKE ALL ON FUNCTION public.fn_frota_avisos_gerar() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_frota_avisos_gerar() TO service_role;

-- Rotinas diárias (horário de Brasília = UTC−3): importação 06h50, avisos 07h20.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'frota-despesas-importar') THEN PERFORM cron.unschedule('frota-despesas-importar'); END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'frota-avisos-sino') THEN PERFORM cron.unschedule('frota-avisos-sino'); END IF;
END $$;
SELECT cron.schedule('frota-despesas-importar', '50 9 * * *', $cron$ SELECT public.fn_frota_importar_despesas_diario(); $cron$);
SELECT cron.schedule('frota-avisos-sino', '20 10 * * *', $cron$ SELECT public.fn_frota_avisos_gerar(); $cron$);

-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 9. "?" (RD-95) dos campos, colunas e ações novas. Aditivo e idempotente.
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('projetos.frota.km_informado', '/dashboard/projetos/frota', 'Km', 'Km informado',
   'O km que está no painel do veículo hoje. Atualize de vez em quando (ex.: uma vez por mês) se a empresa não tem rastreador.',
   'É a leitura mais recente do km: o km atual, os alertas de revisão e troca de óleo e o custo por km passam a contar a partir dele. Se a empresa tem rastreador, o sistema soma sozinho o que o caminhão rodou depois desta data.',
   'Painel marcando 152.340 km em 28/11: digite 152340.',
   'Digitar o km do rastreador em vez do painel do veículo, ou deixar meses sem atualizar (a ficha do veículo avisa quando passa de 60 dias).', 'projetos', 860),
  ('projetos.frota.km_fonte', '/dashboard/projetos/frota', 'Km', 'De onde vem o km atual',
   'Não precisa preencher: o sistema escolhe sozinho.',
   'O km atual parte da leitura MAIS RECENTE que existe (km informado, hodômetro dos abastecimentos, viagens, manutenções ou o km inicial do cadastro) e, se o veículo tem rastreador, soma o km rodado por dia depois dessa data. O hodômetro do próprio rastreador nunca é usado, porque não bate com o do veículo.',
   '"rastreador · atualizado em 27/11" = último abastecimento com km + o que o GPS contou depois.',
   'Achar que o km está parado: se a fonte for "inicial", ninguém informou o km nem há abastecimento ou rastreador ligado — informe o km na Tabela.', 'projetos', 861),
  ('projetos.frota.uso', '/dashboard/projetos/frota', 'Logística e custo', 'Uso do veículo',
   'Para que o veículo é usado: entrega, boiadeiro, obra, transferência, apoio ou outro.',
   'Separa o custo por tipo de operação e diz quando a capacidade de carga é necessária (veículo de entrega).',
   'Caminhão baú que leva pedidos a clientes: Entrega.',
   'Marcar todos como "outro": o custo de entrega fica misturado com o de apoio.', 'projetos', 862),
  ('projetos.frota.financiamento_parcela', '/dashboard/projetos/frota', 'Logística e custo', 'Parcela do financiamento',
   'O valor da parcela mensal, se o veículo é financiado. Deixe em branco se foi pago à vista.',
   'Entra como custo fixo mensal do veículo até o fim do financiamento.',
   'Parcela de R$ 4.850,00.',
   'Somar juros de atraso: informe só a parcela contratada.', 'projetos', 863),
  ('projetos.frota.financiamento_fim', '/dashboard/projetos/frota', 'Logística e custo', 'Fim do financiamento',
   'O mês da última parcela.',
   'Depois desta data a parcela sai do custo fixo do veículo.',
   'Última parcela em 10/2028.',
   'Deixar a data em branco com parcela preenchida: a parcela fica valendo para sempre.', 'projetos', 864),
  ('projetos.frota.especificacao', '/dashboard/projetos/frota', 'Manutenção', 'Especificação',
   'O que vai no item: tipo de óleo, medida do pneu, modelo do filtro.',
   'Fica no plano do veículo e em cada registro, para a próxima troca usar o mesmo material.',
   '15W40 sintético; 75W90; 295/80 R22.5.',
   'Escrever o item de novo ("troca de óleo") em vez do material.', 'projetos', 865),
  ('projetos.frota.intervalo_dias', '/dashboard/projetos/frota', 'Manutenção', 'A cada quantos dias',
   'Prazo máximo entre uma troca e outra, em dias. Opcional quando já existe o km.',
   'O item vence pelo que vier primeiro: o km ou o prazo. Óleo de caixa e de diferencial costumam ter prazo mesmo rodando pouco.',
   'Óleo do diferencial a cada 100.000 km ou 730 dias (2 anos).',
   'Deixar km e dias em branco: pelo menos um dos dois é obrigatório.', 'projetos', 866),
  ('projetos.frota.ultimo_data', '/dashboard/projetos/frota', 'Manutenção', 'Última vez (data)',
   'A data da última troca deste item.',
   'É de onde o prazo em dias começa a contar. Ao registrar a manutenção, a data se atualiza sozinha.',
   'Trocado em 15/09/2026.',
   'Deixar a data de hoje para uma troca antiga: o prazo fica maior do que é.', 'projetos', 867),
  ('projetos.frota.itens_manutencao', '/dashboard/projetos/frota', 'Manutenção', 'O que foi feito',
   'Marque todos os itens trocados nesta parada (ex.: óleo do motor, filtro de óleo e óleo da caixa). Para cada um, a especificação e os litros são opcionais.',
   'Cada item marcado vira um registro com o mesmo km e data, e o alerta daquele item recomeça a contar daqui.',
   'Parada de 28/11 a 152.340 km: óleo do motor 15W40 (32 L) + filtro de óleo + óleo da caixa 75W90 (14 L).',
   'Registrar um item só e escrever os outros na descrição: os outros alertas não zeram.', 'projetos', 868),
  ('projetos.frota.litros_item', '/dashboard/projetos/frota', 'Manutenção', 'Litros',
   'Quantos litros foram colocados neste item (óleo, fluido).',
   'Mostra quanto cada troca consome e ajuda a conferir a nota da oficina.',
   'Motor: 32 litros.',
   'Informar os litros do abastecimento de combustível aqui: combustível é custo, não manutenção.', 'projetos', 869),
  ('projetos.frota.valor_item', '/dashboard/projetos/frota', 'Manutenção', 'Valor do item',
   'Opcional: o valor só deste item. Se preferir, informe só o valor total da manutenção acima.',
   'Separa quanto custou cada item; com o total, o valor fica no primeiro item marcado para não contar duas vezes.',
   'Óleo do motor R$ 980,00.',
   'Preencher o total E os itens: quando algum item tem valor, vale o valor dos itens.', 'projetos', 870),
  ('projetos.frota.plano_excluir', '/dashboard/projetos/frota', 'Manutenção', 'Tirar do plano',
   'Use quando o item não se aplica mais a este veículo.',
   'O item sai dos alertas; o histórico de registros feitos continua.',
   'Veículo vendeu o equipamento de frio: tire "Equipamento de frio" do plano.',
   'Tirar o item para "zerar" o alerta: para isso registre a manutenção feita.', 'projetos', 871),
  ('projetos.frota.visao_tabela', '/dashboard/projetos/frota', 'Tabela', 'Tabela da frota',
   'Uma linha por veículo com os campos que fazem os alertas e o custo funcionarem. Edite direto na célula; cada linha salva sozinha ao sair do campo.',
   'É o jeito mais rápido de completar o cadastro de toda a frota de uma vez, inclusive o km de hoje.',
   'Copie a coluna "km" da sua planilha e cole na primeira linha: as linhas de baixo são preenchidas em ordem.',
   'Colar uma coluna com a ordem de placas diferente da tabela: confira a placa de cada linha antes de colar.', 'projetos', 872),
  ('projetos.frota.tabela_colar', '/dashboard/projetos/frota', 'Tabela', 'Colar do Excel',
   'Copie uma coluna da planilha (vários valores, um por linha) e cole numa célula.',
   'O primeiro valor vai na célula onde você colou e os seguintes nas linhas de baixo, na mesma coluna; cada linha alterada é salva.',
   'Copiar 13 valores de km e colar na 1ª linha preenche as 13 linhas.',
   'Colar várias colunas de uma vez: cole uma coluna por vez.', 'projetos', 873),
  ('projetos.frota.ficha', '/dashboard/projetos/frota', 'Tabela', 'Ficha do veículo (%)',
   'Não precisa preencher: mostra o que falta no cadastro.',
   'Mede o que os alertas e o custo precisam: km atualizado há até 60 dias, plano de manutenção, IPVA, licenciamento, seguro, valor de aquisição com vida útil e, se o uso é entrega, a capacidade de carga. Toque no que falta para preencher.',
   '71% = faltam seguro e capacidade de carga.',
   'Ignorar o km: com o km parado os alertas de revisão nunca disparam.', 'projetos', 874),
  ('projetos.frota.fonte_custos', '/dashboard/projetos/frota', 'Custos', 'De onde vêm os custos',
   'Não precisa preencher: o sistema usa a fonte onde a empresa faz o financeiro.',
   'Empresa ligada ao ERP de origem: os abastecimentos vêm das notas de entrada desse sistema (litros, valor, km e placa da nota). Empresa que faz o financeiro na Gestão Empresarial: vêm das contas a pagar de combustível, manutenção de veículos e pneus. Nunca as duas, para não contar duas vezes. A busca roda todo dia de manhã.',
   '"Custos vindos de: Gestão Empresarial".',
   'Lançar o mesmo abastecimento à mão na frota quando ele já veio da fonte: fica em dobro.', 'projetos', 875),
  ('projetos.frota.buscar_custos', '/dashboard/projetos/frota', 'Custos', 'Buscar custos agora',
   'Toque para trazer na hora os custos da fonte (a mesma busca que roda todo dia de manhã).',
   'Traz os últimos 7 dias (na primeira vez, desde janeiro). Não duplica: o que já veio só é atualizado.',
   'Acabou de lançar as notas de combustível de ontem: toque e veja na frota.',
   'Esperar ver lançamentos de outro sistema que a empresa não usa para o financeiro.', 'projetos', 876),
  ('projetos.frota.sugestao_placa', '/dashboard/projetos/frota', 'Custos', 'Placa parecida',
   'Confirme se o custo é mesmo do veículo sugerido (a placa da nota difere em 1 letra ou número da cadastrada). Placa só no formato antigo × Mercosul já entra sozinha no veículo.',
   'Confirmado, o custo entra no veículo e as próximas notas com essa mesma placa já entram certas. Recusado, fica como custo da frota sem veículo.',
   'Nota com TPP9C33 → veículo TPT9C33: confirme.',
   'Confirmar sem conferir: uma placa de outro veículo leva o custo para o caminhão errado.', 'projetos', 877),
  ('projetos.frota.custos_sem_veiculo', '/dashboard/projetos/frota', 'Custos', 'Custos sem veículo',
   'Não precisa preencher.',
   'Custos da frota que chegaram sem placa (posto, mecânica, pneus sem placa na nota). Entram no total da frota e, no BI de logística, são divididos pelos veículos conforme o km.',
   'R$ 4.320,00 de notas de posto sem placa no mês.',
   'Achar que sumiram: estão no total da frota, só não estão em um caminhão.', 'projetos', 878),
  ('projetos.frota.custo_litros', '/dashboard/projetos/frota', 'Custos', 'Litros',
   'No combustível, quantos litros foram abastecidos.',
   'Com os litros e o hodômetro, o consumo (km/l) se calcula sozinho.',
   '180,5 litros.',
   'Informar o valor em reais no lugar dos litros.', 'projetos', 879),
  ('projetos.frota.custo_hodometro', '/dashboard/projetos/frota', 'Custos', 'Km no abastecimento',
   'O km do painel do veículo na hora do abastecimento.',
   'Atualiza o km atual do veículo e alimenta o consumo. Leituras fora do padrão (km digitado errado no posto) são ignoradas sozinhas.',
   '152.340.',
   'Digitar a média (km/l) que o posto imprime no lugar do km.', 'projetos', 880),
  ('projetos.frota.custo_origem', '/dashboard/projetos/frota', 'Custos', 'Origem do custo',
   'Não precisa preencher.',
   'Mostra se o custo foi lançado na frota (manual) ou veio sozinho da Gestão Empresarial ou do ERP de origem.',
   '"veio da fonte · NF 432202".',
   'Excluir um custo que veio da fonte para corrigir o valor: corrija na origem (nota/conta a pagar) e ele se atualiza.', 'projetos', 881),
  ('financeiro.despesa.veiculo', '/dashboard/financeiro/nova-despesa', 'Frota', 'Veículo',
   'Escolha o veículo da frota quando a despesa é de combustível, manutenção de veículo ou pneu.',
   'O custo vai direto para o veículo na tela de Frota (custo por km, consumo). Sem veículo, o sistema procura a placa na descrição; sem nenhum dos dois, vira custo da frota dividido pelo km.',
   'Diesel do caminhão RXL0D29: escolha RXL0D29.',
   'Escolher um veículo qualquer para "não ficar em branco": o custo vai para o caminhão errado.', 'financeiro', 500)
ON CONFLICT (chave) DO NOTHING;
