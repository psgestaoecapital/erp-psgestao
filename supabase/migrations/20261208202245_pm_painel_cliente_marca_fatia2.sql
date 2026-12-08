-- P&M · Tela 122 · Painel do cliente (white-label) · req 10bb6cf1 · FATIA 2
-- Eng. Chefe (rodada 39, 06/12): a MARCA do cliente no painel. O cabeçalho passa a mostrar a identidade do
-- próprio cliente — logo e cor do kit da marca (fn_agency_marca_ler, que já existe) — e ganha um "modo
-- apresentação" que amplia a marca e esconde os filtros para mostrar ao cliente. Sem logo salvo, cai num
-- monograma na cor da marca; sem kit, o painel segue mostrando os números (nada inventado, RD-38).
--
-- 100% ADITIVA e IDEMPOTENTE: só semeia 2 chaves novas de ajuda de campo (RD-95) para os dois controles novos
-- da tela (a seção "Marca do cliente" e o botão "Modo apresentação"). Nenhuma função/tabela/RPC/rota nova ou
-- alterada; nenhum UPDATE/DELETE em dado de cliente; a leitura da marca usa a fn_agency_marca_ler existente
-- (SECURITY DEFINER, guarda de empresa, GRANT authenticated).

INSERT INTO erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.painel_cliente.marca', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Marca do cliente',
   'Não preenche aqui: a logo e as cores vêm do kit da marca do cliente (aba Marca do cadastro do cliente).',
   'Deixa o painel com a cara do cliente (white-label): mostra a logo e a cor da marca dele no cabeçalho. Sem logo salvo, aparece um monograma na cor da marca; sem kit, o cabeçalho usa a cor padrão do sistema.',
   'Café Serra Azul aparece com a logo e o verde da marca no topo do painel.',
   'A logo só aparece depois de cadastrada no kit da marca; enquanto não houver, o painel usa o monograma — não é erro.',
   'pm', 8, 'publicado'),
  ('pm.painel_cliente.apresentacao', '/dashboard/pm/painel-cliente', 'Painel do cliente', 'Modo apresentação',
   'Não preenche: é um botão que liga/desliga a vista de apresentação.',
   'Amplia a marca do cliente e esconde os filtros, para você mostrar o painel ao cliente numa reunião ou em tela cheia sem distração. Clique de novo para voltar e trocar o cliente ou o período.',
   'Ligar o modo apresentação antes de mostrar os resultados do mês ao cliente.',
   'Com o modo ligado os filtros somem; para trocar de cliente ou período, saia da apresentação primeiro.',
   'pm', 9, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  status = EXCLUDED.status;
