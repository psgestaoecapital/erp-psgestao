-- Hub de Projetos · tela 320 (Medição) · "Aguardando há X dias" — FRONT (ajuda RD-95)
-- Requisito blueprint ead5da04 (ausente): "Painel de medições: ... há quantos dias está parada ...".
-- Esta fatia é só o FRONT: nas linhas de medição em RASCUNHO, mostra há quantos dias corridos a
-- medição está parada (aguardando aprovação), calculado da data de criação já retornada pela tela.
-- Só leitura; nenhuma escrita nova. Esta migration entrega apenas a ajuda "?" (RD-95) do indicador.
-- ADITIVA e idempotente: só INSERT ... ON CONFLICT (chave) DO NOTHING em erp_ajuda_campo.
-- Nada alterado/removido; nenhum dado de cliente real é tocado.
-- Plano de volta:
--   DELETE FROM public.erp_ajuda_campo WHERE chave = 'projetos.medicao.dias_parada';

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('projetos.medicao.dias_parada', '/dashboard/projetos/obras/[id]/medicoes', 'Medições', 'Aguardando há',
  'Indicador de leitura: há quantos dias corridos esta medição está em rascunho (parada, sem aprovação), contados da data em que foi criada.',
  'Cobrar o que está parado na fila de aprovação — medição em rascunho não gera título a receber nem trava o acumulado do escopo.',
  'Aguardando há 17 dias', 'Achar que o prazo de pagamento já corre: o prazo só conta depois que a medição é aprovada.', 'hub_projetos', 4, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
