-- RD-95 · LGPD "Meus Dados" (/dashboard/lgpd/meus-dados): ajuda "?" do único campo da tela,
-- o seletor "Período consultado". O auditor apontou 0 de 1 campo com "?". Esta chave alimenta o
-- AjudaCampo da tela (fn_ajuda_campo_listar lê por rota).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('lgpd.meus_dados.periodo',
   '/dashboard/lgpd/meus-dados',
   'Meus Dados · Filtro',
   'Período consultado',
   'Escolha de quanto tempo para trás você quer ver o registro de ações feitas com os seus dados: últimos 30 dias, 90 dias, 6 meses ou 1 ano.',
   'Define a janela de tempo da consulta de auditoria dos seus dados pessoais (LGPD, Lei 13.709/2018, Art. 18 I). Quanto maior o período, mais eventos aparecem na lista abaixo.',
   'Ex.: para conferir só o que aconteceu no último mês, escolha "Últimos 30 dias".',
   'Esperar ver um evento antigo com o período curto: um acesso de meses atrás só aparece ampliando a janela (ex.: "Último ano").',
   'compliance', 10, 'publicado')
ON CONFLICT (chave) DO NOTHING;
