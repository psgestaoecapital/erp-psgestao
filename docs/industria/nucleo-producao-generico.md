# Núcleo de Produção genérico — Modo Completo, fatia 1 (desenho, rev. 2)

> IND D1-02 · Dev 1. **PR só de desenho** (sem código). Fecha a modelagem com o Eng. Chefe
> **antes** de qualquer migration/tela. Nada aqui é aplicado no banco.
>
> **Rev. 2 (revisão do Eng. Chefe 30/11):** o módulo Produtividade já tem **39 tabelas
> `prod_*`** em produção. Este desenho foi **refeito em cima delas** — reaproveita o que
> existe e cria **só** o que falta (`prod_ordem`, `prod_consumo`, `prod_perda`,
> `prod_motivo_perda`). O `prod_produto` da rev. 1 **colidiria** com o existente; está
> descartado.

## 1. Por que um núcleo genérico

A produção da Indústria tem dois corpos hoje:

- **Caminho bovino** (`ind_turnos`, `ind_apontamentos_bovinos`, `ind_qualidade_sif`,
  `ind_abate_*`): específico de abate — cabeças, peso de carcaça, SIF. Não generaliza
  (uma serraria não tem "cabeças", tem toras, desdobro e secagem).
- **Módulo Produtividade** (`prod_*`, 39 tabelas): **já é genérico** — produto, fluxo,
  etapa, posto, estrutura (BOM), apontamento por hora, conversão de unidade, custo de posto.
  É sobre ele que o núcleo de **ordem de produção** se apoia.

Há uma madeireira esperando a parte de produção. Regra do CEO/Eng. Chefe: **nada de
"bovino" cravado no núcleo — o bovino é configuração.** O núcleo tem de servir frigorífico
hoje e serraria amanhã: ordem, consumo, perda, rendimento, apontamento.

Este desenho é **aditivo**: não toca `ind_abate_*`/`ind_apontamentos_bovinos` (o caminho
bovino segue funcionando, em paralelo — ver §8) nem altera as 39 tabelas `prod_*`
existentes; só cria 4 tabelas novas e ligações para elas.

## 2. Conceitos (vocabulário único, sem termo de vertical)

| Conceito | O que é | Frigorífico (config) | Serraria (config) | Onde vive |
|---|---|---|---|---|
| **Unidade/planta** | Onde se produz | Planta de abate | Pátio + serraria | `plant_id` (`ind_unidades`) |
| **Produto** | O que entra e o que sai | Boi vivo → carcaça, cortes | Tora → tábua, viga, cavaco | `prod_produto` |
| **Estrutura (BOM/coproduto)** | De uma entrada saem várias saídas, com rendimento esperado | carcaça → cortes + osso + sebo | tora → tábua + viga + cavaco + serragem | `prod_estrutura` |
| **Fluxo/roteiro** | Sequência de etapas | Abate → resfriamento → desossa | Classificação → desdobro → secagem | `prod_fluxo` + `prod_fluxo_etapa` |
| **Posto** | Onde a etapa é apontada | Nória, sala de desossa | Serra principal, estufa | `prod_posto` |
| **Turno** | Janela do posto | 1º/2º turno | turno único | `prod_posto_turno` |
| **Apontamento** | Quanto foi produzido por etapa/posto/hora | kg/cabeças por turno | m³ serrado por turno | `prod_apontamento_hora` |
| **Ordem de produção (OP)** | Intenção de produzir, com lote e período | Lote de abate do turno | Ordem de desdobro de um lote de toras | **`prod_ordem` (novo)** |
| **Consumo de insumo** | Entrada gasta pela OP | animais, embalagem | toras, lâminas | **`prod_consumo` (novo)** |
| **Perda por motivo** | O que se perdeu e por quê | condenação SIF, quebra | refugo, rachadura | **`prod_perda` + `prod_motivo_perda` (novos)** |
| **Rendimento** | Saída real ÷ entrada, vs. esperado | kg carcaça ÷ kg vivo | m³ serrado ÷ m³ tora | derivado (view/RPC) |

"Bovino", "SIF", "desossa" são **valores de catálogo/config**, nunca colunas do núcleo.
Nenhum nome de terceiro (RD-100) nem de pessoa (RD-69/LGPD) entra no modelo.

