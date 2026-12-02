# URGENTE · P&M: importar a pauta de qualquer sistema com tudo ligado + planilha padrão (CEO 02/12)

A agência piloto mandou a exportação real "Pauta de Jobs" do SIGA. O Eng. Chefe analisou a planilha e o banco.

**A planilha:**
- 519 jobs, todos "Não Iniciada";
- número com letra de rodada (113541A);
- prazos de 02/11/2026 a 27/01/2027;
- 67 clientes, 14 responsáveis, 16 tipos de peça.

**O importador** (`/dashboard/pm/importar-sistema-anterior`, `src/lib/pm/importSiga.ts`, `fn_pm_importar_jobs_siga`) já lê esse formato. Mas, rodando hoje:
1. **Só 15 dos 67 clientes seriam reconhecidos.** O cadastro de clientes da agência está duplicado (774 ativos para 452 CNPJs, de duas importações). Com o nome repetido, a RPC (`count <> 1`) desiste e o job fica **sem cliente**. São 33 clientes assim, inclusive os 3 maiores. Outros 19 não existem com esse nome (ex.: as 7 unidades "VivaMais Natural - …").
2. **13 dos 14 responsáveis não são usuários** (são designers). O nome entra como texto e não liga à Equipe, que está vazia. Por isso a Pauta não mostra "o que cada pessoa tem".
3. **Peças:** "Post Redes Sociais" não casa com "Post de Rede Social" do catálogo. O tipo fica só como texto.
4. Não existe **planilha padrão** para baixar, e o importador está escondido em Configurações.

Objetivo: a agência importa os 519 jobs **com cliente, responsável e peça ligados**, e eles aparecem **na hora** na Pauta. Também que **qualquer agência** importe de qualquer sistema (SIGA, Operand, Trello/CSV, planilha própria). Tudo **genérico**.

## PR única · `feat(pm/importar): pauta de qualquer sistema com clientes, equipe e peças ligados + planilha padrão`

### 1 · Lugar e planilha padrão
- Botão **"Importar pauta"** no topo da **Pauta** e item **"Importar pauta"** no menu Produção. O menu de Configurações aponta para a mesma tela.
- **"Baixar planilha padrão"** gera um .xlsx com:
  - colunas fixas: `Número do job`, `Título`, `Cliente`, `CNPJ do cliente` (opcional), `Responsável`, `Peça/tipo`, `Situação`, `Prazo`, `Criado em`, `Briefing`;
  - uma aba "Como preencher" com exemplos e os valores aceitos de Situação;
  - uma aba com a lista de clientes e serviços da própria empresa, para copiar e colar.
- **Origem:** "SIGA", "Planilha padrão PS" ou "Outro sistema". Cada origem guarda o **mapa de colunas** da empresa (tabela aditiva `pm_importacao_perfil`: company_id, origem, mapa jsonb). Na próxima vez, o mapa já vem pronto.

### 2 · Passo "Ligar clientes" (antes da prévia)
- Para cada cliente da planilha:
  - **mesmo CNPJ** (se a coluna existir) → liga;
  - **nome igual com vários cadastros do mesmo CNPJ** → liga no **canônico**: o que já tem `agency_clientes`; se não houver, o mais antigo ativo. Não altere nem inative os duplicados;
  - **sem match** → sugestão por semelhança (top 3, por exemplo "VivaMais Natural - CHAPECÓ" ↔ "VIVA MAIS NATURAL CHAPECO"), com **escolher outro** ou **"Criar cliente"** (cria `erp_clientes` + `agency_clientes` via `fn_pm_cliente_garantir`, só com o nome, e marca "completar cadastro").
- Contador no topo: "62 de 67 clientes ligados". **"Importar" só libera com 100% ligado** ou com a opção explícita "importar sem cliente".
- A escolha fica guardada (`pm_importacao_vinculo`: company_id, tipo='cliente', texto_origem, destino_id). Assim, a próxima importação já liga sozinha.

### 3 · Passo "Quem é quem" (responsáveis)
- Cada nome vira um **membro da Equipe** (`agency_equipe`):
  - liga a membro existente (pelo nome);
  - liga a usuário da empresa;
  - ou **"Criar membro"** (nome, ativo, custo/hora vazio + aviso ao Financeiro).
- "Frank Boeno e Amanda" → oferecer separar em 2 (responsável + co-responsável) ou escolher um.
- O job grava `responsavel_equipe_id` (ou o campo que a Pauta já usa para "por pessoa"; confira em `src/lib/pm/pauta.ts` antes de criar coluna). Guarde o vínculo em `pm_importacao_vinculo` (tipo='responsavel').

### 4 · Peças
- Sinônimos por normalização: plural/singular, "Post Redes Sociais" = "Post de Rede Social".
- O que não casa → select "ligar ao serviço" ou "manter como texto". Guarde o vínculo (tipo='peca').

### 5 · Prévia e gravação (o que já existe, com ajustes)
- Prévia com os contadores: novos, já existiam, vencidos (prazo < hoje) e por situação.
- Gravação em lotes de 200, com barra de progresso. `fn_pm_importar_jobs_siga` passa a receber `cliente_id`, `responsavel_equipe_id` e `servico_id` **já resolvidos** pela tela; a RPC só confere que são da mesma empresa.
  - Mantém a guarda (`fn__guarda_empresa` + `fn_acessos_pode_gerir`) e o "número já existe → pula".
- **Rodada:** a letra do número (A, B, C) → `rodada_ajuste`, como já faz.
- Tag `importado:<origem>` + `erp_pm_siga_importacao` com origem, quem e contagens.
- **Desfazer a importação** (até 24 h, só os jobs ainda não mexidos): soft-delete (`excluido_em`) com motivo. Nunca DELETE.

### 6 · Na Pauta, na hora
- Depois de gravar, abre a Pauta já filtrada "Importados agora", com o selo da origem.
- O "por pessoa" da Pauta mostra os 14 responsáveis.
- Os vencidos (43 na piloto) aparecem destacados.

## Regras
- **Não alterar o cadastro existente da agência** (clientes duplicados ficam como estão; só lemos). O que se cria é o que a pessoa pediu na tela.
- Migrations aditivas (`pm_importacao_perfil`, `pm_importacao_vinculo`), com RLS por empresa, versão **única** acima da maior da main, BEGIN…ROLLBACK. RPCs `SECURITY DEFINER` com guarda e `REVOKE` para anon.
- Ajuda "?" em cada passo (`status 'publicado'`). **O "?" nunca dentro do `<label>` do arquivo**: a #7456 corrigiu isso no componente; não volte a usar `<button>` ali.
- **Prova na PR:**
  - **DEMO P&M:** importar a planilha padrão com 30 linhas (cliente duplicado, cliente novo, responsável novo, peça sinônimo). Resultado: 30 jobs com cliente e responsável ligados e visíveis na Pauta. Reimportar → 0 novos. Desfazer → somem da Pauta;
  - **Agência piloto, só leitura** (BEGIN…ROLLBACK ou modo prévia, sem gravar): rodar a planilha real do SIGA e mostrar quantos clientes ligam sozinhos (meta ≥ 48 de 67 sem intervenção), quantos ficam para "Ligar clientes" e os 14 responsáveis no "Quem é quem";
  - **Print mobile (390px)** dos passos.
- Etiquetas `revisao-eng-chefe` + `prioridade`. Sem nomes de pessoas no código e sem atribuição a IA. Merge pelo botão do CEO.
- **Quem importa os dados reais é a agência, na tela** (regra: o banco de cliente não é escrito por fora).
