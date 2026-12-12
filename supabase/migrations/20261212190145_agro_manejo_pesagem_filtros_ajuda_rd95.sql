-- RD-95 · Agro › Manejo & Pesagem (/dashboard/agro/manejo), aba Pesagem: os quatro campos
-- de cabeçalho da pesagem em lote — Data, Método, Lote e Piquete — estavam sem "?". A auditoria
-- 10/12 apontou campos sem ajuda nas telas de Agro; esta semeia as chaves e a tela ganha o
-- <AjudaCampo chave="agro.manejo.pesagem.*"> na mesma PR.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.manejo.pesagem.data',
   '/dashboard/agro/manejo',
   'Agro',
   'Data',
   'A data em que os animais foram pesados. Vale para todas as pesagens lançadas nesta tela; se um animal foi pesado em outro dia, ajuste a data antes de registrar.',
   'É a data base do cálculo do GMD (ganho médio diário): o sistema mede o intervalo entre esta pesagem e a anterior de cada animal para dividir o peso ganho pelos dias.',
   'Ex.: 10/12/2026 — mutirão de pesagem do curral da manhã.',
   'Lançar com a data de hoje quando a pesagem foi feita dias antes: o intervalo fica curto e o GMD sai alto demais.',
   'agro', 1, 'publicado'),
  ('agro.manejo.pesagem.metodo',
   '/dashboard/agro/manejo',
   'Agro',
   'Método',
   'Como o peso foi obtido: Balança (pesagem real), Fita (fita de medição torácica), Visual (estimativa a olho) ou Estimado (cálculo a partir do histórico).',
   'Registra a confiança do número. Pesos de balança valem mais para o GMD e para o custo por arroba; fita e visual servem de acompanhamento quando não dá para pesar.',
   'Ex.: Balança — tronco de pesagem do confinamento.',
   'Marcar Balança numa estimativa a olho: o GMD e o ganho do lote passam a confiança que o dado não tem.',
   'agro', 2, 'publicado'),
  ('agro.manejo.pesagem.lote',
   '/dashboard/agro/manejo',
   'Agro',
   'Lote',
   'Filtra os animais do lote escolhido para pesar em sequência. Deixe em "—" para ver todos. Escolher um lote limpa o filtro de Piquete.',
   'Serve para pesar um grupo de cada vez, sem perder animal nem repetir. O GMD depois é apurado por lote, então pesar o lote fechado deixa o indicador do lote completo.',
   'Ex.: Lote 2026-A (bezerros desmamados).',
   'Esquecer de limpar o filtro e achar que o rebanho tem só os animais daquele lote — a lista some os demais de propósito.',
   'agro', 3, 'publicado'),
  ('agro.manejo.pesagem.piquete',
   '/dashboard/agro/manejo',
   'Agro',
   'Piquete',
   'Filtra os animais que estão no piquete (área) escolhido para pesá-los juntos. Deixe em "—" para ver todos. Escolher um piquete limpa o filtro de Lote.',
   'Ajuda a pesar por onde o gado está hoje, quando o manejo é por área e não por lote. É um filtro de tela: não muda a área do animal.',
   'Ex.: Piquete Sede — animais recolhidos para a pesagem.',
   'Usar o piquete e o lote ao mesmo tempo esperando os dois juntos: um escolha zera o outro, então vale só o último marcado.',
   'agro', 4, 'publicado')
ON CONFLICT (chave) DO NOTHING;
