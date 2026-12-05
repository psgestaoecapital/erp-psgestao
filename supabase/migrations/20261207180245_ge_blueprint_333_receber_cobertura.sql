-- Placar da GE (só dos essenciais) — reavaliação do Blueprint da tela 333 · GE-B3 · Financeiro - Contas a Receber.
--
-- Os 11 requisitos ESSENCIAIS desta tela estavam SEM NENHUMA cobertura em blueprint_tela_cobertura
-- (o placar da GE refletia só o status_baseline). Esta migration SÓ grava blueprint_tela_cobertura
-- (aditiva e idempotente): reavaliação pelo CÓDIGO VIVO + banco do módulo financeiro (RD-38), sem alterar
-- requisito, sem tocar em status_baseline e sem tocar em dado de cliente. Referencia os requisitos apenas
-- pelo id (RD-100: nenhum nome de sistema de terceiros reintroduzido no arquivo).
--
-- Leitura ao vivo (12/2026), por rota/componente/RPC/tabela:
--   src/app/dashboard/financeiro/receber (ListagemPagarReceberView tipo="receber", NovaReceitaForm),
--   src/app/dashboard/financeiro/inadimplentes/page.tsx, .../renegociacao/page.tsx,
--   .../conexoes-bancarias/page.tsx, .../saude/page.tsx, src/lib/banco/bb/cobranca.ts,
--   src/app/api/banco/*/registrar-boleto; banco: fn_receber_baixar_pagamento, fn_inadimplentes_por_status,
--   fn_ge_inadimplentes_agrupado/_top, fn_renegociacao_criar/_consultar/_cancelar/_titulos_abertos,
--   fn_renegociar_inadimplencia, erp_renegociacao(_origem), fn_boleto_liquidacao_registrar/_dispatch,
--   fn_boleto_marcar_baixado_banco, fn_banco_boleto_params_salvar.
-- Resultado: 2 atendido, 7 parcial, 2 ausente.
--
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = não há.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO (2) =====
  ('fd4eb601-0bbb-44c0-9da5-73670006f400', 'atendido',
   'Cadastro/consulta de títulos a receber: a tela usa o mesmo grid ListagemPagarReceberView com tipo="receber" (filtros por coluna, ordenação, exportação PDF/Excel), NovaReceitaForm para o título avulso e os títulos vindos do Comercial via erp_receber (venda->título). Registrar e consultar recebíveis ponta a ponta.'),
  ('f7a986fe-4540-4edd-a82b-e998d7114d64', 'atendido',
   'Reparcelamento/renegociação: src/app/dashboard/financeiro/renegociacao/page.tsx tem "Criar" (cliente->títulos->parcelas->confirmar, parcelas iguais com a última absorvendo o resíduo) e "Consultar" (drill origens<->gerados), sobre fn_renegociacao_criar/_consultar/_cancelar/_titulos_abertos e fn_renegociar_inadimplencia (erp_renegociacao / erp_renegociacao_origem). Gera novas condições e consulta os reparcelamentos.'),
  -- ===== PARCIAL (7) =====
  ('d8f890e7-c080-4aed-9d29-6a2fe44ba7ba', 'parcial',
   'Régua de inadimplência: fn_inadimplentes_por_status classifica os títulos por dias de atraso e a tela de inadimplentes agrupa por faixa (dias_atraso, corPorAtraso >30/>60). FALTA: tela de CONFIGURAÇÃO dos dias para o título passar a "Em cobrança" e a "Inadimplente" — as faixas são fixas, sem parametrização por empresa.'),
  ('f18ede4a-0a74-464f-84fd-3d868a4b8dba', 'parcial',
   'Configuração de layout/cobrança escritural: src/app/dashboard/financeiro/conexoes-bancarias/page.tsx configura convênio, carteira, modalidade de boleto, variação de carteira, encargos do boleto (% ao mês, dias para incidir, instruções) e tem editor de identidade CNAB por banco (cnabEdit); fn_banco_boleto_params_salvar guarda os parâmetros. FALTA: envio automático de e-mail do boleto ao sacado.'),
  ('cfd177c5-7d07-4584-a489-9bf0d048aa35', 'parcial',
   'Dashboard de contas a receber: a tela de inadimplentes mostra indicadores de recebíveis/inadimplência (fn_inadimplentes_por_status, fn_ge_inadimplentes_agrupado, fn_ge_top_inadimplentes) com export CSV; a análise por IA existe no Saúde Financeira (saude/page.tsx "Alertas Proativos IA" + Consultor IA). FALTA: a análise por IA acoplada ao próprio painel de recebíveis.'),
  ('673c496c-9021-4fd7-9e01-284c2fac9ba2', 'parcial',
   'Geração de boletos: registro de boleto de cobrança via API bancária (src/app/api/banco/bb/registrar-boleto, .../sicoob/registrar-boleto, src/lib/banco/bb/cobranca.ts), com cap_boleto por conexão e cancelamento via API. FALTA: geração de ARQUIVO remessa CNAB de cobrança e do boleto em PDF a partir das parcelas.'),
  ('42ff2e9f-9bb4-46b8-8207-c5c11d059f58', 'parcial',
   'Baixa pelo retorno do banco: a liquidação de boleto informada pelo banco baixa a parcela paga (fn_boleto_liquidacao_registrar/_dispatch, fn_boleto_liquidacao_status, fn_boleto_marcar_baixado_banco) e a conexão sincroniza extrato (cap_extrato). FALTA: leitura de ARQUIVO retorno CNAB de cobrança (o fluxo atual é por API/callback, não por arquivo).'),
  ('92b137ee-9234-42ee-89c6-6329ba64aac3', 'parcial',
   'Recebimentos via API bancária: conexão API direta com o Banco do Brasil (001, piloto) por OAuth2 e registro de boleto de cobrança via API (src/lib/banco/bb/cobranca.ts, api/banco/bb/registrar-boleto), base para QR Code Pix na cobrança. FALTA: automação completa de recebimento instantâneo (conciliação automática do Pix recebido ao título).'),
  ('fdc928a6-a2b3-4485-a713-c25e67c25a86', 'parcial',
   'Títulos em cobrança: a situação por dias de atraso/status (fn_inadimplentes_por_status) e as ações de renegociar e enviar e-mail por cliente estão na tela de inadimplentes. FALTA: registro de ATIVIDADES de cobrança por título (histórico de contatos/tratativas com data e autor).'),
  -- ===== AUSENTE (2) =====
  ('b712d204-1525-4589-bfee-410e019aae94', 'ausente',
   'Negativação em birô de crédito (PEFIN): não há. Nenhuma função/tabela de exportação/leitura de arquivo de negativação (PEFIN) nem configuração de birô de crédito no módulo financeiro — a inadimplência hoje é tratada por cobrança/renegociação interna.'),
  ('37a428fb-fabf-46c3-b127-44022a3e25c2', 'ausente',
   'Notificação de cobrança por régua de e-mails automáticos: não há. A tela de inadimplentes só oferece e-mail MANUAL (link mailto montado na hora, inadimplentes/page.tsx); a régua de e-mails automáticos antes/no/após o vencimento está PREVISTA no catálogo (feature regua_inadimplencia marcada "previsto"), não implementada.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
