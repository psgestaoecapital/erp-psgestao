-- RD-106 (CEO 28/11) · Aparência (fatia 2): ajuda de campo ("?") dos 3 campos de cor livre da tela
-- Configurações › Aparência (cor da tela / dos ícones / de destaque). Só texto novo, aditivo e idempotente (RD-97):
-- nenhuma linha existente é alterada. Sem RLS/permissão/dado de cliente — catálogo de ajuda.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem)
VALUES
  ('configuracoes.aparencia.cor_fundo', '/dashboard/configuracoes/aparencia', 'Aparência', 'Cores da tela',
   'Escolha a cor de fundo do painel. Clique no quadrado de cor e selecione o tom que preferir.',
   'Deixa o painel com a sua cara. Vale só para você — não muda nada para os outros nem para a empresa; o semáforo e os documentos da marca continuam iguais.',
   'Branco para o padrão da casa; um tom de areia para um fundo mais quente.',
   'Escolher um fundo muito escuro com texto escuro: o sistema avisa quando o contraste fica baixo e não deixa salvar até ficar legível.',
   NULL, 1),
  ('configuracoes.aparencia.cor_icones', '/dashboard/configuracoes/aparencia', 'Aparência', 'Cor dos ícones',
   'Escolha a cor dos ícones do painel. Clique no quadrado de cor e selecione o tom.',
   'Dá identidade aos ícones do menu e das telas sem mexer no significado deles.',
   'Dourado PS para o padrão; um azul sóbrio se preferir um visual mais frio.',
   'Usar uma cor muito clara que some no fundo claro — prefira um tom com bom contraste.',
   NULL, 2),
  ('configuracoes.aparencia.cor_destaque', '/dashboard/configuracoes/aparencia', 'Aparência', 'Cor de destaque',
   'Escolha a cor de destaque (títulos, números em evidência e séries de gráfico). Clique no quadrado e selecione o tom.',
   'Realça o que importa nas telas e nos gráficos, mantendo a leitura clara.',
   'Dourado PS; ou um tom da sua marca para os destaques.',
   'Escolher a mesma cor do fundo — o destaque some. Prefira uma cor que contraste com o fundo.',
   NULL, 3)
ON CONFLICT (chave) DO NOTHING;
