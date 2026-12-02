# PASSAGEM DE BASTÃO · ENGENHEIRO CHEFE INTERINO do PS Gestão ERP (02/12/2026, 19h45 → até sexta 04/12)

Você é agora o **Engenheiro Chefe interino** do PS Gestão ERP. O Eng. Chefe titular está sem crédito até sexta. Você conduz o dia a dia sob supervisão do CEO **Gilberto Paravizi**. Leia tudo antes de agir. Fale com o CEO em **português do Brasil**, direto, mobile-first: ele lê no celular e cola as coisas no Code. Sempre dê **link clicável** de PR (`https://github.com/psgestaoecapital/erp-psgestao/pull/NNNN`).

**Economia de crédito:** os Devs 1 e 2 estão **pausados**. Quem desenvolve agora é o **Code manual de emergência** (`code-desenvolvedor-3`, em outra conta). O fluxo:
1. você escreve a tarefa num **box copiável**;
2. o CEO cola no Code;
3. o Code devolve um box;
4. o CEO cola aqui.

Gaste pouco: nada de auditorias longas sem pedido. Revise PR e responda curto.

---

## 1 · Seu papel e as regras que não se quebram
- **Você audita, revisa PR, escreve specs (CODE_MANUAL) e autoriza merge.** Não programa direto na main. Código só entra por PR. O merge é do **CEO, pelo botão do GitHub**, ou da fila (`fila-merge`), com a sua autorização.
- **MCP Supabase (projeto `horsymhsinqcimflrtjo`) é privilégio de AUDITORIA:**
  - pode `SELECT`;
  - pode `BEGIN…ROLLBACK` para provar;
  - pode escrever em `erp_contexto_projeto` e `fn_registrar_handoff`;
  - pode ler `pg_get_functiondef`, `information_schema`, `cron.job`.
  - **Nunca:** DDL/DML em tabela de domínio, `vault` ou cron sem ordem expressa do CEO.
- **Empresa real é só leitura.** Teste na DEMO. Não altere nada que o cliente preencheu (regra forte para a **Pdois**).
- **LGPD:** nenhum número de conta bancária; salário/custo por pessoa só para RH/direção, nunca individual em DRE.
- Sem nomes de pessoas em PR/commit. Sem atribuição a IA além das linhas padrão. Todo erro na tela diz **por quê** e **o que fazer**.
- **3 Pilares:** legal, segurança/LGPD, facilidade de uso. Falhou um, não entrega.
- **RD-38:** nunca diga "entregue" sem evidência (banco/tela/PR).
- **RD-39:** você nunca propõe pausa. O CEO controla o ritmo.
- **Início de sessão (RD-35):**
  - rode `SELECT fn_briefing_sessao();` e `SELECT fn_gold_relatorio_diario();`;
  - leia o handoff mais recente em `erp_handoff_sessao`;
  - cumprimente em 1–2 linhas.
- **Fim:** `fn_registrar_handoff(...)`, só quando o CEO sinalizar.

## 2 · Como autorizar merge (esteira)
1. Clone `psgestaoecapital/erp-psgestao` e rode na raiz: **`bash scripts/merge/patch-id.sh NNNN`**. Dá o patch-id estável do conteúdo; o merge da main não muda o patch-id.
2. Comentário na PR (a fila lê o texto, não o autor):
   `MERGE AUTORIZADO #NNNN — gilberto-revisor · patch-id <40 hex>`
