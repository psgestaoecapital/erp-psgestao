-- UP-A1 (CEO 07/12) — Padrão de tela PS: a ESTRUTURA (sidebar/lateral) passa de marrom para VERDE PS.
--   • cores.estrutura        '#3D2314' → '#14532D' (verde PS)
--   • cores.estrutura_texto  NOVO '#F0FDF4' (texto sobre a estrutura; antes o front cravava #FAF7F2)
--   • cores.estrutura_hover  NOVO '#166534' (hover dos itens da lateral)
-- O ATIVO continua no destaque dourado (cores.destaque #C8941A) — não muda aqui.
--
-- Base legal (RD-104/RD-106, tier lei): decisão de produto/UX do CEO (07/12). Sem impacto fiscal/tributário,
-- financeiro de cliente, permissão ou LGPD. A tabela ui_padrao_tela é CONFIG GLOBAL de design system (versionada
-- por `vigente`, índice parcial único de uma linha vigente) — não é dado de empresa nem de cliente.
-- ADITIVA (RD-55): INSERE uma versão NOVA (v3) copiando TODOS os tokens da vigente e MESCLANDO só as 3 chaves de
-- `cores` acima. Idempotente (NOT EXISTS versao=3). O conjunto "Escuro" do usuário continua podendo sobrescrever.
-- Faixa de migration :45 (desenvolvedor_5_g opera na faixa :45–:54). Acima da última da main; dentro de agora + 2 dias.
--
-- CONTRASTE: texto #F0FDF4 sobre a estrutura #14532D ≈ 10:1 (muito acima de AA). Hover #166534 mantém o texto claro legível.

-- v3 vigente: copia os tokens da vigente atual e mescla as 3 chaves novas em `cores`.
INSERT INTO public.ui_padrao_tela (versao, vigente, notas, tokens)
SELECT
  3,
  false,  -- inserido como NÃO vigente; a troca de vigência acontece abaixo, numa transação só
  'UP-A1 (CEO 07/12): estrutura (sidebar) vira verde PS (#14532D) + chaves novas cores.estrutura_texto (#F0FDF4) e '
  || 'cores.estrutura_hover (#166534); paleta default cores.graficos premium com verde PS na 1a serie. '
  || 'Ativo segue no dourado (cores.destaque) e o semaforo nao muda. Nenhum outro token foi alterado.',
  (atual.tokens
    || jsonb_build_object(
         'cores',
         (atual.tokens -> 'cores')
           || jsonb_build_object(
                'estrutura',       '#14532D',
                'estrutura_texto', '#F0FDF4',
                'estrutura_hover', '#166534',
                -- UP-A1 parte 3: paleta default dos gráficos premium com verde PS na 1ª série (semáforo não muda).
                'graficos',        jsonb_build_array('#14532D','#C8941A','#4A6FA5','#A65A3C','#4F7A68','#6B5B73','#8B6914','#5A3A24')
              )
       )
  )
FROM public.ui_padrao_tela atual
WHERE atual.vigente
  AND NOT EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 3);

-- Troca de vigência em um passo só (respeita o índice parcial único de uma linha vigente).
UPDATE public.ui_padrao_tela SET vigente = (versao = 3)
WHERE EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 3)
  AND (versao = 3 OR vigente);
