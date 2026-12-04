-- P&M · Tela 128 (Briefings) · req 4934fb45 · fatia 3 (front) · RD-95 "?".
-- O painel lateral de contexto do briefing (BriefingContexto) passa a ler fn_pm_datas_comemorativas (#7428):
-- datas comemorativas do SEGMENTO do cliente nos próximos 90 dias, cada uma já com uma sugestão de pauta.
-- Esta migration só ACRESCENTA o "?" desse painel, para a tela não entregar indicador sem ajuda (RD-95).
--
-- Aditiva/idempotente: upsert pela própria chave; não toca nenhuma linha existente. Sem impacto em dado de
-- cliente (a tabela de ajuda é catálogo global do produto). RLS/anon da erp_ajuda_campo já definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.briefing.datas_comemorativas', '/dashboard/pm/briefings', 'Briefings · Contexto',
   'Datas comemorativas',
   'Não se preenche: o sistema mostra as datas comemorativas e de marketing do segmento do cliente nos próximos 90 dias, com uma sugestão de pauta para cada uma.',
   'Ajuda a equipe a enxergar "o que vem aí" e a pautar a produção na hora do briefing, sem montar o calendário do zero. As datas vêm do segmento cadastrado no cliente (ex.: Pet, Saúde, Varejo) mais as datas que valem para todo mundo.',
   'Para um cliente de alimentação: Dia Mundial da Alimentação (16/10) · pauta de origem, qualidade e cardápio. Para todos: Natal e Dia do Cliente.',
   'Achar que a lista está vazia por erro: se o cliente não tem segmento cadastrado, aparecem só as datas universais — preencha o segmento no cadastro do cliente para ver as do setor.',
   'pm', 17, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
