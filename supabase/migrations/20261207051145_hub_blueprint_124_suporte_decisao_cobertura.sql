-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 124
-- "Ref. mercado · HB6 · Suporte a Decisao" (orcado x realizado, custo por nivel, fluxo). 4 requisitos
-- essenciais sem cobertura no placar. Esta migration SO grava blueprint_tela_cobertura (aditiva e
-- idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38, metodo "sem abrir tela"),
-- sem alterar requisito e sem tocar em dado de cliente. RD-100: so rotas/funcoes proprias na evidencia.
--
-- Evidencia lida ao vivo (12/2026):
--   req 6aeb41ec (orcado x realizado x a realizar POR OBRA) -> ATENDIDO (o placar dizia parcial):
--     /dashboard/projetos/obras/[id]/cockpit (page.tsx) traz orcado, custo realizado e custo a incorrer
--     (a realizar) por obra, via RPC fn_obra_cockpit_orcamento + fn_obra_custo_listar, com saldo orcado e
--     projecao. Prova RD-38 (banco vivo): pg_proc fn_obra_cockpit_orcamento=1, fn_obra_custo_listar=1.
--   req a8533109 (orcado x medido x comprometido x realizado x a realizar x tendencia POR NIVEL) -> PARCIAL:
--     o cockpit cobre orcado x realizado x a incorrer x projecao(tendencia) x receita medida no nivel da
--     OBRA, mas o "comprometido"/empenhado em OS ainda nao tem valor na OS (comentario no proprio cockpit
--     page.tsx) e a visao POR NIVEL do orcamento (EAP) ainda nao esta montada -> parcial.
--   req b3c03087 (fluxo de caixa por obra com correcao por indice [->GE-B5]) -> PARCIAL:
--     o cockpit mostra pago/pendente/contratado por obra; o fluxo de caixa com correcao por indice e da GE
--     (RD-35, marcador [->GE-B5] no proprio requisito), nao do Hub -> parcial.
--   req 833ec98b (alerta quando item do orcamento atinge X% comprometido) -> AUSENTE:
--     nao ha configuracao de alerta por % comprometido; alem disso o "comprometido" ainda depende de valor
--     na OS que hoje nao existe (cockpit page.tsx) -> ausente.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('6aeb41ec-68ef-4fa4-9c6c-dcf0d6aca746', 'atendido',
   'Orcado x realizado x a realizar por obra presente no cockpit (/dashboard/projetos/obras/[id]/cockpit, page.tsx): orcado, custo realizado e custo a incorrer (a realizar), saldo orcado e projecao, via fn_obra_cockpit_orcamento + fn_obra_custo_listar. RD-38: pg_proc fn_obra_cockpit_orcamento=1, fn_obra_custo_listar=1.'),
  ('a8533109-c8ba-4d85-815e-172727c20067', 'parcial',
   'Cockpit cobre orcado x realizado x a incorrer x projecao(tendencia) x receita medida no nivel da OBRA; o "comprometido"/empenhado em OS ainda nao tem valor na OS (comentario no cockpit page.tsx) e a visao POR NIVEL do orcamento (EAP) ainda nao esta montada.'),
  ('b3c03087-f0a1-45e6-b0ad-dd8b3d5dccfd', 'parcial',
   'Cockpit mostra pago/pendente/contratado por obra; o fluxo de caixa por obra com correcao por indice e da GE (RD-35, marcador [->GE-B5] no requisito), nao do Hub.'),
  ('833ec98b-4f7b-43c2-867e-a1bcd46c2619', 'ausente',
   'Nao ha configuracao de alerta quando um item do orcamento atinge X% comprometido; o "comprometido" ainda depende de valor na OS que hoje nao existe (cockpit page.tsx).')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
