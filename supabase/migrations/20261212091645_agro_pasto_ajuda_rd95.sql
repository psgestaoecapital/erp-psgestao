-- RD-95 · Agro › Pasto & Lotação (/dashboard/agro/pasto): 2 campos estavam sem "?".
-- A auditoria 10/12 apontou /agro/pasto com campo sem ajuda. Faltavam: a observação da
-- forrageira e o seletor de piquete da avaliação de pasto. Esta migration semeia essas 2
-- chaves; a tela ganha o <AjudaCampo chave="..."> em PR de tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pasto.forrageira.observacao',
   '/dashboard/agro/pasto',
   'Agro',
   'Observação da forrageira',
   'Opcional. Qualquer anotação sobre a forrageira cadastrada (época de plantio, manejo, pendência).',
   'Guarda o contexto da forrageira junto do cadastro, visível na lista de referência.',
   'Ex.: resiste bem à seca · reformar no verão.',
   'Colocar aqui o UA/ha (que tem campo próprio) deixa a capacidade fora do cálculo.',
   'agro', 6, 'publicado'),
  ('agro.pasto.avaliacao.piquete',
   '/dashboard/agro/pasto',
   'Agro',
   'Piquete a avaliar',
   'O piquete cujo pasto você está avaliando agora. A lista traz os piquetes cadastrados na propriedade.',
   'Liga a avaliação (visual, altura ou oferta) ao piquete certo, para calcular a disponibilidade e orientar a entrada/saída do lote.',
   'Ex.: Piquete 03 — Mombaça.',
   'Avaliar sem escolher o piquete: a leitura não fica registrada em nenhum pasto.',
   'agro', 2, 'publicado')
ON CONFLICT (chave) DO NOTHING;
