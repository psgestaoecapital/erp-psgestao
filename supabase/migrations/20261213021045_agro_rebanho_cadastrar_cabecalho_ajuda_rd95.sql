-- RD-95 · Agro › Rebanho › Cadastrar (/dashboard/agro/rebanho/cadastrar): os 5 campos do
-- bloco "Cabeçalho do manejo" (Piquete/Área, Lote, Categoria, Origem, Data de entrada)
-- estavam SEM o "?" de ajuda. Esta migration semeia as 5 chaves; a mesma PR de tela
-- adiciona os <AjudaCampo chave="..."> correspondentes, visíveis ao lado de cada rótulo.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.rebanho.cadastrar.area_atual',
   '/dashboard/agro/rebanho/cadastrar',
   'Cabeçalho do manejo',
   'Piquete / Área',
   'Escolha o piquete ou a área onde os animais deste lançamento estão agora. A lista traz as áreas já cadastradas na fazenda (pasto, confinamento, curral).',
   'Define a lotação de cada área e o histórico de onde cada animal passou — base para rodízio de pasto, taxa de ocupação e rastreio sanitário.',
   'Ex.: ao dar entrada em 30 bezerros desmamados, selecione "Piquete 17 - Recria".',
   'Deixar sem área: o animal entra "sem localização" e some dos relatórios de ocupação e de rodízio.',
   'agro', 10, 'publicado'),
  ('agro.rebanho.cadastrar.lote',
   '/dashboard/agro/rebanho/cadastrar',
   'Cabeçalho do manejo',
   'Lote',
   'Opcional: agrupe os animais num lote de manejo (mesma fase, mesmo objetivo). Use "Novo lote" para criar um na hora ou deixe "sem lote" se ainda não quer agrupar.',
   'O lote junta animais que andam e são manejados juntos; relatórios de ganho de peso, vacinação e venda saem por lote, não só por animal.',
   'Ex.: crie o lote "Bezerros 2026 - Recria" e vincule todos os desmamados do ano.',
   'Misturar fases no mesmo lote (bezerro com boi de abate): os indicadores do lote ficam sem sentido.',
   'agro', 11, 'publicado'),
  ('agro.rebanho.cadastrar.categoria',
   '/dashboard/agro/rebanho/cadastrar',
   'Cabeçalho do manejo',
   'Categoria',
   'Informe a categoria do animal (bezerro, novilha, vaca, garrote, boi etc.). A categoria muda conforme idade, sexo e finalidade.',
   'A categoria classifica o rebanho para o inventário, o cálculo de unidade animal (UA) e os relatórios de evolução do plantel.',
   'Ex.: fêmea de ~18 meses ainda não coberta → "Novilha".',
   'Escolher a categoria errada: a contagem por categoria e a conversão em UA ficam distorcidas.',
   'agro', 12, 'publicado'),
  ('agro.rebanho.cadastrar.origem',
   '/dashboard/agro/rebanho/cadastrar',
   'Cabeçalho do manejo',
   'Origem',
   'Diga se o animal foi "Nascido" na própria fazenda ou "Comprado" de terceiros. Ao escolher "Comprado", aparece o campo do fornecedor.',
   'Separa nascimento (sem custo de aquisição) de compra (com valor de entrada) — essencial para o custo do animal e para o GTA/rastreabilidade.',
   'Ex.: bezerro de parição da fazenda → "Nascido"; lote adquirido em leilão → "Comprado".',
   'Marcar "Nascido" num animal comprado: o custo de aquisição não entra e o custo do arroba fica subestimado.',
   'agro', 13, 'publicado'),
  ('agro.rebanho.cadastrar.data_entrada',
   '/dashboard/agro/rebanho/cadastrar',
   'Cabeçalho do manejo',
   'Data de entrada',
   'Data em que o animal entrou neste controle: o nascimento (se nascido) ou a data da compra/chegada (se comprado).',
   'É o marco inicial do tempo de permanência, do ganho de peso diário e da idade usada nos relatórios do rebanho.',
   'Ex.: compra recebida em 05/12/2026 → informe 05/12/2026.',
   'Usar a data de hoje para um animal que entrou há meses: o tempo de cocho e o ganho diário saem errados.',
   'agro', 14, 'publicado')
ON CONFLICT (chave) DO NOTHING;
