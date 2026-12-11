-- RD-95 · LGPD "Meus dados": ajuda "?" do campo "Período consultado".
-- A tela /dashboard/lgpd/meus-dados tem 1 filtro (select de período) e o auditor
-- apontou "? em 0 de 1 campo". Esta chave alimenta o AjudaCampo da tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('lgpd.meus_dados.periodo',
   '/dashboard/lgpd/meus-dados',
   'Meus dados · Filtro',
   'Período consultado',
   'Escolha o intervalo de tempo dos acessos e eventos que quer ver: últimos 30 dias, 90 dias, 6 meses ou 1 ano.',
   'Define o recorte da sua trilha de auditoria (LGPD) — quais registros de acesso aos seus dados aparecem na lista abaixo e na contagem de eventos.',
   'Ex.: escolha "Último ano" para revisar tudo que foi acessado sobre você nos últimos 12 meses.',
   'Período curto pode esconder acessos antigos: se procura um evento específico e não encontra, aumente o intervalo.',
   'compliance', 10, 'publicado')
ON CONFLICT (chave) DO NOTHING;
