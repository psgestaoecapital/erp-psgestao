-- RADAR Eng. Chefe 06/12 (frigorífico, cliente Frioeste) — lacuna no blueprint vivo da Indústria:
-- rendimento de carcaça/desossa POR LOTE e por corte CONTRA O PADRÃO (gap essencial).
-- A tela 60 "Rendimento por origem e por corte" (/dashboard/produtividade/mapa) já tem os 8
-- requisitos de rendimento genérico (origem, corte, mix, padrão, produtividade, sugestão por
-- histórico), mas o rendimento só é comparado por dia/turno/período — nunca POR LOTE. Ligamos a
-- dimensão de lote a essa mesma tela, como o RADAR pediu ("ligue aos requisitos de rendimento
-- genérico"). Registra a NECESSIDADE no blueprint antes da PR de tela; o desenho é nosso (RD-96),
-- sem nome de terceiros nem de pessoas (RD-100).
-- Aditiva e idempotente: INSERT com guarda NOT EXISTS pela chave natural (vertical, tela_num, requisito).
-- Não toca linha existente, não apaga nada, sem UPDATE/DELETE. Tabela global de blueprint (sem company_id).
-- Code: code-desenvolvedor-3

INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline
FROM (VALUES
  ('industria', 60, 'Rendimento por origem e por corte (árvore de desmontagem)', '/dashboard/produtividade/mapa',
   'Rendimento por LOTE de desossa, e não só agregado por dia/turno: cada lote de carcaça/matéria-prima que entra na desossa calcula o rendimento real de cada corte e o compara com o rendimento padrão da origem, mostrando o desvio em kg e em %, com rastro do lote de origem até os cortes que saíram dele. [RADAR Eng. Chefe 06/12 · frigorífico Frioeste]',
   'regra', 'essencial', 'ausente'),
  ('industria', 60, 'Rendimento por origem e por corte (árvore de desmontagem)', '/dashboard/produtividade/mapa',
   'Alerta de desvio de rendimento por lote: lote cujo rendimento real de um corte fica fora da faixa do padrão (limite configurável por origem/corte) é sinalizado para conferência, com motivo, turno e posto, e entra no painel de perdas para investigação. [RADAR Eng. Chefe 06/12 · frigorífico Frioeste]',
   'guard', 'essencial', 'ausente')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
