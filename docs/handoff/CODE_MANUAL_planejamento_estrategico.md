# Indústria · **Planejamento estratégico**: jornada guiada do diagnóstico ao orçamento (CEO 02/12)

## Por que
- A Frioeste começa **amanhã** os encontros de planejamento estratégico de 2027. O CEO quer conduzi-los **dentro do sistema**.
- O mesmo módulo atende a outra vertical da Indústria (**metal-mecânica / reboques**) e, depois, as demais áreas.

**Método:** juntar as boas práticas que se completam:
- **Hoshin Kanri:** objetivos desdobrados até a ação;
- **BSC:** mapa estratégico em 4 perspectivas;
- **S&OP:** vendas, produção e compras equilibradas;
- **RCCP:** capacidade × necessidade;
- **Orçamento:** DRE e caixa mensais;
- **PDCA:** reunião mensal de resultados.

**Regra de ouro:** ninguém começa em planilha em branco. Toda etapa abre **com os números reais da empresa já carregados**, e a equipe só valida e decide.

## Auditoria (Eng. Chefe, 02/12) · o que já existe e DEVE ser reaproveitado (RD-26)
| Existe | Uso no planejamento |
|---|---|
| `ind_indicador_catalogo` (151 indicadores) + `ind_indicador_meta` (meta por ano/mês e recorte) | KPIs e metas mensais. As metas do plano **são gravadas aí**, para os BIs existentes já mostrarem o farol |
| `erp_plano_acao` (tem `origem`, `origem_ref`, `indicador_vinculado`) + `erp_plano_acao_reuniao` (pauta, ata, **ata por IA**) + tela compartilhada `/dashboard/_compartilhado/plano-acao` (`PlanoAcaoView`) | Iniciativas 5W2H com `origem='planejamento'` e `origem_ref=<objetivo>`. **Os encontros do planejamento são reuniões desse motor** (pauta, ata, ações) |
| DRE gerencial (DRE-1 em correção) / `psgc_dre` source `atak` | Base histórica (Fase 3) e realizado |
| Metas do vendedor (app comercial, MetasV7) | Recebem a meta desdobrada do plano de vendas (Fase 2) |
| Árvore de rendimento (`prod_estrutura`) e tempos padrão (Produtividade) | Cabeças → kg por corte; HH necessário (Fase 2) |
| MVs do BI: `bi_comercial_venda_item_mv`, `bi_comercial_devolucao_mv`, `bi_compra_gado_item_mv`, `producao_frigorifico` (via `ind_atak_fato`), `folha_competencia`, frota/logística, NR-36 | Diagnóstico automático |
| `linhas_negocio_budget` (0 linhas) e `erp_meta` (0 linhas) | **Não usar nem apagar** (RD-30). O orçamento da Fase 3 usa tabela própria ligada ao plano de contas PS |

**Arquitetura (regra cross-vertical):**
- Motor e tela **compartilhados** em `/dashboard/_compartilhado/planejamento`, igual ao plano de ação.
- A Indústria tem a entrada de menu **"Planejamento estratégico"** (`/dashboard/industrial/planejamento` monta o mesmo componente).
- Cada ramo pluga só o que é dele (etapas 6–7) por um **plugin**: `frigorifico_bovinos` | `metalmecanica` | `generico`.

---

## A jornada (12 etapas; o stepper mostra todas, as de fases futuras como "em breve")
| # | Etapa | Fase |
|---|---|---|
| 0 | Preparar o ciclo: ano, horizonte, equipe e papéis, calendário dos encontros | **1** |
| 1 | Diagnóstico: onde estamos (automático) + FOFA sugerida + ambiente externo | **1** |
| 2 | Identidade: missão, visão 2027–2030, valores, proposta de valor | **1** |
| 3 | Mapa estratégico (BSC): objetivos nas 4 perspectivas, com causa e efeito | **1** |
| 4 | Metas e KPIs: indicador + linha de base + meta anual → mês a mês | **1** |
| 5 | Premissas e cenários (pessimista/base/otimista) | 2 |
| 6 | Plano de volumes (S&OP): vendas → produção → compras · **equilíbrio de carcaça** | 2 |
| 7 | Capacidade × necessidade (gargalos) | 2 |
| 8 | Pessoas: quadro, admissões, folha projetada, treinamentos | 2 |
| 9 | Investimentos (CAPEX): payback/VPL/TIR, depreciação | 3 |
| 10 | Orçamento: DRE projetado mensal + fluxo de caixa + capital de giro + ponto de equilíbrio | 3 |
| 11 | Plano de ação: objetivo → iniciativas → ações 5W2H | **1** |
| 12 | Aprovar (baseline) e acompanhar: orçado × realizado, reunião mensal, forecast trimestral | 3 |

