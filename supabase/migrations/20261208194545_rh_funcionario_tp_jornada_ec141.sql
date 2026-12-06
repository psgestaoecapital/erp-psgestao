-- RH / Folha · eSocial · RADAR RD-107 · EC 141/2026 (fim da escala 6x1) · tpJornada POR FUNCIONÁRIO (fatia 2)
-- Norma: EC 141/2026 + NT eSocial S-1.3 nº 08/2026 (24/11/2026) · comunicado eSocial "Fim da escala 6x1".
-- Continuação da fatia 1 (#7915, migration 20261208153045): aquela criou o CATÁLOGO NACIONAL do domínio
-- tpJornada (public.esocial_tp_jornada + fn_esocial_tp_jornada_listar). Esta fatia 2 (banco) dá ao
-- CADASTRO DO FUNCIONÁRIO um lugar para guardar o tpJornada do vínculo e as RPCs de ler/gravar com o aviso
-- da EC 141 — a tela (selector por data + "?" + aviso) vem em PR separada (CEO 29/11: tela numa PR, banco em outra).
--
-- Host do tpJornada: decisão do Eng. Chefe (caixa, msg addd42ce 06/12 21:26 "cadastro do funcionário"):
-- coluna aditiva em public.compliance_funcionarios (cadastro de funcionário já existente, com company_id,
-- data_admissao, vinculo_tipo, cbo). NÃO cria entidade nova; NÃO troca código de ninguém (RD-107: a escolha
-- do código é SEMPRE do cliente; o sistema informa, nunca induz a erro).
--
-- REGRA LEGAL (parametrizada no catálogo, não cravada aqui): a partir de 16/12/2026 só valem 2,7,9,13..19;
-- 3,4,5,6 encerram em 15/12/2026; 13..19 iniciam em 01/12/2026. Prazo para informar no S-2206: 15/01/2027.
-- "precisa_ajuste" = o código atual deixa de valer em 16/12/2026 (vigencia_fim do catálogo <= 2026-12-15).
--
-- PROVA (RD-38, lido no banco ANTES desta migration):
--   * to_regclass('public.esocial_tp_jornada')                           -> existe (fatia 1 na main);
--   * coluna compliance_funcionarios.tp_jornada                           -> NÃO existe (column_name ausente);
--   * to_regproc('public.fn_rh_funcionario_jornada_obter')               -> NULL;
--   * to_regproc('public.fn_rh_funcionario_jornada_definir')             -> NULL;
--   * guarda de empresa padrão da tabela = get_user_company_ids() (policies compliance_funcionarios_*).
--   Runtime BEGIN..ROLLBACK (statement_timeout curto) rodado na produção: ADD COLUMN + CREATE OR REPLACE das
--   duas funções + obter/definir num funcionário DEMO devolvem o esperado; ROLLBACK (nada gravado).
--
-- SEGURANÇA:
--   * ADITIVA e IDEMPOTENTE: ADD COLUMN IF NOT EXISTS; funções CREATE OR REPLACE NOVAS. Nenhuma troca de
--     estrutura em objeto existente além do acréscimo de colunas; nenhum dado de cliente é alterado.
--   * A tabela compliance_funcionarios tem salário (salario_base): NÃO concedo SELECT/UPDATE direto à role
--     authenticated (ela já não tem grant de coluna — todo acesso é por função). As novas colunas seguem a
--     mesma regra: leitura/escrita só pelas RPCs SECURITY DEFINER abaixo, que NÃO expõem salário.
--   * Funções SECURITY DEFINER com search_path fixo; validam empresa (get_user_company_ids) e o id recebido;
--     EXECUTE só authenticated/service_role; REVOKE anon, PUBLIC.
--   * RD-100: nenhum nome de sistema de terceiro.

-- ── 1) Colunas aditivas no cadastro do funcionário ───────────────────────────────────────────────────
ALTER TABLE public.compliance_funcionarios
  ADD COLUMN IF NOT EXISTS tp_jornada             text,
  ADD COLUMN IF NOT EXISTS tp_jornada_atualizado_em  timestamptz,
  ADD COLUMN IF NOT EXISTS tp_jornada_atualizado_por uuid;

COMMENT ON COLUMN public.compliance_funcionarios.tp_jornada IS
  'Código do domínio tpJornada do eSocial (S-1.3 NT 08/2026, grupo horContratual, S-2200/S-2206). Referencia public.esocial_tp_jornada(codigo). NULL = ainda não informado. EC 141/2026: 3,4,5,6 deixam de valer em 16/12/2026. A escolha é do cliente (RD-107).';
COMMENT ON COLUMN public.compliance_funcionarios.tp_jornada_atualizado_em IS
  'Quando o tpJornada do funcionário foi definido/alterado pela última vez (eSocial EC 141/2026).';
