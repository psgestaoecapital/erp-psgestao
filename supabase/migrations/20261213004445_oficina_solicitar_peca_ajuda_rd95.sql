-- RD-95 · Oficina › Diagnóstico › modal "Solicitar peça ao dono" (SolicitarPecaModal, usado em
-- /dashboard/oficina/diagnostico): os campos Peça, Quantidade e Observação estavam SEM o "?" de
-- ajuda. Esta migration semeia as três chaves; a mesma PR de tela adiciona os
-- <AjudaCampo chave="..."> correspondentes.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('oficina.solicitar_peca.peca',
   '/dashboard/oficina/diagnostico',
   'Oficina',
   'Peça',
   'Busque a peça no estoque pelo código ou nome e toque na sugestão. Não achou? Escreva o nome da peça no campo que aparece. Aqui NÃO se informa preço — quem decide a compra é o dono.',
   'Diz ao dono exatamente qual peça o mecânico precisa para o serviço, ligada ao item do estoque quando existe.',
   'Ex.: buscar "pastilha diant" e escolher a sugestão; ou escrever "Coxim do motor LD" quando não há cadastro.',
   'Pedir uma peça genérica ("parafuso") sem identificar qual: o dono não consegue cotar nem comprar certo.',
   'oficina', 1, 'publicado'),
  ('oficina.solicitar_peca.quantidade',
   '/dashboard/oficina/diagnostico',
   'Oficina',
   'Quantidade',
   'Quantas unidades desta peça o serviço precisa. Aceita número decimal quando a unidade for medida (ex.: metros, litros).',
   'Define quanto o dono vai cotar/comprar; evita pedir a mais ou a menos do que o serviço exige.',
   'Ex.: 2 pastilhas; 1,5 (um metro e meio de mangueira).',
   'Deixar 1 por padrão quando o serviço usa 2: falta peça no meio do reparo.',
   'oficina', 2, 'publicado'),
  ('oficina.solicitar_peca.observacao',
   '/dashboard/oficina/diagnostico',
   'Oficina',
   'Observação',
   'Opcional. Detalhe que ajude o dono a comprar certo: estado da peça antiga, marca preferida, urgência.',
   'Dá ao dono o contexto para escolher a peça e o fornecedor sem precisar perguntar de volta ao mecânico.',
   'Ex.: "peça antiga muito gasta, cliente pediu original".',
   'Escrever o preço aqui: o preço não entra nesta solicitação — é o dono que decide a compra.',
   'oficina', 3, 'publicado')
ON CONFLICT (chave) DO NOTHING;
