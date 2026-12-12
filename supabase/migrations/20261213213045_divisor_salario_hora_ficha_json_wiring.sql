-- RD-107 · EC 141 (Decreto 13.173/2026) — divisor do salário-hora no CÁLCULO (fatia de wiring, parte 2)
-- Norma: Decreto 13.173/2026 (DOU 19/11/2026 ed. 218-A extra) — https://legis.senado.leg.br/norma/44456556/publicacao/44457388
-- Trilha RADAR-e9b7b9923e (EC 141, fim da 6x1) · prazo_erp 15/12/2026.
--
-- FUNDAÇÃO JÁ NA MAIN:
--   • #8461 (20261212140145): tabela erp_param_divisor_salario_hora (220 até 15/12/2026; 210 de 16/12/2026 a
--     15/12/2027; 200 a partir de 16/12/2027) e fn_divisor_salario_hora(company, data) = o MENOR entre o legal
--     vigente e o override CONFIRMADO da empresa (Decreto 13.173 parágrafo único: mais favorável ao empregado).
--   • #8508 (20261212193145): fn_mao_obra_custo_calcular passou a LER p_ficha->>'divisor_salario_hora'
--     (fallback 220 quando ausente). PORÉM NENHUM chamador injeta o campo ainda, então o 210 NUNCA passa a
--     valer sozinho em 16/12 — o custo-hora seguiria dividindo por 220 (número de hoje), induzindo o cliente a
--     erro a partir da vigência (RD-107 item 2).
--
-- O QUE ESTA PR FAZ (aditiva, único ponto): o montador da ficha fn__mao_obra_ficha_json injeta
-- 'divisor_salario_hora' pelo divisor vigente da competência. Como as TRÊS RPCs que calculam custo
-- (fn_mao_obra_listar, fn_funcao_custo_hora, fn_mao_obra_ficha_historico) montam a ficha por esta função,
-- todas passam a aplicar o divisor por VIGÊNCIA de uma vez:
--   • hoje (CURRENT_DATE ≤ 15/12/2026) → 220 → resultado IDÊNTICO ao atual (o fallback já era 220);
--   • de 16/12/2026 → 210; de 16/12/2027 → 200 (ou o override confirmado da empresa, se menor).
-- Afeta, por consequência, todo valor derivado da hora-base: hora extra, adicional noturno, custo-hora e, pela
-- integração das chaves, DSR/13º/férias/encargos/rescisão sobre esses componentes.
--
-- POR QUE UM HELPER INTERNO (sem guarda) E NÃO fn_divisor_salario_hora:
-- fn_divisor_salario_hora tem guarda de acesso por usuário (p_company_id IN get_user_company_ids() OR is_admin()),
-- correta para a chamada pública. Mas fn_funcao_custo_hora AGREGA o custo-hora por GRUPO: ela varre as fichas de
-- TODAS as empresas do mesmo group_id (SECURITY DEFINER, de propósito acima da RLS) e monta cada ficha por
-- fn__mao_obra_ficha_json. Chamar fn_divisor_salario_hora ali reimporia a guarda e QUEBRARIA a agregação quando
-- uma empresa-irmã do grupo não estiver na lista direta do usuário. Por isso o montador usa um helper interno
-- (service_role, sem auth.uid()) que faz a MESMA conta legal+override, sem a guarda de acesso — a guarda de
-- empresa continua nas RPCs de entrada (fn_mao_obra_listar/_historico) e a agregação de grupo segue intencional.
--
-- RD-107 §2 (regra legal é PARÂMETRO, nunca número cravado): nada é cravado — o divisor vem da tabela por vigência.
-- RD-38: conferido no dado — erp_param_divisor_salario_hora tem as 3 faixas (220/210/200); 0 override confirmado
-- hoje; erp_mao_obra_custo NÃO tem coluna divisor_salario_hora (por isso a injeção é necessária).
-- Sem ALTER/DROP de estrutura e sem tocar dado de cliente.

-- 1) Helper interno (service_role, sem guarda de acesso): mesma conta de fn_divisor_salario_hora.
CREATE OR REPLACE FUNCTION public.fn__divisor_salario_hora_vigente(p_company_id uuid, p_data date DEFAULT CURRENT_DATE)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT LEAST(
    -- legal vigente na competência; fallback 220 (praxe atual, nunca nulo)
    COALESCE((SELECT divisor FROM public.erp_param_divisor_salario_hora
               WHERE p_data >= vigencia_inicio AND (vigencia_fim IS NULL OR p_data <= vigencia_fim)
               ORDER BY vigencia_inicio DESC LIMIT 1), 220),
    -- override confirmado da empresa (mais favorável = o MENOR); ausente → repete o legal
    COALESCE((SELECT min(divisor) FROM public.erp_param_divisor_salario_hora_empresa
               WHERE company_id = p_company_id AND confirmado = true AND p_data >= vigencia_inicio),
             COALESCE((SELECT divisor FROM public.erp_param_divisor_salario_hora
                        WHERE p_data >= vigencia_inicio AND (vigencia_fim IS NULL OR p_data <= vigencia_fim)
                        ORDER BY vigencia_inicio DESC LIMIT 1), 220))
  )
$function$;

REVOKE ALL ON FUNCTION public.fn__divisor_salario_hora_vigente(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__divisor_salario_hora_vigente(uuid, date) TO service_role;

-- 2) O montador da ficha injeta o divisor vigente (único ponto; vale para as 3 RPCs de custo).
CREATE OR REPLACE FUNCTION public.fn__mao_obra_ficha_json(p_ficha_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT to_jsonb(k) || jsonb_build_object(
           'componentes', COALESCE((
             SELECT jsonb_agg(to_jsonb(x) - ARRAY['ficha_id', 'company_id', 'created_at'] ORDER BY x.ordem, x.created_at)
               FROM erp_mao_obra_componente x WHERE x.ficha_id = k.id), '[]'::jsonb),
           -- RD-107 · EC 141: divisor do salário-hora por VIGÊNCIA (220→210→200), ou o override confirmado da
           -- empresa quando mais favorável. Ausente na tabela; injetado aqui para o cálculo aplicá-lo.
           'divisor_salario_hora', public.fn__divisor_salario_hora_vigente(k.company_id, CURRENT_DATE))
    FROM erp_mao_obra_custo k WHERE k.id = p_ficha_id
$function$;

REVOKE ALL ON FUNCTION public.fn__mao_obra_ficha_json(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn__mao_obra_ficha_json(uuid) TO service_role;
