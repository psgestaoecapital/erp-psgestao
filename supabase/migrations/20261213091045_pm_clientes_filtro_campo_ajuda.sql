-- P&M · Carteira (tela 17 · req 01cb4f46) · ajuda "?" dos novos filtros da carteira por CAMPO adicional.
-- A lista de clientes (/dashboard/producao, aba Clientes) passou a filtrar também por um campo adicional
-- (datas/texto/número/lista/booleano) definido em Configurações, além do grupo já existente.
-- Os dois controles novos ("Campo adicional" e "valor") precisam do "?" (RD-95): esta migration cadastra as chaves.
-- ADITIVA e idempotente (ON CONFLICT (chave) DO NOTHING). Nenhuma estrutura, nenhum dado de cliente.
-- RD-52: arquivo em supabase/migrations + PR (faixa Dev 5 :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
 (
  'pm.clientes.filtro_campo',
  '/dashboard/producao',
  'Carteira · Filtros',
  'Campo adicional',
  'Escolha um dos campos adicionais da ficha do cliente (criados em Configurações › Campos do cliente) para filtrar a carteira por ele.',
  'Segmenta a carteira pelos seus próprios critérios, além do grupo: ex. porte, cidade, data de início, plano.',
  'Ex.: escolher "Cidade" e depois o valor "Fortaleza".',
  'Escolher o campo e não informar o valor: o filtro só age quando os dois estão preenchidos.',
  'pm',
  61,
  'publicado'
 ),
 (
  'pm.clientes.filtro_campo_valor',
  '/dashboard/producao',
  'Carteira · Filtros',
  'Valor do campo',
  'Informe o valor procurado no campo escolhido. Em campo de lista ou Sim/Não, o filtro é exato; em texto, número ou data, mostra quem contém o que você digitou.',
  'Fecha o filtro por campo adicional: mostra só os clientes cujo valor bate com o procurado.',
  'Ex.: no campo "Plano", o valor "Premium".',
  'Digitar o valor com o campo adicional em "Nenhum": escolha antes qual campo filtrar.',
  'pm',
  62,
  'publicado'
 )
ON CONFLICT (chave) DO NOTHING;
