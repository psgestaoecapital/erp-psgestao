-- Central de Desenvolvimento em MODO TV (CEO 05/12) · PR-3 — 3 colunas, pulso visual e área técnica recolhida.
-- Só texto de ajuda (RD-95) das duas peças novas da tela. Aditiva, idempotente, nada de dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 ('dev.tv.alertas', '/dashboard/dev', 'Central ao vivo', 'Alertas que pulsam', 'Nada a preencher.',
  'Faixa vermelha no alto do painel que só aparece com: main vermelha agora (com o teste que falhou), chamado de prioridade crítica aberto nas últimas 24 h, ou lei crítica do radar com prazo em até 15 dias (ou vencida há até 7). Some sozinha quando o caso passa.',
  'Main vermelha há 1 h 12 min · pm-c-fluxo-job.spec.ts:44.', 'Achar que é aviso antigo: o painel recalcula a cada 30 segundos.', 'dev', 17, 'publicado'),
 ('dev.tv.area_tecnica', '/dashboard/dev', 'Central ao vivo', 'Área técnica', 'Toque para abrir. Fechada, não consulta o banco.',
  'Detalhe técnico que não precisa ficar na parede: robôs e saúde da esteira, próximas publicações, mapa da infra e os históricos de 30 dias.',
  'Abrir para ver qual robô falhou.', 'Procurar aqui o número do dia: os números principais ficam no painel acima.', 'dev', 18, 'publicado')
ON CONFLICT (chave) DO NOTHING;
