-- pm · tela 124 (Cobrança · modo profissional liberal/solo) · req 2f0014b0
-- MODELOS PRONTOS (contrato, proposta, escopo, orçamento) para COMEÇAR RÁPIDO.
-- Fatia 1 (banco): catálogo de modelos de PARTIDA mantido pelo produto (PS), para o profissional solo
-- não começar do zero. É um CATÁLOGO DE REFERÊNCIA do sistema (como module_catalog): NÃO tem dado de
-- empresa nem de cliente, NÃO grava financeiro e NÃO toca núcleo (GE/propostas). A fatia seguinte (UI)
-- lista os modelos na tela 124 e o "começar a partir deste modelo" copia o conteúdo para o rascunho do
-- profissional (proposta/orçamento em agency_proposta_modelo; contrato em erp_contrato_modelo) — nada
-- é aplicado ao cliente sem o profissional revisar.
-- 100% ADITIVO: cria 1 tabela de referência + 1 RPC de leitura + ajuda "?". Sem UPDATE/DELETE em dado de cliente.
-- RD-100: sem nome de sistema de terceiros. RD-38: a prova (contagem por tipo) vai no corpo da PR.

-- 1) Catálogo de modelos de partida (referência do sistema; sem company_id)
create table if not exists public.pm_modelo_pronto (
  id          uuid primary key default gen_random_uuid(),
  tipo        text not null check (tipo in ('contrato','proposta','escopo','orcamento')),
  nome        text not null,
  descricao   text,
  conteudo    jsonb not null default '{}'::jsonb,   -- estrutura de partida (itens/secoes/clausulas), sem preço cravado
  tags        text[] not null default '{}'::text[],
  ordem       integer not null default 0,
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);

create index if not exists idx_pm_modelo_pronto_tipo
  on public.pm_modelo_pronto (tipo, ordem)
  where ativo;

comment on table public.pm_modelo_pronto is
  'Modelos prontos (contrato/proposta/escopo/orçamento) de PARTIDA, mantidos pelo produto (tela 124 · solo). Catálogo de referência do sistema, sem dado de empresa/cliente; a tela copia o conteúdo para o rascunho do profissional.';

-- 2) RLS: leitura só do que está ativo; nada para anon/PUBLIC. Catálogo de referência (sem dado por empresa).
alter table public.pm_modelo_pronto enable row level security;
alter table public.pm_modelo_pronto force row level security;

revoke all on table public.pm_modelo_pronto from anon, public;
grant select on table public.pm_modelo_pronto to authenticated;

drop policy if exists pm_modelo_pronto_sel on public.pm_modelo_pronto;
create policy pm_modelo_pronto_sel on public.pm_modelo_pronto
  for select to authenticated
  using (ativo);
-- (sem policy de escrita: o catálogo só muda por migration do produto)