COMMENT ON COLUMN public.compliance_funcionarios.tp_jornada_atualizado_por IS
  'auth.uid() de quem definiu/alterou o tpJornada do funcionário.';

-- ── 2) Leitura: tpJornada atual do funcionário + aviso da EC 141 ──────────────────────────────────────
--   Guarda de empresa: o funcionário tem de pertencer (empregadora OU tomadora) a uma empresa do usuário.
--   Devolve o código atual, a descrição/vigência do catálogo, se está vigente HOJE e se PRECISA DE AJUSTE
--   (código que deixa de valer em 16/12/2026) com o prazo do S-2206.
CREATE OR REPLACE FUNCTION public.fn_rh_funcionario_jornada_obter(p_funcionario_id uuid)
RETURNS TABLE(
  funcionario_id uuid,
  nome_completo  text,
  data_admissao  date,
  tp_jornada     text,
  descricao      text,
  vigencia_inicio date,
  vigencia_fim   date,
  vigente_hoje   boolean,
  precisa_ajuste boolean,
  prazo_s2206    date,
  base_legal     text,
  aviso          text,
  atualizado_em  timestamptz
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
    j.vigencia_inicio,
    j.vigencia_fim,
    CASE WHEN f.tp_jornada IS NULL THEN NULL
         ELSE (j.vigencia_inicio IS NULL OR j.vigencia_inicio <= current_date)
          AND (j.vigencia_fim    IS NULL OR j.vigencia_fim    >= current_date)
    END AS vigente_hoje,
    (f.tp_jornada IS NOT NULL AND j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15') AS precisa_ajuste,
    CASE WHEN (f.tp_jornada IS NOT NULL AND j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15')
         THEN DATE '2027-01-15' END AS prazo_s2206,
    j.base_legal,
    CASE
      WHEN f.tp_jornada IS NULL THEN 'tpJornada ainda não informado. Informe o tipo de jornada do vínculo (eSocial EC 141/2026).'
      WHEN f.tp_jornada IS NOT NULL AND j.codigo IS NULL THEN 'Código ' || f.tp_jornada || ' não consta no catálogo eSocial vigente — confira.'
      WHEN j.vigencia_fim IS NOT NULL AND j.vigencia_fim <= DATE '2026-12-15'
        THEN 'Este tipo de jornada (' || f.tp_jornada || ') deixa de ser aceito em 16/12/2026 (EC 141/2026). É preciso informar o novo tpJornada no S-2206 até 15/01/2027.'
      ELSE NULL
    END AS aviso,
    f.tp_jornada_atualizado_em
  FROM public.compliance_funcionarios f
  LEFT JOIN public.esocial_tp_jornada j ON j.codigo = f.tp_jornada
  WHERE f.id = p_funcionario_id
    AND (f.company_id IN (SELECT get_user_company_ids())
         OR f.empresa_tomadora_id IN (SELECT get_user_company_ids()));
$fn$;
REVOKE ALL ON FUNCTION public.fn_rh_funcionario_jornada_obter(uuid) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_funcionario_jornada_obter(uuid) TO authenticated, service_role;

-- ── 3) Escrita: define o tpJornada do funcionário (escolha do cliente) ────────────────────────────────
--   Guarda: só a empresa EMPREGADORA (company_id) pode gravar. Valida o código contra o catálogo (ativo).
--   Aceita NULL para limpar. NÃO bloqueia código que expira (3..6): a escolha é do cliente; o aviso informa.
CREATE OR REPLACE FUNCTION public.fn_rh_funcionario_jornada_definir(
  p_funcionario_id uuid,
  p_tp_jornada     text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_company uuid;
  v_cod     text := NULLIF(btrim(p_tp_jornada), '');
BEGIN
  SELECT f.company_id INTO v_company
  FROM public.compliance_funcionarios f
  WHERE f.id = p_funcionario_id
    AND f.company_id IN (SELECT get_user_company_ids());
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'Funcionário não encontrado nesta empresa ou sem permissão.'
      USING ERRCODE = '42501';
  END IF;

  IF v_cod IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.esocial_tp_jornada j WHERE j.codigo = v_cod AND j.ativo) THEN
    RAISE EXCEPTION 'Tipo de jornada % não existe no catálogo eSocial.', v_cod
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.compliance_funcionarios
     SET tp_jornada = v_cod,
         tp_jornada_atualizado_em  = now(),
         tp_jornada_atualizado_por = auth.uid(),
         updated_at = now()
   WHERE id = p_funcionario_id;

  RETURN (SELECT to_jsonb(o) FROM public.fn_rh_funcionario_jornada_obter(p_funcionario_id) o);
END;
$fn$;
REVOKE ALL ON FUNCTION public.fn_rh_funcionario_jornada_definir(uuid, text) FROM anon, PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_rh_funcionario_jornada_definir(uuid, text) TO authenticated, service_role;
