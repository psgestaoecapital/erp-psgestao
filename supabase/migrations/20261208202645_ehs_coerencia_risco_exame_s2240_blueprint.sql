-- RADAR Eng. Chefe 06/12 — lacuna ESSENCIAL no blueprint vivo do EHS (vertical ehs, tela 6 "M6
-- Saúde ocupacional, NR-7"): alerta de COERÊNCIA cruzando o risco (GRO/PGR e LTCAT) com o exame
-- (PCMSO, matriz risco→exame) e com o eSocial (S-2240). A fiscalização cruza exatamente esses
-- dados; hoje a tela 6 tem a matriz risco→exame e o PCMSO, e a tela 15 tem o S-2240, mas nenhum
-- requisito exige o ALERTA quando um agente nocivo fica sem exame no PCMSO ou ausente/divergente
-- do S-2240. Registra a NECESSIDADE no blueprint antes da PR de tela; desenho próprio (RD-96),
-- sem nome de terceiros (RD-100).
-- Aditiva e idempotente: INSERT com guarda NOT EXISTS pela chave natural (vertical, tela_num, requisito).
-- Sem UPDATE/DELETE, sem tocar linha existente. Tabela global de blueprint (sem company_id, sem dado de cliente).
-- Code: code-desenvolvedor-3

INSERT INTO public.blueprint_tela_requisito
  (vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
SELECT v.vertical, v.tela_num, v.tela_nome, v.rota_padrao, v.requisito, v.tipo, v.prioridade, v.status_baseline
FROM (VALUES
  ('ehs', 6, 'PS EHS · M6 Saúde ocupacional (NR-7)', NULL,
   'Alerta de coerência risco × exame × eSocial: todo agente nocivo reconhecido no GRO/PGR e no LTCAT do trabalhador precisa ter o exame correspondente no PCMSO (pela matriz risco→exame) e constar no S-2240; a tela sinaliza, por trabalhador e por função, agente sem exame no PCMSO ou ausente/divergente do que foi enviado no S-2240 — o cruzamento que a fiscalização faz. [RADAR Eng. Chefe 06/12]',
   'guard', 'essencial', 'ausente')
) AS v(vertical, tela_num, tela_nome, rota_padrao, requisito, tipo, prioridade, status_baseline)
WHERE NOT EXISTS (
  SELECT 1 FROM public.blueprint_tela_requisito b
  WHERE b.vertical = v.vertical AND b.tela_num = v.tela_num AND b.requisito = v.requisito
);
