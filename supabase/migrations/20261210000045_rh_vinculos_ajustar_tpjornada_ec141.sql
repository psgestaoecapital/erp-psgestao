-- RH / Folha · eSocial · RADAR RD-107 · EC 141/2026 (fim da escala 6x1) · RELATÓRIO "vínculos a ajustar" (fatia 3 · banco)
-- Norma: EC 141/2026 + NT eSocial S-1.3 nº 08/2026 (24/11/2026) · comunicado eSocial "Fim da escala 6x1".
-- Fonte oficial (transcrita pelo Eng. Chefe, caixa msg e18cc5a1):
--   https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-08-2026/index.html
--
-- Continuação das fatias 1 (#7915, catálogo public.esocial_tp_jornada) e 2 (#7975, coluna
-- compliance_funcionarios.tp_jornada + fn_rh_funcionario_jornada_obter/_definir). Esta fatia 3 (banco) entrega o
-- RELATÓRIO "vínculos a ajustar" pedido na tarefa: empresa → funcionários cujo tpJornada deixa de valer em
-- 16/12/2026 (códigos 3, 4, 5, 6), para o cliente saber quem precisa reinformar o S-2206 até 15/01/2027.
-- A tela (lista por empresa + "?" EC 141) vem em PR separada (CEO 29/11: tela numa PR, banco em outra).
--
-- REGRA LEGAL (parametrizada no catálogo, NÃO cravada aqui — RD-107 item 2): "precisa_ajuste" = o funcionário
-- tem um tpJornada cujo registro no catálogo tem vigencia_fim <= 2026-12-15 (ou seja, 3/4/5/6 pela EC 141/2026).
-- O relatório apenas INFORMA; nunca troca o código de ninguém (RD-107: a escolha é do cliente, não induzir a erro).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.esocial_tp_jornada')                  -> existe (fatia 1 na main);
--   * coluna compliance_funcionarios.tp_jornada                 -> existe (fatia 2 na main);
--   * to_regproc('public.fn_rh_vinculos_ajustar_resumo')        -> NULL (função nova);
--   * to_regproc('public.fn_rh_vinculos_ajustar_listar')        -> NULL (função nova);
--   * compliance_funcionarios = 433 linhas (405 ativas) — tabela pequena, sem varredura pesada.
--   Runtime BEGIN..ROLLBACK (statement_timeout curto) na produção: num funcionário DEMO Indústria
--   (b0700000-0000-4000-a000-000000000005) com tp_jornada='3', o resumo marca qtd_precisa_ajuste=1 e o listar
--   devolve a linha com prazo_s2206 = 2027-01-15; ROLLBACK (nada gravado).
--
-- SEGURANÇA:
--   * compliance_funcionarios tem salário (salario_base): estas funções NÃO expõem salário — só nome, admissão,
--     tpJornada e textos do catálogo.
--   * Funções SECURITY DEFINER, STABLE, search_path fixo; guarda por empresa (get_user_company_ids) e validam o
--     id de empresa recebido; EXECUTE só authenticated/service_role; REVOKE anon, PUBLIC.
--   * ADITIVA e IDEMPOTENTE: só CREATE OR REPLACE de funções NOVAS. Nenhuma DDL em objeto existente, nenhum dado
--     de cliente alterado.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Resumo por empresa: quantos vínculos precisam reinformar o tpJornada (EC 141/2026) ────────────────
--   Só funcionários ATIVOS (data_demissao via coluna ativo). Guarda: empresas do usuário.
CREATE OR REPLACE FUNCTION public.fn_rh_vinculos_ajustar_resumo()
RETURNS TABLE(
  company_id          uuid,
  razao_social        text,
  nome_fantasia       text,
  qtd_ativos          bigint,
  qtd_com_tp_jornada  bigint,
  qtd_precisa_ajuste  bigint,
  qtd_sem_tp_jornada  bigint,
  prazo_s2206         date
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT
    c.id,
    c.razao_social,
    c.nome_fantasia,
    count(*) FILTER (WHERE f.ativo) AS qtd_ativos,
    count(*) FILTER (WHERE f.ativo AND f.tp_jornada IS NOT NULL) AS qtd_com_tp_jornada,
    count(*) FILTER (WHERE f.ativo AND f.tp_jornada IS NOT NULL
                       AND j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15') AS qtd_precisa_ajuste,
    count(*) FILTER (WHERE f.ativo AND f.tp_jornada IS NULL) AS qtd_sem_tp_jornada,
    DATE '2027-01-15' AS prazo_s2206
  FROM public.companies c
  JOIN public.compliance_funcionarios f ON f.company_id = c.id
  LEFT JOIN public.esocial_tp_jornada j ON j.codigo = f.tp_jornada
  WHERE c.id IN (SELECT get_user_company_ids())
  GROUP BY c.id, c.razao_social, c.nome_fantasia
  ORDER BY qtd_precisa_ajuste DESC, c.razao_social;
$fn$;
REVOKE ALL ON FUNCTION public.fn_rh_vinculos_ajustar_resumo() FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_vinculos_ajustar_resumo() TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_rh_vinculos_ajustar_resumo() IS
  'eSocial EC 141/2026: resumo por empresa dos vínculos cujo tpJornada (3,4,5,6) deixa de valer em 16/12/2026 e precisa ser reinformado no S-2206 até 15/01/2027. Não expõe salário; guarda por get_user_company_ids().';

-- ── 2) Lista dos vínculos a ajustar de UMA empresa (os que precisam reinformar o S-2206) ─────────────────
--   p_apenas_precisa_ajuste = true (padrão): só os 3/4/5/6; false: todos os ativos com tpJornada informado.
CREATE OR REPLACE FUNCTION public.fn_rh_vinculos_ajustar_listar(
  p_company_id            uuid,
  p_apenas_precisa_ajuste boolean DEFAULT true
)
RETURNS TABLE(
  funcionario_id uuid,
  nome_completo  text,
  data_admissao  date,
  tp_jornada     text,
  descricao      text,
  vigencia_fim   date,
  precisa_ajuste boolean,
  prazo_s2206    date,
  base_legal     text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  SELECT
    f.id,
    f.nome_completo,
    f.data_admissao,
    f.tp_jornada,
    j.descricao,
    j.vigencia_fim,
    (j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15') AS precisa_ajuste,
    CASE WHEN (j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15')
         THEN DATE '2027-01-15' END AS prazo_s2206,
    j.base_legal
  FROM public.compliance_funcionarios f
  JOIN public.esocial_tp_jornada j ON j.codigo = f.tp_jornada
  WHERE f.company_id = p_company_id
    AND f.company_id IN (SELECT get_user_company_ids())
    AND f.ativo
    AND f.tp_jornada IS NOT NULL
    AND (NOT p_apenas_precisa_ajuste
         OR (j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15'))
  ORDER BY (j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15') DESC,
           f.nome_completo;
$fn$;
REVOKE ALL ON FUNCTION public.fn_rh_vinculos_ajustar_listar(uuid, boolean) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_vinculos_ajustar_listar(uuid, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.fn_rh_vinculos_ajustar_listar(uuid, boolean) IS
  'eSocial EC 141/2026: lista os funcionários ativos de uma empresa cujo tpJornada precisa ser reinformado no S-2206 (códigos 3,4,5,6 que encerram em 15/12/2026). Não expõe salário; guarda por get_user_company_ids().';
