-- P&M · Z2 RENTABILIDADE REAL · item (1) — custo/hora REAL da FOLHA como SUGESTÃO na equipe da agência.
--
-- O CEO quer o custo/hora REAL de cada pessoa (folha + encargos ÷ horas úteis), e não um valor digitado
-- "no olho", porque é a BASE da margem por job. A folha já calcula esse custo/hora em fn_rh_quadro_base.
--
-- POR QUE SUGESTÃO (e não substituição automática silenciosa): a equipe da agência (agency_equipe) só
-- guarda user_id + nome; a folha (fn_rh_quadro_base) chaveia por CPF/matrícula. NÃO existe ponte de
-- identidade (CPF) entre os dois no banco (profiles sem cpf; rh_pessoa_complemento sem user_id). O único
-- casamento possível hoje é por NOME dentro da empresa. Trocar o custo/hora de TODA a equipe por um
-- palpite de nome, em núcleo-financeiro, seria perigoso (atribuir o salário de uma pessoa a outra). Então
-- esta fatia entrega o valor da folha como SUGESTÃO VISÍVEL, com a origem (competência) à vista: o gestor
-- vê "a folha indica R$ X/h" e decide adotar com um clique (gravação humana, auditável pela via normal de
-- salvar). Casamento ambíguo (dois na folha com o mesmo nome) NÃO sugere nada — nunca adivinha.
--   · fatia seguinte (fora deste PR, aguarda coordenação escalada): semear a folha da DEMO-002 de forma
--     reset-safe (depende do dono do fn_demo_reset) e, havendo ponte de CPF, a substituição automática.
--
-- LGPD (igual ao fn_pm_equipe_custos): o custo/hora é derivado do salário — só recebe quem pode ver salário
-- (fn__mao_obra_pode_ver_individual), guardado por company_id, com o acesso registrado em
-- pm_equipe_custo_acesso_log. Expõe só o custo/hora (nunca o salário bruto).
--
-- ADITIVA e idempotente: função NOVA (CREATE OR REPLACE), REVOKE anon, GRANT authenticated/service_role,
-- e as linhas de "?" (RD-95). Não altera estrutura, RLS, nem dado de cliente.

CREATE OR REPLACE FUNCTION public.fn_pm_equipe_folha_sugestao(p_company_id uuid)
RETURNS TABLE(id uuid, nome text, custo_hora_folha numeric, competencia date, origem_folha text, ambiguo boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE v_comp date; v_n int;
BEGIN
  -- guarda de empresa (mesma do fn_pm_equipe_custos)
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND p_company_id NOT IN (SELECT public.get_user_company_ids()) THEN
    RAISE EXCEPTION 'Sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  -- LGPD: só quem vê salário recebe o custo/hora derivado
  IF NOT public.fn__mao_obra_pode_ver_individual(p_company_id) THEN
    RETURN;
  END IF;
  -- competência mais recente da folha; sem folha nenhuma não há o que sugerir
  SELECT max(f.competencia) INTO v_comp FROM folha_competencia f WHERE f.company_id = p_company_id;
  IF v_comp IS NULL THEN
    RETURN;
  END IF;
  -- registra o acesso (derivado de salário), igual ao fn_pm_equipe_custos
  IF auth.uid() IS NOT NULL THEN
    SELECT count(*) INTO v_n FROM agency_equipe e WHERE e.company_id = p_company_id AND e.excluido_em IS NULL;
    INSERT INTO pm_equipe_custo_acesso_log (company_id, user_id, membros) VALUES (p_company_id, auth.uid(), v_n);
  END IF;

  RETURN QUERY
  WITH eq AS (
    SELECT e.id, e.nome,
           lower(public.f_unaccent(btrim(regexp_replace(e.nome, '\s+', ' ', 'g')))) AS nn
    FROM agency_equipe e
    WHERE e.company_id = p_company_id AND e.excluido_em IS NULL
  ),
  q AS (
    SELECT lower(public.f_unaccent(btrim(regexp_replace(r.nome, '\s+', ' ', 'g')))) AS nn, r.custo_hora
    FROM fn_rh_quadro_base(p_company_id, v_comp) r
    WHERE r.custo_hora IS NOT NULL AND r.custo_hora > 0
  ),
  qa AS (
    SELECT nn, count(*) AS n, max(custo_hora) AS ch FROM q GROUP BY nn
  )
  SELECT eq.id, eq.nome,
    CASE WHEN qa.n = 1 THEN round(qa.ch, 2) END AS custo_hora_folha,
    v_comp AS competencia,
    CASE WHEN qa.n IS NULL THEN 'sem_folha'
         WHEN qa.n > 1 THEN 'ambiguo'
         ELSE 'folha' END AS origem_folha,
    COALESCE(qa.n > 1, false) AS ambiguo
  FROM eq
  LEFT JOIN qa ON qa.nn = eq.nn;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_pm_equipe_folha_sugestao(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pm_equipe_folha_sugestao(uuid) TO authenticated, service_role;

-- "?" (RD-95) do bloco de sugestão da folha no editor de membro
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('pm.equipe.custo_folha', '/dashboard/pm/equipe', 'Equipe', 'Custo/hora pela folha',
   'Não precisa preencher: quando a pessoa tem folha de pagamento lançada na empresa, o sistema mostra aqui o custo/hora REAL dela (salário + encargos ÷ horas do mês) e a competência usada. Clique em "Usar valor da folha" para adotar.',
   'Deixa o custo/hora da margem igual ao custo real da folha, sem digitar "no olho" — a margem por job fica fiel.',
   'A folha de 11/2025 indica R$ 48,50/h para a Designer; um clique passa esse valor para o custo/hora dela.',
   'Esperar que apareça para todo mundo: só aparece quando o nome do membro casa, sem ambiguidade, com um nome da folha da empresa. Se houver dois na folha com o mesmo nome, o sistema não sugere (para não trocar o custo de uma pessoa pela de outra).',
   'pm', 7, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
