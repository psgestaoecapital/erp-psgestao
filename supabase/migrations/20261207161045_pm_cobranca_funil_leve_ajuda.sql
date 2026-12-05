-- P&M · tela 124 (Cobrança/Fee) · req PM-D fatia 3a — ajuda "?" do "Funil de clientes e leads" (SÓ LEITURA).
-- Code: desenvolvedor_5_g
-- A tela de Cobrança ganha um resumo leve do funil de leads (mesmo motor da tela de Leads: fn_crm_leads_tempo
-- + fn_funil_etapas_listar) e a contagem de clientes ativos. São indicadores NOVOS e exigem "?" (RD-95).
-- Estas chaves alimentam o AjudaCampo da tela. Nada aqui lança/edita financeiro nem dado de cliente.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente, sem RLS/DDL.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.cobranca.funil_tela',
   '/dashboard/pm/cobranca',
   'Cobrança · Funil leve',
   'Funil de clientes e leads',
   'Você não preenche nada aqui: é um resumo que o sistema monta sozinho a partir do seu funil de leads e da sua lista de clientes.',
   'Mostra, ao lado da cobrança, quem ainda está em negociação e quantos já viraram cliente, para você ver de relance a saúde da carteira sem sair da tela de Cobrança.',
   'Ex.: 4 leads em aberto e 9 clientes ativos — você cobra os clientes e, no mesmo lugar, lembra que há negócios para fechar.',
   'Achar que dá para arrastar ou cadastrar lead aqui: este bloco só mostra; para trabalhar o funil use o botão "Abrir funil completo".',
   'pm', 40, 'publicado'),
  ('pm.cobranca.funil_leads_aberto',
   '/dashboard/pm/cobranca',
   'Cobrança · Funil leve',
   'Leads em aberto',
   'Número calculado pelo sistema: quantos leads ainda estão em etapas de negociação (nem ganhos nem perdidos).',
   'Dá a dimensão da sua pré-venda: quanto mais leads em aberto bem cuidados, mais contratos recorrentes podem entrar na cobrança.',
   'Ex.: 4 leads em aberto distribuídos entre Novo atendimento, Reunião, Proposta e Negociação.',
   'Comparar com o total de leads: aqui entram só os em aberto; leads já ganhos ou perdidos não são contados.',
   'pm', 41, 'publicado'),
  ('pm.cobranca.funil_clientes',
   '/dashboard/pm/cobranca',
   'Cobrança · Funil leve',
   'Clientes ativos',
   'Número calculado pelo sistema: quantos clientes da agência estão com situação "ativo" e não foram excluídos.',
   'Mostra o tamanho da carteira que sustenta a receita recorrente — a base de quem você cobra todo mês.',
   'Ex.: 9 clientes ativos nesta empresa.',
   'Confundir com contratos a cobrar: um cliente pode estar ativo sem ter contrato recorrente no mês; o número de contratos fica no topo da tela.',
   'pm', 42, 'publicado'),
  ('pm.cobranca.funil_parados',
   '/dashboard/pm/cobranca',
   'Cobrança · Funil leve',
   'Leads parados',
   'Número calculado pelo sistema: quantos leads estão há tempo demais na mesma etapa (semáforo vermelho), pelo mesmo critério da tela de Leads.',
   'Chama sua atenção para negócios esquecidos: lead parado é oportunidade esfriando. Só aparece quando há pelo menos um.',
   'Ex.: 2 leads parados — vale reabrir a conversa ou mover para a próxima etapa.',
   'Ignorar o aviso: o número não some sozinho; ele cai quando você movimenta ou encerra o lead no funil completo.',
   'pm', 43, 'publicado'),
  ('pm.cobranca.funil_etapa',
   '/dashboard/pm/cobranca',
   'Cobrança · Funil leve',
   'Leads por etapa',
   'Você não preenche nada: cada barra mostra quantos leads em aberto estão em cada etapa do seu funil, do primeiro contato ao fechamento.',
   'Deixa ver onde os negócios estão concentrados e onde há gargalo (ex.: muita proposta e pouca negociação), para priorizar o esforço comercial.',
   'Ex.: Novo atendimento 1 · Reunião 1 · Proposta 1 · Negociação 1 — funil equilibrado.',
   'Esperar ver aqui as etapas de ganho/perda: o resumo mostra só as etapas em aberto; o resultado fechado fica no funil completo.',
   'pm', 44, 'publicado')
ON CONFLICT (chave) DO NOTHING;
