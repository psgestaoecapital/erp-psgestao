-- Reauditoria do Blueprint do Hub de Projetos (hub_projetos) — tela 8
-- "Base protegida · Catalogo de Servicos e Composicao (BOM)" (rota /dashboard/projetos/catalogo).
-- Um requisito essencial seguia sem cobertura (req 3ce2d92f). Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente, NOT EXISTS), reavaliada pelo CODIGO/BANCO VIVOS
-- (RD-38), sem alterar requisito e sem tocar em dado de cliente.
--
-- Evidencia lida ao vivo (12/2026):
--   A tela /dashboard/projetos/catalogo (src/app/dashboard/projetos/catalogo/page.tsx) tem DUAS abas
--   (linhas 186-187): "Meu catalogo" (servicos da empresa) x "Biblioteca padrao PS" (referencia, SO LEITURA).
--   A aba Biblioteca renderiza src/components/projetos/BibliotecaPadraoPS.tsx, que le
--   projetos_ref_servico_padrao filtrada pelos RAMOS da empresa (empresa_hub_perfil.ramos; sem perfil =
--   edificacao), mostra codigo, EAP (etapa/subetapa), unidade e custo de material/mao de obra (mediana +
--   faixa min-max); o botao "Usar" copia 1 servico via fn_projetos_usar_servico_padrao. A aba tem deep-link
--   (?aba=biblioteca). Nao ha edicao da biblioteca de referencia pela tela (somente leitura).
--
--   Prova RD-38 (banco vivo): projetos_ref_servico_padrao = 1536 servicos; projetos_ref_ramo = 18 ramos;
--   ramo edificacao @> = 1536.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  ('3ce2d92f-aca7-4e19-bd46-655eeb76957f', 'atendido',
   'Aba "Biblioteca padrao PS" presente DENTRO do Catalogo (/dashboard/projetos/catalogo, page.tsx L186-187: aba "meu" x "biblioteca", deep-link ?aba=biblioteca), somente leitura: renderiza BibliotecaPadraoPS.tsx, que le projetos_ref_servico_padrao filtrada pelos RAMOS da empresa (empresa_hub_perfil.ramos; sem perfil = edificacao) e so permite "Usar" (copiar 1 servico via fn_projetos_usar_servico_padrao), sem editar a referencia. RD-38: projetos_ref_servico_padrao=1536, projetos_ref_ramo=18, edificacao=1536.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c WHERE c.requisito_id = v.rid::uuid
);
