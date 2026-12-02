# Hub · Precificação: custo fixo por m² que funciona e sem preço absurdo em item por metro (auditoria do Eng. Chefe, 02/12)

Uma construtora piloto do Hub está cadastrando o catálogo e perguntou qual BDI colocar em cada produto. Na auditoria (banco + telas) achamos 4 problemas. Tudo deve ser **genérico** para qualquer empresa do Hub.

## 1 · P0 · Item vendido por metro recebe mão de obra de m² (preço 17× o custo)
- **Onde:** `fn_precificar_montagem_mao_obra`. Quando o serviço não tem mão de obra no BOM, entra o fallback `tempo_m2_min ÷ 60 × custo_folha_hora`. Com 80 min a R$ 25/h, isso dá R$ 33,33.
- **Efeito na piloto:**
  - "Tabica metálica" (m): custo R$ 2,89, venda R$ 49,52, "BDI aplicado" 1.613%;
  - "Cantoneira" (m): custo R$ 22,74, venda R$ 72,30, BDI 218%.
- **Corrija:**
  - o fallback só vale para serviço com unidade **m²**;
  - nas outras unidades, sem MO no BOM, a MO é 0 e a tela mostra "sem mão de obra no BOM — confira";
  - o "Custo" do catálogo passa a incluir a MO usada no preço, para o BDI mostrado não sair absurdo.

## 2 · P0 · Custo fixo por m² digitável e mostrado como realmente entra no preço
- **Hoje** (Configurações › Precificação):
  - "Custo Fixo (R$/m²)" e "Custo Fixo Mensal (**futuro rateio**)" estão vazios na piloto, então o preço sai **sem nenhum custo fixo**;
  - o rótulo "futuro rateio" engana: o motor **já usa** mensal ÷ meta quando o R$/m² está vazio;
  - o quadro "Custo fixo por m² em uso" mostra "—" mesmo quando o mensal ÷ meta estaria valendo.
- **Corrija:**
  - rótulo **"Custo fixo mensal (R$) — dividido pela meta de produção"**;
  - o quadro "em uso" mostra exatamente o que o motor usa: R$/m² digitado ou mensal ÷ meta, com a conta escrita ("R$ 206.800 ÷ 8.500 m² = R$ 24,33/m²");
  - se os dois estiverem vazios, mostre um alerta âmbar no topo do Catálogo: **"Seus preços estão sem custo fixo. Preencha em Configurações › Precificação."**;
  - ajuda do campo (`erp_ajuda_campo`, `publicado`): "Some as despesas fixas do mês (aluguel, salários do escritório, pró-labore, contador, veículos, seguros, juros...). O sistema divide pela meta de m² e soma em cada m² vendido."

## 3 · Despesa financeira (juros) fora do preço
- O motor não tem campo para juros e empréstimos. Na piloto, isso é cerca de 5% do faturamento.
- **Corrija:** campo opcional **"Despesas financeiras mensais (R$)"**, somado ao custo fixo mensal na mesma divisão pela meta. Coluna aditiva em `erp_precificacao_config`.

## 4 · Dois jeitos de preço na mesma tela confundem
- A aba "Módulo Projetos" mostra o BDI (56,19% na piloto). O Catálogo usa a Precificação (motor) e **ignora** esse BDI.
- **Corrija:** quando a empresa tem Precificação ativa, a aba do BDI mostra no topo: **"Seu catálogo usa a Precificação (custo fixo por m² + margens). O BDI abaixo só vale para serviços sem precificação própria."**, com link para a aba Precificação.
- Não existe BDI por produto. Não crie esse campo.

## Prova na PR
- **DEMO:**
  - serviço em "m" sem MO → MO 0 e preço ≈ custo × margens;
  - serviço em m² → igual a hoje;
  - custo fixo mensal 100.000 com meta 5.000 → R$ 20,00/m² no quadro "em uso", no Simulador e no Catálogo;
  - campos vazios → alerta no Catálogo.
- **Piloto, só leitura (BEGIN…ROLLBACK):** o preço da tabica cai de R$ 49,52 para perto do custo + margens; nenhum serviço de m² muda enquanto o custo fixo estiver vazio.
- **Print mobile (390px):** aba Precificação com o quadro "em uso" e a conta escrita.

## Regras
- Migrations aditivas, com versão acima da maior da main, rodadas em BEGIN…ROLLBACK.
- Não alterar nada que a empresa preencheu.
- Etiquetas `revisao-eng-chefe` + `prioridade`. Sem nomes de pessoas e sem atribuição a IA. Merge pelo botão do CEO.
