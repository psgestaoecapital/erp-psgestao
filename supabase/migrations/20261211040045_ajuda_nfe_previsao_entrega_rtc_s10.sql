-- c-tela (RTC · Decreto 13.194/2026 art. 11, §10) — ajuda RD-95 do campo "Previsão de entrega" da NF-e avulsa.
-- Aditiva e idempotente: só semeia (ou atualiza o texto de) a chave de ajuda usada pelo novo campo em
-- src/app/dashboard/fiscal/nfe/remessa/RemessaClient.tsx. A validação do prazo (≤ limite de dias) já existe no
-- banco em fn_fiscal_entrega_previsao_validar (migration da banda c). Não altera dado de cliente nem estrutura.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, vertical, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
VALUES (
  'fiscal.nfe_avulsa.previsao_entrega',
  '/dashboard/fiscal/nfe/remessa',
  'NF-e avulsa',
  'fiscal',
  4,
  'Previsão de entrega',
  'A data prevista para a mercadoria chegar ao destinatário. Campo opcional: deixe em branco quando a entrega for imediata ou você não quiser informar uma previsão.',
  'Registra a previsão de entrega da operação. O sistema confere o limite de dias entre a emissão da nota e a entrega previsto no art. 11, §10 do Decreto 13.194/2026; acima do limite a emissão é bloqueada para a nota não sair em desacordo com a norma.',
  'Nota emitida hoje com entrega prevista para daqui a 30 dias.',
  'Informar uma previsão muito distante (acima do limite da norma) e tentar emitir: reduza a previsão ou emita a nota mais perto da entrega.'
)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota,
  grupo = EXCLUDED.grupo,
  vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem,
  rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo,
  erro_comum = EXCLUDED.erro_comum,
  atualizado_em = now();
