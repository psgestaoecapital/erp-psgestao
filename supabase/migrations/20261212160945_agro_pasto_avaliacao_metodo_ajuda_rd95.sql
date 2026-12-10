-- RD-95 · Agro › Pasto & Lotação (/dashboard/agro/pasto): o seletor de MÉTODO da
-- avaliação (Visual / Altura cm / Oferta kg MS/ha) estava sem "?". A auditoria 10/12
-- apontou /agro/pasto com campo sem ajuda; a migration 20261212091645 cobriu piquete e
-- observação da forrageira. Esta semeia a chave do método; a tela ganha o
-- <AjudaCampo chave="agro.pasto.avaliacao.metodo"> em PR de tela (mesma PR).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pasto.avaliacao.metodo',
   '/dashboard/agro/pasto',
   'Agro',
   'Método da avaliação',
   'Como você vai medir o pasto: Visual (nota do capim a olho — bom, regular ou ruim), Altura (centímetros lidos na régua de pasto) ou Oferta (quilos de matéria seca por hectare).',
   'Define a escala da leitura e qual valor o sistema espera em seguida, para calcular a disponibilidade de forragem e orientar a entrada e a saída do lote no piquete.',
   'Ex.: Altura — a régua marcou 28 cm.',
   'Trocar o método depois de digitar o valor: o número continua na tela, mas passa a valer na escala errada (um valor em cm é lido como kg/ha).',
   'agro', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
