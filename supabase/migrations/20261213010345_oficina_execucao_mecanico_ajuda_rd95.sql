-- RD-95 · Oficina › Pátio › modal de execução (VisaoExecucaoModal, /dashboard/oficina/patio):
-- o campo onde o mecânico digita o próprio nome para assinar o apontamento estava SEM o "?" de
-- ajuda. Esta migration semeia a chave; a mesma PR de tela adiciona o <AjudaCampo chave="...">.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('oficina.execucao.mecanico_assina',
   '/dashboard/oficina/patio',
   'Oficina',
   'Quem está registrando (mecânico)',
   'Digite o nome de quem está fazendo o apontamento da execução. É a assinatura do registro, não define o mecânico responsável pela OS (esse fica no bloco "Mecânico da OS", logo abaixo).',
   'Guarda quem marcou cada etapa como feita, para rastrear o andamento do serviço e saber a quem perguntar.',
   'Ex.: "Carlos" ou "João (auxiliar)".',
   'Confundir com o mecânico responsável da OS: aqui é só quem está apontando agora; o responsável é definido no bloco abaixo.',
   'oficina', 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
