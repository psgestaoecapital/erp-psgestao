-- Hub de Projetos · "Gerar quantitativo + 3 vias" (CEO 03/12, chamado #13250 / Tryo Gesso) — PR 1, fatia C2a:
-- VIA DO CLIENTE (primeira das 3 vias) na tela 336 (src/app/dashboard/projetos/quantitativo).
--
-- A via do cliente é uma VISÃO do MESMO quantitativo vigente (uma fonte, três visões — requisito do blueprint #7623,
-- não duplicado aqui): a lista de materiais e mão de obra com quantidade e unidade, SEM custos nem margens e com o
-- nome da empresa, para entregar ao cliente. Ela reusa as colunas já existentes (grupo, item, unidade, quantidade) e
-- apenas esconde custo unitário, custo total e a conta aberta. As próximas fatias trazem a via estoque (com conversão
-- de embalagem), a via obra, o PDF (A4) e o link do cliente.
--
-- Esta migration é SÓ DADO (RD-95), aditiva e idempotente: 1 texto de "?" para o seletor de visão. Não cria/altera
-- tabela, função, RLS nem toca dado de cliente. Nenhum nome de sistema de terceiros (RD-100).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, vertical, status, ordem, versao, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.chave, '/dashboard/projetos/quantitativo', 'Quantitativo', 'hub_projetos', 'publicado', v.ordem, 1,
       v.rotulo, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('projetos.quantitativo.visao', 15, 'Visão do documento',
    'Escolha como ver o mesmo quantitativo vigente: "Documento interno" (com custos e a conta aberta) ou "Via do cliente" (só materiais, quantidades e unidades, sem valores).',
    'Permite mostrar a lista de materiais ao cliente sem expor custo nem margem, a partir da mesma fonte — ao gerar uma nova versão, as duas visões mudam juntas.',
    'Em "Via do cliente", a resina autonivelante aparece com a quantidade e a unidade, mas sem o custo unitário nem o total.',
    'Enviar a visão "Documento interno" ao cliente: ela mostra seus custos e a conta aberta — use a "Via do cliente" para o que sai da empresa.')
) AS v(chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo a WHERE a.chave = v.chave
);
