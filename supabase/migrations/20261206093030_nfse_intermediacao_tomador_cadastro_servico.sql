-- AJUSTE · NFS-e de intermediação (10.02) da Revenda · auto-preenchimento do modal:
--  (2a) o TOMADOR da nota (o banco) passa a sair do CADASTRO FISCAL (erp_clientes) vinculado ao banco parceiro —
--       CNPJ, razão social, endereço e município (IBGE) travados do cadastro, nunca texto livre. O vínculo
--       (veic_banco_parceiro.cliente_id) é feito em Config › Bancos parceiros, buscando por nome ou CNPJ.
--  (2b) o SERVIÇO de intermediação (LC 116 10.02 · 100201) é pré-selecionado no modal, trazendo ISS/retenções/
--       código de tributação do cadastro do serviço (paridade com o modal da comissão 10.05) — feito no código.
-- Aditiva e idempotente: coluna IF NOT EXISTS, FK criada só se faltar, ajuda via WHERE NOT EXISTS, blueprint
-- ON CONFLICT DO NOTHING. Não altera dado de cliente nem estrutura existente.

-- (2a) vínculo do banco parceiro ao seu cadastro fiscal (tomador da NFS-e). Nullable: banco sem vínculo segue
-- emitindo com o nome, como antes. ON DELETE SET NULL: apagar o cliente não quebra o cadastro do parceiro.
ALTER TABLE public.veic_banco_parceiro ADD COLUMN IF NOT EXISTS cliente_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'veic_banco_parceiro_cliente_id_fkey'
  ) THEN
    ALTER TABLE public.veic_banco_parceiro
      ADD CONSTRAINT veic_banco_parceiro_cliente_id_fkey
      FOREIGN KEY (cliente_id) REFERENCES public.erp_clientes(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_veic_banco_parceiro_cliente_id
  ON public.veic_banco_parceiro (cliente_id) WHERE cliente_id IS NOT NULL;

-- (RD-95) "?" do novo campo "Cadastro fiscal do banco" na tela de Bancos parceiros.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
SELECT
  'revenda.config.banco_parceiro.cliente_fiscal',
  '/dashboard/revenda/config',
  'Bancos parceiros (financiamento)',
  'Cadastro fiscal do banco (tomador da NFS-e)',
  'Busque o banco no seu cadastro de clientes pelo nome ou CNPJ e selecione. É o cadastro que tem o CNPJ, a razão '
    || 'social e o endereço completos (com município/IBGE) do banco.',
  'A NFS-e de intermediação (10.02) precisa do tomador com CNPJ e endereço. Vinculando aqui, a ficha do veículo '
    || 'puxa esses dados travados do cadastro — você não redigita nem erra o CNPJ na emissão.',
  'Banco X Financiamentos S.A. — CNPJ 00.000.000/0001-00.',
  'Deixar sem vínculo: a nota sai só com o nome do banco e pode parar pedindo o CNPJ/endereço do tomador. '
    || 'Se o banco ainda não está no cadastro, inclua em Cadastros › Clientes e volte aqui.',
  'revenda_veiculos', 4, 1, 'publicado'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo WHERE chave = 'revenda.config.banco_parceiro.cliente_fiscal'
);

-- Blueprint vivo (Ficha do veículo) — requisito ATENDIDO por esta entrega.
INSERT INTO public.blueprint_tela_requisito
  (id, vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
VALUES
  ('b7a1f3c2-5d4e-4a6b-8c9d-7595ca100201',
   'revenda_veiculos', 4, 'Ficha do veículo', '/dashboard/revenda/veiculo/[id]',
   'NFS-e de intermediação (10.02): o modal abre com o TOMADOR puxado do cadastro fiscal do banco parceiro '
   || '(CNPJ, razão social, endereço e município/IBGE travados do cadastro, nunca texto livre; o vínculo é feito '
   || 'em Config › Bancos parceiros, buscando por nome ou CNPJ) e com o SERVIÇO de intermediação (LC 116 10.02) '
   || 'pré-selecionado, trazendo ISS/retenções/código de tributação do cadastro, igual ao modal da comissão 10.05.',
   'regra', 'essencial', 'atendido')
ON CONFLICT (id) DO NOTHING;
