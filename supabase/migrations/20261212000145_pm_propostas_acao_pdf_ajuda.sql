-- P&M · Propostas (tela 4 · req b12a82b1 "Enviar ao cliente: PDF/link/aceite") — "?" (RD-95) da ação PDF da proposta.
-- Code: desenvolvedor_5_g.
-- A tela já tinha link de aceite e WhatsApp; faltava o PDF para enviar/arquivar. O botão PDF é novo (ação), então
-- cadastra a chave de ajuda. Aditivo: só texto em erp_ajuda_campo, idempotente (ON CONFLICT chave). Sem RLS, sem
-- dado de cliente. RD-52: arquivo + PR, acima da última da main (20261211195145), dentro de agora + 2 dias.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/propostas', 'pm', 'publicado'
FROM (VALUES
 ('pm.propostas.acao_pdf', 'Propostas · Ação', 'PDF',
  'Clique para baixar um PDF da proposta (itens, valores, condição de pagamento e validade) com o cabeçalho da empresa.',
  'Gera um documento pronto para enviar ou arquivar, sem o cliente precisar entrar no sistema; o aceite continua pelo link.',
  'Baixar o PDF da proposta de redes sociais e anexar no e-mail ao cliente.',
  'Usar a impressão do navegador: este botão gera o arquivo direto, sem travar a aba; para o cliente ACEITAR, use o Link de aceite.',
  40)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
