-- Hub de Projetos · Quantitativo (tela 336) — textos do "?" (RD-95) da coluna Compra, da ação Definir embalagem e do
-- aviso de orçamento sem serviços do catálogo (pedido do CEO em 11/12/2026, visita à Tryo Gessos).
-- Só dado, aditivo e idempotente: não cria/altera tabela, função, RLS nem toca dado de cliente. Sem nome de
-- sistema de terceiros (RD-100).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.col_compra', 45, 'Compra',
    'Não se preenche: mostra quanto comprar em unidades inteiras (caixas, sacos, rolos, peças, placas). Quando o material é vendido em embalagem, o sistema arredonda para cima; a sobra é o que fica além do que a obra usa.',
    'É a lista de compra: a quantidade da conta (que pode dar 0,13 caixa) vira o que você de fato compra (1 caixa). Alimenta a separação no estoque e o pedido ao fornecedor.',
    'Parafuso: a obra usa 0,13 caixa → Compra 1 CX (sobra 0,87). Placa ST 1,20 × 1,80: a obra usa 95 m² → com a embalagem PLACA de 2,16 m², Compra 44 PLACA.',
    'Material vendido por metro ou m² (perfil, placa) fica sem compra até você definir a embalagem: toque em "Definir embalagem" na linha.'),
  ('projetos.quantitativo.acao_embalagem', 46, 'Definir embalagem',
    'Informe como você compra este material: o nome da embalagem (PLACA, BARRA, CX, BD, ROL) e quantas unidades da conta vêm em cada uma. Fica salvo no cadastro do produto e vale para os próximos quantitativos.',
    'Converte a quantidade da conta (m², metro, kg) em embalagens inteiras para a compra. Depois de salvar, gere o quantitativo de novo para recalcular.',
    'Perfil canaleta vendido em barra de 3 m: embalagem BARRA, 3 metros por barra → 176 m viram 59 BARRA.',
    'Inverter a conta: o número é quantas unidades da conta cabem em UMA embalagem (2,16 m² por placa), não quantas placas há no metro quadrado.'),
  ('projetos.quantitativo.embalagem_unidade', 47, 'Embalagem de compra',
    'Nome curto da embalagem em que o fornecedor vende: PLACA, BARRA, CX, BD (balde), SC (saco), ROL (rolo), PC (peça).',
    'Aparece na coluna Compra e na lista que vai para o fornecedor e para o estoque.',
    'Placa de gesso: PLACA. Massa em balde de 25 kg: BD.',
    'Usar a unidade da conta (M2, MTS) como embalagem: aí nada muda — a embalagem é como você compra, não como mede.'),
  ('projetos.quantitativo.embalagem_fator', 48, 'Quanto vem em cada embalagem',
    'Quantas unidades da conta (a unidade mostrada na linha) vêm em UMA embalagem. Número maior que zero; use vírgula para decimais.',
    'O sistema divide a quantidade da obra por este número e arredonda para cima, dando quantas embalagens comprar e quanto sobra.',
    'Placa 1,20 × 1,80 m = 2,16 (m² por placa). Perfil em barra de 3 m = 3 (metros por barra).',
    'Digitar a área da obra ou o preço: aqui vai só o conteúdo de uma embalagem.'),
  ('projetos.quantitativo.aviso_sem_itens', 49, 'Orçamento sem serviços do catálogo',
    'Não se preenche: o aviso aparece quando o orçamento escolhido não tem serviços do catálogo (forro, drywall, tabica…) com quantidade. Abra o orçamento, inclua os serviços com as medidas e volte para gerar.',
    'O quantitativo nasce da composição de cada serviço do catálogo; orçamento só com valor total, sem serviços, não tem o que calcular.',
    'Orçamento com "Forro estruturado ST 88 m²" e "Tabica 120 m" gera placas, perfis, parafusos, massa e horas de gesseiro.',
    'Lançar o orçamento só com o valor total ou com itens digitados à mão fora do catálogo: o quantitativo fica vazio.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave
);
