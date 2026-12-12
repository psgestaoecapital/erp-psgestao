-- P&M · Meu dia (/dashboard/pm/meu-dia) — RD-95 "?" no campo "Hora de fim" do aviso de cronômetro esquecido.
-- Motivo (Auditoria 11/12): o modal que grava manualmente a hora de fim de um bloco cujo cronômetro ficou aberto
-- (AvisoCronometroEsquecido) tinha o campo datetime sem o "?". Agora o CampoFormulario recebe ajudaChave (renderiza
-- o "?") e o contêiner recebe data-ajuda (régua RD-95).
-- ADITIVA: só insere 1 chave de ajuda (erp_ajuda_campo). Nada de cliente é tocado, nenhuma função/RLS/permissão.
-- Reversão: DELETE da chave 'pm.meu_dia.cronometro_hora_fim'.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Meu dia', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, '/dashboard/pm/meu-dia', 'pm', 'publicado'
FROM (VALUES
 ('pm.meu_dia.cronometro_hora_fim', 'Hora de fim',
  'Data e hora em que o trabalho realmente terminou. Precisa ser depois do início do bloco e não pode estar no futuro.',
  'Fecha um bloco cujo cronômetro ficou aberto e grava as horas certas no apontamento, sem contar o tempo em que você esqueceu o cronômetro ligado.',
  'Início 09:00, fim 10:30 → grava 1h30 no bloco.',
  'Escolher uma hora antes do início ou no futuro: o campo recusa; informe a hora real de término.', 10)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO NOTHING;