## 3. O que JÁ EXISTE e é reaproveitado (mapa coluna a coluna)

Confirmado em `information_schema` (produção, 30/11). Nada aqui é recriado.

| Tabela existente | Colunas-chave | Papel no núcleo |
|---|---|---|
| **`prod_produto`** (17) | `id, company_id, plant_id, codigo, nome, unidade_id, papel, ativo, peso_aprox_kg, preco_venda_ref` | Catálogo de itens. `papel` distingue entrada/saída/coproduto. `unidade_id → prod_unidade_medida`. **Não criar `prod_produto`.** |
| **`prod_unidade_medida`** (9) | `id, company_id, plant_id, codigo, nome, e_padrao_planta, ativo` | Unidade de medida **configurável por empresa** (kg, m³, un…). |
| **`prod_conversao`** (12) | `unidade_origem, unidade_destino, fator, vigencia_*` | Conversão entre unidades (kg↔arroba, m³↔dúzia). |
| **`prod_estrutura`** (17) | `origem_produto_id, produto_id, fluxo_id, tipo_saida, rendimento_padrao_pct, fonte_padrao, vigencia_*, ativo` | **BOM + coproduto + rendimento esperado**: cada linha = uma saída `produto_id` a partir de `origem_produto_id`, com `rendimento_padrao_pct`. Várias linhas por `origem_produto_id` = coprodutos (§4). |
| **`prod_fluxo`** (17) | `id, company_id, plant_id, nome, modo, produto_id, unidade_entrada_id, produto_origem_id, direcao, ordem` | Roteiro (cabeçalho). A OP aponta para um fluxo. |
| **`prod_fluxo_etapa`** (17) | `id, fluxo_id, posto_id, ordem, nome, tipo, tempo_ciclo_seg, pessoas, unidade, controle_sif` | Etapas do roteiro. A OP herda as etapas do seu fluxo. |
| **`prod_posto`** (21) | `id, company_id, plant_id, numero, atividade, setor_id, unidade_medida_id, capacidade_hora, ...` | Posto (135 cadastrados na FRIOESTE). **Posto é tabela, não texto livre.** |
| **`prod_posto_turno`** (12) | `posto_id, turno_id, hora_entrada, hora_saida, pessoas, vigencia_*` | Dimensão **turno própria do núcleo** (não depende de `ind_turnos`). |
| **`prod_apontamento_hora`** (19) | `id, plant_id, fluxo_id, etapa_id, tarefa_id, posto_id, produto_id, data, hora, qtd_produzida, unidade, pessoas_presentes, fonte, excluido_em, excluido_por` | **Apontamento de produção** por etapa/posto/hora/produto, com soft-delete. É daqui que sai a produção real. |
| **`prod_tempo_padrao`** (12) | `posto_id, produto_id, tempo, unidade_tempo, origem, vigencia_*` | Tempo padrão (rendimento de tempo esperado). |
| **`prod_posto_custo`** (24) | `posto_id, vigencia_*, mao_obra_mes, encargos_pct, energia_*, agua_mes, vapor_mes, frio_mes, manutencao_mes, depreciacao_mes, horas_operacao_mes` | Custo mensal do posto → **custo/hora do posto**. |
| **`prod_custo_hora_config`** (6) | `company_id, plant_id, fonte` | Config de como o custo/hora é calculado. |
| **`prod_rateio_config` / `prod_rateio_admin`** | config de rateio de indiretos | Rateio de custo administrativo para a OP. |
| **`prod_indicador_meta`** | metas por indicador | Meta de rendimento/produtividade. |

**Conclusão:** produto, unidade, conversão, BOM/coproduto, roteiro, posto, turno,
apontamento, tempo e custo de posto **já existem**. Falta a camada de **ordem de produção**
que amarra tudo a um lote e a um período, e o **consumo/perda** rastreados.

## 4. Coproduto e rendimento — já suportados por `prod_estrutura`

Uma entrada gera várias saídas. `prod_estrutura` já modela isso: **N linhas** com o mesmo
`origem_produto_id` e `produto_id` (saída) diferentes, cada uma com `rendimento_padrao_pct`.

