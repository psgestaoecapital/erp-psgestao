# Manual Permutas — do contrato ao acompanhamento

Este manual leva o contrato de permuta do PDF até o acompanhamento mensal: você sobe o contrato, o sistema lê e mostra o que ele diz, você confere e só então a permuta é gravada. Nada é gravado antes de você clicar em **Confirmar e criar a permuta**.

## Antes de começar

- [ ] **Empresa certa no topo do menu:** o nome da empresa dona do contrato (ex.: **Tryo Gesso**). Para trocar, clique no nome da empresa no alto do menu à esquerda.
- [ ] **Módulo Gestão Empresarial:** logo abaixo da empresa. Permutas fica em Gestão Empresarial, não em Hub Projetos.
- [ ] **Índice carregado:** contratos corrigidos por INCC-M precisam do número de cada mês. Se o contrato usar outro índice (CUB-SC, IGP-M, IPCA) ou um mês ainda não carregado, carregue antes (Tela 7, Índices).
- [ ] **Contrato em arquivo:** PDF (de preferência o assinado), foto JPG/PNG ou planilha XLSX/CSV, até 30 MB cada. Arquivo Word: salve como PDF antes.
- [ ] **Anexos juntos:** se o contrato tem anexos (tabela de preços, orçamento, cronograma), suba todos na mesma leitura.
- [ ] **Uma unidade, um caminho:** use **ou** o leitor de contrato **ou** o Importar fichário para a mesma unidade, nunca os dois. Senão a unidade aparece duplicada.

Caminho da tela: menu **Gestão Empresarial › Permutas**.

Cada campo do sistema tem um **?** ao lado. Clique nele para ver a explicação do campo.

## Tela 1 · Painel de Permutas

É a tela de entrada: mostra todas as unidades em permuta e os totais. Todo o resto sai daqui.

**Topo da tela**

| Item | O que faz |
| --- | --- |
| **Incluir permuta** (botão dourado) | Cadastra uma permuta digitando tudo à mão (Tela 7). Use só quando não tiver o contrato em arquivo. |
| **…** (Mais ações) | Abre o menu com: **Ler contrato com IA** (Tela 2), **Aguardando o financeiro** (Tela 6), **Importar fichário** (Tela 7) e **Índices** (Tela 7). |
| **Empresa** | Filtra as unidades: **Todas**, uma empresa do grupo, ou **Consolidado** (soma do grupo). |

**Cards de totais**

| Card | O que mostra |
| --- | --- |
| Contratos ativos | Quantos contratos estão em andamento e de quantas unidades. |
| Valor contratado hoje | Valor dos contratos atualizado pelo índice na cotação de hoje. |
| Recebido | Quanto já foi pago (baixado) nos contratos. |
| Saldo a receber | O que ainda falta receber, já corrigido pelo índice. |
| Aguardando o financeiro | Quantos itens (parcelas, pagamentos, aditivos) ainda não foram decididos pelo financeiro. O link **abrir a fila** leva à Tela 6. |
| Parcelas vencidas | Quantidade e valor de parcelas com vencimento passado e não pagas. |
| A receber por ano | Linha abaixo dos cards: quanto vence em cada ano. |
| "N vencem em 7 dias" | Aparece quando há obrigações do contrato vencendo na semana. |

**Cartão de cada unidade** (em **Unidades**)

- Nome da unidade, empresa e permutante, e o selo de situação: **Em dia** ou **Parcela vencida**.
- Barra **Pago X%** e o índice do contrato (ex.: INCC-M).
- **Contrato** (valor e unidades do índice), **Pago** (com a data do último pagamento), **Saldo hoje** e **Aditivos**.
- Linha da **Cotação** usada (número do índice, mês e fonte).
- Avisos: itens **aguardando o financeiro**, **vencido desde…** e data das **Chaves** ("faltam N dias").
- Botões: **Abrir ficha** (Tela 5), **lápis** (editar o cadastro da unidade) e **lixeira** (excluir a unidade; pede confirmação).

## Tela 2 · Ler contrato com IA (enviar os arquivos)

