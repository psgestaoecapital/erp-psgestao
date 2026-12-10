-- RD-95 · Agro › Manejo & Pesagem (/dashboard/agro/manejo), aba Reprodução (diagnóstico de
-- gestação): os três campos de cabeçalho — Data, DG método e Previsão de parto — estavam sem "?".
-- Continuação da cobertura de Agro apontada pela auditoria 10/12; a tela ganha o
-- <AjudaCampo chave="agro.manejo.reproducao.*"> na mesma PR.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.manejo.reproducao.data',
   '/dashboard/agro/manejo',
   'Agro',
   'Data',
   'A data em que foi feito o diagnóstico de gestação (DG) das matrizes marcadas nesta tela. Vale para todas as marcações lançadas de uma vez.',
   'É a data base do histórico reprodutivo: a partir dela o sistema acompanha o estado da matriz (prenha, vazia, IATF) e calcula a previsão de parto.',
   'Ex.: 10/12/2026 — DG do lote de matrizes da estação de monta.',
   'Deixar a data de hoje quando o DG foi feito noutro dia: a previsão de parto e o intervalo entre eventos saem deslocados.',
   'agro', 1, 'publicado'),
  ('agro.manejo.reproducao.dg_metodo',
   '/dashboard/agro/manejo',
   'Agro',
   'DG método',
   'Como a gestação foi confirmada: Toque (palpação retal), Ecografia (ultrassom) ou Visual (observação do cio/comportamento).',
   'Registra a confiança do diagnóstico. A ecografia confirma mais cedo e com mais precisão; toque e visual servem de acompanhamento quando o ultrassom não está disponível.',
   'Ex.: Ecografia — confirmou prenhez aos 30 dias.',
   'Marcar Visual como se fosse confirmação definitiva: sem toque ou ecografia a prenhez ainda não está confirmada.',
   'agro', 2, 'publicado'),
  ('agro.manejo.reproducao.previsao_parto',
   '/dashboard/agro/manejo',
   'Agro',
   'Previsão de parto',
   'A data prevista para o parto das matrizes confirmadas prenhas. Pode ser deixada em branco e preenchida depois.',
   'Organiza o manejo do pré-parto e a lotação do piquete maternidade; o sistema usa a previsão para alertar os partos próximos.',
   'Ex.: 20/09/2027 — ~285 dias após a cobertura.',
   'Preencher uma data no passado ou muito distante da cobertura: os alertas de parto deixam de fazer sentido.',
   'agro', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
