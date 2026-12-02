-- P&M · Tela 128 (Briefings) · req a615b1d2 · RD-95 "?".
-- "Briefing gerado a partir da conversa do cliente ... e já sugere o planejamento."
-- A geração a partir da conversa (api/pm/briefing/da-conversa) passa a devolver tambem o PLANEJAMENTO
-- sugerido (etapas na ordem, do briefing a entrega). Esta migration so ACRESCENTA o "?" desse painel novo,
-- para a tela nao entregar indicador sem ajuda. O painel em si chega no front (mesma PR).
--
-- Aditiva/idempotente: upsert pela propria chave; nao toca nenhuma linha existente. Sem impacto em dado de
-- cliente (a tabela de ajuda e catalogo global do produto). RLS/anon da erp_ajuda_campo ja definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.briefing.planejamento_sugerido', '/dashboard/pm/briefings', 'Briefings · Ações',
   'Planejamento sugerido',
   'Não se preenche: a IA sugere as etapas, na ordem, a partir das peças e prazos que apareceram na conversa. Ele já entra no texto do briefing — você confere e edita antes de salvar.',
   'Mostra o caminho do trabalho (do briefing à entrega) sem você montar do zero: por onde começar, o que aprovar com o cliente, produzir, revisar e publicar. Acelera do briefing ao planejamento do mês.',
   'Para uma campanha de Dia das Crianças: 1. Aprovar conceito com o cliente · 2. Produzir os 3 posts · 3. Revisar e ajustar · 4. Publicar e medir.',
   'Tratar o planejamento como fixo: ele é sugestão a partir da conversa — ajuste as etapas e os prazos ao combinar com o cliente.',
   'pm', 16, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
