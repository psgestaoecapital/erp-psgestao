-- RD-95: três indicadores/ações da Matriz de Conformidade (EHS) ganham "?" (ajuda de campo).
-- Tela: /dashboard/ehs/matriz. Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).
-- 1) Cores da célula (status do documento) — legenda das bolinhas coloridas.
-- 2) Ação "Não se aplica" (dispensar a cobrança de um documento) no modal da célula.
-- 3) Ação "Fazer upload / Substituir" o documento no modal da célula.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.matriz.status_celula',
   '/dashboard/ehs/matriz',
   'Matriz de Conformidade',
   'Cores da célula (status)',
   'Não preenche: a cor de cada bolinha mostra a situação daquele documento para aquela pessoa.',
   'Dá a leitura rápida da conformidade por documento: verde = válido; amarelo = vencendo; vermelho = vencido; cinza = não emitido; símbolo riscado = não se aplica (dispensado).',
   'Ex.: uma linha com muitas bolinhas vermelhas é quem está com mais documentos vencidos; comece por ela.',
   'Ler só pela cor e esquecer o prazo: clique na bolinha para ver as datas de emissão e validade e quantos dias faltam para vencer.',
   'compliance', 10, 'publicado'),
  ('ehs.matriz.acao_nao_se_aplica',
   '/dashboard/ehs/matriz',
   'Matriz de Conformidade',
   'Não se aplica (dispensar)',
   'Use quando aquele documento realmente não é exigido para a pessoa, para parar de cobrá-lo. Abre um campo de motivo (opcional, mas recomendado).',
   'Tira a cobrança de um documento que não faz sentido para o cargo/função, sem deixar a célula marcada como pendente para sempre.',
   'Ex.: dispensar "CNH" de quem não dirige, com o motivo "função não exige condução de veículo".',
   'Dispensar o documento errado: confira o nome do documento no topo do modal antes de confirmar; se errar, use "Reativar cobrança" para voltar atrás.',
   'compliance', 11, 'publicado'),
  ('ehs.matriz.acao_upload',
   '/dashboard/ehs/matriz',
   'Matriz de Conformidade',
   'Fazer upload / Substituir',
   'Envie o arquivo do documento (PDF ou imagem) para a pessoa. "Substituir" troca o arquivo atual por uma versão nova.',
   'Anexa o documento à ficha do funcionário e atualiza o status da célula (as datas de emissão e validade passam a valer para o cálculo de vencimento).',
   'Ex.: enviar o ASO novo ao substituir o anterior faz a bolinha voltar a verde até a próxima validade.',
   'Enviar o arquivo na célula de outra pessoa ou de outro documento: confira o nome da pessoa e do documento no topo do modal antes de anexar.',
   'compliance', 12, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
