-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 119
-- "HB5 · Suprimentos" (ref. mercado; sem rota dedicada na main). Placar sem cobertura para os 3
-- requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente,
-- NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito e sem tocar em dado
-- de cliente.
--
-- Evidencia lida ao vivo (12/2026), provada no banco:
--  Aprovacao de medicao no celular: src/app/dashboard/projetos/aprovacoes/page.tsx ("Minhas aprovacoes
--    (app)", mobile-first, cartoes a partir de 390px) consome fn_obra_medicao_etapa_minhas_pendentes e o
--    componente MedicaoEtapas (fn_obra_medicao_etapa_listar/_iniciar/_decidir): cada responsavel aprova
--    ou devolve a medicao pela cadeia de etapas sem abrir a obra. FALTA o resumo por IA dos anexos
--    (PDF/JPEG/PNG) na propria tela de aprovacao.
--  Impostos/retencao da medicao: projetos_obra_medicao tem inss_pct, iss_pct, irrf_pct, valor_retido e
--    valor_liquido (coluna gerada); fn_obra_medicao_retencao_salvar permite conferir e ajustar as
--    retencoes com a medicao ainda em RASCUNHO, antes de aprovar, e o liquido eh recalculado no banco.
--    FALTA o detalhamento por imposto/municipio/incidencia (Material/MO/Ambos), % de aliquota e consulta
--    aos itens associados.
--  Retencao que flui para o financeiro (GE): ao aprovar a medicao, o trigger trg_obra_medicao_gerar_receber
--    gera o titulo a receber pelo LIQUIDO (bruto menos INSS/ISS/IRRF) na GE (RD-35). FALTA um cadastro de
--    impostos do CONTRATO por obra que a medicao herde automaticamente (hoje a retencao eh informada por
--    medicao).
--
-- Objetos confirmados no banco: funcoes fn_obra_medicao_retencao_salvar, fn_obra_medicao_etapa_minhas_pendentes,
--  fn_obra_medicao_aprovar, fn_obra_medicao_etapa_decidir; trigger trg_obra_medicao_gerar_receber;
--  colunas inss_pct, iss_pct, irrf_pct, valor_retido, valor_liquido em projetos_obra_medicao.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('4afec5ce-0868-4292-9215-96e84a3cee34', 'parcial',
   'Aprovacao de medicao no celular existe: src/app/dashboard/projetos/aprovacoes/page.tsx (mobile-first) consome fn_obra_medicao_etapa_minhas_pendentes + MedicaoEtapas (fn_obra_medicao_etapa_listar/_iniciar/_decidir) para aprovar/devolver pela cadeia de etapas sem abrir a obra. FALTA o resumo por IA dos anexos (PDF/JPEG/PNG) na tela de aprovacao.'),
  ('5cc58f51-c281-4e34-9437-38773bdaec3b', 'parcial',
   'Conferencia dos impostos da medicao antes de liberar existe em parte: fn_obra_medicao_retencao_salvar permite ajustar INSS/ISS/IRRF com a medicao em RASCUNHO e o liquido (valor_liquido, coluna gerada) eh recalculado no banco antes da aprovacao (src/app/dashboard/projetos/obras/[id]/medicoes/page.tsx). FALTA o detalhamento por imposto/municipio/incidencia (Material/MO/Ambos), % de aliquota e consulta aos itens associados.'),
  ('42960c1e-92ff-4c91-971e-d50d1ab0cda5', 'parcial',
   'Retencoes (INSS/ISS/IRRF) sao calculadas na medicao (projetos_obra_medicao.inss_pct/iss_pct/irrf_pct, valor_retido) e, ao aprovar, o trigger trg_obra_medicao_gerar_receber gera o titulo a receber pelo LIQUIDO na GE (RD-35). FALTA um cadastro de impostos do CONTRATO por obra que a medicao herde (hoje a retencao eh informada manualmente por medicao).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
