-- RD-95 · Agro › Propriedades & Áreas (/dashboard/agro/pecuaria/propriedades):
-- a tela de cadastro de propriedade não tinha o "?" em nenhum campo do formulário
-- "Nova propriedade". Esta migration semeia as chaves de ajuda dos 5 campos do
-- formulário; a mesma PR de tela adiciona os <AjudaCampo chave="..."> correspondentes.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.propriedades.nome',
   '/dashboard/agro/pecuaria/propriedades',
   'Agro',
   'Nome da propriedade',
   'O nome da fazenda, sítio ou estância. Texto livre que identifica a propriedade na lista e nas telas de pecuária e custos.',
   'Identifica a propriedade em todo o módulo (áreas, rebanho, manejo); é por ele que você escolhe onde o animal e a área estão.',
   'Ex.: Fazenda Umuarama · Estância Santa Maria · Sítio do Rio.',
   'Repetir o mesmo nome em duas propriedades dificulta diferenciá-las ao alocar áreas e animais.',
   'agro', 1, 'publicado'),
  ('agro.propriedades.tipo_operacao',
   '/dashboard/agro/pecuaria/propriedades',
   'Agro',
   'Tipo de operação',
   'A etapa da pecuária praticada na propriedade: cria, recria, engorda, semiconfinamento, confinamento ou ciclo completo.',
   'Orienta os indicadores e os relatórios por fase (ganho de peso, lotação, custo por arroba) conforme o que a propriedade faz.',
   'Ex.: "Cria" para quem só produz bezerro; "Ciclo completo" para quem cria, recria e engorda no mesmo lugar.',
   'Marcar "Confinamento" numa fazenda que só faz cria distorce a comparação de desempenho entre propriedades.',
   'agro', 2, 'publicado'),
  ('agro.propriedades.cidade',
   '/dashboard/agro/pecuaria/propriedades',
   'Agro',
   'Cidade',
   'O município onde fica a propriedade. Texto livre, opcional.',
   'Localiza a propriedade para relatórios e para distinguir fazendas com nome parecido em regiões diferentes.',
   'Ex.: Umuarama · Ribas do Rio Pardo · Barretos.',
   'Abreviar demais ("Umua.") dificulta achar a propriedade depois na busca.',
   'agro', 3, 'publicado'),
  ('agro.propriedades.uf',
   '/dashboard/agro/pecuaria/propriedades',
   'Agro',
   'UF',
   'A sigla de duas letras do estado da propriedade. Opcional.',
   'Completa a localização junto com a cidade nos relatórios e na identificação da fazenda.',
   'Ex.: PR · MS · SP.',
   'Escrever o nome do estado por extenso ("Paraná") em vez da sigla de 2 letras.',
   'agro', 4, 'publicado'),
  ('agro.propriedades.area_total_ha',
   '/dashboard/agro/pecuaria/propriedades',
   'Agro',
   'Área total (ha)',
   'O tamanho total da propriedade em hectares. Número, opcional. Use ponto ou vírgula para os decimais.',
   'É a referência da propriedade; a soma das áreas (piquetes, currais, sede) cadastradas abaixo deve caber dentro dela.',
   'Ex.: 1.250 para uma fazenda de mil duzentos e cinquenta hectares.',
   'Informar em alqueires ou em metros quadrados: o campo é sempre em hectares (ha).',
   'agro', 5, 'publicado')
ON CONFLICT (chave) DO NOTHING;
