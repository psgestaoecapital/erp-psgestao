-- RD-95: "?" do seletor "Estado do item" (4 níveis) da Vistoria da revenda.
-- req 0f51c3d6 (tela 6 · Vistoria · "Estado do item em 4 níveis").
-- Catálogo de ajuda — aditivo e idempotente.
-- Code: auditor_pdca_1
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES (
  'revenda.vistoria.estado_item',
  '/dashboard/revenda/veiculo/[id]/vistoria',
  'Revenda',
  'Estado do item',
  'Classifique cada item em um dos 4 níveis: OK (nada a fazer), DESGASTE (gasto natural, segue sem reparo), REPARO (precisa de conserto) ou TROCA (precisa substituir). OK e DESGASTE já avançam para o próximo item; REPARO e TROCA abrem o campo para descrever e lançar o gasto previsto.',
  'Padroniza o diagnóstico da vistoria e alimenta o custo de recondicionamento: só itens em REPARO ou TROCA viram linha de gasto previsto do veículo. Os 4 níveis mantêm o laudo comparável entre avaliadores.',
  'Marcar o pneu como TROCA abre o campo "O que precisa?" e o gasto previsto; marcar o estofado como DESGASTE registra o item sem custo e avança.',
  'Usar REPARO/TROCA sem informar o gasto previsto deixa o custo do veículo subestimado. DESGASTE não é defeito: não gera reparo.',
  'revenda_veiculos',
  0
)
ON CONFLICT (chave) DO NOTHING;
