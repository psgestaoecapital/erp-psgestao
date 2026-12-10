-- RD-95 · tela 17 (P&M) · req 01cb4f46 · ficha do cliente (/dashboard/producao)
-- Campos adicionais do cliente: a aba "Campos do cliente" das Configurações DEFINE os campos; na ficha
-- do cliente o usuário PREENCHE o valor de cada um. Cada campo preenchido ganha o "?" do padrão da tela
-- (<AjudaCampo chave="pm.cliente.campo_adicional" />). Como o rótulo é definido pela própria agência,
-- a ajuda é única e explica o conceito de campo adicional.
-- Aditiva e idempotente (ON CONFLICT (chave) DO NOTHING) — não sobrescreve texto já publicado.

INSERT INTO public.erp_ajuda_campo (rota, chave, grupo, vertical, ordem, rotulo, status, versao, o_que_preencher, para_que_serve, exemplo, erro_comum)
SELECT v.rota, v.chave, 'P&M', 'pm', v.ordem, v.rotulo, 'publicado', 1, v.o_que_preencher, v.para_que_serve, v.exemplo, v.erro_comum
FROM (VALUES
  ('/dashboard/producao','pm.cliente.campo_adicional', 1, 'Campo adicional do cliente',
   'O valor deste campo para o cliente, no tipo definido para ele (texto, número, data, sim/não ou uma opção da lista). Deixe em branco para limpar.',
   'Guarda informações próprias da sua agência que não cabem nos campos fixos do cadastro — ex.: código interno, data de renovação, porte do cliente.',
   'Data de renovação do contrato: 31/12/2026; Porte: Grande; Código interno: AG-104.',
   'Preencher fora do tipo do campo (texto num campo de número) — o sistema recusa e o valor não é salvo. Os campos são criados em Configurações › Campos do cliente.')
) AS v(rota, chave, ordem, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum)
ON CONFLICT (chave) DO NOTHING;