- **Serraria:** `origem = Tora`; linhas de saída Tábua (`rendimento_padrao_pct` 45%), Viga (12%),
  Cavaco (18%), Serragem (20%). Σ esperada ≤ 100%.
- **Frigorífico:** `origem = Carcaça`; saídas Cortes, Osso, Sebo, com seus percentuais.

**Rendimento real por saída e total** é derivado (view/RPC), não tabela:

```
rendimento_real(saída s) = Σ qtd_produzida(prod_apontamento_hora onde produto_id = s, da OP)
                           ÷ Σ qtd_consumida(prod_consumo da OP, insumo principal)
rendimento_total(OP)     = Σ qtd_produzida(todas as saídas) ÷ Σ qtd_consumida(entrada)
```

comparado a `prod_estrutura.rendimento_padrao_pct` (esperado) por saída e à soma no total.
Nada de número mágico no núcleo — o esperado vem da estrutura cadastrada.

## 5. O que FALTA — 4 tabelas novas (aditivas)

Todas `company_id` + `plant_id`, RLS por empresa, soft-delete (`deleted_at/by/motivo`),
`criado_por`. FKs apontam para tabelas existentes.

- **`prod_ordem`** — a OP (o que falta de verdade).
  `id, company_id, plant_id, numero (sequencial por empresa), fluxo_id → prod_fluxo (roteiro),
  produto_principal_id → prod_produto (saída alvo), unidade_id → prod_unidade_medida,
  qtd_planejada, lote_entrada (text — lote de toras/abate, rastreabilidade §6),
  data_inicio, data_prevista, data_conclusao, status ('aberta'|'em_producao'|'concluida'|'cancelada'),
  observacao, criado_por, deleted_at/by/motivo`.
  As **etapas** da OP são as de `prod_fluxo_etapa` do `fluxo_id` (não se duplica roteiro).
  Os **apontamentos** da OP são `prod_apontamento_hora` com uma nova coluna aditiva
  `ordem_id → prod_ordem` (nullable, para não quebrar o apontamento atual).

- **`prod_consumo`** — insumo consumido pela OP (rastreado).
  `id, company_id, plant_id, ordem_id → prod_ordem, etapa_id → prod_fluxo_etapa (nullable),
  produto_id → prod_produto (entrada), qtd_consumida, unidade_id → prod_unidade_medida,
  lote (text), custo_unitario, estoque_mov_id (uuid — id do movimento gerado, §7),
  criado_por, deleted_at/by/motivo`.

- **`prod_perda`** — perda com motivo.
  `id, company_id, plant_id, ordem_id → prod_ordem, etapa_id → prod_fluxo_etapa (nullable),
  produto_id → prod_produto (nullable — o que se perdeu), motivo_id → prod_motivo_perda,
  qtd_perdida, unidade_id, criado_por, deleted_at/by/motivo`.

- **`prod_motivo_perda`** — catálogo de motivos por empresa (config de vertical).
  `id, company_id, plant_id (nullable), codigo, nome, categoria ('condenacao'|'quebra'|'refugo'|'outro'),
  ativo, criado_por`. Seeds só em empresa DEMO (ex.: "condenação SIF", "rachadura").

Mudança aditiva em tabela existente: **só** `prod_apontamento_hora.ordem_id` (coluna nova
nullable, FK para `prod_ordem`) — não reescreve nada, o apontamento atual continua válido
com `ordem_id` nulo.

## 6. Lote e rastreabilidade

- O **lote de entrada** entra na OP (`prod_ordem.lote_entrada`) e no consumo
  (`prod_consumo.lote`). A serraria precisa dele para origem/documento florestal; o
  frigorífico, para o SIF.
- Ao gerar saída no estoque (§7), o `p_lote` do movimento = lote derivado da OP
  (ex.: `<numero_OP>` ou `<lote_entrada>-<produto>`), ligando entrada→saída.
- Rastro completo: `prod_ordem` → `prod_consumo.lote` (de onde veio) e os movimentos de
  estoque de saída (`ref_tipo='prod_ordem', ref_id=ordem.id, lote=...`). Consulta de
  rastreabilidade = juntar os dois pelo `ordem_id`/`lote`.

