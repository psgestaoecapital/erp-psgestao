-- #7595 · Blueprint vivo (Ficha do veículo): a NFS-e de comissão de intermediação (consignação · LC 116 · 10.05)
-- precisa tratar o retorno da prefeitura pelo CONTEÚDO, não pelo HTTP. Antes, a recusa/processamento voltava como
-- "erro 200" e o registro gravava IRRF de pessoa física que a DPS nunca enviou. Esta linha documenta a regra para a
-- auditoria cruzar (blueprint_tela_cobertura). Aditiva e idempotente: id fixo, ON CONFLICT DO NOTHING.
INSERT INTO public.blueprint_tela_requisito
  (id, vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
VALUES
  ('a7f5e2c1-9b34-4d80-8c6a-7595c0115005',
   'revenda_veiculos', 4, 'Ficha do veículo', '/dashboard/revenda/veiculo/[id]',
   'NFS-e de comissão (consignação · 10.05): o retorno é tratado pelo conteúdo — nota em PROCESSAMENTO não é erro; '
   || 'RECUSA mostra o motivo real da prefeitura (ex.: CPF do tomador não encontrado) com caminho de correção, sem '
   || 'duplicar nota válida; e tomador pessoa física não grava retenção federal (IRRF/PIS/COFINS/CSLL/INSS) no registro.',
   'regra', 'essencial', 'ausente')
ON CONFLICT (id) DO NOTHING;
