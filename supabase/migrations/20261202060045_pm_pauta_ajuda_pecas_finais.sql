-- RD-95/RD-106 · P&M Pauta: ajuda "?" do bloco "Peças finais" do job aberto (PRIORIDADE 08/12 · fatia 08-B).
-- O job aberto na Pauta passa a mostrar o acervo de peças finais aprovadas (versões v1, v2…). Bloco novo exige "?" (RD-95).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.pauta.pecas_finais',
   '/dashboard/pm/pauta',
   'Pauta · Job',
   'Peças finais',
   'Lista as artes FINAIS já aprovadas deste job, da versão mais nova para a mais antiga. Não se preenche à mão: a lista é montada quando uma peça é aprovada.',
   'Reúne o acervo entregável do job — cada versão (v1, v2…) com a data, quem aprovou e o link do arquivo na nuvem, sem apagar as anteriores. Serve para achar a peça certa e provar o que foi entregue ao cliente.',
   'Ex.: "Post de lançamento" com v1 (ajustada) e v2 (aprovada em 02/12) — as duas ficam no acervo, a v2 no topo.',
   'Procurar a peça final no chat ou no e-mail: a fonte oficial é o link da nuvem aqui, separado por versão.',
   'pm', 90, 'publicado')
ON CONFLICT (chave) DO NOTHING;