-- 3) RPC de leitura: lista os modelos de partida, opcionalmente por tipo
create or replace function public.fn_pm_modelo_pronto_listar(p_tipo text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_modelos jsonb;
begin
  if p_tipo is not null and p_tipo not in ('contrato','proposta','escopo','orcamento') then
    return jsonb_build_object('ok', false, 'erro', 'Tipo de modelo inválido.');
  end if;

  select coalesce(jsonb_agg(m order by m.tipo, m.ordem, m.nome), '[]'::jsonb) into v_modelos
  from (
    select id, tipo, nome, descricao, conteudo, tags, ordem
    from public.pm_modelo_pronto
    where ativo and (p_tipo is null or tipo = p_tipo)
  ) m;

  return jsonb_build_object('ok', true, 'modelos', v_modelos);
end;
$$;

revoke all on function public.fn_pm_modelo_pronto_listar(text) from anon, public;
grant execute on function public.fn_pm_modelo_pronto_listar(text) to authenticated;

-- 4) SEED dos modelos de partida (idempotente por nome+tipo). Conteúdo genérico, sem preço cravado,
--    sem dado de cliente e sem nome de terceiro (RD-100). O profissional ajusta valores ao usar.
insert into public.pm_modelo_pronto (tipo, nome, descricao, conteudo, tags, ordem)
select v.tipo, v.nome, v.descricao, v.conteudo::jsonb, v.tags, v.ordem
from (values
  ('proposta', 'Social media — gestão mensal',
   'Proposta de partida para gestão mensal de redes sociais (planejamento, criação e publicação).',
   '{"itens":[{"descricao":"Planejamento mensal de conteúdo","quantidade":1,"valor_unitario":null},{"descricao":"Criação de peças (feed e stories)","quantidade":12,"valor_unitario":null},{"descricao":"Agendamento e publicação","quantidade":1,"valor_unitario":null},{"descricao":"Relatório mensal de resultados","quantidade":1,"valor_unitario":null}],"condicao_pagamento":"Mensal, recorrente","observacoes":"Volume de peças ajustável por mês."}',
   array['social','mensal','recorrente'], 10),
  ('proposta', 'Lançamento / campanha',
   'Proposta de partida para um lançamento ou campanha com prazo definido.',
   '{"itens":[{"descricao":"Estratégia e conceito da campanha","quantidade":1,"valor_unitario":null},{"descricao":"Criação de peças da campanha","quantidade":1,"valor_unitario":null},{"descricao":"Gestão de anúncios (período da campanha)","quantidade":1,"valor_unitario":null},{"descricao":"Relatório de encerramento","quantidade":1,"valor_unitario":null}],"condicao_pagamento":"50% na aprovação, 50% na entrega","observacoes":"Verba de mídia não inclusa."}',
   array['campanha','lancamento','projeto'], 20),
  ('orcamento', 'Pacote de conteúdo avulso',
   'Orçamento de partida para um pacote de peças avulsas, sem recorrência.',
   '{"itens":[{"descricao":"Peça para feed","quantidade":4,"valor_unitario":null},{"descricao":"Sequência de stories","quantidade":2,"valor_unitario":null},{"descricao":"Roteiro de vídeo curto","quantidade":1,"valor_unitario":null}],"condicao_pagamento":"À vista na aprovação","observacoes":"Até 2 rodadas de ajuste por peça."}',
   array['avulso','conteudo'], 30),
  ('orcamento', 'Projeto criativo (itens padrão)',
   'Orçamento de partida para um projeto criativo pontual com etapas.',
   '{"itens":[{"descricao":"Briefing e pesquisa","quantidade":1,"valor_unitario":null},{"descricao":"Conceito e direção criativa","quantidade":1,"valor_unitario":null},{"descricao":"Produção das peças","quantidade":1,"valor_unitario":null},{"descricao":"Entrega e arquivos finais","quantidade":1,"valor_unitario":null}],"condicao_pagamento":"Conforme etapas","observacoes":"Prazos definidos no escopo."}',
   array['projeto','criativo'], 40),
  ('escopo', 'Escopo — gestão de redes sociais',
   'Escopo de partida descrevendo o que entra e o que não entra na gestão mensal.',
   '{"secoes":[{"titulo":"Incluído","itens":["Planejamento mensal","Criação das peças combinadas","Agendamento e publicação","Relatório mensal"]},{"titulo":"Não incluído","itens":["Verba de anúncios","Produção audiovisual externa","Atendimento fora do horário comercial"]},{"titulo":"Rodadas de ajuste","itens":["Até 2 ajustes por peça"]}]}',
   array['social','escopo'], 50),
  ('escopo', 'Escopo — produção de conteúdo',
   'Escopo de partida para produção pontual de conteúdo.',
   '{"secoes":[{"titulo":"Entregáveis","itens":["Peças combinadas na proposta","Arquivos abertos quando aplicável"]},{"titulo":"Prazos","itens":["Definidos por etapa na proposta"]},{"titulo":"Aprovações","itens":["Cliente aprova por etapa antes de seguir"]}]}',
   array['conteudo','escopo'], 60),
  ('contrato', 'Prestação de serviços — mensal',
   'Minuta de partida para contrato de prestação de serviços recorrente (mensal).',
   '{"clausulas":[{"titulo":"Objeto","texto":"Prestação dos serviços descritos na proposta/escopo aprovado, em regime mensal."},{"titulo":"Vigência","texto":"Prazo indeterminado, com aviso prévio de 30 dias para encerramento por qualquer das partes."},{"titulo":"Valor e pagamento","texto":"Mensalidade conforme proposta aprovada, vencível todo mês na data combinada."},{"titulo":"Propriedade do material","texto":"Os materiais aprovados e pagos pertencem ao contratante."}],"variaveis":["nome_cliente","valor_mensal","dia_vencimento","data_inicio"]}',
   array['contrato','mensal','recorrente'], 70),
  ('contrato', 'Projeto por escopo fechado',
   'Minuta de partida para contrato de projeto com escopo e prazo fechados.',
   '{"clausulas":[{"titulo":"Objeto","texto":"Execução do projeto descrito no escopo aprovado, com entregáveis e prazos definidos."},{"titulo":"Prazo","texto":"Conforme cronograma do escopo; alterações de escopo podem ajustar prazo e valor."},{"titulo":"Valor e pagamento","texto":"Valor total conforme orçamento aprovado, pago conforme etapas."},{"titulo":"Ajustes de escopo","texto":"Pedidos fora do escopo aprovado são orçados à parte antes de executar."}],"variaveis":["nome_cliente","valor_total","data_inicio","data_entrega"]}',
   array['contrato','projeto'], 80)
) as v(tipo, nome, descricao, conteudo, tags, ordem)
where not exists (
  select 1 from public.pm_modelo_pronto p where p.tipo = v.tipo and p.nome = v.nome
);

-- 5) RD-95: chaves de ajuda "?" do bloco novo (aditivo e idempotente)
insert into public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
values
  ('pm.cobranca.modelos_prontos', '/dashboard/pm/cobranca', 'Modelos prontos', 'Modelos prontos',
   'Nada a preencher: é a lista de modelos de partida (contrato, proposta, escopo e orçamento) prontos para começar rápido.',
   'Dá um ponto de partida profissional para quem trabalha sozinho, sem precisar montar tudo do zero. Você escolhe um modelo e ajusta ao seu cliente.',
   'Precisa mandar uma proposta hoje? Comece pelo modelo "Social media — gestão mensal" e troque só o que muda.',
   'Modelo é só o começo: nada é enviado ou cobrado do cliente até você revisar e aprovar.',
   'pm', 40, 1, 'publicado'),
  ('pm.cobranca.modelo_usar', '/dashboard/pm/cobranca', 'Modelos prontos', 'Começar a partir do modelo',
   'Nada a preencher: é a ação de criar um rascunho a partir do modelo escolhido.',
   'Copia o conteúdo do modelo para um rascunho seu (proposta/orçamento ou contrato), para você só ajustar o que muda neste cliente.',
   'Escolha o modelo, confira os itens e ajuste valores e prazos conforme o caso.',
   'Começar pelo modelo cria um rascunho novo — não altera nem envia nada ao cliente sozinho.',
   'pm', 41, 1, 'publicado')
on conflict (chave) do update set
  rota = excluded.rota, grupo = excluded.grupo, rotulo = excluded.rotulo,
  o_que_preencher = excluded.o_que_preencher, para_que_serve = excluded.para_que_serve,
  exemplo = excluded.exemplo, erro_comum = excluded.erro_comum,
  vertical = excluded.vertical, ordem = excluded.ordem, status = excluded.status,
  atualizado_em = now();
