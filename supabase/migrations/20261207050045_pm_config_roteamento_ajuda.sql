-- P&M · tela 9 · req 8c772726 — tela de configuração do ROTEAMENTO de briefing (Code: desenvolvedor_5_g).
-- Em P&M › Configurações › Roteamento, a agência define, por tipo de serviço, qual atendimento fica
-- com o briefing. O briefing novo já nasce com o responsável certo (fn_pm_roteamento_servico), sem
-- escolha manual. Esta migration é só o texto de ajuda da nova aba (RD-95): "?" em cada campo.
-- ADITIVO: só INSERT em erp_ajuda_campo. Sem coluna/tabela nova, sem mexer em cálculo/fluxo/dado de
-- cliente. Idempotente (ON CONFLICT chave DO NOTHING). RD-52: arquivo + PR, faixa dev5 :45-:54, acima da main.
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/pm/configuracoes', 'pm', 'publicado'
FROM (VALUES
 ('pm.config.roteamento_servico', 'Configurações · Roteamento', 'Tipo de serviço',
  'O tipo de serviço do briefing (social media, design, vídeo, tráfego, campanha, site…). Não se edita aqui — é a lista de tipos que o briefing usa.',
  'É a chave da regra: para cada tipo de serviço você escolhe ao lado quem recebe o briefing automaticamente.',
  'Social media → Ana; Design → Bruno. Ao abrir um briefing de social media, o Atendimento já vem com a Ana.',
  'Esperar criar tipo de serviço aqui: os tipos são fixos; esta tela só liga cada tipo a um responsável.',
  40),
 ('pm.config.roteamento_responsavel', 'Configurações · Roteamento', 'Responsável automático',
  'Quem, da equipe da agência, recebe o briefing quando o tipo de serviço for este. Deixe em "—" para não rotear esse tipo.',
  'Faz o briefing novo já nascer com o Atendimento certo, sem a equipe escolher na mão a cada pedido.',
  'Escolha "Ana" em Social media: todo briefing de social media abre com a Ana como Atendimento (ainda dá para trocar na mão).',
  'Escolher alguém de fora da agência: o sistema recusa — o responsável tem de ser usuário desta agência.',
  41)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
