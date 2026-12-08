-- Reauditoria do Blueprint do Hub de Projetos — tela 335
-- "Hub V30 · Minhas aprovacoes (app)" (rota /dashboard/projetos/aprovacoes, 3 requisitos essenciais, 0 cobertos).
-- Esta migration SO grava blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo
-- BANCO/CODIGO VIVO (RD-38), sem alterar requisito, sem tocar status_baseline e sem tocar em dado de
-- cliente (RD-100). Referencia os requisitos apenas pelo id.
--
-- Leitura ao vivo (12/2026):
--  Rota src/app/dashboard/projetos/aprovacoes/page.tsx existe e reutiliza (RD-26) o backend de medicao:
--   fn_obra_medicao_etapa_minhas_pendentes / _listar / _iniciar / _decidir (os 4 existem em pg_proc) e o
--   componente src/components/hub/MedicaoEtapas. Mobile-first, aprova/devolve pela cadeia de 6 etapas
--   (lancamento, aceite_contratado, engenharia, gestao_pessoas, diretoria, financeiro).
--  NAO ha funcao de notificacao de aprovacao (email/WhatsApp/app) para medicao (pg_proc = 0).
--  minhas_pendentes cobre SO medicao (nao ha variante de compras/orcamento na caixa).
--  Telas de aprovacao por vertical ainda separadas: src/app/dashboard/oficina/aprovacao e
--   src/app/dashboard/pm/aprovacao existem em paralelo (nao ha componente generico fila+alcada+trilha).
--  Nao ha objeto de "modo de uso" (Construtora/Prestadora/Escritorio/PF) — ver tela 328.
--
-- Resultado: 0 atendido, 3 parcial.
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = nao ha.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('0f153d77-fb7a-4025-9fd4-6096e3a8ffd4', 'parcial',
   'Caixa de aprovacoes no celular (cada um ve so o que esta com ele; valor, obra, fotos, documentos, historico das etapas; aprova/devolve com motivo em um toque; notificacao por app/email/WhatsApp): a rota /dashboard/projetos/aprovacoes existe, mobile-first, mostra as medicoes pendentes do usuario (fn_obra_medicao_etapa_minhas_pendentes) com valor/obra e aprova/devolve pela cadeia de etapas via MedicaoEtapas (fn_obra_medicao_etapa_decidir). FALTA: a caixa cobre SO medicoes (ainda nao compras nem orcamentos), nao mostra fotos/documentos na propria caixa e NAO ha notificacao por app/email/WhatsApp (nenhuma funcao de notificacao de aprovacao em pg_proc).'),
  ('4dc2b15f-1a8b-4802-8a62-640ecc707f4a', 'parcial',
   'Componente compartilhado de aprovacao (fila + alcada + trilha) reusavel por Compras, Oficina e P&M, sem tela de aprovacao por vertical (RD-26): a tela de projetos reutiliza o backend e o componente de medicao (MedicaoEtapas + RPCs da cadeia), evitando recriar. FALTA: nao e um componente GENERICO de aprovacao por fila/alcada/trilha — e especifico de medicao de obra; /dashboard/oficina/aprovacao e /dashboard/pm/aprovacao continuam como telas separadas, nao consomem o mesmo mecanismo.'),
  ('b6115731-2cd6-450b-a79a-911984764531', 'parcial',
   'Modos (Construtora: engenharia/RH/diretoria/financeiro; Prestadora: aceita a medicao dela e ve ate o pagamento; Escritorio: fiscal aprova a medicao do empreiteiro pelo cliente; Pessoa fisica: aprova a medicao do empreiteiro dela): a cadeia de 6 etapas ja contempla os papeis (aceite_contratado = lado prestadora; engenharia/gestao_pessoas/diretoria/financeiro = lado construtora), o que atende a essencia dos modos. FALTA: nao ha objeto de "modo de uso" que configure/filtre a caixa por Construtora/Prestadora/Escritorio/PF (ver tela 328) — os modos sao implicitos na cadeia, nao selecionaveis.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
