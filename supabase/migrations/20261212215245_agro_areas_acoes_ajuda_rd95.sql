-- RD-95 · Agro › Áreas (/dashboard/agro/areas): a auditoria de 10/12 apontou a tela com
-- ação/indicador sem "?". Os campos de formulário já têm ajuda; faltavam a AÇÃO em lote
-- "Atribuir linha aos N selecionados" e o INDICADOR "Rateio calculado". Esta migration
-- semeia as duas chaves; a mesma PR de tela adiciona os <AjudaCampo chave="..."> correspondentes.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.areas.atribuir_linha_acao',
   '/dashboard/agro/areas',
   'Agro',
   'Atribuir linha às áreas selecionadas',
   'Depois de marcar as áreas (uma a uma ou por uso) e escolher a linha de negócio ao lado, este botão grava essa linha em todas as áreas marcadas de uma vez.',
   'Aloca em lote as áreas a uma linha de negócio, que é o que alimenta o rateio por área (ha) entre as linhas.',
   'Ex.: marcar 12 pastagens, escolher a linha "Pecuária" e clicar — as 12 passam a pertencer a "Pecuária".',
   'Clicar sem escolher a linha ao lado: deixe "— não alocada (comum) —" só se quiser remover a alocação das áreas marcadas.',
   'agro', 8, 'publicado'),
  ('agro.areas.rateio_calculado',
   '/dashboard/agro/areas',
   'Agro',
   'Rateio calculado',
   'Nada a preencher aqui: é o resultado. Mostra o percentual de cada linha de negócio segundo o driver escolhido (área, UA, receita ou headcount).',
   'Confere, antes de usar no custo e no resultado, como o rateio será distribuído entre as linhas — o percentual é sempre calculado do driver, nunca digitado.',
   'Ex.: driver "Área (ha)": Pecuária 800 ha ÷ 1.000 ha = 80%; Lavoura 200 ÷ 1.000 = 20%.',
   'Esperar editar o percentual à mão: para mudar, altere a base (áreas alocadas, receita ou headcount) ou o driver — o cálculo refaz sozinho.',
   'agro', 9, 'publicado')
ON CONFLICT (chave) DO NOTHING;