Aqui você sobe o contrato e os anexos para o sistema ler. Abre como um painel à direita, com o título **Nova permuta pelo contrato**.

1. No painel de Permutas, clique em **…** (Mais ações) e depois em **Ler contrato com IA**.
2. **Empresa dona do contrato:** confira se é a empresa certa. O campo só aparece quando o grupo tem mais de uma empresa.
3. **Arraste o contrato aqui ou toque para escolher:** arraste o PDF para a caixa ou clique nela e escolha o arquivo. Pode escolher vários de uma vez.
4. Cada arquivo aparece numa linha com o nome, o tamanho e:
    - **Tipo do arquivo:** escolha **Contrato** para o contrato principal. Para os outros: **Aditivo**, **Orçamento / anexo**, **Notificação**, **Fichário** ou **Outro**.
    - Selo **Na fila**: o arquivo está pronto para ser lido.
    - **Tirar**: remove o arquivo da lista (nada é apagado do seu computador).
5. Clique em **Ler o contrato**. Aparece **Lendo o contrato…**. Leva de 30 segundos a 2 minutos. Pode esperar na tela; nada é gravado ainda.
6. Ao terminar, o painel muda para a Tela 3.

**Se der erro:** confira se o arquivo é PDF/JPG/PNG/XLSX/CSV e tem menos de 30 MB. Contrato escaneado torto ou sem nitidez lê pior; prefira o PDF original.

## Tela 3 · O que o contrato diz (resumo lateral)

O sistema mostra tudo o que encontrou no contrato, organizado em blocos. Leia com o contrato aberto ao lado. Ainda não há nada gravado.

**Como ler cada linha**

- **Valor:** o que o sistema entendeu (ex.: "Multa de mora: 2%").
- **Selo de confiança:** **Alta**, **Média** ou **Baixa**. Confira com mais cuidado tudo que for Média ou Baixa.
- **ver no contrato:** abre o trecho exato do contrato de onde a informação saiu (cláusula). Use para conferir.
- **não consta:** o contrato não fala disso. Não é erro.

**Os blocos, na ordem em que aparecem**

| Bloco | O que conferir |
| --- | --- |
| Alertas do contrato | Pontos de atenção: **Atenção** (precisa agir, ex.: falta o número do índice do mês-base) e **Info** (lembrete, ex.: cessão depende de anuência). Cada alerta cita a cláusula. |
| Resumo | O sentido da permuta (**Recebemos imóvel** ou **Entregamos imóvel**), o número do contrato e um parágrafo em português simples. |
| Partes | Quem é quem: contratante, contratada, permutante, interveniente, com CNPJ/CPF. |
| Objeto | Obra e o que se faz (ex.: forro e paredes em gesso). |
| Valores | Valor total, quanto é **em permuta** e quanto é **em dinheiro**. |
| Correção | Índice (ex.: INCC-M), mês-base, número do índice no mês-base, valor em unidades do índice, se é **só variação positiva**, se fica **congelada** e juros depois das chaves. |
| Imóveis | Cada unidade recebida/entregue: edifício, número, área privativa, vagas, endereço, valor. |
| Prazos | Início e fim da execução, entrega do imóvel, tolerância, escritura. |
| Parcelas (N) | Cada parcela: tipo, vencimento, quanto é em dinheiro e quanto em permuta. |
| Tabela de preços | Preços por serviço, quando o contrato tem. |
| Penalidades | Multa de mora, juros de mora, honorários, multa de rescisão, multa por dia de atraso. |
| Retenções | INSS e ISS retidos. |
| Cessão | Se pode ceder o contrato e em que condição. |
| Garantia | Prazo e base legal. |
| Foro | Comarca. |

**Botões no rodapé**

- **Voltar aos arquivos:** volta à Tela 2 para trocar ou incluir arquivo e ler de novo.
- **Conferir e preencher:** vai para a Tela 4.

## Tela 4 · Conferir e preencher

É o formulário já preenchido com o que o sistema leu. Tudo pode ser corrigido aqui. Só grava quando você clicar em **Confirmar e criar a permuta**.

**Blocos e campos**

