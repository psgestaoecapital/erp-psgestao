-- RD-95 · Agro › Gestão de pasto (/dashboard/agro/pasto): a avaliação do piquete por
-- método "Visual" (botões Bom/Regular/Ruim) não tinha "?". Os métodos por número (altura/
-- oferta) já têm ajuda (agro.pasto.avaliacao.valor); faltava o seletor da nota visual.
-- A tela ganha o <AjudaCampo chave="agro.pasto.avaliacao.visual"> no mesmo PR de tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pasto.avaliacao.visual',
   '/dashboard/agro/pasto',
   'Agro · Pasto',
   'Nota visual do pasto',
   'Sua avaliação a olho do piquete: Bom (pasto cheio, boa cobertura), Regular (começando a faltar) ou Ruim (pasto baixo ou falhado).',
   'Registra a condição do pasto sem medir altura ou massa — é o alerta rápido que ajuda a decidir rodízio ou reduzir a lotação.',
   'Ex.: Bom na entrada do piquete; Ruim quando o capim já está no talo.',
   'Marcar sempre "Bom" por hábito tira o sentido do alerta — avalie o piquete que vai usar, não a média da fazenda.',
   'agro', 20, 'publicado')
ON CONFLICT (chave) DO NOTHING;
