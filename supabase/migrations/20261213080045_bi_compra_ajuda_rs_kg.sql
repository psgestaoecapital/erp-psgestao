-- BI Compra de Animais (Indústria · Frioeste) — CEO 11/12: todo preço por arroba aparece também em R$/kg de carcaça.
-- A tela ganha a coluna "R$/kg" na tabela de produtores; RD-95 exige o "?" com texto no banco. Aditiva e idempotente:
-- só uma linha nova em erp_ajuda_campo (catálogo de ajuda, sem dado de cliente).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES ('compra.rs_kg', 'BI Compra de Animais', 'Preço por kg de carcaça (R$/kg)', 'Indicador calculado.',
        'O mesmo preço da arroba dividido por 15: quanto foi pago por kg de carcaça do gado para abate. Reposição (engorda) fica fora: é paga por cabeça.',
        'R$ 335,00 por arroba = R$ 22,33 por kg de carcaça.',
        'Comparar com preço de kg vivo: aqui é kg de carcaça (o vivo é bem menor por causa do rendimento).',
        4, '/dashboard/inteligencia/recepcao', 'industria', 'publicado')
ON CONFLICT (chave) DO NOTHING;
