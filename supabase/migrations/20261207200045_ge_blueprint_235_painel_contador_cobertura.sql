-- Reauditoria do Blueprint da Gestao Empresarial (gestao_empresarial) — tela 235
-- "Painel do Contador".
-- Placar sem cobertura para 6 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito,
-- sem abrir tela e sem tocar em dado de cliente. RD-100: descricao por termos genericos, sem nome de
-- sistema de terceiro.
--
-- O baseline dos 6 requisitos vinha de um comparativo de mercado (planilha), marcando tudo como "ausente".
-- A verificacao ao vivo (05/12/2026) mostra um portal do contador consolidado
-- (src/app/dashboard/contador: page.tsx com abas DRE/Balancete/Razao/Impostos/SPED/Reforma/Exportar,
-- registrar, plano-depara; src/app/contador/[token] portal externo por token; src/app/api/contador/*).
-- Resultado: 3 atendido, 3 parcial, 0 ausente.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO =====
  ('24ee7ddd-34a2-48af-a9f2-1e9e057057fe', 'atendido',
   'Identificar o Contador (cadastro externo + acesso restrito): src/app/dashboard/contador/registrar/page.tsx registra o escritorio contador (POST /api/contador/escritorio) e gera a chave de acesso usada no header da API do contador; o acesso externo e restrito por token em src/app/api/contador/[token]/route.ts + o portal src/app/contador/[token]/page.tsx. RD-38 provado no codigo vivo (05/12).'),
  ('e79a287e-5154-4854-a5b8-97f233afd085', 'atendido',
   'Plano de Contas (visao contador): src/app/dashboard/contador/plano-depara/page.tsx importa o plano de contas que o contador exporta (CSV), casa cada conta ao plano estruturado quando o codigo bate (de-para em contabil_conta_depara, fn_plano_contas_buscar) e marca analitica/Ativo-Passivo-Resultado. RD-38 (05/12).'),
  ('6a887b23-6b25-484a-99da-6addcd57be5e', 'atendido',
   'Painel dedicado Contador: src/app/dashboard/contador/page.tsx e um portal contabil completo com abas DRE, Balancete, Razao, Impostos, SPED ECD, Reforma e Exportar; o contador externo acessa pelo portal proprio src/app/contador/[token]/page.tsx. RD-38 (05/12).'),
  -- ===== PARCIAIS =====
  ('780cfb8c-a73c-4e0d-8242-71ba1484c76c', 'parcial',
   'Configurar Integracao Contabil (sistema externo): ha a chave de API + as rotas src/app/api/contador/* (empresas, dre, fiscal, calendario) para o sistema contabil externo consumir os dados, e o import do plano via CSV (plano-depara). FALTA a tela de configuracao de uma integracao continua/automatica com um sistema contabil externo especifico. RD-38 (05/12).'),
  ('bc06f6f8-24a8-464d-a772-3e78b81ff170', 'parcial',
   'Gerar Arquivos (ECD/ECF/etc): src/app/dashboard/contador/page.tsx gera o SPED ECD (.txt, registro |0000|LECD|...) e exporta DRE/Balancete/Razao (CSV) e "baixar tudo". FALTA o ECF e os registros oficiais completos — o proprio painel avisa que e o SPED ECD simplificado, a validar no programa validador da RFB. RD-38 (05/12).'),
  ('d463e387-6ddd-4f94-a97e-8b6995d5ce1d', 'parcial',
   'Realizar Fechamento do Periodo (trava lancamentos): a funcao fn_contador_fechar_periodo existe no banco e fecha a competencia. FALTA a trava efetiva que bloqueia novos lancamentos na competencia fechada (a funcao hoje nao impede lancamentos no periodo). RD-38 (05/12).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
