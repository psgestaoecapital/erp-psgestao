# RH · Folha do Domínio sem digitar nada: PDF de recibos + planilha de encargos → base de funcionários sempre atualizada (CEO 02/12)

## Por que
Todo mês, o RH da Frioeste recebe do escritório contábil (sistema **Domínio**) dois arquivos:
1. a planilha **"Encargos da Empresa"** (.xls/.xlsx);
2. o PDF da **Folha Mensal / recibos de pagamento** (ex.: `FOLHA_OUTUBRO.pdf`, 158 páginas, "Relatório Domínio PDF").

O objetivo é que o RH **suba os dois arquivos juntos** e o sistema leia, confira e atualize sozinho a base de funcionários, a folha e as fichas de custo. **Custo zero** sempre que possível; a IA (Claude, que já está cadastrada no sistema) entra só nas páginas que o leitor fixo não conseguir conferir.

## O que já existe (auditado na main e no banco, 02/12; reaproveitar, RD-26)
- `POST /api/industrial/folha/upload` + tela `/dashboard/industrial/folha`: lê **só a planilha** do Domínio (.xls/.xlsx, com reparo BIFF), grava `folha_competencia` + `folha_verba`, idempotente por competência, com prévia antes de gravar.
  - Outubro/26 já está lá: **165 matrículas**.
- `folha_competencia` (matrícula, cpf, competência, nome, total_geral, remuneração, raw, seções).
- Os consumidores já leem a folha: `fn_mao_obra_pessoas_sem_ficha` (sugestão da ficha do RH), `CustoFolhaSetor`, `QuadroPessoalView`, `RhHubView`, Produtividade e o custo da equipe de entregas na Logística.

## Prova de viabilidade (Eng. Chefe, no próprio PDF de outubro)
Leitor fixo de texto (pdftotext, layout), sem IA:
- **152 blocos lidos, 145 funcionários únicos, 0 falhas.** Cada página traz 2 vias do mesmo recibo; o leitor tira a duplicata.
- **As 145 matrículas do PDF existem na planilha de outubro.** A planilha tem mais 20, que não vieram neste PDF: outros centros de custo ou tipos (pró-labore, afastados, rescisão).
- **O PDF traz o que a planilha não tem:**
  - CBO;
  - **cargo/função** (ex.: "OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)");
  - código do departamento e da filial;
  - **data de admissão**;
  - tipo (Mensalista);
  - **salário base**;
  - cada verba com **referência em horas** (horas normais 227:18, extras 50% 17:22, noturnas, faltas), vencimentos e descontos;
  - total de vencimentos, total de descontos, líquido;
  - bases de INSS, FGTS e IRRF; FGTS do mês.
- Exemplo (matrícula 28): vencimentos R$ 4.767,03, descontos R$ 447,63, salário base R$ 4.042,13, FGTS R$ 369,01, 19 verbas.

---

## O que fazer (1 PR banco + tela, migrations aditivas)

### 1. Um só lugar para subir: "RH › Folha do mês"
- Uma área de **arrastar e soltar** que aceita os **dois arquivos ao mesmo tempo**: o tipo é detectado pelo conteúdo, não pelo nome.
- **Competência e CNPJ** são lidos do próprio arquivo. Se o CNPJ não for o da empresa selecionada, recusa com o motivo.
- Coloque a tela no menu **Recursos humanos** (hoje fica só em `/dashboard/industrial/folha`), visível para `rh_industrial` e para a direção.

### 2. Leitor fixo do PDF Domínio (custo zero)
- Em Node, no servidor: `pdfjs-dist` ou `pdf-parse`, gratuitos.
- Recorte por recibo ("Nome do Funcionário … Valor Líquido"), descarte da 2ª via, e extração de:
  - matrícula, nome, CBO, cargo, departamento, filial, admissão, tipo;
  - verbas (código, descrição, referência, vencimento, desconto);
  - totais, líquido, salário base, bases e FGTS.
- **Conferência aritmética por funcionário (obrigatória):**
  - Σ vencimentos das verbas = Total de Vencimentos;
  - Σ descontos = Total de Descontos;
  - Vencimentos − Descontos = Líquido.
  - Passou nas três: **lido** ✅. Falhou: vai para o passo 3.
- Atenção ao layout: o valor às vezes vem numa linha e a referência (horas) na de baixo, como em "HORAS NORMAIS … 4.041,60" e depois "227:18". Junte pela posição da coluna.

### 3. IA só onde o leitor fixo não fechou (custo quase zero)
- Para cada recibo que não passou na conferência, envie **só o texto daquele recibo** (não a imagem, não o PDF inteiro) à API Claude já configurada. Use o modelo mais barato disponível, com saída JSON no mesmo formato do passo 2.
- O JSON da IA passa pela **mesma conferência aritmética**. Se ainda não fechar: "**Revisar à mão**", com o recibo na tela ao lado dos campos.
- Mostre na prévia: "143 lidos pelo leitor · 2 lidos pela IA · 0 para revisar".
  - Custo estimado da IA: centavos por mês.
  - Se a empresa não tiver IA ativa, só "Revisar à mão".
- **Se o layout mudar** (o Domínio atualizar o relatório): se mais de 20% dos recibos caírem na IA, avise o Eng. Chefe com o `layout_hash` novo, para o leitor fixo ser ajustado.

