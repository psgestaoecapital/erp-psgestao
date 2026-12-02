# Indústria · DRE gerencial granular (mês → dia → conta → nota fiscal → item), com variação de estoque (CEO 02/12)

## Por que
O CEO quer, na reunião gerencial da Frioeste, um **DRE linha a linha**:
- **colunas** = meses; clicar no mês **abre os dias** daquele mês;
- **linhas** = DRE completo de indústria: receita, deduções, impostos, CMV, margem bruta, margem de contribuição, despesas fixas, EBITDA, resultado financeiro, lucro, **ponto de equilíbrio**;
- clicar numa linha (ex.: **Manutenção**) desce até a **nota fiscal e o item** que geraram o valor: fornecedor, CNPJ, data de emissão e entrada, produtos da nota. É o mesmo "clicar e abrir" do BI Comercial (cidade → clientes → notas);
- **variação de estoque** tratada: num mês vende estoque (custo baixo porque comprou pouco gado), no outro compra muito gado para estocar (custo alto e venda menor). O DRE precisa equilibrar isso.

**Fontes:** ATAK (já integrado) e, quando preciso, as outras do sistema (folha, frota, ativos).

## Decisão de fronteira (CEO 02/12)
O BI Financeiro da Diretoria (`20261128090235_bi_financeiro_diretoria.sql`) dizia "não recria DRE". **O CEO decidiu agora ter o DRE gerencial da indústria dentro do sistema**, com base no ATAK.
- Ele é **gerencial**, marcado assim na tela. Não substitui o contábil e não grava nada no ATAK.
- **Reutilize o plano padrão PS** (`psgc_contas`, que já tem `dre_grupo`, `dre_ordem`, `afeta_margem_bruta`, `afeta_margem_contribuicao`, `afeta_ebitda`, contas personalizadas em `psgc_contas_custom`) e o motor/tabela `psgc_dre` (source `'atak'`). Assim o **DRE Consolidado** e a **Análise do DRE** que já existem passam a mostrar a Frioeste também. **Não criar um segundo plano de contas.**

## Auditoria (Eng. Chefe, 02/12, no banco)

### Fontes disponíveis (ATAK)
| Domínio | O que tem | Uso no DRE |
|---|---|---|
| `comercial_venda_item` / `bi_comercial_venda_item_mv` | nota de saída por item: cliente, produto, kg, valor, vendedor, cidade, `VALOR_ENCARGOS_ITEM`, `VALOR_DESCONTO_ITEM`, `VALOR_FRETE_ITEM` | Receita bruta, descontos, frete (drill até a nota) |
| `comercial_devolucao` / MV | devoluções por nota e item | Deduções |
| `compra_gado` (na verdade **todas as notas de entrada**) | por item: `COD_TIPO_MV`, `DESC_DIVISAO` (3 níveis: grupo · subgrupo · **centro de custo**), fornecedor (`COD_CLI_FOR`, `NOME_CADASTRO`, `CPF_CGC`), `NUM_DOCTO`, `DATA_MOVTO`/`DATA_ESTOQUE`, produto, qtd, valores, observação | Gado, insumos, embalagem, manutenção, serviços, combustível… **até a nota e o item** |
| `financeiro_pagar` / `financeiro_receber` | títulos (sem plano de contas: `NOME_CARTEIRA` é o banco) | Regime de caixa, juros/encargos, títulos sem nota (impostos, empréstimos, serviços) |
| `contabil_dre` | lançamentos com **`cod_reduz_resultad`** (conta de resultado do ATAK): **só 13 linhas importadas, parado desde 08/10** | Melhor fonte de classificação, se importada inteira |
| `estoque` | foto **diária**, só dos produtos que mexeram (≈100–190 por dia), `Saldo_classe1` etc.; **sem valor** | Saldo em kg (parcial) |
| `estoque_disponivel` | saldo atual por produto | Saldo de hoje |
| `producao_frigorifico` | entrada na desossa (F630) e produção (F621) em kg, por dia | Movimento físico para recompor o estoque |
| `folha_competencia` (sistema) | folha por matrícula, até out/26 | Mão de obra e pessoal |
| `erp_hub_frota_custo`, frota (sistema) | combustível por placa, custos da frota | Veículos |

### Prévia de outubro/26 (somente leitura; prova de que dá para montar)
| Linha | R$ | Fonte |
|---|---|---|
| Receita bruta (vendas) | **11.585.224** | MV de vendas |
| (–) Devoluções | 349.994 (3,0%) | MV de devoluções |
| Compra de gado (T231 + T234) | 7.914.974 | notas de entrada |
| Compra de carne/carcaça de terceiros (T255) | 1.688.490 | notas de entrada |
| Resfriado (T420) | 1.131.335 | notas de entrada (**classificar com a direção**) |
| Serviços / despesas administrativas (T162 + T123) | 518.638 | notas de entrada, centro de custo |
| Almoxarifado / embalagem / higienização / EPI (T120 + T162 + T233) | ≈ 428.600 | idem |
| Manutenção industrial (T130 / T132 / T120) | ≈ 160.300 | idem |
| Manutenção de veículos | ≈ 24.000 | idem |
| Folha (total geral) | 775.433 | folha |