---

# FASE 1 · para os encontros (prioridade máxima). 2 PRs: banco e tela

## PR PE-1a · `feat(planejamento · 1 · banco): ciclo, diagnóstico, FOFA, identidade, mapa BSC, metas`

**Tabelas** (prefixo `pe_`, RLS por empresa; migrations aditivas):
- `pe_ciclo`:
  - `id, company_id, nome, ano_base` (2027), `horizonte_ini, horizonte_fim`;
  - `plugin` (`frigorifico_bovinos|metalmecanica|generico`, sugerido por `companies.industria_subtipo`);
  - `status` (`rascunho|em_aprovacao|aprovado|encerrado`), `versao`;
  - `aprovado_por, aprovado_em`, `criado_por/em`.
  - Um ciclo `aprovado` **não muda**: para alterar, cria nova versão (baseline preservada).
- `pe_participante`:
  - `ciclo_id, user_id, papel` (`decide|preenche|facilita|consulta`), `etapas text[]` (etapas que preenche).
- `pe_etapa`:
  - `ciclo_id, etapa (0..12), status` (`nao_iniciada|em_andamento|concluida`), `responsavel_user_id, concluida_em, observacao`.
- `pe_encontro`:
  - `ciclo_id, reuniao_id → erp_plano_acao_reuniao, etapas int[]`.
  - Liga o encontro à reunião do motor existente (pauta, ata, ata por IA, ações).
- `pe_diagnostico`:
  - `ciclo_id, gerado_em, periodo_de, periodo_ate, blocos jsonb`.
  - Cada bloco: `{chave, titulo, valores, dado_ate, fonte, status: ok|parcial|sem_dado}`.
  - Snapshot: o diagnóstico usado no encontro fica guardado e não muda depois.
- `pe_swot`:
  - `ciclo_id, quadrante` (`forca|fraqueza|oportunidade|ameaca`), `texto`;
  - `evidencia jsonb` (o número que sustenta, com bloco e valor);
  - `origem` (`ia|equipe`), `status` (`sugerido|aceito|descartado`), `prioridade`, `ordem`.
- `pe_ambiente`:
  - `ciclo_id, dimensao` (`politico|economico|social|tecnologico|ambiental|legal|mercado|concorrencia|fornecedores`);
  - `fator, impacto (-2..+2), probabilidade (1..3), tendencia, observacao`.
- `pe_identidade`:
  - `ciclo_id, missao, visao, visao_prazo, valores text[], proposta_valor jsonb` (por canal/segmento).
- `pe_objetivo`:
  - `ciclo_id, perspectiva` (`financeira|clientes|processos|pessoas`), `codigo` (F1, C2…), `titulo, descricao, dono_user_id, ordem`.
- `pe_objetivo_relacao`:
  - `ciclo_id, de_objetivo_id, para_objetivo_id` (causa → efeito).
- `pe_objetivo_kpi`:
  - `objetivo_id, indicador_id → ind_indicador_catalogo`;
  - `linha_base, linha_base_fonte, meta_ano, sentido, peso, sazonalidade` (`historica|linear|manual`).
  - As metas **mensais** são gravadas em `ind_indicador_meta` (recorte empresa, `periodo_ano/mes`), registrando que vieram do ciclo. Se já existir meta para o mês, **pergunta antes de sobrescrever**.

**Indicadores de frigorífico** que faltarem no catálogo: incluir como sugeridos (`sugerido_global`), sem duplicar os existentes (procurar por nome/sigla antes):
- rendimento de carcaça %;
- cabeças abatidas/dia;
- kg desossados por HH;
- % de cortes nobres no mix;
- devolução %;
- quebra de câmara %;
- dias de estoque;
- custo por cabeça e por @;
- spread (R$/kg vendido − R$/kg de carcaça comprada);
- preço médio de venda R$/kg;
- concentração dos 10 maiores clientes %;
- custo logístico R$/kg.

