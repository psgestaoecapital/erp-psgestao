-- Indústria · Inteligência · Logística · aba "BI Logística" (PR-C2, bloco F — controle e auditoria).
-- Fatia: "Abastecimento × km" (catálogo F1/F6 + consumo km/L por caminhão B1/B2), lendo SÓ a nota de
-- abastecimento já no banco (public.erp_hub_frota_custo, categoria 'combustivel', origem 'atak'): litros e
-- valor pagos, km rodado pelo HODÔMETRO da NF e o rendimento km/L por veículo no período. É onde a direção
-- financeira acha dinheiro: litros pagos que o km não justifica.
--
-- Honestidade do dado (não inflar): o km de cada intervalo entre dois abastecimentos só conta quando é
-- plausível — avança (hodômetro para a frente), no máximo 3.000 km entre abastecimentos e com rendimento
-- entre 0,5 e 8,0 km/L. Leitura que anda para trás, salto absurdo (erro de digitação do hodômetro) ou
-- rendimento impossível NÃO entram no km/L e são contados como "leituras suspeitas" para a auditoria conferir.
--
-- Aditiva e idempotente: cria função NOVA + "?" (RD-95) que faltam. Não toca estrutura nem dado de empresa.
-- Prova RD-38 (Frioeste 975365cc, nov/26): 21 veículos, R$ 88.847,56 de combustível, 33.641 km válidos,
-- 9.597,7 L consumidos → 3,51 km/L da frota, com 27 leituras suspeitas sinalizadas.

CREATE OR REPLACE FUNCTION public.fn_bi_log_auditoria_abastecimento(
  p_company_id uuid,
  p_de date,
  p_ate date
)
RETURNS TABLE(
  veiculo_id uuid,
  placa text,
  marca text,
  modelo text,
  tipo text,
  uso text,
  n_abastec bigint,
  litros_tot numeric,
  valor_tot numeric,
  km_hodometro numeric,
  litros_consumidos numeric,
  km_por_litro numeric,
  leituras_suspeitas bigint,
  suspeita boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF p_company_id IS NULL OR p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'acesso negado a empresa %', p_company_id USING ERRCODE = '42501';
  END IF;
  IF p_de IS NULL OR p_ate IS NULL OR p_ate < p_de THEN
    RAISE EXCEPTION 'periodo invalido (de=% ate=%)', p_de, p_ate USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT c.veiculo_id            AS v_id,
           c.litros                AS litros,
           c.valor                 AS valor,
           c.hodometro::numeric    AS hod,
           lag(c.hodometro::numeric) OVER (
             PARTITION BY c.veiculo_id
             ORDER BY c.data_custo, c.hodometro, c.id
           )                       AS hod_prev
    FROM public.erp_hub_frota_custo c
    WHERE c.company_id = p_company_id
      AND c.excluido_em IS NULL
      AND c.categoria = 'combustivel'
      AND c.origem = 'atak'
      AND c.veiculo_id IS NOT NULL
      AND c.hodometro IS NOT NULL
      AND c.hodometro > 0
      AND c.data_custo BETWEEN p_de AND p_ate
  ),
  iv AS (
    SELECT b.*,
           ( b.hod_prev IS NOT NULL
             AND b.hod > b.hod_prev
             AND (b.hod - b.hod_prev) <= 3000
             AND b.litros > 0
             AND (b.hod - b.hod_prev) / b.litros BETWEEN 0.5 AND 8.0 ) AS valido,
           ( b.hod_prev IS NOT NULL
             AND NOT ( b.hod > b.hod_prev
                       AND (b.hod - b.hod_prev) <= 3000
                       AND b.litros > 0
                       AND (b.hod - b.hod_prev) / b.litros BETWEEN 0.5 AND 8.0 ) ) AS suspeito
    FROM base b
  ),
  agg AS (
    SELECT iv.v_id,
           count(*)                                                                AS n_abastec,
           sum(iv.litros)                                                          AS litros_tot,
           sum(iv.valor)                                                           AS valor_tot,
           sum(CASE WHEN iv.valido THEN iv.hod - iv.hod_prev ELSE 0 END)           AS km_hodometro,
           sum(CASE WHEN iv.valido THEN iv.litros ELSE 0 END)                      AS litros_consumidos,
           count(*) FILTER (WHERE iv.suspeito)                                     AS leituras_suspeitas
    FROM iv
    GROUP BY iv.v_id
  )
  SELECT
    v.id,
    v.placa,
    v.marca,
    v.modelo,
    v.tipo,
    v.uso,
    a.n_abastec,
    round(a.litros_tot::numeric, 1),
    round(a.valor_tot::numeric, 2),
    round(a.km_hodometro::numeric, 0),
    round(a.litros_consumidos::numeric, 1),
    CASE WHEN a.litros_consumidos > 0 AND a.km_hodometro > 0
         THEN round((a.km_hodometro / a.litros_consumidos)::numeric, 2) END,
    a.leituras_suspeitas,
    ( a.leituras_suspeitas > 0
      OR ( a.litros_consumidos > 0 AND a.km_hodometro > 0
           AND (a.km_hodometro / a.litros_consumidos) < 1.5 ) )
  FROM agg a
  JOIN public.erp_hub_frota_veiculo v
    ON v.id = a.v_id
   AND v.company_id = p_company_id
   AND v.excluido_em IS NULL
  ORDER BY a.valor_tot DESC NULLS LAST, v.placa;
