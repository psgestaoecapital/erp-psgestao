-- Indústria · "Lançar produção do dia" · CRUD completo (RD-98) · tarefa 8b73ea60 (Dev 4 = auditor_pdca_2)
-- Tela /dashboard/industrial/producao-dia ganha EDITAR e EXCLUIR nos lançamentos do modo próprio
-- (fonte='proprio' = "Lançado aqui"). As linhas conectadas (fonte='conectado', vindas do sistema de
-- produção) permanecem SÓ LEITURA. O backend já está na main: fn_prod_producao_dia_corrigir e
-- fn_prod_producao_dia_excluir (#8499). Esta migration é SÓ a ajuda RD-95 ("?") da nova coluna de ações.
-- ADITIVA e idempotente (ON CONFLICT DO NOTHING). RD-52: arquivo em supabase/migrations + PR, acima do
-- tip da main (20261212190245) e dentro de agora+2 dias; faixa do agente nos segundos (:45).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'industria', 'publicado'
FROM (VALUES
 ('industria.producao_dia.acoes', 'Lançar produção do dia',
  'Corrigir / excluir',
  'Nada a preencher — são as ações de cada lançamento: Corrigir abre o lançamento nos campos acima para você alterar; Excluir remove o lançamento (exclusão rastreável, mantém a trilha de quem e quando).',
  'Permite arrumar um erro de digitação ou tirar um lançamento duplicado sem precisar refazer o dia. Só os lançamentos feitos aqui (modo próprio) podem ser corrigidos ou excluídos; o que vem do sistema de produção é só leitura e muda na origem.',
  'Lançou 1.200 kg onde era 1.020: clique em Corrigir, ajuste a quantidade e salve. Lançou o mesmo item duas vezes: Excluir a duplicata.',
  'Tentar corrigir/excluir um lançamento que veio do sistema de produção: não é permitido (corrija na origem). Excluir é definitivo na lista — confira antes de confirmar.',
  17, '/dashboard/industrial/producao-dia')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
