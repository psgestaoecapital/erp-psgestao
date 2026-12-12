-- Agro · Reprodução & Cria (tela 7 · req 35ea2f8c) — registrar ESTAÇÃO DE MONTA por matriz.
-- A tela já registra IATF, diagnóstico de gestação e parição, e o subtítulo promete "estação de monta",
-- mas o CHECK de erp_pec_repro_evento.estado NÃO aceitava 'estacao_monta' (requisito ficava PARCIAL).
-- Aditivo: o conjunto permitido fica estritamente MAIOR (só acrescenta 'estacao_monta'), então nenhuma
-- linha existente viola. Idempotente (DROP IF EXISTS + ADD do MESMO nome de constraint). A função
-- fn_pec_repro_registrar já grava qualquer estado recebido (sem whitelist própria) — nada a mudar nela.
-- Prova RD-38 (tabela de rascunho, BEGIN/ROLLBACK): o CHECK aceita os 6 estados antigos + 'estacao_monta'
-- e rejeita valor inválido (check_violation).

ALTER TABLE public.erp_pec_repro_evento DROP CONSTRAINT IF EXISTS erp_pec_repro_evento_estado_check;
ALTER TABLE public.erp_pec_repro_evento ADD CONSTRAINT erp_pec_repro_evento_estado_check
  CHECK (estado = ANY (ARRAY['prenha'::text,'vazia'::text,'iatf'::text,'parida'::text,'descarte_repro'::text,'indefinido'::text,'estacao_monta'::text]));

-- "?" (RD-95): o texto do campo "Tipo de evento" agora inclui a entrada na estação de monta.
UPDATE public.erp_ajuda_campo
SET o_que_preencher = 'O que está sendo registrado nesta rodada: Entrada na estação de monta, IATF (inseminação), Diagnóstico de gestação (prenha ou vazia) ou Parição.'
WHERE chave = 'agro.reproducao.evento';