| Bloco | Campos | Dica |
| --- | --- | --- |
| Contrato | Contratante, **Sentido** (Recebemos imóvel / Entregamos imóvel), Assinatura, Foro | O sentido decide se o saldo é a receber ou a pagar. Confira primeiro. |
| Valores | Valor total, **Em permuta**, **Em dinheiro**, % permuta por nota, % dinheiro por nota | Permuta + dinheiro tem de dar o valor total. |
| Correção | Índice, Mês-base, Índice no mês-base, Valor em índice, Só variação positiva do índice | Se o contrato não traz o número do índice do mês-base, preencha com o número oficial desse mês. |
| Imóvel / ativo | Edifício, Unidade, Área, Vagas, Valor, Entrega do imóvel | Uma linha por unidade. |
| Prazos | Início da execução, Fim da execução, Entrega, Tolerância | Datas no formato dd/mm/aaaa. |
| Penalidades | Multa de mora, Juros de mora, Honorários, Multa de rescisão | Em %. |
| Parcelas | Para cada parcela: **Tipo** (entrada, mensal, chaves…), **Vencimento**, **Dinheiro** e **Permuta** (valores em reais) | **Tirar** remove a parcela. Confira a quantidade e as datas com o contrato. |
| Obrigações | **Lado** (Nós fazemos / Eles fazem), **Tipo** (Medição, Nota fiscal, Pagamento, Entrega do imóvel, Entrega de serviço, Escritura, Documento, Produção mínima), **O quê**, **Até** (data), **Repete** | Ver o quadro do campo Repete abaixo. **Tirar** remove a obrigação. |
| Partes | **Papel** (Contratante, Contratada, Permutante, Interveniente, Compradora, Vendedora, Testemunha), Nome, CNPJ/CPF | Inclua quem faltar. |

**Campo "Repete" das obrigações** (por enquanto mostra um código; será trocado por uma lista em português)

| Está escrito | Significa |
| --- | --- |
| vazio | Acontece uma vez, na data do campo **Até**. |
| mensal:25 | Todo mês, no dia 25. |
| mensal:5 | Todo mês, no dia 5. |
| mensal:10 | Todo mês, no dia 10 ("Até" = data da última vez). |

**Conferência automática (fim da tela)**

- **Tudo confere: as contas fecham e as datas fazem sentido.** Pode confirmar.
- **Precisa resolver** (ERRO): o sistema achou uma diferença nas contas (ex.: a soma das parcelas não fecha com o valor, ou o valor em índice × cotação não bate). Cada item diz **Por quê** e **O que fazer**. Corrija o campo e a mensagem some.
- Se a diferença está no próprio contrato, marque **O próprio contrato está assim: gravar mesmo com a divergência** e escreva **Por que o contrato está assim** (mínimo 10 letras). Fica registrado.

**Salvar com dados faltando**

Nem sempre você tem tudo na hora de conferir (início/fim da execução, entrega do imóvel, número do contrato, o vencimento de alguma parcela, o valor de um imóvel). Isso **não impede de gravar**:

- O sistema mostra uma faixa amarela **"Faltam X informações — você pode salvar e completar depois"** listando o que falta. Isso é **FALTA de dado**, diferente de ERRO (conta que não fecha).
- Quando só há falta (nenhum erro), o botão vira **Salvar e completar depois**. A permuta é criada com o selo **Incompleta · faltam X**.
- **Parcela sem vencimento** fica **aguardando data** e **não gera título** (nem previsto). Nada de inventar data para "fechar": assim que você informar o vencimento, o título nasce normalmente.
- Você completa o que faltava na **ficha da unidade** (Tela 5). Quando tudo estiver preenchido, o selo **Incompleta** some sozinho.

**Botões no rodapé**

- **Voltar ao resumo:** volta à Tela 3 sem perder o que você corrigiu.
- **Confirmar e criar a permuta** (ou **Salvar e completar depois**, quando só faltam informações): grava. Aparece **Gravando…** e depois o resumo: parcelas, imóveis, partes, obrigações, alertas e quantos itens foram para **Aguardando o financeiro**.
- **Abrir a ficha:** abre a unidade criada (Tela 5).

## Tela 5 · Ficha da unidade (acompanhamento)

