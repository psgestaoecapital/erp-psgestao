-- Anexos (orçamento, oportunidade, proposta e visita) — fotos pelo celular (pedido do CEO em 11/12/2026, Tryo Gessos):
-- botões "Tirar foto" (abre a câmera) e "Fotos da galeria" (inclui as fotos recebidas no WhatsApp, que o celular
-- guarda na galeria). Texto do "?" (RD-95). Só dado, aditivo e idempotente: não cria/altera tabela, função, RLS nem
-- toca dado de cliente. Sem nome de sistema de terceiros na interface (RD-100): o WhatsApp é citado só como origem
-- das fotos do próprio usuário, não como sistema concorrente.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/orcamentos', 'Anexos', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('crm.anexos.fotos', 90, 'Fotos e anexos',
    '"Tirar foto" abre a câmera do celular e anexa a foto na hora. "Fotos da galeria" deixa escolher várias fotos de uma vez — inclusive as que chegaram pelo WhatsApp, que ficam na galeria do celular. "+ Arquivo" serve para PDF, planta e outros documentos; "+ Link" para pastas na nuvem.',
    'Guarda as fotos da obra e do que o cliente mandou junto do orçamento, para quem orça, vende e executa ver a mesma coisa sem pedir de novo. No orçamento, os anexos ficam na oportunidade dele e aparecem também na oportunidade e na proposta.',
    'Na visita, toque em "Tirar foto" e fotografe o forro. Depois, em "Fotos da galeria", escolha as 5 fotos que o cliente mandou pelo WhatsApp.',
    'Foto do WhatsApp que não aparece na galeria: no WhatsApp, abra a foto e use "Salvar" (ou ligue "Salvar na galeria"). Arquivo acima de 50 MB não sobe: envie como link.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave
);
