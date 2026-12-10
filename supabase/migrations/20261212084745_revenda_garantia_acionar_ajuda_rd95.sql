-- RD-95 · Revenda · Garantia (/dashboard/revenda/garantia) · bloco "Acionar garantia"
-- Ajuda "?" do campo de descrição do acionamento, agora coletado num modal do kit (RD-106, no lugar do
-- window.prompt do navegador). O front lê a chave por fn_ajuda_campo_listar; a gravação segue por
-- fn_veic_garantia_acionar (já em produção). ADITIVA e IDEMPOTENTE: só INSERT com ON CONFLICT DO NOTHING;
-- não toca dado de cliente, financeiro, permissão, RLS nem função. Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('revenda.garantia.acionar_descricao','Revenda · Garantia','Problema do acionamento',
 'Descreva o defeito ou problema que o cliente relatou ao acionar a garantia. Pode deixar em branco e detalhar depois na OS.',
 'O texto abre uma OS de preparação para o veículo e orienta o mecânico; o custo do conserto volta ao veículo e ao lucro real da venda.',
 'Barulho na suspensão dianteira ao passar em lombada.',
 'Escrever só "defeito" sem dizer qual: quanto mais claro o problema, mais rápido a OS resolve.',
 1,'/dashboard/revenda/garantia','revenda','publicado')
ON CONFLICT (chave) DO NOTHING;
