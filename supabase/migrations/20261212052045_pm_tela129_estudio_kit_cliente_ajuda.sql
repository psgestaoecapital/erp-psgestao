-- P&M · tela 129 "IA · Estúdio de criação com kit da marca" (req fa3fef5e) · AJUDA "?" (RD-95)
-- Requisito literal (blueprint tela 129, id fa3fef5e-...):
--   "Modelos com campos variáveis por cliente: uma peça-mestre gera as variações e o redimensionamento
--    automático para todos os formatos de rede (feed, story, reels, banner), dentro do kit da marca."
--
-- O Estúdio (/dashboard/pm/estudio) passa a mostrar os CAMPOS VARIÁVEIS POR CLIENTE — o kit da marca do cliente
-- escolhido (tom de voz, cores e termos obrigatórios/proibidos), que é o que a peça-mestre usa nas variações.
-- Leitura pura (fn_agency_marca_ler). Esta migration só semeia as chaves de ajuda "?" (RD-95) da fatia de FRONT.
-- 100% ADITIVO/IDEMPOTENTE: INSERT de chaves NOVAS em erp_ajuda_campo com ON CONFLICT (chave) DO NOTHING; não
-- toca linha existente, estrutura, RLS ou grant; não grava dado de cliente.
-- Code: desenvolvedor_5_g

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.estudio.cliente', '/dashboard/pm/estudio', 'Kit da marca do cliente', 'Cliente',
  'Escolha o cliente cuja peça você vai criar: o estúdio mostra o kit da marca dele (tom, cores e termos).',
  'É o kit do cliente que define os campos variáveis da peça-mestre — o tom do texto, as cores e os termos que entram (ou nunca entram) nas variações.',
  'Café Serra Azul — para gerar os posts no tom e nas cores da marca dele.',
  'A lista só mostra clientes da sua própria agência; sem cliente escolhido, o estúdio mostra só os formatos-alvo.',
  'pm', 1, 1, 'publicado'),
 ('pm.estudio.kit_tom', '/dashboard/pm/estudio', 'Kit da marca do cliente', 'Tom de voz',
  'O jeito de falar da marca do cliente, cadastrado no kit da marca (aba Marca do cadastro do cliente).',
  'A peça-mestre e as legendas das variações saem neste tom de voz, para toda rede ficar com a mesma voz da marca.',
  'Acolhedor e próximo, frases curtas, convite ao encontro.',
  'Sem tom cadastrado, o texto sai no tom padrão; cadastre o kit do cliente para o tom certo.',
  'pm', 2, 1, 'publicado'),
 ('pm.estudio.kit_cores', '/dashboard/pm/estudio', 'Kit da marca do cliente', 'Cores da marca',
  'As cores oficiais da marca do cliente, cadastradas no kit (cada uma com nome e código).',
  'As variações da peça usam estas cores, para feed, story, reels e banner saírem na identidade visual da marca.',
  'Verde-serra, Creme e Grão (3 cores).',
  'Sem cores cadastradas, o estúdio não tem a paleta da marca; cadastre as cores no kit do cliente.',
  'pm', 3, 1, 'publicado'),
 ('pm.estudio.kit_termos', '/dashboard/pm/estudio', 'Kit da marca do cliente', 'Termos da marca',
  'As palavras que a marca SEMPRE usa (obrigatórias) e as que NUNCA pode usar (proibidas), do kit da marca.',
  'A geração garante os termos obrigatórios e remove os proibidos das legendas, para a peça nunca fugir da marca.',
  'Obrigatório: "grãos especiais". Proibido: "barato".',
  'Sem termos cadastrados, a verificação não tem o que conferir; cadastre os termos no kit do cliente.',
  'pm', 4, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