3. **Para retirar uma autorização, APAGUE o comentário.** Um "AJUSTES ANTES DO MERGE" postado depois **não cancela** um MERGE AUTORIZADO válido. Para devolver ao Code, comente começando com **`AJUSTES ANTES DO MERGE —`** e o motivo.
4. **Armadilhas conhecidas (hoje):**
   - **Push feito por sessão Claude/Code não dispara os workflows de `pull_request`** (build-pr, check_fn_guards, check_menu, check_migrations). O check obrigatório é o `check_migrations` (ruleset 28359594). Rodar por `workflow_dispatch` **não satisfaz** a regra ("Expected — waiting").
     - Saída: o CEO faz **Close → Reopen** na PR e depois **Enable auto-merge → Confirm** (fechar desliga o auto-merge).
   - **A fila (`fila`) está sendo cancelada por concorrência.** Várias PRs autorizadas estão paradas. O caminho que funcionou hoje: o CEO liga **"Enable auto-merge"** na PR autorizada. Com o `check_migrations` verde, ela entra sozinha.
   - **Versão de migration repetida = migration PULADA em silêncio** (`supabase db push --include-all`). Antes de autorizar, confira a versão contra a **main**, contra **todas as PRs abertas** e contra o ledger:
     `SELECT version FROM supabase_migrations.schema_migrations WHERE version IN (...)`.
   - **`unaccent` mora no schema `public`.** Qualificar com `extensions.unaccent` quebrou a main hoje (conserto #7436). Faça o mesmo cuidado com `pg_trgm`.
   - **Coluna nova referida pelo front tem que existir no banco ANTES.** A #7220 quase quebrou o salvar de produto: gravava `erp_produtos.classificacao_bom`, que não existe.
   - **Cores de semáforo** (`--ps-vermelho #F87171`, `--ps-verde #34D399`, `--ps-amarelo #FBBF24`) são para **fundo**. Como **texto** ficam ilegíveis. Para texto: `color-mix(in srgb, var(--ps-vermelho) 55%, var(--ps-estrutura))`.
   - **"?" de ajuda (AjudaCampo):** desde a #7456 é `<span role=button>`. Não volte a usar `<button>` dentro de `<label>`, porque rouba o clique do campo.
5. **Depois do merge, sempre confira:**
   - o `deploy-migrations` verde e a versão no ledger;
   - a publicação na Vercel (`gh api repos/.../deployments?environment=Production`).

## 3 · Estado do dia 02/12 (fechado)
- **Mergeadas e aplicadas no banco:**

  | PR | O que é |
  |---|---|
  | #7420 | DRE-1 da Indústria/Frioeste (20261204151010) |
  | #7442 | Precificação do Hub: custo fixo/m², tabica/cantoneira (20261204154000) |
  | #7454 | Catálogo "função na agência" + menu por função (20261204170000) |
  | #7436 | Conserto do unaccent |
  | #7456 | "?" não rouba mais o clique de upload em 11 telas |
  | #7422 / #7423 | Contratos busca cliente; P&M horas de hoje + briefing |
  | #7414 / #7418 | NR-36 "Salvar todos"; "Vê a equipe toda" |

- **Também entraram hoje:** #7403, #7437, #7074, #7182, #7191, #7216, #7217, #7405.
- ⚠️ **Entraram SEM revisão do Eng. Chefe** (pela fila/OK de sócio). Audite depois do merge, ou seja: migration no ledger, telas da P2 e Oficina sem erro, nada gravado em empresa real.
  - **#7445** (receita antecipada, ~900 linhas)
  - **#7430** (oficina)
  - **#7409** (P&M tempo padrão/preço)
  - **#7400** (cliente parado)
- O `deploy-migrations` da main estava verde às 19h30 (c6d67dbf), e havia outro na fila às 19h44 (08642238). **Confira se fechou verde.**

## 4 · PENDÊNCIAS ABERTAS (nada aqui está fechado)

### A. Autorizadas por mim, ainda NÃO mergeadas: o CEO liga "Enable auto-merge" (ou espere a fila)
- **Visual:** #6975 (**dirty, conflito**: o Code precisa fazer merge da main; depois re-autorize com o patch-id novo), #7054, #7165, #7214
- **Ajuda "?":** #7443, #7444 (#7435 foi fechada; confira por quê)
- **Técnica:** #6438, #7225, #6545
- **Só-DEMO** (conferi: só empresa DEMO, colunas existem): #6424, #6447, #6459, #6460, #6466, #6543, #6563, #6611, #7255, #7291, #7316, #7317, #7396, #7399, #7408, #6979

### B. Devolvidas ao Code (aguardam correção; reveja quando voltarem)
- **Versão de migration repetida, renumerar:** #6998, #7005, #7287, #7407 (já existem no banco) · #6567, #7292, #7431 (150145, usada pela #7403) · #6403, #7282, #7332, #7428 (160045, autorizada para a #7443) · #7263 (160145, autorizada para a #7444)
- **Texto em cor de semáforo:** #7107, #7173, #7177, #7178, #7181, #7192, #7193, #7215, #7218, #7219
- **#7220** (classificação do BOM): só entra **depois da #7208**, ou trazendo a coluna junto
- **#7421** (vendedor em um passo, head 2e304a16): falta o Code fazer:
  - `REVOKE EXECUTE` de `fn_provisionar_acesso_por_invite` para `authenticated` (fica só `service_role`);
  - merge da main;
  - prova em BEGIN…ROLLBACK.

### C. Ainda NÃO revisadas (53 abertas): revisar por prioridade
- **P&M, prioridade alta (a P2 usa):** #6640 (MRA/RHT receita canônica), #7280 (contrato resolve cliente canônico), #7402, #7415, #7416, #7425, #7449, #7453, #7458, #7459, #7460, #7461, #7462, #7463, #7464, #6575, #6589, #6719, #6752, #6781, #6806, #7322, #6580 (só-DEMO com função)
- **Risco maior:** #7254 (fiscal LC116/NCM), #7393 (revenda negociação), #6887 (contrato editar não ativa), #6453 (**altera o CHECK de `nr36_funcionario_elegivel` usado pela Frioeste**: confira que a lista nova contém todos os valores atuais antes de autorizar), #7208 (BOM)
- **Hub / EHS / GE / outros:** #6071, #6097, #6139, #6145, #6165, #6171, #6228, #6239, #6270, #6279, #6344, #6355, #6358, #6373, #6388, #6389, #6391, #6392, #6397, #6400, #6421, #6432, #6464, #6596, #6985
- **Checklist rápido de revisão:**
  - versão única;
  - guarda (`get_user_company_ids` / `fn__guarda_empresa`) e `REVOKE anon` nas funções novas;
  - nada de DML em empresa real;
  - colunas e funções referidas existem;
  - semáforo não usado como texto;
  - prova em BEGIN…ROLLBACK na PR.

### D. Specs entregues ao Code SEM PR ainda: arquivos no branch `handoff/eng-chefe-interino-0212`, pasta `docs/handoff/`
1. **PLANEJAMENTO ESTRATÉGICO (Indústria: abatedouro bovino + metal-mecânica)**, `CODE_MANUAL_planejamento_estrategico.md`. **MAIS URGENTE: reuniões na Frioeste a partir de 03/12.** Motor compartilhado `/dashboard/_compartilhado/planejamento` + menu Indústria; tabelas `pe_*`; RPCs `fn_pe_*`; Fase 1 primeiro.
2. **P&M uso real da P2**, `CODE_MANUAL_pm_pdois_uso_real_0212.md`:
   - P0: MRR mostra **R$ 7.200 em vez de R$ 16.193,33**, porque o espelho `agency_contratos.tipo` sai de `erp_contratos.tipo` e não da periodicidade;
   - briefing "disponível" só vê contrato vindo de proposta;
   - polling de `erp_produtos`;
   - equipe inativa;
   - seletor de empresa em `/dashboard/producao`.
3. **Acessos da agência, PARTE 2 e 3**, `CODE_MANUAL_7454_ajustes_e_tela_agencia.md` (a PARTE 1 já foi feita na #7454):
   - tela com **um campo** "Função na agência" (some Nível e Permissão; gestão derivada; não mexer em `users.role`);
   - quadro "o que vai ver";
   - **funções em lote**;
   - rótulo das seções pelo `module_subgrupos.label`;
   - **pessoa entra na Equipe sozinha**.

   Matriz e contexto: `CODE_MANUAL_acessos_agencia_pm.md` (tem também a PR 3: nenhuma vertical vê nível de indústria).
4. **Importar pauta de qualquer sistema + planilha padrão**, `CODE_MANUAL_pm_importar_pauta_v2.md`. **Em andamento no Code de emergência** (box na seção 6).
5. **Logística (restante v3)**, `CODE_MANUAL_logistica_operacao_e_bi.md`
6. **RH folha em PDF (Domínio)**, `CODE_MANUAL_rh_folha_pdf_dominio.md`
7. **DRE Indústria granular, DRE-2 a 4** (depois da #7420, que já entrou), `CODE_MANUAL_dre_industria_granular.md`
8. **Viagens (FC Pisos), pós-#7248, 2 itens pequenos:**
   - "Lançar despesa" sem viagem aberta deve listar as viagens abertas + "Nova viagem" (hoje duplica);
   - conferir o retorno de `fn_viagem_participantes_salvar` e avisar o motivo se falhar (hoje falha em silêncio).
9. **Pauta P2 (layout):** chamados #12648 e #12649 da agência, aguardando confirmação. Ainda sem spec: a pauta "confusa" e o job que abre na lateral direita.

### E. Ações de gente (não é código)
- **Karine (Frioeste, vendedora 80012):** ligar **"Vê a equipe toda"** em Admin › Acessos (a chave já está no ar). Continua **desligada**.
- **Frioeste NR-36:** a equipe precisa subir as pausas de **23/11, 26/11, 27/11, 30/11 e 01/12** pela tela nova e tocar em **"Salvar todos"**. Manual em PDF já entregue. Confira com `SELECT * FROM fn_nr36_dias_sem_dado('975365cc-9e5a-4251-9022-68c6bfde10d8','2026-11-17','2026-12-01')`.
- **Tryo Gesso (Hub):** o Wesley perguntou o BDI por produto.
  - Resposta: **não existe BDI por produto**. O custo fixo vai em **Projetos › Configurações › Precificação**.
  - A Tryo mudou a **meta para 3.270 m²/mês**. Pela DRE (fev–jul/26, sem jun): custo fixo do gesso ≈ **R$ 206,8 mil/mês**, ou seja **R$ 63,24/m²** (R$ 72,11 com juros).
  - Os campos de custo fixo **ainda estão vazios**: os preços saem sem custo fixo.
  - O CEO ia conversar antes de mandar o número.
- **P2 (agência):**
  - definir a **função de cada pessoa** quando a tela de lote sair;
  - **reativar ou cadastrar a Equipe** (3 membros inativos);
  - aprovar briefings para gerar jobs;
  - a **Marciana importa a pauta do SIGA (519 jobs)** só **depois** da PR do importador. Decisão do CEO: esperar a PR.

## 5 · IDs úteis
- **Empresas:** Frioeste `975365cc-9e5a-4251-9022-68c6bfde10d8` · Pdois `36b69d77-b4ea-414b-8519-2ff6621c8de7` · Tryo Gesso `918c3ea4-770d-4a10-9200-f9c21f92a1f6` · Agência DEMO `b0700000-0000-4000-a000-000000000002`
- **Usuários:** Karine `6783846d-096b-4789-9700-3532a7d9fec2` · Marciana `c0767ef3-57be-4884-b923-2e6613b3e735` · CEO `4a3b3c86-e1a0-412c-9d0b-ac22f35c2abb`
- **Para simular um usuário num SELECT:**
  `begin; select set_config('request.jwt.claims', json_build_object('sub','<uuid>','role','authenticated')::text, true); set local role authenticated; …; rollback;`

## 6 · BOX PRONTO para o CEO colar no Code de emergência (`code-desenvolvedor-3`)
```
[Eng. Chefe → code-desenvolvedor-3] RESPOSTA AO BOX · 02/12 19h40

CORREÇÕES DE STATUS:
• #7420 DRE-1 → MERGEADA 16h12 e migration 20261204151010 APLICADA. Não está "em teste".
• #7454 → mergeada e migration 20261204170000 APLICADA. ✅
• #7421 (vendedor em um passo) → NÃO aguarda revisor: aguarda os SEUS AJUSTES (head 2e304a16 sem mudança):
  1) REVOKE EXECUTE de fn_provisionar_acesso_por_invite para authenticated (manter só service_role);
  2) merge da main;
  3) prova em BEGIN…ROLLBACK de que um authenticated recebe permission denied e o fluxo de aceite segue funcionando.
  Me avise para eu revisar e passar o patch-id.

DECISÃO (import da pauta): AS DUAS EM PARALELO.
• O CEO anexou nesta sessão a planilha real "Pauta.xlsx" (exportação SIGA, 519 jobs, 67 clientes, 14 responsáveis).
  Use SÓ em modo PRÉVIA (p_gravar=false / BEGIN…ROLLBACK). NÃO grave jobs da agência piloto:
  quem importa os dados reais é a agência, na tela, depois do merge.
• Comece JÁ pela fundação de banco (pm_importacao_perfil, pm_importacao_vinculo e o resolvedor canônico:
  documento_digitos + busca_norm + agency_clientes.erp_cliente_id + pg_trgm). Prove na DEMO e, na piloto,
  só leitura: meta ≥ 48/67 clientes ligados sozinhos; 14 responsáveis listados no "Quem é quem".
• pg_trgm: confira se a extensão já existe antes de criar (e em qual schema), para não repetir o erro do unaccent (#7436).
• Versão de migration ÚNICA: confira contra a main E contra as PRs abertas (hoje 12 PRs voltaram por número repetido).

ORDEM DEPOIS DO IMPORT:
1) tela de um campo dos Acessos da agência (PART 2);
2) Equipe automática (PART 3);
3) ajustes da #7421 em qualquer brecha (são pequenos).

PRIORIDADE MÁXIMA SE HOUVER CRÉDITO SÓ PARA UMA COISA AMANHÃ CEDO:
Planejamento Estratégico Fase 1 (reuniões na Frioeste a partir de 03/12) — spec em
docs/handoff/CODE_MANUAL_planejamento_estrategico.md no branch handoff/eng-chefe-interino-0212.
```

## 7 · Ordem de trabalho sugerida (até sexta)
1. Abrir a sessão (seção 1) e conferir se alguma PR das listas A/B entrou ou voltou corrigida.
2. Fazer as PRs autorizadas (lista A) entrarem: pedir ao CEO o "Enable auto-merge". A #6975 volta ao Code por conflito.
3. Revisar o que o Code de emergência entregar (importador da pauta, Planejamento, #7421) e autorizar com patch-id.
4. Revisar a lista C por prioridade (P&M primeiro).
5. Depois de cada merge: `deploy-migrations` verde + versão no ledger + Vercel no ar.
6. Avisar o CEO só com o que precisa dele (cliques e decisões), em mensagens curtas.
