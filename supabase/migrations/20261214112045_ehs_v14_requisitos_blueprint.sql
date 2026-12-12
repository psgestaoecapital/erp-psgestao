-- PS EHS · Blueprint V14 (CEO 12/12/2026) — requisitos novos no blueprint vivo.
-- Origem: erp_documento_vertical 4c4a897d (vertical 'compliance', V14, Parte H):
--   H.2.1 Robô de correção do eSocial SST e H.2.2 Sincronizador de ativos (propostas do sócio de EHS),
--   H.3 legislação de SST em 12/12 (RD-107) e H.4 inovações.
-- ADITIVA e idempotente: só INSERT de requisito novo (NOT EXISTS pelo texto), sem tocar requisito
-- existente nem dado de cliente. Nenhum nome de terceiro (RD-100). O nome da tela vem da linha já
-- existente da mesma tela, para não divergir.

WITH novos(tela_num, requisito, tipo, prioridade) AS (
  VALUES
  -- M15 · eSocial SST
  (15, 'Motor de eventos eSocial (núcleo): XML no leiaute S-1.3, assinatura com o certificado da empresa ou procuração "Grupo SST", lote, consulta do retorno e recibo [PS EHS V14 · EHS-1]', 'tela', 'essencial'),
  (15, 'Pré-validação antes do envio: CPF, nome × CPF × nascimento (qualificação cadastral), matrícula igual à do vínculo, data do ASO, CRM do médico e admissional único por vínculo, com erro em linguagem simples [PS EHS V14 · H.2.1]', 'tela', 'essencial'),
  (15, 'Recusa por vínculo ainda não informado (S-2220 antes do S-2190/S-2200) vai para "aguardando admissão" e é reenviada sozinha quando o vínculo aparecer, até o prazo legal, com aviso ao RH/contabilidade 5 dias antes [PS EHS V14 · H.2.1]', 'bloco', 'essencial'),
  (15, 'CPF, nascimento ou matrícula divergente corrigido a partir do vínculo no eSocial — automático quando a empresa liga a correção automática, senão a um toque; nunca altera conclusão clínica [PS EHS V14 · H.2.1]', 'bloco', 'essencial'),
  (15, 'Falha técnica passageira reenviada sozinha com espera crescente; regra de negócio vai para a fila do técnico com a correção sugerida [PS EHS V14 · H.2.1]', 'bloco', 'essencial'),
  (15, 'Retificação automática de evento já aceito quando o dado de identificação é corrigido, com o recibo do original e trilha antes/depois [PS EHS V14 · H.2.1]', 'bloco', 'essencial'),
  (15, 'Painel único do eSocial SST: aceitos, aguardando admissão, corrigidos sozinhos, precisam de gente e vencendo prazo [PS EHS V14 · H.2.1]', 'bloco', 'essencial'),
  -- M1 · Estrutura e cadastros (sincronizador)
  (1, 'Sincronizador de ativos: baixa os eventos de vínculo do empregador no eSocial (certificado ou procuração) e cria sozinho o trabalhador ativo que falta no ERP, marcado para completar setor e função [PS EHS V14 · H.2.2]', 'bloco', 'essencial'),
  (1, 'Sincronizador: trabalhador desligado no eSocial fica desligado no ERP, encerra as exigências e sinaliza o demissional quando couber [PS EHS V14 · H.2.2]', 'bloco', 'essencial'),
  (1, 'Conciliação ERP × eSocial com "usar o do eSocial" item a item; roda todo dia, sob demanda e antes de cada envio de S-2220/S-2240 [PS EHS V14 · H.2.2]', 'tela', 'essencial'),
  (1, 'Importar a relação de trabalhadores ativos (arquivo exportado do portal do eSocial ou da folha) quando não houver acesso ao download [PS EHS V14 · H.2.2]', 'bloco', 'essencial'),
  -- M6 · Saúde ocupacional
  (6, 'Importar ASO de exame feito fora (PDF ou dados) e casar com o trabalhador certo; entra no prontuário e no S-2220 [PS EHS V14 · H.2.2]', 'bloco', 'essencial'),
  -- Legislação (RD-107)
  (5, 'NR-1 cap. 1.5: questionário psicossocial validado, anonimato por grupo (mínimo 5 respostas), resultado por GHE e inventário com plano de ação no PGR [PS EHS V14 · EHS-L1 · RD-107]', 'tela', 'essencial'),
  (3, 'NR-9 Anexo III (Portaria MTE 105/2026): calor com nível de ação separado para aclimatizado e não aclimatizado e local mais ameno, como parâmetro com base legal [PS EHS V14 · EHS-L2 · RD-107]', 'bloco', 'essencial'),
  (8, 'NR-35 (Portaria MTE 1.259/2026): modalidade presencial obrigatória como parâmetro; treinamento a distância marcado "a regularizar" com prazo e bloqueio de trabalho em altura sem treinamento válido [PS EHS V14 · EHS-L2 · RD-107]', 'bloco', 'essencial'),
  (7, 'NR-6: CA conferido na entrega (titular, validade e situação); bloqueia CA vencido, cancelado ou de titular diferente [PS EHS V14 · EHS-L2 · RD-107]', 'bloco', 'essencial'),
  -- Inovações (diferencial)
  (19, 'Copiloto de SST: responde o que falta no PGR, redige plano de ação, lê laudo em PDF e explica recusa do eSocial em linguagem simples [PS EHS V14 · H.4]', 'bloco', 'diferencial'),
  (19, 'Índice de risco preditivo por setor (incidentes, quase-acidentes, afastamentos, exames alterados, horas extras, pausas não cumpridas) com alerta [PS EHS V14 · H.4]', 'bloco', 'diferencial'),
  (9, 'Calor com previsão do tempo: cruza a previsão com o posto e antecipa as pausas [PS EHS V14 · H.4]', 'bloco', 'diferencial'),
  (10, 'Relato por voz no celular, transcrito e classificado (incidente, quase-acidente, condição insegura) [PS EHS V14 · H.4]', 'bloco', 'diferencial')
),
tela AS (
  SELECT DISTINCT ON (tela_num) tela_num, tela_nome, rota_padrao
  FROM public.blueprint_tela_requisito
  WHERE vertical = 'ehs'
  ORDER BY tela_num, criado_em
)
INSERT INTO public.blueprint_tela_requisito (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline, evidencia_baseline)
SELECT 'ehs', n.tela_num, t.tela_nome, t.rota_padrao, n.requisito, n.tipo, n.prioridade, 'ausente',
       'Blueprint V14 (12/12/2026): requisito novo, ainda não construído.'
FROM novos n
JOIN tela t ON t.tela_num = n.tela_num
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito r
  WHERE r.vertical = 'ehs' AND r.tela_num = n.tela_num AND r.requisito = n.requisito
);