**Leitura:** só as compras de matéria-prima (≈ R$ 10,7 mi) já são **92% da receita bruta** do mês. É exatamente a distorção que o CEO descreveu. **Sem a variação de estoque, a margem de outubro sai errada.**

### Lacunas
1. **Impostos sobre vendas** (ICMS, PIS/COFINS, Funrural/Senar na compra de gado): não estão em campo claro.
   - Confirmar com o contador se `VALOR_ENCARGOS_ITEM` é o ICMS.
   - Senão, pedir ao agente do ATAK o domínio novo **`fiscal_livro_saida` / `fiscal_livro_entrada`** (impostos por nota).
2. **Estoque sem valor:** a foto do ATAK traz quantidade e não custo, e só dos itens que mexeram. Ver §3.
3. **`contabil_dre` com 13 linhas:** pedir ao agente a importação **completa** dos lançamentos com `cod_reduz_resultad` + o **plano de contas gerencial do ATAK** (código reduzido → descrição). Com isso a classificação vira automática.
4. Depreciação, juros e empréstimos: virão dos títulos (juros/IOF/tarifas) e do cadastro de ativos/frota (depreciação), quando houver.

---

## 1. Camada de fatos: `ind_dre_fato` (base de tudo; um fato por item de documento)
Tabela tratada (RLS por empresa; só direção), alimentada por `fn_ind_dre_refresh(company, data_ini, data_fim)`. Idempotente: chave = origem + `chave_fato` + item. Roda depois da cópia do ATAK; **cron só com OK do CEO**.

**Colunas:**
- empresa, **data** (competência: emissão/entrada; caixa: pagamento/recebimento), **mês**;
- `psgc_codigo` (ou `psgc_custom_id`), **valor com sinal**, regime;
- **origem**: `venda_item` | `devolucao` | `nf_entrada` | `titulo_pagar` | `titulo_receber` | `folha` | `encargos` | `estoque_variacao` | `depreciacao` | `ajuste_manual`;
- **documento**: tipo (`COD_DOCTO`/`COD_TIPO_MV`), número, série, `chave_fato`, emissão, entrada;
- **contraparte**: código, nome, CNPJ/CPF, cidade/UF;
- **item**: produto código e descrição, quantidade, unidade, kg, valor unitário;
- `centro_custo` (3º nível da `DESC_DIVISAO`), divisão completa, vendedor;
- `regra_id` (que regra classificou), `nao_classificado` (bool).

`psgc_dre` (mensal, source `'atak'`) passa a ser **agregado desse fato**: o DRE Consolidado e o DRE granular **sempre batem**.

**Sem dupla contagem:**
- **competência:** custo pela **nota de entrada** e receita pela **nota de saída**. O título a pagar que tem nota (mesmo fornecedor + número) **não** entra de novo;
- **caixa:** pelos títulos liquidados;
- títulos **sem nota** (impostos, juros, tarifas, empréstimos, serviços sem NF) entram pelo título nos dois regimes.

## 2. Classificação: o que cai em cada linha
- **Estender** `ind_fin_classificacao` (já existe, com regras padrão do produto e regras da empresa) para cobrir as notas de entrada e saída: regra por origem + `COD_TIPO_MV` + padrão de `DESC_DIVISAO` (grupo/subgrupo/centro de custo) + produto + `cod_reduz_resultad` → `psgc_codigo`, com prioridade.
  - Status `proposta` / `validada`; a direção valida.
- **Regras propostas iniciais** (a validar):
  - T231/T234 → 4.1 Matéria-prima (gado);
  - T255 → 4.1/4.2 (carne/carcaça de terceiros);
  - T120 embalagem/etiquetas → 4.6 Embalagens;
  - T130/T132/T120 "MANUTENÇÃO INDUSTRIAL" → conta custom **"Manutenção industrial"** (CPV);
  - "MANUTENÇÃO DE VEÍCULOS"/LOGÍSTICA → 6.8 Veículos;
  - "DESPESAS ADMINISTRATIVAS" → 6.5/6.11;
  - higienização/químicos/EPI → CPV (contas custom);
  - diesel/combustível → 6.8, ou 5.2 frete sobre vendas para a frota de entrega;
  - folha por departamento: produção → 4.3 MOD; administrativo/comercial → 6.1;
  - T420 / T581 e outros → **"a classificar"** até a direção decidir.
