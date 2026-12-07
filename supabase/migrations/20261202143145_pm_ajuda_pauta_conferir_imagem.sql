-- P&M · ajuda de campo ("?", RD-95) da ação "Conferir imagem" no bloco Peças finais do job (PRIORIDADE 11/12 · fatia 2c).
-- Só texto novo, aditivo e idempotente: nenhuma linha existente é alterada, nenhuma tabela de peça é tocada.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('pm.pauta.conferir_imagem', '/dashboard/pm/pauta', 'Pauta', 'Conferir imagem',
   'Nada a preencher: clique para a IA olhar a arte da peça (pelo link de nuvem) e conferir contra o kit da marca do cliente.',
   'Devolve a lista do que conferir antes de mandar ao cliente — se o logo do cliente aparece e se as cores estão dentro da paleta do kit. Não bloqueia: você decide o que ajustar. A imagem não é guardada; usa o próprio link da peça. O custo de IA entra no job.',
   'Peça com o logo faltando e uma cor fora da paleta → dois apontamentos para revisar.',
   'Esperar que a conferência decida por você: ela só aponta; a aprovação continua sua. Links que não são imagem (PDF, vídeo) não têm o botão.',
   'geral', 90)
ON CONFLICT (chave) DO NOTHING;
