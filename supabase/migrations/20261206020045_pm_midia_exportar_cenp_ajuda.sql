-- P&M · Mídia / PI (tela 117) · req cc482b87/2a8b05d7 — exportação CENP-Meios "a homologar".
-- A tela de Mídia ganha o botão "Exportar (CENP-Meios)", que baixa a planilha dos PIs no leiaute das Normas-Padrão
-- de compra de mídia. Marcada "a homologar": o arquivo já traz os campos que a CENP-Meios pede, mas o layout ainda
-- não passou pela homologação do meio. Esta migration é SÓ o "?" (RD-95) da ação nova — aditiva e idempotente, sem
-- tocar tabela, função, RLS nem dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('pm.midia.pi.exportar_cenp','/dashboard/pm/midia','PI','Exportar (CENP-Meios)',
  'Botão que baixa a planilha dos pedidos de inserção da empresa no leiaute CENP-Meios (Normas-Padrão de compra de mídia).',
  'Levar os PIs para a prestação de contas de mídia sem redigitar: veículo, praça, formato, período, valores e o título a pagar na GE saem já organizados.',
  'Exporta os PIs da empresa selecionada; o arquivo sai marcado "a homologar".',
  'Tratar o arquivo como já homologado pelo meio: o layout ainda está em homologação — confira antes de enviar.',
  'pm',18,'publicado')
ON CONFLICT (chave) DO NOTHING;
