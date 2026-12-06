-- P&M · tela 134 (Ganho de produtividade por IA) — fundação do banco da marca "feita com IA / sem IA" por peça.
-- Requisito (blueprint, ESSENCIAL, ausente): medir o ganho real de produtividade por IA inclui marcar cada peça
-- final como "feita com IA / sem IA", para comparar o esforço das peças feitas com e sem IA (meta 4–5×, CEO).
-- Companheira da PR de tela (front) — "banco numa PR, tela em outra" (CEO 29/11). Aditiva, nullable e idempotente.
-- Segurança (RD-94.1 aditiva): agency_job_peca_final já tem RLS ligada (policy por empresa) e NENHUM grant a
-- anon/PUBLIC; uma coluna nullable nova herda essa guarda e não cria acesso novo. Não toca dado de cliente real.

ALTER TABLE public.agency_job_peca_final
  ADD COLUMN IF NOT EXISTS feita_com_ia boolean;

COMMENT ON COLUMN public.agency_job_peca_final.feita_com_ia IS
  'Marca da peça final: true = produzida com apoio de IA (estúdio), false = feita sem IA, NULL = não informado. '
  'Base para medir o ganho de produtividade por IA (tela 134 · Produtividade 5×).';

-- RD-95: ajuda ("?") da marca, semeada em migration para a PR de tela só referenciar a chave.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
VALUES
  ('pm.estudio.peca_feita_ia', '/dashboard/pm/estudio', 'Estúdio', 'pm',
   'Feita com IA',
   'Marque quando a peça foi produzida com apoio de IA (geração da arte, variação ou legenda). Deixe desmarcado quando foi feita sem IA.',
   'Mede o ganho real de produtividade por IA: comparar o tempo das peças feitas com IA e sem IA mostra quanto a IA acelerou a entrega (meta 4–5×, no painel de produtividade).',
   'Uma arte de feed gerada no estúdio a partir da peça-mestre → marcada como "feita com IA".',
   'Marcar como "feita com IA" uma peça feita 100% à mão: o indicador de ganho por IA fica distorcido.',
   10)
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, vertical = EXCLUDED.vertical, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, ordem = EXCLUDED.ordem,
  versao = public.erp_ajuda_campo.versao + 1, atualizado_em = now();
