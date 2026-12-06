-- GE › Financeiro › Permutas V2 — FATIA 7 (parte 2): importar a planilha atual do fichário.
-- A tela ganha o painel "Conferir / importar planilha", onde o usuário COLA a planilha atual da
-- construtora (do Excel/Sheets), vê a PRÉVIA das linhas reconhecidas e um RELATÓRIO DE DIVERGÊNCIAS
-- (soma das linhas × total declarado na planilha × o que o sistema já tem), e então importa os
-- abatimentos reconhecidos de uma vez (cada linha vira um movimento pela RPC guardada fn_permuta_movimento_add;
-- o sistema recalcula as unidades pela cotação do índice — é assim que o fichário fecha centavo a centavo).
-- Esta migration só adiciona os "?" (RD-95) do novo painel. ADITIVA e idempotente: linhas em erp_ajuda_campo.
-- Não altera dado de cliente, nenhuma estrutura/RLS/função.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.importar.abrir','/dashboard/gestao-empresarial/permutas','Fichário','Conferir / importar planilha',
   'Clique para abrir o painel onde você cola a planilha atual do fichário desta permuta.',
   'Permite migrar a planilha que a construtora já mantém para o sistema, conferindo antes se os números fecham.',
   'Trazer para o sistema o fichário da unidade 1601 que hoje está só no Excel.',
   'Usar este painel para cadastrar o contrato — ele serve só para os abatimentos (pagamentos) já lançados na planilha; o contrato e o índice são definidos no cadastro da permuta.',
   'gestao_empresarial',341,1,'publicado'),
  ('ge.permutas.importar.colar','/dashboard/gestao-empresarial/permutas','Fichário','Planilha (colar)',
   'Cole aqui as linhas da planilha copiadas do Excel/Sheets. Uma linha por abatimento, com as colunas Data, Tipo, Valor, Nota e (opcional) Unidades.',
   'O sistema lê cada linha, reconhece as colunas e mostra a prévia — sem precisar salvar arquivo.',
   '15/03/2025<TAB>Material<TAB>12.500,00<TAB>NF 1234<TAB>9,604231',
   'Colar imagem ou PDF — cole o TEXTO das células (selecione na planilha e Ctrl+C). Datas e valores no padrão brasileiro (15/03/2025 e 12.500,00).',
   'gestao_empresarial',342,1,'publicado'),
  ('ge.permutas.importar.total_declarado','/dashboard/gestao-empresarial/permutas','Fichário','Total em unidades declarado na planilha',
   'Opcional: informe o total em unidades que a planilha declara (o número final do fichário atual).',
   'O sistema compara esse total com a soma das linhas coladas e avisa se não fecha — é o erro mais comum do fichário manual.',
   '293,785013',
   'Informar o valor em R$ no lugar das unidades — aqui é o total em UNIDADES do índice.',
   'gestao_empresarial',343,1,'publicado'),
  ('ge.permutas.importar.divergencia','/dashboard/gestao-empresarial/permutas','Fichário','Relatório de divergências',
   'Leia o resumo antes de importar: quantas linhas foram reconhecidas, a soma dos valores e das unidades, e as diferenças.',
   'Mostra onde a planilha manual não fecha — com o total declarado e com o que o sistema já calculou — para você corrigir antes de trazer os dados.',
   '"A soma das linhas (293,78 un.) não fecha com o total declarado (294,00 un.): diferença 0,21 un."',
   'Importar com divergência em aberto — confira e corrija a planilha primeiro; o sistema recalcula as unidades pela cotação do índice, então pequenas diferenças de arredondamento do fichário manual são esperadas.',
   'gestao_empresarial',344,1,'publicado'),
  ('ge.permutas.importar.confirmar','/dashboard/gestao-empresarial/permutas','Fichário','Importar abatimentos reconhecidos',
   'Clique para lançar de uma vez os abatimentos reconhecidos na prévia. Linhas com erro são puladas.',
   'Cada linha vira um movimento da permuta pela via normal (a mesma do "Lançar"), e o sistema recalcula as unidades pela cotação do índice de cada data.',
   'Importar os 24 pagamentos da planilha da unidade 1601 de uma vez.',
   'Clicar duas vezes — ao terminar, confira o extrato; para desfazer uma linha errada, use o "×" do movimento. Importa só o que está reconhecido na prévia.',
   'gestao_empresarial',345,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
