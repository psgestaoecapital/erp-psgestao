# Núcleo de Produção genérico — Modo Completo, fatia 1 (desenho)

> IND D1-02 · Dev 1. **Este é um PR só de desenho** (sem código). O objetivo é fechar a
> modelagem com o Eng. Chefe **antes** de escrever qualquer migration ou tela. Nada aqui
> é aplicado no banco.

## 1. Por que um núcleo genérico

Hoje a produção industrial está modelada em cima de **abate bovino**: `ind_turnos`,
`ind_apontamentos_bovinos` (cabeças, peso de carcaça, rendimento), `ind_qualidade_sif`,
`ind_abate_*`. Funciona para o frigorífico, mas **não generaliza**: uma serraria não tem
"cabeças abatidas", tem toras, desdobro e secagem.

Há uma madeireira esperando a parte de produção. A regra do Eng. Chefe/CEO é clara:
**nada de "bovino" cravado no núcleo — o bovino é uma configuração.** Tudo o que for
construído tem de servir a qualquer indústria (frigorífico hoje, madeira amanhã):
ordem de produção, consumo, perda, rendimento, apontamento.

Este desenho **não remove** o que existe. Ele propõe um núcleo **aditivo** e genérico, e
mostra o abate bovino e a serraria como duas configurações do mesmo núcleo. A migração do
caminho bovino atual para o núcleo é um passo posterior, fora desta fatia.

## 2. Conceitos (vocabulário único, sem termo de vertical)

| Conceito | O que é | Frigorífico (config) | Serraria (config) |
|---|---|---|---|
| **Unidade** | Planta/fábrica onde se produz | Planta de abate | Pátio + serraria |
| **Produto** | O que entra e o que sai (item de catálogo) | Boi vivo → carcaça, cortes | Tora → tábua, viga, cavaco |
| **Ordem de produção (OP)** | Intenção de produzir X de um produto, numa unidade, num período | Lote de abate do dia/turno | Ordem de desdobro de um lote de toras |
| **Roteiro** | Sequência de **etapas** (operações) da OP | Abate → resfriamento → desossa | Classificação → desdobro → secagem → acabamento |
| **Posto** | Onde a etapa é apontada (linha/máquina/box) | Nória, sala de desossa | Serra principal, estufa |
| **Apontamento** | Quanto foi produzido/consumido numa etapa, por posto e turno | Cabeças/kg por turno | m³ serrado por turno |
| **Consumo de insumo** | Entradas gastas para produzir | Animais, embalagem, energia | Toras, lâminas, energia |
| **Perda por motivo** | O que se perdeu e **por quê** (código de motivo) | Condenação SIF, quebra | Refugo, rachadura, serragem fora de meta |
| **Rendimento** | Saída real ÷ entrada, contra o esperado | kg carcaça ÷ kg vivo | m³ serrado ÷ m³ tora |

Nenhum nome de sistema de terceiros (RD-100) e nenhum nome de pessoa (RD-69/LGPD) entram
no modelo. "Bovino", "SIF", "desossa" viram **valores de configuração/catálogo**, não
colunas do núcleo.

## 3. Entidades propostas (aditivas)

Prefixo `prod_` para o núcleo genérico (distinto do `ind_abate_*`/bovino atual). Reaproveita
`ind_unidades` (planta) e pode reaproveitar `ind_turnos` (turno/data) como dimensão de
apontamento.

- **`prod_produto`** — catálogo de itens (entrada/saída) por empresa.
  `id, company_id, nome, unidade_medida (kg|m³|un|…), tipo (entrada|saida|ambos), ativo`.
- **`prod_ordem`** — a OP.
  `id, company_id, unidade_id → ind_unidades, produto_id → prod_produto, qtd_planejada,
  data_inicio, data_prevista, status (aberta|em_producao|concluida|cancelada), observacao`.
- **`prod_roteiro_etapa`** — etapas (operações) de uma OP, ordenadas.
  `id, ordem_id → prod_ordem, seq, nome_etapa, posto (text|posto_id), status`.
- **`prod_apontamento`** — produção apontada por etapa/posto/turno.
  `id, etapa_id → prod_roteiro_etapa, unidade_id, data, turno, qtd_produzida,
  horas_efetivas, operadores, posto`. (Dimensão turno alinhada a `ind_turnos`.)
- **`prod_consumo`** — insumo consumido por etapa.
  `id, etapa_id → prod_roteiro_etapa, produto_id → prod_produto (entrada), qtd_consumida`.
