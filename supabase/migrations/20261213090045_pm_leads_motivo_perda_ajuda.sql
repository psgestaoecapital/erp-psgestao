-- P&M · Leads (RD-106/RD-95) · ajuda "?" do campo "Motivo da perda" (modal do kit, sem prompt() nativo).
-- A ação "Perder" do lead deixou de usar prompt()/confirm() nativos e passou ao modal do kit (src/components/ui/Modal).
-- O novo campo "Motivo da perda (obrigatório)" precisa do "?" (RD-95): esta migration cadastra a chave de ajuda.
-- ADITIVA e idempotente: um INSERT ... ON CONFLICT (chave) DO NOTHING. Nenhuma estrutura, nenhum dado de cliente.
-- RD-52: arquivo em supabase/migrations + PR (faixa Dev 5 :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES (
  'pm.leads.motivo_perda',
  '/dashboard/pm/leads',
  'Leads · Ações',
  'Motivo da perda',
  'Obrigatório. Escreva por que este lead não avançou. O lead sai do funil ativo e o motivo fica registrado.',
  'Alimenta a análise de perdas (por que a agência deixa de fechar) e mantém o histórico rastreável de cada lead.',
  'Ex.: preço acima do orçamento, escolheu outra agência, projeto adiado.',
  'Deixar vazio: o sistema não deixa marcar como perdido sem o motivo.',
  'pm',
  51,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;
