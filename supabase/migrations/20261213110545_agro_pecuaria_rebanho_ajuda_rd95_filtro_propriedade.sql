-- RD-95: o seletor de Propriedade (filtro do topo) de /dashboard/agro/pecuaria/rebanho ganha rótulo + "?".
-- Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE). Fecha a cobertura RD-95 da tela.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('agro.pecuaria.rebanho.filtro_propriedade',
   '/dashboard/agro/pecuaria/rebanho',
   'Rebanho',
   'Propriedade',
   'Escolha a propriedade (fazenda) cujo rebanho você quer ver e manejar. A lista traz as propriedades já cadastradas em Propriedades & Áreas.',
   'Filtra todo o rebanho, lotes e lançamentos por propriedade: separa o gado de cada fazenda e evita somar animais de unidades diferentes.',
   'Ex.: com duas fazendas, selecione "Estância Umuarama" para ver só os animais dela.',
   'Lançar um animal com a propriedade errada selecionada: ele entra no rebanho da fazenda errada e some dos relatórios da unidade certa.',
   'agro', 9, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
