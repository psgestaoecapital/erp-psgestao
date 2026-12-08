-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 249 (HB2 · Orcamento)
-- Importacao de orcamento, arredondamento configuravel e troca de data-base/regiao. 3 requisitos
-- essenciais sem cobertura. Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente,
-- NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado
-- de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Importar orcamento por EAP de planilha .xlsx: src/app/dashboard/projetos/obras/[id]/orcamento/importar
--    (tela 334) le o arquivo no navegador, autodetecta o layout, mostra a PREVIA com validacao e so grava
--    depois de "Confirmar" (fn_projetos_orcamento_eap_importar_validar / _importar, SECURITY DEFINER,
--    guarda por empresa, REVOKE anon), idempotente por hash do arquivo. NAO ha importacao de PDF com IA.
--  BDI: src/lib/hub/propostas.ts calcula o BDI aplicado na proposta e compara com o BDI padrao da empresa;
--    NAO ha configuracao de arredondamento/truncamento (unitario, unitario com BDI, total) nem o padrao TCU.
--  Nao ha troca de data-base/regiao de precos (sem data_base/regiao no orcamento).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('58709056-f97f-41a3-82fb-ff7ba38b9e1c', 'ausente',
   'Ha tratamento de BDI na proposta (src/lib/hub/propostas.ts: BDI aplicado x BDI padrao da empresa). FALTA o arredondamento/truncamento CONFIGURAVEL por nivel (unitario, unitario com BDI, total) com o padrao TCU explicado: nao ha parametro de arredondamento no orcamento.'),
  ('0717a583-d502-47dd-8ce8-9c7eb74d841a', 'parcial',
   'Importar orcamento por EAP de planilha .xlsx esta pronto (tela 334, orcamento/importar): le o arquivo no navegador, autodetecta o layout, mostra a PREVIA com validacao e so grava apos Confirmar (fn_projetos_orcamento_eap_importar_validar/_importar, idempotente por hash). FALTA a importacao de PDF com IA (tambem com revisao antes de gravar).'),
  ('158b80a0-ae4e-4089-81aa-5b985acae0a2', 'ausente',
   'FALTA a troca de data-base e regiao de precos que preserva os ajustes manuais e mostra a previa do impacto: o orcamento nao tem data-base/regiao nem funcao de reajuste por mudanca de base.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
