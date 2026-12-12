-- ============================================================
-- PS EHS · EHS-L1 · M5 Fatores psicossociais (NR-1 cap. 1.5) · RD-107
-- Code: aud8claudeps
-- FATIA 3 (A TELA): esta migração só ACRESCENTA o que a tela M5 precisa —
--   (1) duas chaves de ajuda (RD-95) que faltavam para a tela
--       /dashboard/ehs/psicossocial (cabeçalho da página e indicador do
--       resultado por grupo); as demais chaves já entraram na #8961;
--   (2) o registro da tela em system_screens (catálogo de monitoramento),
--       para a entrega "contar" (o usuário enxerga a tela no menu do EHS).
-- A tela em si (src/app/dashboard/ehs/psicossocial/page.tsx) chama as RPCs
-- já publicadas nas #8961/#8965 (questionário config + coleta anônima +
-- resultado só por grupo com piso de anonimato). NENHUM dado pessoal entra
-- aqui: é só ajuda de campo + catálogo.
--
-- ADITIVA (RD-94.1 c): só INSERT idempotente (WHERE NOT EXISTS), sem DDL de
-- estrutura, sem UPDATE/DELETE em dado de cliente. Genérico (RD-108), sem
-- nome de terceiro (RD-100).

-- ------------------------------------------------------------
-- 1) Ajuda de campo (RD-95) — chaves novas da tela M5
-- ------------------------------------------------------------
INSERT INTO public.erp_ajuda_campo
  (chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT v.chave, v.rota, v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum, v.vertical, v.ordem, 1, 'publicado'
FROM (VALUES
  ('ehs.psicossocial.pagina', '/dashboard/ehs/psicossocial', 'Fatores psicossociais (NR-1)',
   'Monte aqui o questionário de fatores psicossociais da NR-1 (cap. 1.5) e leia o resultado por grupo (setor/GHE). O trabalhador responde por link/QR, sem login e sem guardar identidade.',
   'Atende a NR-1 cap. 1.5 (fatores psicossociais no PGR). O resultado nunca é por pessoa: só por grupo, e só quando o grupo tem o mínimo de respostas (anonimato · LGPD).',
   'Avaliação de fatores psicossociais — 2027.1, aplicada por setor.',
   'Tentar identificar quem respondeu — o sistema não guarda e não mostra resposta individual.', 'ehs', 10),
  ('ehs.psicossocial.grupo_resultado', '/dashboard/ehs/psicossocial', 'Resultado por grupo',
   'Veja a média de cada fator psicossocial por grupo (setor/GHE). Abaixo do mínimo de respostas, o grupo aparece como "aguardando respostas".',
   'Mostra onde estão os fatores críticos sem expor ninguém: o resultado só abre quando o grupo atinge o mínimo (anonimato por grupo · LGPD).',
   'Produção: Sobrecarga e metas 4,2 · Jornada 3,1 — 6 respostas.',
   'Esperar ver nomes ou respostas individuais — só existe a média do grupo.', 'ehs', 11)
) AS v(chave, rota, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
WHERE NOT EXISTS (SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave);

-- ------------------------------------------------------------
-- 2) Catálogo de telas (system_screens) — a tela M5 no EHS
-- ------------------------------------------------------------
INSERT INTO public.system_screens (rota, area, titulo, descricao_funcional, modulo, estado_real, prioridade_monitoramento)
SELECT '/dashboard/ehs/psicossocial', 'ehs',
       'PS EHS · Fatores psicossociais (NR-1)',
       'Questionário psicossocial validado e anônimo (NR-1 cap. 1.5): configuração por empresa e leitura do resultado só por grupo (setor/GHE) com piso de anonimato (mínimo de respostas).',
       'compliance', 'parcial', 'alta'
WHERE NOT EXISTS (
  SELECT 1 FROM public.system_screens s WHERE s.rota = '/dashboard/ehs/psicossocial'
);
