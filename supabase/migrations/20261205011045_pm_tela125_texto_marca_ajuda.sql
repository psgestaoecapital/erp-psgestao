-- P&M · Tela 125 · Assistente de IA operacional · AJUDA "?" do "texto no tom da marca" (req 2d88b98a)
-- Requisito literal do blueprint (tela 125, id 2d88b98a-1571-47de-af74-6b9aecc005ea):
--   "ref. mercado: Geração e reescrita de texto no tom da marca, com verificação de palavras bloqueadas."
-- Semeia as chaves de ajuda (RD-95) dos campos/ações da tela /dashboard/pm/texto-marca, para a PR de FRONT usar.
-- 100% ADITIVO: só INSERT de chaves NOVAS em erp_ajuda_campo, com ON CONFLICT DO NOTHING (idempotente).
-- Não toca em linha existente; não altera estrutura; não grava dado de cliente.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.texto_marca.tela', '/dashboard/pm/texto-marca', 'Texto no tom da marca', 'Texto no tom da marca',
  'Escolha o cliente, diga o que quer dizer e o assistente escreve (ou reescreve) no tom de voz da marca dele.',
  'Gera e reescreve textos no tom da marca e já confere as palavras bloqueadas do cliente, para o texto sair pronto para revisar.',
  'Gerar um texto de anúncio no tom da Marca X, sem usar os termos que ela proíbe.',
  'Sem o kit da marca cadastrado (tom e palavras), o texto sai no tom padrão; cadastre o kit do cliente para o tom certo.',
  'pm', 1, 1, 'publicado'),
 ('pm.texto_marca.cliente', '/dashboard/pm/texto-marca', 'Texto no tom da marca', 'Cliente',
  'O cliente cujo tom de voz e palavras bloqueadas o texto deve seguir.',
  'É o kit da marca do cliente (tom, termos obrigatórios e proibidos) que guia a escrita e a verificação.',
  'Marca X — tom próximo e otimista, proíbe a palavra "barato".',
  'A lista só mostra clientes da sua própria agência.',
  'pm', 2, 1, 'publicado'),
 ('pm.texto_marca.modo', '/dashboard/pm/texto-marca', 'Texto no tom da marca', 'O que fazer',
  'Escolha entre gerar um texto novo a partir de um assunto, ou reescrever um texto que você já tem.',
  'Define se o assistente cria do zero (Gerar) ou melhora o seu texto mantendo o sentido (Reescrever).',
  'Reescrever uma legenda que ficou seca para o tom da marca.',
  'Nenhum: os dois modos conferem as palavras bloqueadas do cliente.',
  'pm', 3, 1, 'publicado'),
 ('pm.texto_marca.assunto', '/dashboard/pm/texto-marca', 'Texto no tom da marca', 'Assunto',
  'Em poucas linhas, sobre o que é o texto: o objetivo, o público e o que não pode faltar.',
  'Quanto mais claro o assunto, mais certeiro o texto; é a base da geração.',
  'Lançamento da coleção de verão, público jovem, destacar o frete grátis.',
  'Assunto vazio: no modo Gerar o assistente precisa saber sobre o que escrever.',
  'pm', 4, 1, 'publicado'),
 ('pm.texto_marca.texto', '/dashboard/pm/texto-marca', 'Texto no tom da marca', 'Texto a reescrever',
  'Cole aqui o texto que você já tem e quer deixar no tom da marca.',
  'O assistente reescreve mantendo o sentido, ajustando o tom e tirando as palavras bloqueadas.',
  'Uma legenda pronta que precisa ficar mais no tom da marca.',
  'No modo Reescrever, sem texto não há o que reescrever.',
  'pm', 5, 1, 'publicado'),
 ('pm.texto_marca.acao', '/dashboard/pm/texto-marca', 'Texto no tom da marca', 'Gerar/Reescrever',
  'Pede ao assistente para escrever (ou reescrever) o texto no tom da marca.',
  'Gera o texto e já marca se alguma palavra bloqueada precisou ser removida, para você revisar antes de usar.',
  'Clicar em "Gerar" e revisar o resultado antes de mandar ao cliente.',
  'Se o limite de IA do dia da empresa estourou, o assistente avisa e você escreve manualmente.',
  'pm', 6, 1, 'publicado')
ON CONFLICT (chave) DO NOTHING;
