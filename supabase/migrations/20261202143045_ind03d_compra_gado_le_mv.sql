-- IND 03 (d) / IND 04 #1 — BI da Planta (/dashboard/industrial/bi-planta) abria em ~6–10 s e falhava na 1ª carga.
-- Causa: fn_ind_compra_gado lia o JSON CRU de ind_atak_fato (f.raw->>'...'), com cast de texto e comparação de
-- DATA_MOVTO como string sobre dezenas de milhares de linhas a cada abertura do painel.
-- Correção: passa a ler a MV tratada public.bi_compra_gado_item_mv (#6516) — a mesma fonte da tela de Compra —,
-- onde `dia` já é date e os campos já estão extraídos/normalizados. Sem parse de JSON por linha.
--
-- NÚMEROS IDÊNTICOS (RD-38): a MV é mais ampla (inclui COD_TIPO_MV 'T255' e produto ENGORDA e NÃO descarta
-- STATUS 'C'), então os MESMOS filtros da leitura antiga ficam aqui: tmv IN ('T231','T234'), produto ILIKE '%ABATE%',
-- status <> 'C'. Única diferença visível: `cidade` agora vem com initcap (igual à tela de Compra), não altera
-- contagem/soma. Prova na FRIOESTE (nov/2026), filtros replicados sobre a MV vs. sobre o JSON cru:
--   cabeças 1.187 · kg 283.468 · valor R$ 6.345.478,83 · produtores 236  (idêntico nos dois lados).
-- Função só de LEITURA (STABLE), mantém assinatura, retorno, guarda de empresa e SECURITY DEFINER.
-- Regra Pdois (company 36b69d77-...): zero impacto — não escreve e a Pdois não é industrial.

CREATE OR REPLACE FUNCTION public.fn_ind_compra_gado(p_company_id uuid, p_de date, p_ate date)
 RETURNS TABLE(origem text, dia date, produtor_cod text, produtor text, cidade text, categoria text, sexo text, nota10 boolean, cabecas numeric, kg numeric, valor numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Ramo ATAK: lê a MV tratada bi_compra_gado_item_mv em vez do JSON cru de ind_atak_fato.
  -- Outro ERP: novo SELECT com as mesmas colunas, UNION ALL.
  SELECT 'atak'::text,
    m.dia,
    m.cf,
    m.produtor,
    m.cidade,
    m.produto,
    m.sexo,
    m.nota10,
    m.qaux,
    m.qpri,
    m.valor
  FROM public.bi_compra_gado_item_mv m
  WHERE m.company_id = p_company_id
    -- guarda de empresa (multi-tenant): SECURITY DEFINER ignora RLS e o UUID da empresa não é segredo.
    AND (p_company_id IN (SELECT public.get_user_company_ids()) OR public.is_admin())
    -- mesmos filtros da leitura antiga do JSON cru (a MV é mais ampla):
    AND m.tmv IN ('T231', 'T234')
    AND m.produto ILIKE '%ABATE%'
    AND coalesce(m.status, '') <> 'C'
    AND m.dia BETWEEN p_de AND p_ate
$function$;

REVOKE ALL ON FUNCTION public.fn_ind_compra_gado(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ind_compra_gado(uuid, date, date) TO authenticated, service_role;
