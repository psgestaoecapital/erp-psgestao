-- RD-107 (CEO 06/12) · Prazos legais com "COMO RESOLVER" · ajuda RD-95 do bloco "Para resolver"
-- da ficha da norma em /dashboard/conformidade-legal. O bloco mostra a proxima acao, o
-- responsavel e o bloqueio da norma (colunas de 20261208190245). O front le a chave por
-- fn_ajuda_campo_listar. ADITIVA e IDEMPOTENTE: so INSERT com ON CONFLICT DO NOTHING; nao
-- toca dado de cliente, financeiro, permissao, RLS nem funcao. Code: auditor_pdca_2.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
VALUES
('conformidade.ficha.para_resolver','Cumprimento legal · Ficha','Para resolver',
 'Nao se preenche aqui. Vem do ultimo evento da trilha da norma: a proxima acao, quem toca agora e, se houver, o que esta travando.',
 'Diz em uma linha o que falta fazer para a norma avancar e quem e o responsavel, sem precisar ler a trilha inteira. Quando o responsavel e o CEO, aparece o selo "ACAO SUA" e a norma sobe no quadro.',
 'Proxima acao: semear a DEMO e provar o calculo · com aud8claudeps. Bloqueio: aguardando o Senado publicar o valor.',
 'Tratar o bloco como campo editavel: ele e so leitura — a orientacao e gravada pelo evento da trilha (fn_conformidade_evento_registrar).',
 19,'/dashboard/conformidade-legal','nucleo','publicado')
ON CONFLICT (chave) DO NOTHING;
