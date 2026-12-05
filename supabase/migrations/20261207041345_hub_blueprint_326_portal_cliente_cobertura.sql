-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 326
-- "Portal do cliente, IA e plataforma" (rota /dashboard/projetos/obras/[id]/portal-cliente).
-- Placar sem cobertura para 9 requisitos essenciais. Esta migration SO grava blueprint_tela_cobertura
-- (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS (RD-38), sem alterar requisito
-- e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--  Lado equipe: src/app/dashboard/projetos/obras/[id]/portal-cliente/page.tsx — a equipe convida/revoga o
--    acesso do cliente a ESTA obra (fn_obra_cliente_acesso_listar/_conceder/_revogar, SECURITY DEFINER,
--    guarda por empresa).
--  Lado cliente (publico): src/app/portal/obras/[id]/page.tsx e src/app/portal/obras/page.tsx — V1 SO LEITURA:
--    avanco/cronograma, fotos do diario (RDO) e medicoes. Seguranca no banco: fn_obra_portal_avanco/_fotos/
--    _medicoes chamam fn_obra_portal_pode_ver(p_obra_id) e negam (42501) quem nao tem acesso ativo;
--    fn_obra_portal_minhas_obras filtra por auth.uid(), entao o cliente so ve as obras LIBERADAS.
--
--  LACUNAS: cliente NAO aprova orcamento/alteracao/medicao/extra pelo portal (V1 so leitura; a data de
--    aprovacao da medicao e apenas exibida); nao ha assistente de IA no portal nem indicacao de incerteza/
--    revisao humana; nao ha canal de comunicacao, registro de duvidas/solicitacoes nem notificacoes; o que o
--    cliente ve ainda nao inclui orcamento/despesas autorizadas, fotos SELECIONADAS, diarios/relatorios
--    liberados seletivamente e documentos; nao ha identidade visual da ORGANIZACAO/profissional (so o design
--    PS); nao ha visibilidade por PASTA de documentos (padrao oculto) nem recursos de plataforma (backup/
--    recuperacao, exportacao dos dados/documentos da conta, atendimento LGPD de acesso/correcao/exclusao).

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== PARCIAIS =====
  ('aeaa7c9d-2ece-4a2d-b865-e196f4989aa1', 'parcial',
   'O cliente com acesso ve SO as obras liberadas (fn_obra_portal_minhas_obras filtra por auth.uid(); fn_obra_portal_pode_ver nega as demais com 42501) e, em cada obra, avanco/cronograma, fotos do diario (RDO) e medicoes. FALTAM, no que ele enxerga, orcamento e despesas autorizadas, fotos SELECIONADAS (hoje saem as do diario), diarios e relatorios liberados de forma seletiva, e documentos.'),
  ('549ebca5-73c9-4d03-aa5d-5d8932510f6c', 'parcial',
   'Ha o painel de andamento da obra com as ultimas informacoes (avanco, cronograma, fotos, medicoes) em src/app/portal/obras/[id]/page.tsx. FALTA a identidade visual da ORGANIZACAO ou do profissional (logo/marca da empresa): hoje o portal usa so o design proprio PS, sem personalizacao por organizacao.'),
  -- ===== AUSENTE =====
  ('5c268448-9538-4245-b440-c68475e6d4ae', 'ausente',
   'O portal e V1 SO LEITURA: o cliente nao aprova orcamento, alteracao, medicao nem servico extra pelo portal (a data de aprovacao da medicao so e exibida, aprovada_em). Nao ha registro de aprovacao do cliente (data/autor/conteudo) gerado pelo portal na main.'),
  ('8940b478-095b-45c9-b8cd-a1142a357868', 'ausente',
   'Nao ha assistente de IA que responda citando os registros usados e a obra, respeitando as permissoes (inclusive no portal): o portal nao tem IA e o calculo de imposto nao e feito por IA nesta tela.'),
  ('06176672-d9be-4b6c-9a69-2560e90aadf6', 'ausente',
   'O BLOCO OPCIONAL de portal por MODO (Construtora/Prestadora/Escritorio/Pessoa fisica) nao esta implementado: o portal e unico, sem variacao por modo.'),
  ('b529849c-846e-4e8f-813e-edd6d766d643', 'ausente',
   'O portal nao tem canal de comunicacao com a equipe, registro de duvidas e solicitacoes nem notificacoes de atualizacoes e pendencias (grep por duvida/solicitacao/mensagem/canal em src/app/portal/obras vazio).'),
  ('4dbc9d02-645b-492f-8303-9ef3528ee925', 'ausente',
   'Como nao ha IA no Hub/portal, nao ha indicacao de grau de incerteza nem revisao humana antes de a saida da IA virar acao relevante.'),
  ('e231201d-41c8-460d-b87a-fd954fd628ed', 'ausente',
   'A tela nao oferece recursos de plataforma: backup e recuperacao de informacoes, exportacao dos dados e documentos da conta, e atendimento LGPD de acesso/correcao/exclusao pelo titular.'),
  ('1158e88f-f11d-4885-969e-5637f1300e67', 'ausente',
   'Nao ha visibilidade por PASTA de documentos no portal (gestor escolher quais pastas o cliente ve, padrao oculto): o portal V1 nao expoe documentos por pasta.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
