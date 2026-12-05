-- Viagens · Hub Projetos — "Tipo de despesa" no lançamento do cupom (CEO 01/12). ADITIVA: só a ajuda "?" do campo novo
-- (RD-95). O campo salva em erp_viagem_lancamento.tipo_despesa (coluna já existente) — nenhuma mudança de estrutura.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status) VALUES
 ('projetos.viagem.lanc_tipo_despesa', '/dashboard/projetos/viagens', 'Lançamento', 'Tipo de despesa',
  'O que foi este gasto da viagem: hospedagem, refeição, EPI, utensílios/ferramentas, manutenção, imprevisto, diária, pedágio, estacionamento, material de obra ou outras.',
  'Classifica cada despesa da viagem para controle e relatório por tipo, separado da conta contábil (categoria). Abastecimento entra sempre como combustível.',
  'Hospedagem · R$ 180,00 (diária do colaborador na obra).',
  'Deixar em branco: a despesa fica sem tipo e não aparece separada no controle por tipo de gasto.', 'projetos', 25, 'publicado')
ON CONFLICT (chave) DO NOTHING;
