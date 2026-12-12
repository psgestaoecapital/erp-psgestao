-- ============================================================
-- PS EHS · M4 Ergonomia (NR-17 e NR-36) · AEP — Avaliação Ergonômica Preliminar
-- Code: aud8claudeps
-- FATIA 2 (A TELA): esta migração só ACRESCENTA o que a tela da AEP precisa —
--   (1) a chave de ajuda (RD-95) do cabeçalho da página
--       /dashboard/ehs/ergonomia; as chaves dos campos já entraram na #8993;
--   (2) o registro da tela em system_screens (catálogo de monitoramento),
--       para a entrega "contar" (o usuário enxerga a tela no menu do EHS).
-- A tela (src/app/dashboard/ehs/ergonomia/page.tsx) chama as RPCs da #8993
-- (fn_ehs_ergonomia_aep_listar / _salvar / _inativar / _item_salvar / _item_excluir),
-- SECURITY DEFINER com guarda por empresa. Fecha o requisito do blueprint
-- 8957f40b (AEP: checklist por posto) — por isso a PR traz "Atende: req 8957f40b".
--
-- ADITIVA (RD-94.1 c): só INSERT idempotente (WHERE NOT EXISTS), sem DDL de
-- estrutura, sem UPDATE/DELETE em dado de cliente. Genérico (RD-108), sem
-- nome de terceiro (RD-100). Valor legal não cravado (RD-107).

-- ------------------------------------------------------------
-- 1) Ajuda de campo (RD-95) — cabeçalho da tela da AEP
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.ergonomia.pagina', '/dashboard/ehs/ergonomia', 'Ergonomia — AEP por posto (NR-17 / NR-36)',
   'Monte aqui a Avaliação Ergonômica Preliminar (AEP) de cada posto de trabalho: o checklist dos pontos verificados, o resultado preliminar e se o posto precisa de um estudo ergonômico completo (AET).',
   'Atende a NR-17 (ergonomia) e a NR-36 (frigoríficos). A AEP prioriza quais postos vão para o AET. O nível de risco fica "a confirmar" até a avaliação do profissional responsável (nunca cravado).',
   'AEP do posto "Montagem — esteira 2", setor Produção, com 4 pontos verificados.',
   'Concluir a AEP sem rever os pontos com o profissional responsável.', 'ehs', 0)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 2) Catálogo de telas (system_screens) — a tela M4 ergonomia no EHS
-- ------------------------------------------------------------
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento)
SELECT '/dashboard/ehs/ergonomia', 'ehs',
       'PS EHS · Ergonomia — AEP por posto (NR-17 / NR-36)',
       'Avaliação Ergonômica Preliminar por posto de trabalho (NR-17 / NR-36): cabeçalho por posto, checklist de pontos verificados por fator ergonômico, resultado preliminar e indicação de AET (estudo completo).',
       'compliance', 'parcial', 'alta'
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/ehs/ergonomia'
);