É onde você acompanha a unidade mês a mês e lança os pagamentos. Abre pelo botão **Abrir ficha** do cartão ou depois de criar a permuta.

**Faixa do topo (contrato)**

- Selo **Incompleta · faltam X** e o painel **Completar dados faltando**, quando a permuta foi salva sem alguma informação. Preencha ali mesmo (número, datas, valor) e, nas parcelas que ficaram **aguardando data**, informe o vencimento — o título nasce na hora. Quando não faltar mais nada, o selo some sozinho.
- Aviso **N vencem em 7 dias**, quando há obrigações vencendo.
- **Obrigações (número):** lista o que cada lado tem de fazer e quando. Em cada obrigação: **Cumprida** (marca como feita), **Dispensar** (exige escrever a observação do motivo). O selo **Vence em breve** aparece perto da data.
- **Alertas (número):** os alertas do contrato. Em cada um: **Resolver**, escrevendo **Como foi resolvido**. Depois fica **Resolvido**.
- **Documentos (número):** os arquivos lidos (contrato, anexos, aditivos), para abrir quando precisar.
- **Subir aditivo/anexo:** quando chegar um aditivo, ver o passo a passo abaixo.

**Botões da ficha**

| Botão | O que faz |
| --- | --- |
| ← Unidades | Volta ao painel (Tela 1). |
| Lançamentos | Abre o painel de lançamentos: registrar pagamento (com a nota), parcelas do cronograma, aditivos e partes do contrato. |
| Imprimir fichário | Gera o fichário da unidade para imprimir ou salvar em PDF. |
| Apresentar | Abre a ficha em tela cheia para mostrar ao cliente ou em reunião. **Sair da apresentação** volta. |

**O que a ficha mostra**

- Cabeçalho: unidade, empresa, as partes com CNPJ e a **Cotação** do índice usada (número, mês, fonte e base do contrato).
- Cards: **Contrato** (valor e unidades do índice), **Pago** (valor, unidades e %), **Saldo hoje** e **Chaves** (data e quantos dias faltam).
- Gráfico **Evolução do saldo do contrato**, na cotação de cada data.
- **Extrato:** uma linha por evento (contrato assinado, parcela, pagamento, aditivo), com data, valor, unidades do índice, saldo depois do evento e a coluna **Financeiro**.
- Coluna **Financeiro** de cada item: **Aguardando o financeiro**, com os botões **Enviar** e **Não vincular** (Tela 6); depois de decidido aparece **Título no financeiro** (com **Abrir no financeiro**), **Baixado por permuta** ou fora do financeiro, e o botão **Desfazer**.

**Lançar um pagamento recebido**

1. Na ficha, clique em **Lançamentos**.
2. No pagamento, preencha: data/mês do pagamento, número da nota, empresa emissora e CNPJ emissor, valor bruto e valor líquido. Se a nota já foi emitida no sistema, use **Vincular nota emitida na GE**.
3. Se o pagamento quita parcela de um aditivo, escolha em **Abater aditivo (opcional)**.
4. Grave. O pagamento entra no extrato, o saldo baixa e o item vai para **Aguardando o financeiro**.
5. Se o sistema avisar que já existe um lançamento parecido, confira; só use **Lançar mesmo assim** se tiver certeza de que não é duplicado.

**Subir um aditivo**

1. Na ficha, clique em **Subir aditivo/anexo**.
2. Toque na caixa e escolha o aditivo (PDF, foto ou planilha). Clique em **Ler o aditivo**; aparece **Lendo o aditivo…**.
3. Em **O que muda no contrato**, o sistema mostra só as mudanças, linha por linha. Aceite ou recuse cada linha.
4. Confirme. Aparece **Aditivo aplicado**; o antes e o depois ficam no histórico de aditivos da ficha.
5. **Cancelar** ou **Voltar à ficha** sai sem gravar.

## Tela 6 · Aguardando o financeiro

Cada parcela, pagamento, aditivo ou saldo das chaves lançado numa permuta fica nesta fila até alguém do financeiro decidir. Nada vira título a receber ou a pagar sozinho.

