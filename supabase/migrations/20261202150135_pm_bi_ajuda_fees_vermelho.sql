-- RD-95/RD-106 · BI da Agência (P&M): ajuda "?" do novo alerta "Fees no vermelho".
-- Indicador de leitura no Painel GE/Agência: nº de fees (contratos recorrentes ativos) cuja margem do mês
-- está abaixo da meta — vem de fn_pm_fee_sinal (resumo.vermelho), já em produção (#6760). O alerta novo exige "?" (RD-95).
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente. Code: code-desenvolvedor-3.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.painel.alerta_fees_vermelho',
   '/dashboard/pm',
   'Painel · Alertas',
   'Fees no vermelho',
   'Indicador só de leitura: quantidade de fees (contratos recorrentes ativos) cuja margem do mês corrente está abaixo da meta da empresa (padrão 30%). O cálculo é a receita do fee menos o custo real dos jobs do fee no mês.',
   'Mostra quantos contratos de fee estão dando prejuízo ou margem abaixo do alvo agora, para agir antes de fechar o mês. O detalhe fee a fee, com a conta, está na tela de Fees.',
   'Ex.: 2 fees no vermelho — abra a tela de Fees para ver quais e por quê (horas consumidas × custo).',
   'Ler como valor em reais: aqui é a quantidade de fees, não o montante da margem.',
   'pm', 9, 'publicado')
ON CONFLICT (chave) DO NOTHING;