END;
$function$;

-- Função nova no public: por padrão o PostgreSQL concede EXECUTE a PUBLIC. Tirar de anon/PUBLIC e conceder
-- só ao usuário autenticado (o guard por empresa já está no corpo).
REVOKE ALL ON FUNCTION public.fn_bi_log_auditoria_abastecimento(uuid, date, date) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_bi_log_auditoria_abastecimento(uuid, date, date) TO authenticated;

-- "?" obrigatório (RD-95) dos indicadores novos do bloco F — prontos para a tela ler por fn_ajuda_campo_listar.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
SELECT v.chave, '/dashboard/inteligencia/logistica', 'Auditoria de abastecimento', v.rotulo,
       v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, 'industrial', v.ordem
FROM (VALUES
  ('log.bi.aud.km_hodometro', 'Km pelo hodômetro',
   'Quilômetros rodados no período medidos pela diferença do hodômetro entre dois abastecimentos da mesma placa. Só contam os intervalos plausíveis (avançam, no máximo 3.000 km entre abastecimentos e com rendimento possível); leituras estranhas ficam de fora e viram "leituras suspeitas".',
   'Dá o km rodado por veículo a partir do dado que já existe na nota de abastecimento, sem depender do rastreador — base para o rendimento km/L e para achar abastecimento que o km não justifica.',
   'Nov/26 Frioeste: 33.641 km válidos somando todos os veículos.',
   'Somar todo salto do hodômetro: um erro de digitação (123456 → 1234567) criaria milhões de km falsos — por isso só o intervalo plausível entra.',
   20),
  ('log.bi.aud.litros_consumidos', 'Litros considerados',
   'Litros dos abastecimentos que fecham um intervalo de km válido — ou seja, os litros usados para calcular o rendimento. É menor que o total abastecido, porque o primeiro abastecimento da placa no período e os intervalos suspeitos não entram.',
   'Deixa claro sobre quais litros o km/L foi calculado, separando-os do total pago no período.',
   'Nov/26: 9.597,7 L considerados no rendimento, de um total maior abastecido.',
   'Confundir com o total de litros pagos: aqui são só os litros que entram na conta do rendimento.',
   21),
  ('log.bi.aud.km_por_litro', 'Rendimento (km/L)',
   'Km pelo hodômetro dividido pelos litros considerados, por veículo. Fica em branco quando não há intervalo plausível para medir (placa com um único abastecimento no período, por exemplo).',
   'Mostra quanto cada caminhão rende e aponta o que está muito abaixo da frota — rendimento baixo indica excesso de consumo, marcha lenta, carga mal aproveitada ou abastecimento irregular.',
   'Nov/26 a frota rendeu 3,51 km/L; um caminhão abaixo de 1,5 km/L merece conferência.',
   'Comparar km/L (rendimento) com R$/L (preço do litro): são coisas diferentes.',
   22),
  ('log.bi.aud.leituras_suspeitas', 'Leituras suspeitas',
   'Número de abastecimentos cuja leitura de hodômetro não fecha: anda para trás, pula um valor absurdo ou dá um rendimento impossível. Não entram no km/L, mas ficam contados aqui para a auditoria conferir a NF e o cadastro.',
   'Aponta onde o hodômetro foi digitado errado ou onde pode haver abastecimento irregular — o ponto de partida da auditoria da sócia financeira.',
   'Nov/26 Frioeste: 27 leituras suspeitas em toda a frota.',
   'Tratar como fraude automática: quase sempre é erro de digitação do hodômetro; é um sinal para conferir, não uma acusação.',
   23),
  ('log.bi.aud.suspeita', 'Marca de conferir',
   'Marca o veículo que precisa de atenção no período: tem ao menos uma leitura suspeita OU rendimento abaixo de 1,5 km/L.',
   'Leva o olho da direção direto aos veículos onde o combustível pago não bate com o km — onde vale investigar.',
   'Ordene a tabela pelos veículos marcados para começar a auditoria por eles.',
   'Ignorar um veículo sem a marca achando que está certo: a marca é um filtro de prioridade, não um certificado.',
   24)
) AS v(chave, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo e WHERE e.chave = v.chave);
