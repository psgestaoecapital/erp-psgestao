# P&M · consertos do uso real da agência piloto (auditoria do Eng. Chefe, 02/12)

A agência piloto começou a usar o sistema em 01/12. A auditoria do Eng. Chefe (banco, logs de produção e telas) achou erros que dão **número errado** e **tela vazia**. O Eng. Chefe já corrigiu 3 erros nas PRs **#7422** e **#7423**; não refaça. Abaixo, o que falta.

## 1 · P0 · MRR e Cobrança da P&M contam 1 contrato de 13
- **Na GE:** 13 contratos `ativo`, sendo 8 mensais (R$ 16.193,33/mês) e 5 de cobrança única (R$ 6.750).
- **Na P&M:** "MRR" R$ 7.200 (BI da Agência, Fees, Cobrança) e "Contratos a cobrar: 1".
- **Causa:** o espelho `agency_contratos` grava 11 dos 12 como `tipo='projeto'`, porque o contrato da GE vem com `tipo='servico'`. A Cobrança filtra `.eq('tipo','recorrente')`. Além disso, 1 contrato ativo da GE não tem espelho.
- **Corrija:**
  - o `tipo` do espelho sai da **periodicidade** do contrato da GE: `mensal|bimestral|trimestral|semestral|anual` → `recorrente`; `unica` → `projeto`;
  - migration de correção **só nos espelhos**, recalculando o `tipo` pela periodicidade (sem mexer no contrato da GE nem em nada que o usuário preencheu);
  - criar o espelho que falta;
  - o MRR canônico (`fn_pm_mrr_canonico`) e a Cobrança passam a bater com a GE.
- **Prova:** na agência piloto (só leitura, BEGIN…ROLLBACK), MRR = R$ 16.193,33 e 8 contratos a cobrar; os de cobrança única aparecem à parte.

## 2 · "Disponível para briefing" só enxerga contrato nascido de proposta
- Depois da #7423 a RPC funciona, mas só lista contrato ligado a `agency_propostas.contrato_id`. Os contratos feitos direto na GE (a maioria) não aparecem.
- **Corrija:** contrato ativo da GE **sem proposta** também entra (1 linha com objeto/escopo do contrato), com a mesma guarda.

## 3 · Consulta repetida a `erp_produtos` (desempenho)
- O usuário do financeiro fez **601 HEAD** em `erp_produtos?select=id&company_id=…&ativo=eq.true` em ~5 h: um a cada ~45 s, com pico de 307 em 15 min.
- É uma contagem em polling ou em loop de efeito.
- **Corrija:** contar uma vez por carga de tela, com cache. Sem polling.

## 4 · Equipe vazia derruba custo, margem e painel do gestor
- `agency_equipe` da agência tem 3 pessoas, **todas inativas**. As telas mostram "0 membros", "Sem equipe cadastrada" e custo/hora R$ 0, e a margem por job pede custo.
- **Corrija:**
  - estado vazio honesto em Equipe: "3 pessoas inativas — reative ou cadastre";
  - no Painel do gestor e na Margem, o link direto para a Equipe.

## 5 · Jobs (`/dashboard/producao`): seletor lista todas as empresas do usuário
- Para quem acessa várias empresas, a tela abre com a lista inteira em vez da empresa escolhida no topo.
- **Corrija:** abrir na empresa selecionada (`ps_empresa_sel`), como as demais telas da P&M.

## Regras
- **Não alterar nada que a agência preencheu** (regra do CEO). Correção de dado só nos espelhos e campos derivados, em BEGIN…ROLLBACK provado antes.
- Migrations aditivas, com versão acima da maior da main, e o arquivo inteiro rodado em BEGIN…ROLLBACK.
- Etiquetas `revisao-eng-chefe` + `prioridade`. Sem nomes de pessoas e sem atribuição a IA. Merge pelo botão do CEO.
