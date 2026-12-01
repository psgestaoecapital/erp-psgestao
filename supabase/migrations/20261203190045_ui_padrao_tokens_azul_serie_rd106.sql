-- RD-106 (DECISÃO Eng. Chefe 30/11 21:40) — Tokens de cor NOVOS no padrão de tela PS:
--   • --ps-azul       (informativo/neutro);
--   • --ps-serie-1..6 (gráficos e status por categoria), a partir da identidade PS (espresso, dourado + 4 tons sóbrios).
-- O Dev 4 (Indústria) e as telas da P&M dependem desses tokens para trocar cores cravadas (#2F5AA8, #4A6FA5, …).
--
-- Base legal (RD-104): decisão de produto/UX do Eng. Chefe por delegação do CEO (RD-106, tier lei). Sem impacto
-- fiscal/tributário, financeiro de cliente, permissão ou LGPD.
-- ADITIVA (RD-55): INSERE uma versão NOVA (v2) do padrão; mantém TODOS os valores já existentes (não muda borda,
-- fundo, destaque, semáforo, fontes, larguras…). Só ACRESCENTA as chaves cores.azul / cores.serie / cores.azul_escuro
-- / cores.serie_escuro. Não toca dado de cliente, financeiro, fiscal nem RLS. A tabela ui_padrao_tela é config global
-- de design system (versionada por `vigente`), não é dado de empresa — a troca de vigência é o mecanismo da própria
-- tabela (índice parcial único ui_padrao_tela_vigente_unica).
-- Faixa de migration :45 (aud8claudeps opera na faixa :45–:54). Acima da última da main; dentro de agora + 2 dias.
--
-- CONTRASTE (pedido do Eng. Chefe): os valores CLAROS (cores.azul / cores.serie, aplicados hoje) têm contraste AA
--   (≥ 4.5:1) sobre a superfície real do tema padrão (--ps-superficie = #FFFFFF):
--     --ps-azul    #2F5AA8  6.7:1      --ps-serie-1 #5A3A24 (espresso)      10.2:1
--     --ps-serie-2 #8B6914 (dourado)   5.1:1      --ps-serie-3 #4F7A68 (sálvia)        4.9:1
--     --ps-serie-4 #4A6FA5 (ardósia)   5.1:1      --ps-serie-5 #A65A3C (terracota)     5.1:1
--     --ps-serie-6 #6B5B73 (ametista sóbria) 6.2:1
--   Os valores ESCUROS (cores.azul_escuro / cores.serie_escuro) ficam REGISTRADOS aqui como paleta pronta para quando
--   a própria --ps-superficie passar a escurecer com o modo (hoje ela segue #FFFFFF mesmo em data-modo=escuro, a menos
--   que o usuário escolha cores próprias); têm contraste AA sobre uma superfície escura típica (#161614). Enquanto a
--   superfície do namespace --ps não trocar com o modo, só os valores CLAROS são publicados (ver src/theme/ui-padrao.ts).

-- v2 vigente: copia os tokens da v1 e MESCLA (||) as chaves novas em `cores`. Idempotente (NOT EXISTS versao=2).
INSERT INTO public.ui_padrao_tela (versao, vigente, notas, tokens)
SELECT
  2,
  false,  -- inserido como NÃO vigente; a troca de vigência acontece abaixo, numa transação só
  'RD-106 (Eng. Chefe 30/11): acrescenta cores.azul (informativo) e cores.serie-1..6 (categóricas, identidade PS). '
  || 'Valores claros com contraste AA sobre #FFFFFF; paleta escura registrada (azul_escuro/serie_escuro) para quando a '
  || 'superfície --ps trocar com o modo. Nenhum token anterior foi alterado.',
  (v1.tokens
    || jsonb_build_object(
         'cores',
         (v1.tokens -> 'cores')
           || jsonb_build_object(
                'azul',         '#2F5AA8',
                'serie',        jsonb_build_array('#5A3A24','#8B6914','#4F7A68','#4A6FA5','#A65A3C','#6B5B73'),
                'azul_escuro',  '#7FA8E0',
                'serie_escuro', jsonb_build_array('#C89B7A','#E0B84E','#7FB3A0','#8FADD8','#D4947A','#A99BB0')
              )
       )
  )
FROM public.ui_padrao_tela v1
WHERE v1.versao = 1
  AND NOT EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 2);

-- Troca de vigência em um passo só (respeita o índice parcial único de uma linha vigente).
UPDATE public.ui_padrao_tela SET vigente = (versao = 2)
WHERE versao IN (1, 2)
  AND EXISTS (SELECT 1 FROM public.ui_padrao_tela WHERE versao = 2);