## 7. Custo da OP e estoque (via RPC existente — nunca escrever direto)

**Custo da OP** (derivado, por kg/m³ produzido):
```
custo_OP = Σ custo_insumo(prod_consumo: qtd_consumida × custo_unitario)
         + Σ custo_hora_posto(prod_posto_custo → custo/hora × horas apontadas em prod_apontamento_hora)
         + rateio_indireto(prod_rateio_config/admin)
custo_unitario_saida = custo_OP ÷ Σ qtd_produzida(saídas)   (ou rateado por valor, config)
```

**Estoque** — a OP **consome entrada** e **gera saída** no estoque da GE **só** pela RPC de
movimentação que já existe:

```
fn_movimentar_estoque(
  p_produto_id, p_local_id, p_tipo,           -- 'saida' p/ baixa de insumo, 'entrada' p/ produto gerado
  p_quantidade, p_custo_unitario,
  p_motivo, p_observacoes,
  p_ref_tipo := 'prod_ordem', p_ref_id := <ordem.id>, p_ref_numero := <numero OP>,
  p_lote := <lote>, p_validade := <validade>
)
```

Nunca `INSERT`/`UPDATE` direto na tabela de estoque — sempre esta RPC, que já cuida de saldo,
custo médio, lote e validade. O `estoque_mov_id` retornado é guardado em `prod_consumo`
para o rastro.

## 8. Respostas às 4 perguntas (fechadas pelo Eng. Chefe 30/11)

1. **Turno** — dimensão própria do núcleo, **sem depender de `ind_turnos`** (que é do caminho
   bovino). Usa `prod_posto_turno`, que já existe.
2. **Posto** — **tabela** `prod_posto` (já existe, 135 na FRIOESTE). Nada de texto livre.
3. **Caminho bovino** — segue **em paralelo** agora. O adaptador (ler o bovino como OP) fica
   para depois, quando o núcleo estiver provado na DEMO.
4. **Unidade de medida** — **configurável por empresa**, já existe (`prod_unidade_medida`) com
   conversão (`prod_conversao`). Reaproveitada.

## 9. Segurança e compatibilidade (inegociável)

- **Aditivo e PRIORIDADE-00 Pdois:** zero impacto no bovino e nas 39 `prod_*` existentes.
  Só 4 tabelas novas + 1 coluna nullable em `prod_apontamento_hora`.
- **RLS por `company_id`** em toda tabela nova; sem policy permissiva; `REVOKE` de `anon` e
  `PUBLIC`; policy por empresa; GRANT por coluna onde houver custo/salário.
- RPCs `SECURITY DEFINER` validam empresa, usuário e **cada `id` recebido** (OP/etapa/produto/
  motivo têm de ser da empresa do chamador); estoque só via `fn_movimentar_estoque`.
- Migrations **aditivas**, versão acima do ledger, até agora+2 dias, uma por vez; **banco e
  tela em PRs separados**. Etiqueta `revisao-eng-chefe` (mexe em banco e regra de negócio).

## 10. Plano de fatias (depois do OK do Eng. Chefe)

1. **prod F1 (banco):** `prod_motivo_perda` + RLS/grants + seeds de catálogo só em DEMO.
2. **prod F2 (banco):** `prod_ordem` (+ coluna `ordem_id` em `prod_apontamento_hora`) + RPCs
   abrir OP / mudar status, validando fluxo/produto da empresa.
3. **prod F3 (banco):** `prod_consumo`, `prod_perda` + RPC de consumir/apontar perda (integra
   `fn_movimentar_estoque`) + view de rendimento real × esperado (usa `prod_estrutura` e
   `prod_apontamento_hora`).
4. **prod F4 (tela):** tela de OP e consumo/perda por posto/turno com o kit PS (PaginaPremium,
   FormularioLateral, TabelaPremium, EstadosTela), estado-vazio que ensina, `?` RD-95 em todo
   campo, cores só por token (RD-106).
5. **prod F5:** configuração da vertical (frigorífico × serraria) e prova ponta a ponta na
   DEMO para as duas (coproduto, lote, rendimento, custo).

Ao OK, sigo pela fatia **prod F1** (banco), PR pequeno e Ready, com a tela na fatia seguinte.