**Metal-mecânica** (só catálogo agora): prazo de entrega cumprido %, horas por unidade, retrabalho %, OEE, margem por modelo, carteira em dias.

**RPCs** (SECURITY DEFINER, `REVOKE … FROM PUBLIC, anon`, guarda):
- `fn__pe_pode(company, acao)`:
  - `ver` = participante, ou dono/gerente da conta, ou admin;
  - `editar` = papel `decide|preenche|facilita` (preenche só nas suas etapas);
  - `aprovar` = `decide`, dono da conta ou admin.
  - **Dados financeiros do diagnóstico:** só `decide`, dono ou gerente.
- `fn_pe_ciclo_criar(company, ano)`: cria o ciclo e as 13 etapas e põe o criador como `decide`.
- `fn_pe_ciclo_ler(ciclo)`: tudo da jornada num JSON, para a tela abrir em 1 chamada.
- `fn_pe_diagnostico_gerar(ciclo, de, ate)`, **set-based** e lendo **só MVs e tabelas já agregadas**:
  - nada de função por linha sobre `ind_atak_fato` (incidente de 03/10);
  - `SET statement_timeout` local.
  - Blocos do plugin `frigorifico_bovinos` (12 meses), cada um com `dado_ate` e fonte:
    - **Comercial:** receita, kg, preço médio/kg, top-10 clientes e concentração %, devolução %, receita por família e por canal/região, sazonalidade mensal;
    - **Compra de gado:** cabeças, @, R$/@ por mês (curva safra/entressafra), origem por região;
    - **Produção:** abate cab/dia (média, pico), kg desossados, rendimento médio (árvore de rendimento, onde validada);
    - **Pessoas:** headcount e custo da folha por mês (**só totais**, nunca por pessoa), HH;
    - **Logística:** custo R$/kg entregue, viagens (onde houver dado);
    - **NR-36:** % de conformidade;
    - **Financeiro:** se o DRE gerencial existir, margens e EBITDA por mês; senão `status:'sem_dado'` com o motivo "DRE gerencial ainda não carregado".
  - **Sem dado não é zero:** o bloco diz por quê.
- `fn_pe_swot_sugerir(ciclo)`: grava sugestões da IA (`origem='ia', status='sugerido'`) com `evidencia`.
  - Use a API de IA já configurada (modelo econômico).
  - Envie **só os agregados do diagnóstico**, nunca nomes, CPF ou salário.
  - Registre o custo. Sem IA ativa → aviso, e a equipe preenche à mão.
- CRUD com guarda: `fn_pe_swot_salvar`, `fn_pe_ambiente_salvar`, `fn_pe_identidade_salvar`, `fn_pe_objetivo_salvar`, `fn_pe_relacao_salvar`, `fn_pe_kpi_salvar`.
- `fn_pe_kpi_desdobrar(objetivo_kpi_id)`:
  - meta anual → 12 meses pela **sazonalidade histórica** do próprio indicador (ou linear, se não houver histórico);
  - devolve a prévia; grava em `ind_indicador_meta` só ao confirmar.
- `fn_pe_etapa_concluir(ciclo, etapa)`: exige o mínimo da etapa. Exemplos: etapa 3 com ≥1 objetivo por perspectiva; etapa 4 com ≥1 KPI por objetivo.
- `fn_pe_iniciativa_criar(objetivo_id, …)`: cria em `erp_plano_acao` com `origem='planejamento'`, `origem_ref=objetivo_id`, `indicador_vinculado`. **Reusa a RPC de salvar do plano de ação**, sem caminho paralelo.

**Menu e auditoria** (padrão da migration do plano de ação do Hub):
- `module_catalog` `industrial_planejamento` (grupo indústria, ícone 🎯, perto do BI/CEO) com rota `/dashboard/industrial/planejamento`;
- `system_screens` da rota industrial e da compartilhada;
- RD-33: aparece no menu da Indústria.

**Ajuda "?" (RD-95):** chaves `pe.*` com status `'publicado'`. Use o alias de 8 colunas certo: **rode o INSERT em BEGIN…ROLLBACK antes**, porque o deploy já quebrou duas vezes por alias.

## PR PE-1b · `feat(planejamento · 1 · tela): jornada guiada + modo reunião`

