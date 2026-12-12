-- RD-95: "?" no campo de descrição do item (peça/serviço) do Diagnóstico da Oficina.
-- Aditiva e idempotente: só acrescenta a chave de ajuda; não altera dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'oficina.diagnostico.item_descricao',
  '/dashboard/oficina/diagnostico',
  'Diagnóstico da Oficina',
  'Qual peça ou serviço',
  'O nome da peça ou do serviço deste item do laudo. Digite como o cliente entende (ex.: "pastilha de freio dianteira", "troca de óleo"), não só o código.',
  'É o texto que vai para o orçamento, para a aprovação do cliente e para a OS: descreve o que será feito ou trocado neste item.',
  'Serviço: "Alinhamento e balanceamento". Peça: "Pastilha de freio dianteira".',
  'Deixar em branco ou pôr só o código da peça — o cliente não reconhece o item e demora a aprovar.',
  'oficina',
  26,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;
