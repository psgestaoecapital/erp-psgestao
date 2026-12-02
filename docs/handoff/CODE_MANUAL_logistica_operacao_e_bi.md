# Logística Frioeste · SPEC v3 consolidada: Operação ao vivo + BI ponta a ponta + Custo de servir (CEO 02/12 · 1ª reunião de logística 03/12)

> **Esta spec junta tudo numa só.**
> - Mantém a **SPEC v2 de 28/11** (`erp_contexto_projeto` tag `spec-frota-logistica-v2`, partes 232f3f89 e 49e37985), que segue valendo.
> - Acrescenta o que o CEO pediu hoje e o retrato de outubro (contexto 5a254f66).
> - Não refaça o que já está na main (lista abaixo).
> - Não abra uma segunda versão de nada.

## 0. O que já existe (auditado na main e no banco, 02/12)
| Item | Onde | Situação |
|---|---|---|
| Rastreador BrasilSat: posição a cada 10 min, conversões, casamento de placa Mercosul, API por empresa | #6413, #6417 (PR-1a), #6468 | ✅ na main |
| Cópia D-1: pontos, km/dia, viagens, paradas, alarmes, cercas | `frota_copia_dia`, `frota_km_dia` (desde 01/10), `frota_viagem` e `frota_parada` (só desde 22/11) | ✅ parcial (histórico curto) |
| Frota que se alimenta sozinha: km automático, manutenção por item, custos pela fonte, consumo pelos trechos entre abastecimentos | #6485, #6510 (PR-F1) | ✅ na main |
| Capacidade de carga, vida útil e valor residual do veículo | #6435 | ✅ na main (**capacidades ainda não preenchidas**) |
| Combustível do ATAK por placa | `erp_hub_frota_custo` origem atak: 1.773 lanç., 173.850 L, R$ 1,10 mi (jan–nov); **353 sem veículo** | ✅ com lacuna |
| Viagens (pessoas, veículo, despesas) | #7239, #7248 | ✅ tela pronta, **0 viagens na Frioeste** |
| Manutenção Produttivo | `manut_*` (#6812/#6814): 285 ativos, 3.213 OS; só 1 ativo de veículo; 7 contêineres Thermo King | ✅ |
| Folha (equipe de entregas) | `folha_competencia` até **out/26** (nov ainda não importada) | 🟡 |
| `log_entrega` / `log_abastecimento` | #6428 / #6429, **abertas desde 28/11 e superadas pela v2** (entregas = MV de vendas + coluna placa; combustível = `erp_hub_frota_custo`) | ❌ **fechar sem merge** |
| Motor de custo (PR-C1) e telas (PR-C2) da v2 | — | ❌ **não começados** |

## 1. Números reais para a reunião (prova no dado; a tela tem que reproduzir)

**Outubro, parcial (combustível NF com placa + equipe de entregas da folha × 1,365):**
- Combustível R$ 66.793 (10.058 L) + equipe R$ 87.787 (14 pessoas) = **R$ 154.580**.
- Faturamento entregue pela frota: R$ 10,66 mi. **1,45%** do faturamento.
- **R$ 0,44/kg** (352,9 t) · **R$ 86,17/entrega** (1.794 entregas) · **R$ 1.162/carga** (133 cargas).
- 432 clientes · 9 vendedores.

**Novembro, frota própria (MV de vendas):**
- 338 t · R$ 10,67 mi · 136 cargas · 440 clientes · 1.628 entregas.
- Custo da frota no painel atual (títulos a pagar: combustível R$ 143.051 + manutenção R$ 43.263 + pneus R$ 3.301) = R$ 189.615, **sem a equipe**.
- Isso dá R$ 0,56/kg · 1,78% · R$ 116/entrega · R$ 1.394/carga.

**Consumo real em novembro (litros com placa × km do rastreador):**

| Caminhão | km/L | Combustível R$/km |
|---|---|---|
| QIT0630 (Atego 1726) | **2,42** | 2,68 |
| RLM6J19 (Atego 1726) | 2,49 | 2,61 |
| RXP2E44 (VM330) | 2,53 | 2,61 |
| QIR8H89 (Accelo 1016) | **3,79** | 1,71 |
| QHW3E55 (Accelo 1016) | 4,48 | 1,46 |
| QHP9I06 (Accelo 1016) | **4,63** | 1,40 |
| TPK1I46 (Foton S315) | 6,55 | 1,02 |

O mesmo modelo varia: o QIR8H89 gasta **cerca de 18% a mais** que os outros dois Accelo. **Compare sempre dentro do mesmo modelo.**

### Fontes divergentes que precisam de UMA regra
O combustível de novembro aparece de dois jeitos:
- **R$ 143.051** nos títulos a pagar;
- **R$ 99.832 / 15.278 L** nos lançamentos por placa.

**Regra oficial (v2, decisão do CEO de 27/11):**
- **combustível** = NF do ATAK com placa (`erp_hub_frota_custo`); a diferença para os títulos aparece em "Qualidade do dado" (sem placa, outros veículos, Arla, etc.);
- **manutenção e pneus** = títulos + nosso sistema, sem dupla contagem;
- **equipe** = folha + encargos, ou a ficha de "Pessoas e custo" quando existir;
- **fixos** = cadastro da frota.

O painel atual (`fn_frota_custo_mes`) passa a ler o **motor** (PR-C1), para os números não brigarem entre telas.

---

## 2. Entregas, nesta ordem

### PR-L1 · Operação ao vivo (para a reunião; só tela + 1 RPC de trilha)
1. **Mapa de verdade.** Leaflet + OpenStreetMap, gratuito.
   - O iframe atual só aceita 1 marcador, e **os 17 veículos não aparecem**.
   - Marcador por veículo, com a cor do status e a placa; agrupamento.
   - Clicar no marcador ↔ clicar no cartão.
   - **Rastro do dia** com as paradas numeradas (`frota_rastreio_ponto`); cercas desenhadas; "Seguir veículo".
   - Atualiza a cada 1 min com a tela aberta. Mobile: mapa em cima, lista embaixo.
2. **Cabeçalho de período** igual ao Painel de vendas (Hoje · 7 dias · 30 dias · Este mês · Mês anterior · Ano · De–até) + "vs período anterior".
3. **Duas abas na mesma tela: "Operação" | "BI Logística"** (a segunda vem no PR-C2; até lá, "em construção" com a lista do que vem).
4. **Cartão do veículo:**
   - carga do ATAK do dia (nº, clientes, kg, cidades);
   - **motorista do dia** (fonte visível; a escala completa vem no C1);
   - **próximas entregas e entregas já feitas** (a lista vem da carga; a marca "feita" chega com a entrega detectada do C1);
   - km e horas do dia, horas ligado parado;
   - última parada: onde e por quanto tempo.
   - **Tirar o "mês anterior R$ X":** hoje é R$ 4,33/km × km, uma média e não o custo do caminhão.
5. **Alertas do dia** (lista no topo, ordenada por prioridade):
   - ligado parado há mais de 20 min;
   - sem sinal há mais de 1 h com carga do dia;
   - velocidade acima de 80 km/h;
   - rodando fora do horário ou em dia sem carga;
   - parada longa fora de cliente ou de cerca conhecida;
   - **carga atrasada** em relação à janela do cliente (acende quando houver roteiro e janela, C4);
   - **temperatura fora da faixa** (acende se houver sensor, C5).
6. **Painel "Hoje"** no topo da aba Operação:
   - cargas que saíram, em rota e que voltaram;
   - **hora de saída e de retorno** de cada caminhão (cerca do frigorífico);
   - entregas feitas × previstas por caminhão (a parte "feitas" chega com o C1).
7. **Modo "Apresentar"** (TV da reunião) com "Ocultar nomes" (motorista); vale para as duas abas.

### PR-C1 · Motor de custo + viagem automática (v2 §2.1 + acréscimos de hoje)
1. **Tudo o que está na v2 §2.1:** custo do veículo-dia (combustível, manutenção/pneus, fixos, equipe) → carga → nota/cliente por t·km e por entrega; saídas `bi_log_veiculo_dia_mv` e `bi_log_custo_nota_mv`; `log_config`; municípios do IBGE para distância; LGPD; desempenho.
2. **Viagem automática.** Cada carga do ATAK (`NUM_CARGA`/`SERIE_CARGA`, `PLACA1`, `DATA_MOVTO`) vira uma `erp_viagem` com `origem_registro='atak'`.
   - Idempotente; casa com viagem manual pela placa + data.
   - Execução pelo rastreador: saída e retorno da cerca do frigorífico, km, horas e paradas.
   - Status: Planejada → Em rota → Retornou → Fechada.
   - A tela Viagens já existe (#7248) e passa a mostrar essas viagens.
3. **Localização do cliente (custo zero).** Aprende pelas paradas de 5 min ou mais nos dias em que a carga tem o cliente: 2 ou mais coincidências num raio de 300 m fixam o ponto. Reforço: centróide do município do IBGE. Lista para confirmar à mão.
4. **Entrega detectada:** parada dentro da cerca do cliente durante a viagem → hora de chegada, tempo de descarga, ordem real.
5. **Histórico:** recopiar viagens e paradas desde **01/10** (estender a janela da cópia D-1; o km já existe).
6. **Motorista da viagem**, em ordem: `COD_FUNCIONARIO1` / `COD_MOTORISTA1` do ATAK → escala motorista × veículo por dia (cadastro simples com "repetir ontem") → quem estava de ponto no setor Expedição/Entregas e é o fixo do veículo. Mostrar a fonte.
7. **kg pela MV** (`bi_comercial_venda_item_mv`), nunca `PESO_LIQUIDO` do item cru: ele repete o peso da nota em cada item e dobra o kg.

### PR-C2 · Aba "BI Logística" (v2 §2.2 + catálogo completo da seção 3)
Padrão premium do BI Comercial:
- período e histórico mensal em **gráfico de linha (12 meses)** em todo indicador;
- filtros por veículo, motorista, cidade/rota, vendedor e cliente;
- "Diagnóstico do período" com os 3 riscos e as 3 ações;
- botão **Apresentar** com "Ocultar nomes".
- Jornada e salários só para RH/direção.

### PR-C3 · Aba "Custo de servir" no BI Comercial + vendedor (v2 §2.2)
- Cliente: quadrante volume × custo %, mais caros de atender, margem depois do frete.
- Vendedor: **só os seus clientes**, pelo `fn_bi_comercial_scope`.
- Cidade: **pedido mínimo** = custo médio por entrega ÷ meta %.
- Carga e caminhão.
- **Novo:** "**Oportunidade na rota**": clientes inativos do vendedor a menos de X km de uma carga que já sai na semana.

### PR-C4 · Roteiro sugerido + pontualidade (depois; já desenhado)
Hoje a roteirização é manual: a logística tira o relatório do ATAK, lê as janelas nas observações, abre o endereço no mapa e numera a sequência.
- O sistema monta a sequência sugerida usando as janelas e as preferências lidas das observações do cliente, mais a localização aprendida.
- Mede a **pontualidade** (chegada real pelo GPS × janela) e a **aderência ao roteiro**.

### PR-C5 · Cadeia fria (só se o rastreador tiver sensor)
Hoje `temperatura` é nula em todas as posições. Confirmar com a BrasilSat. Se houver sensor: temperatura do baú por viagem, tempo fora da faixa, porta aberta, ligação com as devoluções.

---

## 3. Catálogo de indicadores do BI Logística
Status: ✅ dá com o dado de hoje · 🟡 precisa de um cadastro · 🔵 depende do PR-C1 (viagem, entrega ou geo).

### A. Custo e eficiência (visão geral)
| # | Indicador | Fórmula / fonte | Status |
|---|---|---|---|
| A1 | Custo logístico total do mês | combustível + manutenção/pneus + equipe + fixos + depreciação | ✅ parcial / 🟡 fixos |
| A2 | % do faturamento entregue | A1 ÷ faturamento das notas da frota própria | ✅ |
| A3 | R$/kg · R$/entrega · R$/carga · R$/km | A1 ÷ kg (MV) / entregas (cliente×dia) / cargas / km GPS | ✅ |
| A4 | Composição do custo | pizza + linha 12 meses | ✅ |
| A5 | kg por carga · entregas por carga · km por entrega | MV + GPS | ✅ |
| A6 | Ocupação do caminhão | kg da carga ÷ `capacidade_kg` | 🟡 capacidade |
| A7 | Meta de custo % e semáforo | `log_config.meta_pct` | 🟡 |

### B. Frota
| # | Indicador | Fórmula / fonte | Status |
|---|---|---|---|
| B1 | Consumo km/L por caminhão (e dentro do mesmo modelo) | litros NF com placa × km GPS entre abastecimentos | ✅ (nov: 2,42 a 6,55) |
| B2 | Combustível R$/km por caminhão | idem | ✅ (nov: R$ 1,02 a 2,68) |
| B3 | Custo total R$/km por caminhão (real, não rateado) | motor | 🔵 |
| B4 | Manutenção + pneus R$/km | títulos + nosso sistema | ✅ parcial |
| B5 | Utilização | dias rodados ÷ dias úteis | ✅ |
| B6 | Marcha lenta: horas ligado parado × L/h → litros e R$ queimados | posições com ignição e velocidade 0 | ✅ |
| B7 | Disponibilidade | dias sem rodar / em oficina | ✅ |
| B8 | Próxima troca de óleo e revisão pelo km real × plano | PR-F1 + GPS | ✅ |
| B9 | Ranking: caminhão que mais custa por km (renovar ou vender) | B3 + idade + valor residual | 🔵 🟡 |
| B10 | Frota própria × terceirizar | R$/kg próprio × `VALOR_FRETE_ITEM` de terceiros / cotação | 🔵 |

### C. Cliente e comercial (custo de servir)
| # | Indicador | Fórmula / fonte | Status |
|---|---|---|---|
| C1 | Custo de entrega por cliente | custo da carga repartido por t·km e por entrega (os dois critérios visíveis) | 🔵 |
| C2 | Margem depois do frete por cliente | faturamento − custo logístico | 🔵 |
| C3 | Mais caros de atender (quadrante volume × custo %) | C1 ÷ faturamento | 🔵 |
| C4 | Volume médio entregue por cliente · frequência · ticket por entrega | MV | ✅ |
| C5 | Custo logístico por vendedor e por cidade | C1 agregado | 🔵 |
| C6 | **Pedido mínimo viável por cidade** | custo médio por entrega na cidade ÷ meta % | 🔵 |
| C7 | Clientes por rota e entregas por carga | MV + carga | ✅ |
| C8 | Tempo médio de descarga por cliente | parada na cerca do cliente | 🔵 |
| C9 | Devoluções por cliente, motorista e carga | `comercial_devolucao` (`COD_MOTORISTA1`, `COD_PERCURSO`) | ✅ |
| C10 | Oportunidade na rota (vendedor) | clientes inativos perto de cargas da semana | 🔵 |

### D. Rotas e regiões
| # | Indicador | Status |
|---|---|---|
| D1 | R$/kg e kg/km por cidade e por percurso | 🔵 |
| D2 | Mapa de calor de clientes, faturamento e custo | 🔵 |
| D3 | Cidades com muita viagem e pouco kg (consolidar) e dias fixos por região | 🔵 |
| D4 | Rota realizada (GPS) por carga no mapa | 🔵 |

### E. Jornada e equipe (só RH/direção)
| # | Indicador | Fonte | Status |
|---|---|---|---|
| E1 | Horas pagas × horas rodando × horas paradas por equipe | ponto IO Point × ignição | ✅ por caminhão / 🟡 por motorista (escala) |
| E2 | Hora extra da expedição × hora real de volta do caminhão | ponto × retorno à cerca | 🔵 |
| E3 | **Lei 13.103:** direção contínua acima de 5h30 sem pausa, descanso abaixo de 11 h entre jornadas | ignição × ponto | ✅ por caminhão / 🟡 escala |
| E4 | Custo da equipe por entrega e por tonelada | folha + encargos | ✅ |
| E5 | Ranking por motorista (kg/h, entregas/h, velocidade, devoluções, consumo) | escala | 🟡 |

### F. Controle e auditoria (onde a sócia financeira acha dinheiro)
| # | Indicador | Fonte | Status |
|---|---|---|---|
| F1 | **Abastecimento × km:** litros pagos que o GPS não justifica (possível desvio) | NF com litros e hodômetro × km GPS entre abastecimentos | ✅ |
| F2 | **Abastecimento em posto fora da rota do dia** | cidade/coord. do posto × trilha GPS | ✅ (posto pela cidade da NF; coord. aprendida) |
| F3 | Caminhão rodando fora do horário ou em dia sem carga | GPS × cargas | ✅ |
| F4 | Marcha lenta (= B6) | GPS | ✅ |
| F5 | Velocidade acima de 80 km/h (nº de vezes e máxima) | posições / viagens | ✅ |
| F6 | Hodômetro da NF × km GPS acumulado (diferença de leitura) | NF × GPS | ✅ |
| F7 | Qualidade do cadastro: placa errada na NF ("MNMM473", QHW3455→QHW3E55), carga sem placa, caminhão sem rastreador (JAU0F93, LYX1048, MMM4738, QHH8337, QII7298, RYK8G74), 353 abastecimentos sem veículo, fixos/capacidade/salário não cadastrados | — | ✅ |

### G. Manutenção (Produttivo + nosso sistema)
| # | Indicador | Status |
|---|---|---|
| G1 | OS de veículos e dos 7 contêineres Thermo King (abertas, atrasadas, tempo parado) | ✅ |
| G2 | Preventiva por km: o km do GPS dispara o aviso | ✅ (PR-F1) |
| G3 | Custo de manutenção por km e MTBF por caminhão | ✅ parcial |

### H. Boiadeiro (frota de gado)
| # | Indicador | Fonte | Status |
|---|---|---|---|
| H1 | Frete próprio por cabeça e por arroba | custo dos caminhões boiadeiros × compra de gado (cabeças, @) | 🔵 |
| H2 | Tempo de transporte do gado × condenações no SIF e rendimento | viagem GPS × `sif_condenacao` × abate | 🔵 |

### I. Cadeia fria (PR-C5, se houver sensor)
Temperatura do baú, tempo fora da faixa, porta aberta, devolução por temperatura.

### J. Pontualidade e roteiro (PR-C4)
| # | Indicador | Status |
|---|---|---|
| J1 | Entregas dentro da janela do cliente (%) | 🔵 + janela lida das observações |
| J2 | Chegada real (GPS) × horário combinado, por cliente e por caminhão | 🔵 |
| J3 | Aderência ao roteiro sugerido (sequência planejada × realizada) | 🔵 |

> **Em todos os blocos:** seletor de período, comparação com o período anterior, gráfico de linha mês a mês (12 meses) e filtro por caminhão, motorista, cidade, vendedor e cliente.

---

## 4. Cadastros que destravam os 🟡 (mostrar no "Qualidade do dado", com botão que leva à tela)
1. **Capacidade (kg e paletes)** de cada caminhão, na tela Frota.
2. **Custos fixos** por caminhão: IPVA, seguro, licenciamento, financiamento, valor de aquisição.
3. **Escala motorista × caminhão** por dia (com "repetir ontem").
4. **Folha de novembro** importada (hoje vai até outubro), ou a ficha de "Pessoas e custo" dos motoristas e ajudantes.
5. **Meta de custo logístico %** (`log_config`).
6. Corrigir as **placas digitadas errado** e ligar os **353 abastecimentos sem veículo**.

## 5. Regras
- **RD-42 custo zero:** Leaflet/OSM, IBGE e coordenadas aprendidas. Nada de geocodificação paga.
- **RD-38:** cada PR prova no dado da Frioeste (SELECT; nada de escrita em empresa real).
- **Cron só com autorização do CEO:** deixar pronto e desligado.
- **LGPD:** nome do motorista e salário só para RH/direção; no BI, custo agregado.
- **Desempenho:** ≤ 1,5 s no mês e ≤ 3 s em 12 meses (como authenticated).
- "?" em tudo (RD-95). Semáforo só de performance. Mobile-first: a reunião pode ser na TV ou no celular.
- Etiquetas `revisao-eng-chefe` + `prioridade`. Títulos:
  - `feat(logistica/operacao · L1): …`
  - `feat(logistica/motor · C1): …`
  - `feat(logistica/bi · C2): …`
  - `feat(comercial/custo-servir · C3): …`
- Sem nomes de pessoas e sem atribuição a IA. Merge pelo botão do CEO.
- **Fechar #6428 e #6429** com um comentário apontando esta spec.

## 6. Aceite do Eng. Chefe (na tela da Frioeste)
- **L1:** os 17 veículos no mapa nas posições certas; período funcionando; alertas.
- **C1:**
  - outubro reproduz R$ 154,6 mil / 1,45% / R$ 0,44/kg / R$ 86,17 por entrega / R$ 1.162 por carga, e as diferenças são explicadas;
  - novembro gera as viagens com km, horas e paradas;
  - soma das notas = soma dos veículos-dia;
  - 3 clientes conferidos à mão;
  - pelo menos 50% das entregas detectadas na cerca.
- **C2:** os blocos A–H com histórico mensal; o consumo de novembro bate com a tabela da seção 1.
- **C3:** o vendedor vê só os seus clientes; a soma da aba = BI Logística.