### 4. Prévia antes de gravar: o que muda na base
Comparando com a base atual (`compliance_funcionarios` + folha do mês anterior), o sistema mostra:
- **Admitidos** (matrícula nova);
- **sem folha neste mês** (possível desligamento ou afastamento; **nunca desativa sozinho**: pede confirmação);
- **mudou de cargo/função**;
- **mudou de departamento**;
- **mudou o salário base** (reajuste, promoção);
- **horas extras e faltas fora do normal** (acima de 2× a média dos 3 meses).

O RH confirma por grupo ("Aplicar todas as mudanças de cargo") ou item a item. Nada sobrescreve sem confirmação.

### 5. Gravação, ao confirmar (idempotente por competência; re-upload substitui)
- `folha_competencia` + `folha_verba`, com as verbas e as **horas** (campo novo `referencia` e `referencia_horas` numérico) e a origem (`planilha` / `pdf_leitor` / `pdf_ia` / `manual`).
- Campos novos aditivos em `folha_competencia`:
  - `cbo`, `cargo`, `departamento_cod`, `filial_cod`, `admissao`, `tipo`;
  - `salario_base`, `total_vencimentos`, `total_descontos`, `liquido`;
  - `base_inss`, `base_fgts`, `fgts_mes`, `base_irrf`.
- **Planilha + PDF juntos:** casa por matrícula e competência. A planilha continua sendo a fonte dos **encargos da empresa**; o PDF, dos **dados da pessoa e das verbas**. Mostre a diferença dos totais (ex.: outubro, remuneração da planilha R$ 577.208 × vencimentos do PDF R$ 502.879 nos 145) com o motivo, sem "acertar" número.
- `compliance_funcionarios` (base de funcionários): atualiza **só o que foi confirmado** (cargo/função, CBO, setor, admissão, salário base) e guarda o histórico da mudança (de → para, competência, quem confirmou).
- **Departamento** (o PDF traz só o código, ex.: "2"): tabela `rh_departamento_map` (empresa, código → setor). A primeira vez é preenchida com sugestão pelo cargo ("…(DESOSSA)" → Desossa) e pela planilha; depois é automática.

### 6. Liga no resto do sistema (sem digitar de novo)
- **Ficha de custo do RH** (Pessoas e custo): a sugestão passa a vir do PDF, com salário base + cada adicional (quinquênio, insalubridade, adicional noturno, média de horas extras) como componentes. As chaves de incidência continuam "a confirmar". **Ninguém redigita a ficha.**
- **Produtividade / Logística / custo por setor:** passam a usar `total_vencimentos` + encargos da planilha, por matrícula.
- **Ponto (IO Point) × folha:** horas extras e faltas pagas × marcadas no ponto, por pessoa e setor, como alerta de divergência.

### 7. LGPD e segurança
- **Não gravar** banco, agência nem conta salário (não servem ao sistema). Se aparecerem no texto, descarte antes de salvar o `raw`.
- Mensagens de aniversário: ignorar.
- O PDF original fica em bucket **privado**, por 90 dias, só para conferência. Depois é apagado; os dados tratados ficam.
- Ver salário e verbas: só `rh_industrial` e direção (`fn__mao_obra_pode_ver_individual`). Toda abertura fica registrada no log de acesso que já existe.
- Envio à IA: só o texto do recibo que falhou, sem CPF e sem conta. Registrar quantos recibos foram e o custo.

### 8. Lembrete mensal (custo zero)
- No dia 5 de cada mês, se a competência anterior não foi enviada, aviso no sino para o RH: "Folha de novembro ainda não foi enviada: suba o PDF e a planilha do Domínio".
- **Cron só com autorização do CEO:** deixe pronto e desligado.

## Prova (na PR)
- Gate com o **layout do Domínio**, usando um PDF DEMO fictício gerado no mesmo formato (nunca o da Frioeste no repositório):
  - 2 vias → 1 recibo;
  - conferência aritmética ok;
  - recibo quebrado → cai na IA (mock) → revisar à mão;
  - re-upload substitui.
- Somente leitura na Frioeste: rodar o leitor no PDF de outubro **em memória** e mostrar na PR os números, sem gravar:
  - 145 funcionários, 0 falhas, Σ vencimentos R$ 502.879;
  - 145/145 matrículas casando com a planilha.
- Print mobile (390px) da prévia de mudanças.

## Regras
- Migrations aditivas. "?" em tudo. Linguagem do RH: "Folha do mês", "Recibos", "Admitidos", "Mudou de cargo".
- Todo erro diz por quê e o que fazer (ex.: "Este PDF é de outra empresa: CNPJ 08.099.759/0001-85").
- Etiquetas `revisao-eng-chefe` + `prioridade`. Título: `feat(rh/folha-pdf · Domínio): …`.
- Sem nomes de pessoas e sem atribuição a IA no commit. Merge pelo botão do CEO.

## Aceite do Eng. Chefe (na tela da Frioeste)
- O RH sobe o PDF de outubro + a planilha → prévia com 145 recibos lidos e a lista de mudanças.
- Ao confirmar, a ficha de custo da primeira pessoa da lista já vem sugerida com salário base e adicionais.
- Nada de conta bancária gravado.
