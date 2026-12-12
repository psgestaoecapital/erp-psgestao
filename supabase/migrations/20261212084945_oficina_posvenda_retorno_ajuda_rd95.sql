-- RD-95 · Oficina · Pós-venda (/dashboard/oficina/pos-venda) · modal "Agendar retorno"
-- Ajuda "?" do campo "Data do retorno", agora escolhido num modal do kit com <input type="date"> (RD-106,
-- no lugar do window.prompt do navegador). O front lê a chave por fn_ajuda_campo_listar; a gravação segue por
-- fn_oficina_contato_desfecho (já em produção). ADITIVA e IDEMPOTENTE: só INSERT com ON CONFLICT DO NOTHING;
-- não toca dado de cliente, financeiro, permissão, RLS nem função. Code: desenvolvedor_4_g.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('oficina.pos_venda.retorno_data','Oficina · Pós-venda','Data do retorno',
 'Escolha a data que você combinou com o cliente para o retorno (revisão, reparo pendente ou nova conversa).',
 'Entra no acompanhamento do pós-venda para lembrar a equipe de procurar o cliente na data certa.',
 '15/03/2026',
 'Agendar uma data no passado: escolha uma data de hoje em diante.',
 1,'/dashboard/oficina/pos-venda','oficina','publicado')
ON CONFLICT (chave) DO NOTHING;