- **Linha "Não classificado"** sempre visível no DRE, com drill e botão **"Criar regra a partir daqui"** (um toque: "todas as notas deste fornecedor/centro de custo vão para Manutenção industrial"). **Meta: zero.**
- Contas **personalizadas para frigorífico** em `psgc_contas_custom`:
  - Gado em pé (compra), Frete de gado, Funrural/Senar;
  - Manutenção industrial, Energia elétrica, Lenha/caldeira, Água/ETE;
  - Higienização e químicos, EPI e uniformes, Embalagens;
  - Graxaria/subprodutos (receita);
  - **Variação de estoque**.

## 3. Variação de estoque (o ponto central do CEO)
**CMV real = Estoque inicial + Compras e produção do mês − Estoque final.**

O DRE mostra **três linhas** para ninguém se enganar:
1. "**Compras do mês**" (o que entrou);
2. "**(±) Variação de estoque**";
3. "**= Custo das vendas (CMV)**".

Mais as linhas físicas: estoque em kg, **dias de estoque** e gado em curral (comprado e não abatido).

**Fonte do estoque valorizado, em ordem:**
- **⭐ A) Do ATAK (recomendado):** pedir ao agente do ATAK uma consulta nova, **`estoque_valorizado_fechamento`**: para o último dia de cada mês (e diário, se ficar leve), por produto e local, o **saldo e o custo médio** (o ATAK já tem custo: `VALOR_CUSTO_RCPE`/`VALOR_UNITARIO_CUSTO` aparecem nas vendas). Inclui **animais em curral** e **carcaças em câmara**.
- **B) Recomposição pelo sistema (enquanto A não chega, marcada "estimada"):**
  - saldo em kg por produto = saldo do ATAK (última foto ou `estoque_disponivel`) recomposto para trás pelos movimentos do dia (produção F621 / consumo F630 / compras / vendas / devoluções);
  - **valorizado pelo custo médio do mês**: gado = R$/kg de carcaça da compra; cortes = custo da carcaça ÷ rendimento (da árvore de rendimento, PR #7372);
  - gado em curral = cabeças compradas − abatidas × R$/cabeça.
- **Conferência:** o estoque final de um mês = o inicial do próximo. Diferença aparece em "Qualidade do dado".

## 4. Estrutura do DRE (linhas, nesta ordem; `psgc_contas` + custom)
1. **Receita operacional bruta**: por linha de produto (com osso, sem osso, congelado, miúdos, couro/subprodutos).
2. (–) Devoluções e cancelamentos · (–) Descontos concedidos.
3. (–) Impostos sobre vendas (ICMS, PIS/COFINS, outros).
4. **= Receita operacional líquida (ROL)**.
5. (–) **CPV/CMV**:
   - matéria-prima (gado em pé, carne de terceiros), **(±) variação de estoque**, frete de gado, Funrural;
   - mão de obra direta (folha da produção + encargos);
   - embalagens, higienização/químicos, EPI;
   - **manutenção industrial**, energia, lenha/caldeira, água/ETE;
   - **depreciação industrial**.
6. **= Lucro bruto · Margem bruta %**.
7. (–) **Despesas variáveis de venda**: comissões, frete sobre vendas (custo da frota de entrega, já calculado no BI Logística), taxas.
8. **= Margem de contribuição (R$ e %)**, também em **R$/kg vendido** e **R$/cabeça abatida**.
9. (–) **Despesas fixas**: pessoal administrativo/comercial, pró-labore, ocupação, utilidades administrativas, serviços administrativos, sistemas, marketing, veículos administrativos, seguros, outras.
10. **= EBITDA · margem EBITDA %**.
11. (–) Depreciação e amortização (não industrial).
12. **= EBIT** · (±) Resultado financeiro (juros, IOF, tarifas, descontos obtidos, rendimentos) · (±) Não operacional.
13. **= LAIR** · (–) IRPJ/CSLL · **= Lucro líquido · margem líquida %**.

**Indicadores no rodapé do DRE (calculados, com "?" explicando a fórmula):**
- **Ponto de equilíbrio** (R$) = despesas fixas ÷ MC%, também **em kg vendidos e em cabeças/dia**;
- **margem de segurança** (%);
- **grau de alavancagem operacional**;
- custo por **arroba** e por **cabeça** abatida;
- R$/kg vendido;
- receita, custo e margem **por kg**;
- dias de estoque.

## 5. A tela (aba **"DRE gerencial"** dentro de `/dashboard/inteligencia/financeiro`; molde do BI Comercial)

**Cabeçalho:**
- período (12 meses por padrão), regime **Competência | Caixa**, comparar com o ano anterior;
- unidade **R$ | % da ROL | R$/kg | R$/cabeça**;
- buscar conta/fornecedor/produto; exportar Excel; "Apresentar".

**Grade:**
- **linhas** = DRE (grupos recolhíveis, com AV%);
- **colunas** = meses + Total + AH% (variação vs mês anterior e vs ano anterior);
- números negativos e semáforo **só de performance**.

**Clicar no cabeçalho do mês** → as colunas viram os **dias** daquele mês (com voltar). Clicar no dia → mostra só aquele dia.

**Clicar numa linha** (ex.: Manutenção industrial):
- painel lateral (no celular, tela cheia) **"De onde vem este valor"**, agrupável por **centro de custo · fornecedor · produto · documento**, com valor, % da linha e evolução;
- clicar no fornecedor → as **notas** dele no período;
- clicar na **nota** → cabeçalho (fornecedor, CNPJ, número/série, emissão, entrada, chave) + **itens** (produto, qtd, unidade, unitário, total, centro de custo) + **títulos** ligados (vencimento, pago em, valor) + a regra que classificou;
- trilha de navegação no topo ("DRE › Manutenção industrial › out/26 › 15/10 › Fornecedor X › NF 12345").

**Na receita:** linha → produto/cliente/cidade/vendedor → nota de venda → itens (o mesmo caminho do BI Comercial, reaproveitando as funções de lá).

**Variação de estoque:** clicar mostra o estoque inicial e final por produto (kg, R$/kg, R$) e a fonte (ATAK valorizado ou estimado).

**"Qualidade do dado"** (sempre visível):
- não classificado;
- notas sem centro de custo;
- estoque estimado × valorizado;
- meses sem folha;
- títulos sem nota;
- diferença DRE × BI Comercial (receita) e DRE × BI Compra (gado), que **deve ser 0**.

**Desempenho:** ≤ 1,5 s nos 12 meses e ≤ 1 s no drill (MV + índices). Mobile-first: linhas fixas à esquerda, meses rolando.

## 6. Entrega em PRs (banco e tela juntos; migrations aditivas)
- **DRE-1 · Fatos + classificação:**
  - `ind_dre_fato` + `fn_ind_dre_refresh` (vendas, devoluções, notas de entrada, títulos sem nota, folha);
  - extensão de `ind_fin_classificacao`, regras propostas e contas custom de frigorífico;
  - alimenta `psgc_dre` com source `'atak'`;
  - "Não classificado".
  - **Prova:** receita de out/26 = MV de vendas (R$ 11.585.224); gado = notas T231/T234; Σ fatos = Σ `psgc_dre`.
- **DRE-2 · Tela do DRE granular:** grade mês → dia, AV/AH, drill até nota e item, trilha, exportar, "Criar regra a partir daqui".
- **DRE-3 · Variação de estoque:** caminho B já funcionando (estimado, marcado), pronto para receber o A quando o agente do ATAK trouxer o estoque valorizado. Mais linhas de kg, dias de estoque e gado em curral.
- **DRE-4 · Indicadores:** ponto de equilíbrio (R$, kg, cabeças/dia), margem de segurança, alavancagem, custo por @/cabeça, R$/kg, e o "Diagnóstico do mês" (3 riscos, 3 ações).

## 7. Pedidos ao agente do ATAK (TI da Frioeste instala; custo zero)
1. **`estoque_valorizado_fechamento`**: saldo e custo médio por produto e local no último dia de cada mês (12 meses para trás) e diário daqui para frente.
2. **`contabil_dre` completo** + **plano de contas gerencial** (código reduzido → descrição e grupo).
3. **Impostos por nota** (entrada e saída): ICMS, PIS/COFINS, Funrural/Senar.

Até chegarem, o DRE funciona com regras e estoque estimado, **sempre marcado**.

## Regras
- **Gerencial, não contábil:** dizer na tela. **Não gravar nada no ATAK.**
- Dado financeiro: **só direção** (guarda de papel do BI Financeiro); nome e salário de pessoa nunca aparecem no DRE, só o total por departamento.
- RD-38: cada PR prova no dado da Frioeste por SELECT. RD-42: custo zero. "?" em tudo (RD-95).
- Etiquetas `revisao-eng-chefe` + `prioridade`. Títulos `feat(industria/dre · 1..4): …`.
- Sem nomes de pessoas e sem atribuição a IA. Merge pelo botão do CEO.

## Aceite do Eng. Chefe (na tela da Frioeste, com a direção)
- out/26 aberto: receita bate com o BI Comercial e o gado com o BI Compra.
- "Manutenção industrial" → out → dia → fornecedor → nota → item, em até 4 cliques.
- Variação de estoque aparece e explica a diferença compra × CMV.
- Ponto de equilíbrio em R$, kg e cabeças/dia.
- "Não classificado" abaixo de 2% do custo.
