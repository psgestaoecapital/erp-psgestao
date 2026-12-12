-- RD-95 · Configurações › Marca (UP-B2, CEO 07/12): "?" do cabeçalho e do campo de logo.
-- A tela nova src/app/dashboard/configuracoes/marca/page.tsx (equipe PS sobe o logo do PRODUTO no bucket 'marca')
-- usa o AjudaCampo nestas chaves. Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem
-- dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('configuracoes.marca.cabecalho',
   '/dashboard/configuracoes/marca', 'Marca', 'Marca',
   'Nada a preencher: é a tela onde a equipe PS define o logo padrão do produto (não é o logo da sua empresa).',
   'O logo enviado aqui aparece no topo do sistema e na aba do navegador para todos; é a identidade do produto PS.',
   'Ex.: logo PS em PNG com fundo transparente.',
   'Confundir com o logo da empresa: o logo do SEU negócio fica em Configurações › Empresa, por empresa.',
   'dev', 10, 'publicado'),
  ('configuracoes.marca.logo',
   '/dashboard/configuracoes/marca', 'Marca', 'Logo do produto',
   'Envie a imagem do logo do produto (PNG, JPG, WEBP ou SVG, até 2 MB). Prefira fundo transparente e boa resolução.',
   'Vira o logo padrão exibido no topo e no favicon de todas as abas. Sem envio, o sistema usa o logo PS do repositório.',
   'Ex.: logo-ps.png, 512×160, fundo transparente.',
   'Enviar uma foto pesada ou com fundo branco: passe do limite de 2 MB ou o logo fica com retângulo branco no topo.',
   'dev', 20, 'publicado')
ON CONFLICT (chave) DO NOTHING;
