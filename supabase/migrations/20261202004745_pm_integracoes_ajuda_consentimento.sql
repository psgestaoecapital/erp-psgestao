-- P&M · Conectores (tela Integrações) — ajuda "?" (RD-95) do CONSENTIMENTO por pessoa (PRIORIDADE 07/07, CEO 29/11).
-- Fatia de UI "consentir/revogar" do conector Google Agenda: cada pessoa consente (ou revoga) que o conector leia
-- a SUA agenda. A gravação é sempre pela RPC self-scoped fn_agency_integracao_consentir (só auth.uid()), já em prod.
-- Aditivo e idempotente: só insere chaves de ajuda (reference data do sistema de ajuda). Nada de cliente é tocado.
-- Faixa Dev 5 (segundos :45), acima da última da main.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical)
VALUES
  ('pm.integracoes.consentir', '/dashboard/pm/integracoes', 'Consentimento',
   'Consentir meu acesso',
   'Toque para autorizar (ou revogar) que este conector leia a SUA agenda. O consentimento é só seu — ninguém consente por você.',
   'Sem o seu consentimento o conector não lê nada da sua agenda. Com ele, suas reuniões com o cliente viram blocos de atendimento no job, para o tempo entrar na conta certa.',
   'Você ativa o conector de Agenda e toca em "Consentir meu acesso"; quando não quiser mais, toca em "Revogar".',
   'Consentir pela outra pessoa: cada um autoriza a própria agenda, logado na própria conta.',
   'pm'),
  ('pm.integracoes.meu_consentimento', '/dashboard/pm/integracoes', 'Consentimento',
   'Meu consentimento',
   'Mostra se você já autorizou este conector a ler a sua agenda. Não precisa preencher nada: é o seu estado atual.',
   'Deixa claro, para a própria pessoa, se a leitura da agenda está autorizada por ela — base legal do tratamento (LGPD).',
   'Autorizado · Não autorizado.',
   'Achar que o conector lê a agenda sem consentimento: enquanto você não autoriza, ele não lê nada seu.',
   'pm')
ON CONFLICT (chave) DO NOTHING;
