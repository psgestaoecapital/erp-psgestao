-- P&M · tela 121 (Planejamento de recursos e capacidade · req 9a3d9e1d): "Utilização por função".
-- A visão de utilização (faturável × não faturável) já existe por pessoa e por período (fn_pm_utilizacao_heatmap,
-- que já devolve o cargo de cada pessoa). Esta é a fatia FRONT que agrega essa mesma leitura por FUNÇÃO (cargo).
-- Aqui só acrescentamos a ajuda "?" (RD-95) do novo bloco; não há mudança de estrutura, função ou dado de cliente.
-- Aditiva e idempotente (ON CONFLICT DO NOTHING).
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
 ('pm.produtividade.por_funcao','/dashboard/pm/produtividade','Utilização da equipe · Por função','Utilização por função',
  'Nada a preencher: é uma leitura. A tela soma as horas da equipe por função (o cargo de cada pessoa) no período escolhido.',
  'Mostra onde a capacidade está sendo usada — e quanto dela é faturável — agrupando por função, não só por pessoa. Ajuda a ver qual função está sobrecarregada ou ociosa e a planejar contratação e alocação.',
  'Em "Social" a utilização pode estar em 92% com 80% das horas faturáveis; em "Atendimento", 60% de utilização e 40% faturável.',
  'Ler só a utilização e esquecer o faturável: uma função pode estar cheia de horas internas (não faturáveis) e ainda assim parecer ocupada.',
  'pm',68,1,'publicado')
ON CONFLICT (chave) DO NOTHING;
