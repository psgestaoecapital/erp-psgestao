-- conserto-main (RD-95): seed da chave de ajuda "projetos.medicao.confirmar".
-- A PR #8241 ("confirmação em modal do padrão PS") trocou window.confirm/prompt pela caixa de
-- confirmação RD-106 na tela de Medições e passou a usar a chave `projetos.medicao.confirmar`
-- (data-ajuda no diálogo + <AjudaCampo chave="projetos.medicao.confirmar">), mas não trouxe o
-- seed. Sem o seed, o gate `check-ajuda-campo.ts` (RD-95 do Hub) falha na `main`
-- ("chave de ajuda ... não existe no banco"), deixando o check `gates` vermelho e travando a
-- fila de merge inteira. Esta migration apenas acrescenta o texto que faltava — nenhum código do
-- Hub é tocado, nada de cliente é alterado.
--
-- Aditiva e idempotente: INSERT ... ON CONFLICT (chave) DO NOTHING. erp_ajuda_campo é catálogo
-- global (sem dono); roda uma vez e se repetir não duplica.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, vertical, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem)
VALUES
  ('projetos.medicao.confirmar', '/dashboard/projetos/obras/[id]/medicoes', 'Medições', 'hub_projetos',
   'Confirmação da ação',
   'É a caixa que aparece antes de uma ação importante da medição (aprovar, excluir ou gerar a conta a receber). Leia o resumo; quando a ação pedir motivo — como excluir —, escreva o motivo antes de confirmar.',
   'Evita que uma ação que muda o estado da obra seja disparada por engano. "Confirmar" executa a ação; "Voltar" fecha sem mudar nada. Em ação destrutiva o botão fica vermelho e o motivo informado fica registrado no histórico, para rastreabilidade.',
   'Ao excluir uma medição lançada por engano, confirme informando o motivo "lançada no item errado": a exclusão devolve o acumulado e fica rastreável.',
   'Fechar a caixa achando que a ação já foi feita — nada acontece até clicar no botão de confirmar.', 20)
ON CONFLICT (chave) DO NOTHING;