**`/dashboard/_compartilhado/planejamento`** (e `/dashboard/industrial/planejamento` montando o mesmo componente):

- **Sem ciclo** (estado vazio): explica em 3 linhas e mostra o botão **"Começar o planejamento de 2027"**.
- **Topo:** nome do ciclo, status, versão, **stepper das 12 etapas** (concluída ✓ / em andamento / em breve), participantes e **próximo encontro**.
- **Etapa 0 · Preparar:**
  - participantes e papéis;
  - calendário dos encontros: cada encontro cria a reunião no motor do plano de ação, com pauta pré-montada pelas etapas escolhidas.
- **Etapa 1 · Diagnóstico:**
  - cartões por bloco, com o número grande, a variação e a minissérie de 12 meses, a fonte e o "dado até";
  - "Gerar de novo" cria um novo snapshot e mantém o anterior;
  - toque no número → de onde veio (link para o BI que já existe);
  - **FOFA**: 4 quadrantes com as sugestões da IA em cinza ("sugerido: aceitar / editar / descartar") e a evidência ao lado (ex.: "Concentração: 10 clientes = 48% da receita");
  - **Ambiente externo:** lista por dimensão com impacto × probabilidade (matriz 3×5).
- **Etapa 2 · Identidade:** campos guiados com exemplos e "?", e o histórico de versões do texto.
- **Etapa 3 · Mapa estratégico:**
  - 4 faixas (Financeira no topo, Pessoas na base) com os cartões de objetivo;
  - ligar causa → efeito tocando em dois cartões;
  - no celular vira lista por perspectiva, com as ligações como chips.
- **Etapa 4 · Metas e KPIs:**
  - por objetivo, escolher o indicador do catálogo (busca, com sugestões do plugin);
  - linha de base **calculada** (12 meses), meta anual, sentido;
  - **prévia mês a mês** (gráfico + tabela) → Confirmar grava as metas.
- **Etapa 11 · Plano de ação:**
  - por objetivo, "Nova iniciativa" (5W2H) e a lista das ações ligadas, com status e atraso;
  - usa os componentes do `PlanoAcaoView`, sem refazer.
- **Modo reunião** (botão "Apresentar"): tela cheia, fonte grande e só a etapa da pauta; anotações viram itens (FOFA, objetivo, ação) com um toque.
- **"Caderno do planejamento"** (exportar PDF): capa, identidade, diagnóstico (snapshot), FOFA, mapa, metas e plano de ação. Para levar e assinar.
- **Etapas 5–10 e 12:** cartão "Em breve: Fase 2/3", explicando o que fará. Nada de tela vazia fingindo funcionar.

**UX e linguagem:**
- mobile-first;
- linguagem da direção ("Onde estamos", "Aonde queremos chegar", "Como vamos chegar");
- "?" em todo campo;
- verde/amarelo/vermelho **só** nos faróis de meta;
- todo erro diz por quê.

## Prova da Fase 1 (na PR)
- **DEMO** (Indústria Modelo): criar o ciclo 2027 e percorrer as etapas 0–4 e 11 de ponta a ponta. Print mobile 390 px de cada etapa e do modo reunião.
- **Frioeste, só leitura** (BEGIN…ROLLBACK ou função de prévia sem gravar): diagnóstico gerado com os blocos reais e `dado_ate`, mostrando na PR:
  - receita 12 meses;
  - concentração dos 10 maiores;
  - R$/@ por mês;
  - cab/dia;
  - devolução %.
- **Guardas:** vendedor da Frioeste → `fn__pe_pode(ver)=false`; sócia → true; `consulta` não edita; dado financeiro só para `decide` e dono.
- **IA:** prova de que o payload da FOFA não leva nome nem CPF.
- **Gates:** fn-guards, migrations, RD-95, tsc.

---

# FASE 2 · a fábrica (PRs PE-2a banco / PE-2b tela), depois dos primeiros encontros
- **Premissas e cenários:**
  - `pe_premissa` (`ciclo, cenario` `pessimista|base|otimista`, `chave, unidade, mes, valor, fonte`);
  - premissas do plugin frigorífico: R$/@ por mês (sugerido pela curva histórica), preço médio R$/kg por família, câmbio, IPCA, dissídio, diesel, energia;
  - **sensibilidade** ("+R$ 10/@ → −R$ X de margem").
