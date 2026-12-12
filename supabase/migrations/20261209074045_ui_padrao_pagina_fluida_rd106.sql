-- UP-C1 (RD-106 · Eng. Chefe 07/12) — LARGURA DE PÁGINA FLUIDA.
-- Medido no Chrome 07/12 (monitor 2133px, main 1908px): as telas no casco PaginaPremium param em 1440px e deixam
-- faixas brancas enormes nos monitores largos. A decisão do Eng. Chefe é: página fluida 100% com TETO de 2400px
-- (acima disso centraliza), em vez do limite fixo de 1440px. As margens laterais seguem iguais (32px/16px).
--
-- Base legal (RD-104/RD-106, tier lei): decisão de produto/UX do Eng. Chefe por delegação do CEO. Sem impacto
-- fiscal/tributário, financeiro de cliente, permissão ou LGPD.
-- ADITIVA (RD-55): INSERE uma versão NOVA (v3) do padrão, copiando TODOS os tokens da v2 e trocando SÓ
-- larguras.pagina_max (1440 -> 2400). Não altera nenhum outro token (cores, fontes, margens, raios, semáforo…),
-- não toca dado de empresa, financeiro, fiscal nem RLS. A tabela ui_padrao_tela é config global do design system,
-- versionada por `vigente` (índice parcial único ui_padrao_tela_vigente_unica) — a troca de vigência é o mecanismo
-- da própria tabela. Idempotente (NOT EXISTS versao=3).
-- Faixa de migration :45 (desenvolvedor_4_g opera na faixa :45–:54). Acima da última da main; dentro de agora + 2 dias.

-- v3 vigente: copia os tokens da v2 e troca larguras.pagina_max para 2400 (teto). Idempotente (NOT EXISTS versao=3).
INSERT INTO public.ui_padrao_tela (versao, vigente, notas, tokens)
SELECT
  3,
  false,  -- inserido como NÃO vigente; a troca de vigência acontece abaixo, numa transação só
  'UP-C1 (Eng. Chefe 07/12): largura de página fluida — larguras.pagina_max 1440 -> 2400 (teto; acima centraliza). '
  || 'Nenhum outro token alterado. Resolve as faixas brancas em monitores largos nas telas do casco PaginaPremium.',
  jsonb_set(v2.tokens, '{larguras,pagina_max}', '2400'::jsonb)
FROM public.ui_padrao_tela v2
WHERE v2.versao = 2
  AND NOT EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 3);

-- Troca de vigência em um passo só (respeita o índice parcial único de uma linha vigente).
UPDATE public.ui_padrao_tela SET vigente = (versao = 3)
WHERE versao IN (2, 3)
  AND EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 3);