Como abrir: **…** › **Aguardando o financeiro**, ou o link **abrir a fila** no card do painel.

**Filtros (topo)**

- **Situação:** Aguardando, No financeiro, Fora do financeiro.
- **Tipo de item:** Todos os tipos, Pagamentos (notas), Parcelas, Aditivos, Atualização monetária, Saldo das chaves.
- **Unidade:** Todas as unidades ou uma só.

**Decidir um item**

1. **Enviar** (ou **Enviar ao financeiro**): o item vira título no financeiro. No **saldo das chaves**, escolha antes se é **A receber (o permutante paga)** ou **A pagar (a empresa paga)**. Pode escrever uma observação.
2. **Não vincular** (Não levar ao financeiro): o item fica fora do financeiro. Escrever o motivo é obrigatório (ex.: "já lançado à mão no financeiro"). Fica no histórico.
3. **Confirmar** grava a decisão. **Cancelar** sai sem gravar.

**Vários de uma vez:** marque os itens na lista (ou **Marcar todos** / **Desmarcar todos**) e use **Enviar** ou **Não vincular** para todos.

**Desfazer:** em um item já decidido, **Desfazer a decisão** volta o item para Aguardando. Se já foi ao financeiro, o lançamento é estornado (cancelado, nunca apagado). Se já houver recebimento no título, estorne primeiro no financeiro.

**Abrir no financeiro:** leva direto ao título criado.

Quem não tem acesso ao financeiro vê a mensagem **Sem acesso ao financeiro**: peça a quem tem.

## Tela 7 · Outras funções

**Incluir permuta (à mão, sem arquivo)**

Use só quando não tiver o contrato em arquivo. Botão dourado **Incluir permuta** no painel.

- **Empresa**, **Tipo de contrato**, **Edifício / empreendimento**, **Número da unidade**, **Tipo de unidade**, **Ativo (imóvel)** (obrigatório), **Obra (opcional)**.
- Valores: **Valor da permuta**, **Valor em dinheiro**, **% de permuta**.
- Correção: **Índice de reajuste**, **Data-base**, **Valor do índice** na data-base.
- **Data prevista das chaves**, **Contrato (link)** para o PDF, **Permuta intragrupo** (quando as duas empresas são do grupo).
- **Partes do contrato:** Papel, Nome, CPF/CNPJ.
- Depois de gravar, lance parcelas, pagamentos e aditivos pela ficha (botão **Lançamentos**).

**Importar fichário (planilha)**

Para quem já controla a unidade numa planilha (fichário). **…** › **Importar fichário**.

1. Suba o arquivo XLSX ou cole a planilha em **Planilha (cole do Excel/Sheets)**.
2. O sistema mostra as **Colunas reconhecidas** e uma prévia obrigatória, com o **Relatório de divergências** e as conferências ("A soma das unidades das linhas fecha com o total declarado").
3. Corrija o que estiver em vermelho e confirme. Avisos em amarelo não impedem a importação.
4. Não importe a mesma unidade que você criou pelo leitor de contrato.

**Índices (séries de índice)**

**…** › **Índices**. Guarda o número-índice de cada mês (INCC-M, CUB-SC, IGP-M, IPCA) que corrige os contratos.

1. Escolha a **Empresa** (se houver mais de uma) e o **Índice**. Os chips mostram os índices já carregados e quantos meses têm.
2. Preencha **Competência (mês)**, **Número-índice** (ex.: 1.301,724), **Fonte** (ex.: FGV, Sinduscon-SC) e **Observação**. Grave.
3. Para corrigir um mês, exclua o lançamento e lance de novo.
4. Todo mês, quando sair o índice novo, lance aqui. Sem o mês, a correção usa o último mês carregado.

## Rotina mensal

1. Lançar o índice do mês em **Índices** assim que sair.
2. Lançar os pagamentos recebidos de cada unidade (ficha › Lançamentos).
3. Esvaziar a fila **Aguardando o financeiro**.
4. Conferir **Parcelas vencidas** e o aviso **vencem em 7 dias**; marcar obrigações cumpridas.
5. Subir todo aditivo assim que for assinado (ficha › Subir aditivo/anexo).