- **`prod_perda`** — perda com **motivo** (código).
  `id, etapa_id → prod_roteiro_etapa, motivo_id → prod_motivo_perda, qtd_perdida`.
- **`prod_motivo_perda`** — catálogo de motivos de perda por empresa (config da vertical:
  "condenação SIF", "rachadura"…). `id, company_id, nome, ativo`.

**Rendimento real × esperado** é derivado (view/RPC), não tabela: para uma OP,
`rendimento_real = Σ qtd_produzida(saída) ÷ Σ qtd_consumida(entrada principal)`, comparado
ao `rendimento_esperado` cadastrado no produto/roteiro. Nada de número mágico no núcleo.

## 4. Como as duas verticais usam a MESMA estrutura

**Frigorífico (abate):**
- Produto entrada: "Boi vivo" (kg); saída: "Carcaça" (kg), "Cortes" (kg).
- OP = lote de abate do turno. Roteiro: Abate → Resfriamento → Desossa.
- Apontamento: kg/cabeças por turno no posto "nória"/"desossa".
- Perda: motivo "condenação SIF".
- Rendimento: kg carcaça ÷ kg vivo (esperado ~52–56%).

**Serraria (madeira):**
- Produto entrada: "Tora" (m³); saída: "Tábua"/"Viga" (m³), "Cavaco" (m³).
- OP = ordem de desdobro de um lote de toras. Roteiro: Classificação → Desdobro → Secagem → Acabamento.
- Apontamento: m³ serrado por turno no posto "serra principal"/"estufa".
- Perda: motivo "refugo"/"serragem".
- Rendimento: m³ serrado ÷ m³ tora (esperado ~45–60%).

Mesmas 7 tabelas, mesmos RPCs, mesma tela de apontamento. O que muda é **dado de
configuração** (produtos, motivos, nomes de etapa), não o schema.

## 5. Segurança e compatibilidade (inegociável)

- **Aditivo e PRIORIDADE-00 Pdois:** zero impacto no que já existe; nenhuma alteração em
  `ind_abate_*`/`ind_apontamentos_bovinos`. O caminho bovino segue funcionando.
- **RLS por `company_id`** em toda tabela `prod_*`; sem policy permissiva; `REVOKE` de `anon`
  e `PUBLIC`; policies por empresa.
- RPCs `SECURITY DEFINER` validam empresa e usuário e cada `id` recebido (OP/etapa/produto
  têm de ser da empresa do chamador).
- Migrations aditivas, versão acima do ledger, até agora+2 dias, uma por vez; **banco e tela
  em PRs separados**.
- Nenhum nome de terceiro (RD-100), nenhum nome de pessoa (RD-69/LGPD). Bovino/SIF/espécie
  são catálogo/config.

## 6. Plano de fatias (depois do OK do Eng. Chefe)

1. **prod F1 (banco):** `prod_produto`, `prod_motivo_perda` + RLS/grants + seeds de catálogo
   só em empresa DEMO.
2. **prod F2 (banco):** `prod_ordem`, `prod_roteiro_etapa` + RPCs de abrir OP / adicionar etapa.
3. **prod F3 (banco):** `prod_apontamento`, `prod_consumo`, `prod_perda` + RPC de apontar
   (valida OP/etapa da empresa) + view de rendimento real × esperado.
4. **prod F4 (tela):** tela de OP e apontamento por posto/turno usando o kit PS (PaginaPremium,
   FormularioLateral, TabelaPremium), estado-vazio que ensina, `?` RD-95 em todo campo.
5. **prod F5:** configuração da vertical (frigorífico vs serraria) e prova ponta a ponta na
   DEMO para as duas.

## 7. Perguntas abertas para o Eng. Chefe

1. **Reaproveitar `ind_turnos`** como dimensão de turno do `prod_apontamento`, ou criar
   dimensão de turno própria do núcleo (desacoplar do bovino)?
2. **Posto** como texto livre na v1 ou tabela `prod_posto` por unidade já de início?
3. **Migração do caminho bovino atual** para o núcleo `prod_*`: fazer agora (adaptador que lê
   `ind_apontamentos_bovinos` como OP) ou manter os dois lados em paralelo e migrar depois?
4. Catálogo de **unidade de medida** fixo (kg/m³/un) ou configurável por empresa?

Ao OK, sigo pela fatia **prod F1** (banco), PR pequeno e Ready, com a tela na fatia seguinte.
