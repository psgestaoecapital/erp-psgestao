-- RD-95 · "?" do bloco "Resumo da semana (IA)" do Cockpit da obra (blueprint §329).
-- Aditiva e idempotente: insere a chave de ajuda se ainda não existir (unique em chave). Não altera estrutura,
-- RLS nem dado de cliente — é texto de ajuda do catálogo.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status, atualizado_em, criado_em)
VALUES (
  'projetos.cockpit.resumo_semana',
  '/dashboard/projetos/obras/[id]/cockpit',
  'Cockpit da obra',
  'Resumo da semana (IA)',
  'Nada a preencher: ao clicar em "Gerar resumo", o sistema envia à IA apenas os números desta obra que já estão na tela (avanço físico × prazo, orçado/contratado/pago/pendente, margem, etapas atrasadas, ações abertas e pendências). Nenhum dado pessoal é enviado e nada é gravado.',
  'Dá, em 3 a 5 observações curtas, uma leitura da situação da obra com o número que sustenta cada ponto e uma ação sugerida — para o gestor entender num relance onde a obra está (avanço × prazo, estouro de custo, atrasos, pendências) sem cruzar os blocos na mão.',
  'Ex.: "Execução atrás do prazo — físico 40% contra 58% de tempo decorrido; reforce as etapas atrasadas." · "Custo realizado já em 92% do previsto com 70% de avanço; revise os próximos lançamentos."',
  'Estranhar o resultado curto ou o aviso de poucos dados: a IA só comenta o que existe na obra. Lance orçamento, custos e o avanço das etapas para o resumo ficar mais rico. O custo de IA só é contabilizado quando você clica em "Gerar resumo".',
  'projetos',
  905,
  1,
  'publicado',
  now(),
  now()
)
ON CONFLICT (chave) DO NOTHING;