- **S&OP:**
  - `pe_volume` (`ciclo, cenario, mes, tipo` `venda|producao|compra`, `item_tipo` `familia|produto|modelo|cliente|regiao|vendedor`, `item_ref, qtd, unidade, preco`);
  - plano de vendas sugerido = histórico × crescimento da meta × sazonalidade; desdobra **até a meta de cada vendedor** (MetasV7), com o OK do líder;
  - produção: cabeças/mês → kg de carcaça → kg por corte pela **árvore de rendimento validada**;
  - **⚖️ Equilíbrio de carcaça:** por família, sobra e falta mês a mês (o que o boi produz × o que o plano vende), com sugestões (preço, canal, congelar, vender carcaça/meia);
  - compras: cabeças e @ por mês e capital de giro do gado (paga à vista × vende a prazo).
- **Capacidade (RCCP):**
  - `pe_recurso` (abate cab/h, câmara fria em carcaças, desossa kg/HH, túnel, expedição/frota viagens/dia, mão de obra) × turnos × dias úteis/feriados;
  - necessidade calculada do S&OP; **gargalo em vermelho**, com as opções (turno extra, contratar, investir, terceirizar).
- **Pessoas:**
  - quadro por setor a partir do HH necessário (tempos padrão + meta de kg/HH);
  - admissões e folha projetada (dissídio);
  - treinamentos obrigatórios (NR) puxados do EHS.

# FASE 3 · o dinheiro (depende do DRE gerencial estar no ar)
- **CAPEX:** `pe_investimento` (valor, meses, vida útil, ganho esperado) → payback, VPL, TIR e depreciação, que entra no DRE projetado.
- **Orçamento:**
  - `pe_orcamento_linha` (`ciclo, cenario, mes, psgc_codigo|psgc_custom_id, centro_custo, valor, driver, origem` `calculado|manual`);
  - receita vem do plano de vendas; CMV do plano de compras + rendimento + variação de estoque; despesas por centro de custo (histórico ajustado ou base zero, por escolha do ciclo);
  - **mesma estrutura de linhas do DRE gerencial**;
  - fluxo de caixa por prazos médios;
  - capital de giro;
  - ponto de equilíbrio em R$, kg e cabeças/dia.
- **Aprovar → baseline.** Painel **Orçado × Realizado** mensal: DRE (`psgc_dre` atak), volumes, KPIs e capacidade.
- **Reunião mensal de resultados:** desvio → causa → ação, no plano de ação, com ata por IA.
- **Forecast trimestral:** "se continuar assim, fecha o ano em…".

# FASE 4 · plugin metal-mecânica (quando o cliente operar)
- **Volumes:** carteira de pedidos + previsão por modelo de reboque → **lista de materiais** (aço e componentes, premissa de preço do aço).
- **Capacidade:** horas por centro de trabalho (corte, dobra, **solda**, pintura, montagem), OEE, prazo prometido × capacidade.
- KPIs já semeados na Fase 1.

---

## Regras (todas as PRs)
- **RD-26/RD-30:** reaproveitar; nada apagado.
- **Pilares:** LGPD (sem salário ou nome individual em nenhum bloco ou payload de IA); RLS + guarda; mobile-first.
- **RD-38:** cada PR prova no dado (DEMO para escrita; Frioeste **só leitura**).
- **RD-42:** custo zero, exceto a IA (centavos), registrada.
- Migrations aditivas com versão acima da maior da main. **Rode o arquivo inteiro em BEGIN…ROLLBACK antes de pedir merge.**
- Etiquetas `revisao-eng-chefe` + `prioridade`. Títulos `feat(planejamento · N · …)`. Sem nomes de pessoas e sem atribuição a IA no commit. Merge pelo botão do CEO.

## Aceite do Eng. Chefe (na tela, antes do encontro)
- Na Frioeste, a direção cria o ciclo 2027, convida os participantes e marca o 1º encontro (a reunião aparece no plano de ação com a pauta).
- O diagnóstico abre com os números reais e o "dado até"; a FOFA vem sugerida com a evidência de cada item.
- Objetivos nas 4 perspectivas, cada um com KPI e meta mês a mês gravada.
- Iniciativas criadas aparecem no plano de ação.
- O "Caderno do planejamento" sai em PDF.
