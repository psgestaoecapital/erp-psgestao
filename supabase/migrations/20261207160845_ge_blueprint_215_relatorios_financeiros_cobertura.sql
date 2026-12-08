-- Reauditoria do Blueprint da Gestao Empresarial (gestao_empresarial) — tela 215
-- "Relatorios financeiros".
-- Placar sem cobertura para 16 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito,
-- sem abrir tela e sem tocar em dado de cliente. RD-100: evidencia por termos proprios/rotas internas,
-- sem nome de sistema de terceiro.
--
-- O baseline dos 16 requisitos vinha de um comparativo de mercado (planilha), NAO de auditoria de codigo,
-- marcando tudo como "ausente". O criterio do requisito e "visao salva/relatorio na tela com PDF, grafico
-- e envio agendado (nao so planilha)". A verificacao ao vivo (05/12/2026) mostra um bloco de relatorios
-- financeiros robusto na tela: DRE em tres recortes (src/app/dashboard/financeiro/dre-analise com grafico
-- de linha/barra/pizza; dre-consolidado = DRE Horizontal de grupo; dre-divisional com EBITDA, serie 12m e
-- composicao), Fluxo de caixa diario com Previsto x Realizado e saldo final
-- (src/app/dashboard/financeiro/fluxo-caixa, AreaChart + export CSV), Analise de resultados por negocio
-- em regime caixa/competencia e por centro de custo (src/app/dashboard/gestao-empresarial/
-- resultado-por-negocio), Inadimplentes (src/app/dashboard/financeiro/inadimplentes, lista + export CSV) e
-- a fila de relatorios grandes em segundo plano para Contas a pagar/receber/Movimentacao
-- (src/app/dashboard/financeiro/meus-relatorios + src/lib/relatorios/gerados.ts). Falta transversal: NAO ha
-- "visao salva" reutilizavel, NAO ha gerador de PDF (so Excel em gerados.ts) e NAO ha envio agendado
-- recorrente (meus-relatorios so avisa por sino/e-mail quando o arquivo fica pronto). Por isso a maioria
-- fica PARCIAL. Situacao financeira por vendedores nao tem tela: AUSENTE.
-- Resultado: 3 atendido, 12 parcial, 1 ausente (16 requisitos).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO (3) =====
  ('0ae069df-4686-42c7-ae24-bffe29db74fd', 'atendido',
   'Graficos financeiros: entregues ao vivo em src/app/dashboard/financeiro/dre-analise (recharts LineChart/BarChart/PieChart: evolucao, cascata e composicao), src/app/dashboard/financeiro/fluxo-caixa (AreaChart Realizado x Previsto) e src/app/dashboard/dre-divisional (barras de EBITDA, serie 12m e composicao por divisao). RD-38 provado no codigo vivo (05/12).'),
  ('8ff956ed-f79d-4d6e-ac29-5e4bdb769505', 'atendido',
   'DRE com analise vertical e horizontal: src/app/dashboard/financeiro/dre-consolidado renderiza o DRE Horizontal do grupo (componente DREHorizontal, fn_psgc_dre_horizontal) e src/app/dashboard/financeiro/dre-analise traz a analise vertical com % e graficos. Os dois recortes estao na tela. RD-38 (05/12).'),
  ('b9be2d83-c781-4e91-bbbf-19f373590066', 'atendido',
   'Exportar lista (contas a pagar/receber, extrato, competencia): a fila de relatorios em segundo plano (src/app/dashboard/financeiro/meus-relatorios + src/lib/relatorios/gerados.ts) gera fim-a-fim Movimentacao financeira, Contas a pagar e Contas a receber em Excel (fn_relatorio_pedir/fn_relatorio_meus), e as telas de fluxo-caixa e inadimplentes exportam CSV. O export de listas funciona. FALTA so o formato PDF (gerador ainda so em Excel). RD-38 (05/12).'),
  -- ===== PARCIAL (12) =====
  ('54d4bbe0-6000-483f-a258-91635e301f67', 'parcial',
   'Analise de inadimplentes: src/app/dashboard/financeiro/inadimplentes lista os clientes em atraso com ordenacao, destaque de antecipados e export CSV (exportarCSVInadimplentes). FALTA grafico na tela, saida em PDF e envio agendado. RD-38 (05/12).'),
  ('8fcfa58c-47bd-4d20-9fa2-c43b4da82079', 'parcial',
   'Analise de resultados (visao caixa: vertical/horizontal, por centro de custo, por mes): src/app/dashboard/gestao-empresarial/resultado-por-negocio alterna regime caixa x competencia e abre o resultado por linha de negocio e centro de custo; a analise vertical/horizontal e por periodo esta no dre-analise. FALTA consolidar numa visao salva com PDF e envio agendado. RD-38 (05/12).'),
  ('310004d3-c266-47a7-9d45-ec2e8e4ec22e', 'parcial',
   'DRE: entregue na tela em tres recortes (dre-analise, dre-consolidado/DRE Horizontal e dre-divisional) com grafico. FALTA a visao salva reutilizavel, a saida em PDF e o envio agendado do relatorio. RD-38 (05/12).'),
  ('acb96c37-fb3b-420d-9dec-fe5bb2529604', 'parcial',
   'DRE Gerencial: src/app/dashboard/dre-divisional entrega o recorte gerencial por divisao/linha de negocio com EBITDA, serie de 12 meses e composicao (GraficoBarrasEbitda/GraficoSerie12m). FALTA a visao salva, o PDF e o envio agendado. RD-38 (05/12).'),
  ('645dfcf8-675d-4fa2-adce-cc862d1f1776', 'parcial',
   'DRE por centros de custo: o resultado por centro de custo aparece em src/app/dashboard/gestao-empresarial/resultado-por-negocio (chave linha de negocio > centro de custo > texto > conta) e no dre-divisional. FALTA o recorte do DRE explicitamente por centro de custo com PDF e envio agendado. RD-38 (05/12).'),
  ('de9b7e27-ca9e-49c7-bdba-0177cba30384', 'parcial',
   'Fluxo de caixa diario: src/app/dashboard/financeiro/fluxo-caixa mostra o fluxo dia a dia (entrada/saida, realizado ate hoje e previsto por vencimento) com AreaChart e export CSV. FALTA PDF e envio agendado. RD-38 (05/12).'),
  ('149b7ead-b801-45a0-8338-fa04050fa002', 'parcial',
   'Fluxo de caixa mensal/personalizado (Previsto x Realizado, saldo inicial/final): src/app/dashboard/financeiro/fluxo-caixa ja traz Previsto x Realizado e saldo final por dia no periodo escolhido. FALTA a agregacao mensal/personalizada como visao salva, com PDF e envio agendado. RD-38 (05/12).'),
  ('b34c4bde-2bf8-4b14-9178-47b4328b32b0', 'parcial',
   'Pagamentos / Recebimentos: ha a fila de relatorios de Contas a pagar e Contas a receber em Excel (meus-relatorios) e as telas de titulos a pagar/receber. FALTA o relatorio de pagamentos/recebimentos do periodo na tela com grafico, PDF e envio agendado. RD-38 (05/12).'),
  ('4e193b1c-81cd-445d-8694-4c03db11a504', 'parcial',
   'Por categorias / por centros de custo: src/app/dashboard/financeiro/dre-analise e o resultado-por-negocio abrem os valores por categoria/conta e por centro de custo. FALTA o relatorio dedicado por categoria/centro de custo com PDF e envio agendado. RD-38 (05/12).'),
  ('b7052448-827e-416e-a583-bf29a0337752', 'parcial',
   'Posicao por cliente / fornecedor: ha blocos por fornecedor em src/app/dashboard/financeiro/dre-analise (top fornecedores) e por cliente/fornecedor nos titulos e na remessa de pagamento. FALTA o relatorio de posicao consolidada por cliente e por fornecedor (saldo, vencidos, a vencer) na tela com PDF e envio agendado. RD-38 (05/12).'),
  ('12242075-b315-4b94-8a1f-0351ffdc0a7c', 'parcial',
   'Recibo (por parcela): a baixa de titulos no Contas a receber registra o recebimento por parcela (dado existe), mas NAO ha a emissao do documento Recibo por parcela (sem tela/rota de recibo no modulo financeiro). Fica PARCIAL: falta gerar o recibo (tela + PDF). RD-38 (05/12).'),
  ('d32fb95c-a4e3-4811-977e-595f9a5d1b0d', 'parcial',
   'Relacao de contas a receber/pagar: entregue como relatorio em segundo plano (Contas a pagar / Contas a receber em Excel, meus-relatorios) e nas telas de titulos. FALTA a relacao na tela com grafico, PDF e envio agendado. RD-38 (05/12).'),
  -- ===== AUSENTE (1) =====
  ('f46566b3-aa62-4c4c-abd6-31a1e12e5b42', 'ausente',
   'Situacao financeira por vendedores: nao ha relatorio financeiro agrupado por vendedor no modulo financeiro (grep vendedor em src/app/dashboard/financeiro nao acha tela de relatorio por vendedor). RD-38 (05/12).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
