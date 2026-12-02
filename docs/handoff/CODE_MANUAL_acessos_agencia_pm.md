# URGENTE · Acessos da agência (P&M): função de agência de verdade, menu por função e equipe ligada (CEO 02/12)

A agência piloto começou a usar o sistema em 01/12. Hoje os acessos dela funcionam com a lógica da **indústria**. O Eng. Chefe auditou o banco, o código e a tela (Admin › Acessos com a empresa piloto selecionada). Achados:

## O que está errado hoje (provado)
1. **O "Nível de acesso (teto)" da agência é o nível da indústria com outro nome.** Em `src/app/dashboard/admin/acessos/page.tsx`, `PAPEIS_AGENCIA` só troca o rótulo dos níveis industriais:
   - `coordenador` = "Atendimento";
   - `consultor` = "Mídia";
   - `operador` = "Produção (Designer)";
   - `diretor_area` = "Diretor de Criação".

   Esse nível fica gravado em `users.role`, que é **global** (vale para todas as empresas da pessoa), e não por empresa. A própria ficha mostra "**supervisor (atual)**" para uma Master da agência.
2. **Ninguém da agência tem função de agência.** As 11 pessoas estão com `user_scope.papel_slug` vazio. O catálogo `rbac_papel` (vertical `pm`, 10 papéis, com `rbac_papel_acesso` por subgrupo) existe, mas **não decide nada** para essa empresa. O menu sai da matriz `role_permissions` por papel de gestão:
   - `CLIENT_OPERATOR` tem **0 módulos P&M**: os 2 comerciais da agência ficam sem as telas da P&M;
   - `CLIENT_MANAGER` tem mais módulos P&M (36) que o próprio dono (`CLIENT_OWNER`, 20).
3. **Três campos para a mesma decisão** confundem quem cadastra (Pilar 3): "Nível de acesso (teto)", "Permissão de gestão" e "Papel na empresa".
4. **O subgrupo `pm_producao` mistura a rotina do designer com tela de gestão e de custo.** Estão no mesmo grupo:
   - Meu dia, Meus trabalhos, Apontamento;
   - Painel do gestor, Produtividade;
   - **Margem por job e Rentabilidade**, que mostram custo.

   Quem recebe `pm_producao` (Produção, Terceiro) passaria a ver margem e custo. Isso fere o Pilar 2 (custo por pessoa é sensível).
5. **Os subgrupos `pm_midia` e `pm_portal` não têm nenhuma tela no menu.** As rotas `/dashboard/pm/midia`, `/portal-cliente`, `/estudio` e `/biblioteca` existem, mas não estão em `module_catalog`.
6. **A pessoa não está ligada à Equipe.** `agency_equipe` não tem nenhum `user_id` das 11 pessoas, e os 3 membros cadastrados estão inativos. Por isso:
   - o Apontamento fica sem responsável;
   - a Pauta não sabe "o que cada pessoa tem";
   - Painel do gestor e Margem ficam zerados.
7. **O mesmo problema existe fora da agência.** Toda vertical sem papéis próprios (Oficina, Revenda, Odonto, Comércio/GE, EHS, Agro) vê a lista industrial: Gerente de Planta, Supervisor de Turno, RH Industrial, SST. Só Indústria, Hub, CRM e P&M têm papéis em `rbac_papel`.

**Antes de criar, audite (RD-26):** `rbac_papel`, `rbac_papel_acesso`, `rbac_papel_modulo`, `user_scope`, `fn_acesso_efetivo` (campos `acessos` e `decidido`, Fase 3a), `role_permissions`, a montagem do menu (sidebar) e `SeletorPapelReal.tsx`. Reaproveite; não crie um segundo sistema de papéis.

---

## PR 1 · `feat(acessos/agencia): função de agência decide o que a pessoa vê (um campo só)`

### Tela (Admin › Acessos, em empresa de agência: P&M contratado e sem indústria)
1. **Adicionar pessoa** e **ficha** mostram **um campo principal**: **"Função na agência"**, agrupado por camada como já aparece hoje (Propriedade, Direção, Gerência, Especialista, Operação).
   - **Some** o "Nível de acesso (teto)" industrial na agência.
   - **Some** o select de "Permissão de gestão". Ela passa a vir da função:
     - Sócio → Master;
     - Diretor de Criação, Gestor de contas e Financeiro → Gestor;
     - Cliente → só portal;
     - as demais → Operador.
   - Fica um único interruptor: **"Pode gerenciar a empresa (Master)"**, só para dono/admin.
2. Abaixo da função, mostre **o que a pessoa vai ver**: a lista de telas liberadas, que vem do banco e não é texto fixo. Exemplo: "Vê: Meu dia, Meus trabalhos, Pauta (só os jobs dela), Estúdio. Não vê: valores, custos, financeiro."
3. O selo da pessoa na lista mostra **a função de agência**, por exemplo "Gestor de contas" e não "supervisor".
4. **Funções em lote**: quando a empresa tem pessoas sem função, mostre a faixa **"N pessoas sem função de agência — definir agora"**. Ela abre uma tela com todas as pessoas e um select ao lado de cada uma, e um botão **Salvar tudo**.
   - A equipe PS (`acesso_total` / `operador_bpo` / equipe PS) aparece à parte, como "Equipe PS", e não entra na lista.

### Banco (aditivo)
5. A função fica gravada **por empresa** em `user_scope.papel_slug`, e o teto em `user_scope.nivel`, derivado de `rbac_papel.pode_liberar_ate` e da camada. **Não mexa em `users.role`** (é global, e as outras empresas da pessoa dependem dele).
6. **Novos papéis da agência** em `rbac_papel` (vertical `pm`), padrão de mercado:
   - `pm_planejamento`: Planejamento / Estratégia;
   - `pm_trafego`: Produção / Tráfego, quem monta e distribui a pauta.

   Mantenha os 10 atuais.
7. **Novos subgrupos** em `module_catalog`. Só reclassifique os módulos P&M; não renomeie rota:

| subgrupo | telas |
|---|---|
| `pm_bi` | Painel da agência |
| `pm_comercial` | Leads, Comercial, Agenda, Propostas, Catálogo de serviços, Fees, Contratos & Fee |
| `pm_producao` | Briefings, Planejamento, Calendário, Portfolio, Aprovação cliente, Jobs |
| `pm_rotina` (novo) | Meu dia, Meus trabalhos, Apontamento de horas, Pauta |
| `pm_gestao_producao` (novo) | Painel de jobs, Painel do gestor, Utilização da equipe, Produtividade por pessoa, Contratado × realizado |
| `pm_resultado` (novo · sensível) | Margem por job, Rentabilidade |
| `pm_financeiro` | Cobrança, Comissão, IA Preço, Eventos & Produções, Emitir NF-e |
| `pm_midia` | Mídia (cadastrar a tela no menu) |
| `pm_estudio` (novo) | Estúdio, Biblioteca (cadastrar no menu) |
| `pm_portal` | Portal do cliente (cadastrar no menu) |
| `pm_inteligencia` | Relatório de documentos, Integrações, Bot, IA Preditiva, Benchmark, Health Score |
| `pm_configuracao` | Equipe, Configurações, Importar do sistema anterior |
| GE: `financeiro`, `cadastros`, `fiscal` | Pagar, Receber, Fluxo, Conciliação, DRE · Clientes, Fornecedores, Contas · NFS-e |

8. **Matriz função × subgrupo** (`rbac_papel_acesso`). Legenda:
   - **A** = aprovar, **E** = editar, **V** = ver;
   - **F** = filtrar: só o que é dele (jobs em que está alocado / clientes da carteira dele);
   - **—** = não vê.

| subgrupo | Sócio | Dir. Criação | Gestor contas | Planej. | Tráfego | Atend. | Produção | Mídia | Comercial | Financeiro | Terceiro | Cliente |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| pm_bi | A | V | V | V | — | — | — | — | V | V | — | — |
| pm_comercial | A | V | E | V | — | V | — | — | E | V | — | — |
| pm_producao | A | A | A | E | E | E·F | F | V | — | — | F | — |
| pm_rotina | E | E | E | E | E | E | E | E | E | E | E | — |
| pm_gestao_producao | A | A | V | V | E | — | — | — | — | V | — | — |
| pm_resultado | A | V | F | — | — | — | — | — | — | A | — | — |
| pm_financeiro | A | — | V·F | — | — | — | — | — | F (comissão dele) | A | — | — |
| pm_midia | A | V | V | V | — | — | — | E | — | V | — | — |
| pm_estudio | A | A | V | E | E | V | E | V | — | — | E | — |
| pm_portal | A | A | A | E | — | E | — | — | — | — | — | F |
| pm_inteligencia | A | V | V | V | — | — | — | V | V | V | — | — |
| pm_configuracao | A | V | — | — | — | — | — | — | — | V | — | — |
| financeiro (GE) | A | — | V·F | — | — | — | — | — | — | A | — | — |
| cadastros (GE) | E | V | E | V | V | V | — | — | E | E | — | — |
| fiscal (GE) | A | — | — | — | — | — | — | — | — | A | — | — |

   - **Custo/hora e salário de pessoa** (Equipe, Margem, Rentabilidade, Painel do gestor) só aparecem para Sócio e Financeiro. Para os outros, a mesma tela mostra horas, sem R$ por pessoa (Pilar 2 / LGPD).
9. **O menu respeita a função.** Em empresa de agência, quando a pessoa tem `papel_slug`, a sidebar usa `fn_acesso_efetivo(...).acessos` (subgrupo × nível) e não `role_permissions`. Sem função continua o comportamento de hoje, por compatibilidade, com a faixa do item 4 avisando.
   - A rota também é protegida: abrir pelo link uma tela fora da função mostra "Sua função não inclui esta tela — fale com o responsável da agência". Nunca uma tela em branco.
10. **F (filtrar) é aplicado no banco**, nas RPCs/RLS das listas de jobs, briefings e pauta, e não só no front:
    - Produção e Terceiro → jobs em que a pessoa é responsável ou alocada;
    - Atendimento e Gestor de contas → clientes com `agency_clientes.responsavel_id` = a pessoa (coluna da #6979), com a chave "Vê todos os clientes" para quem a agência quiser.

### Guardas
- Só **Master da empresa ou admin PS** muda função. Grave quem, quando e de → para no log de acesso.
- Sócio da agência nunca vira `acesso_total` nem `PS_ADMIN`. Essa trava continua no backend.

---

## PR 2 · `feat(pm/equipe): pessoa com função de produção entra na Equipe sozinha`
1. Ao salvar uma função de **Dir. Criação, Gestor de contas, Planejamento, Tráfego, Atendimento, Produção, Mídia ou Terceiro**, o sistema cria ou ativa o membro em `agency_equipe` com `user_id`, nome e função.
   - O custo/hora fica vazio, e o Financeiro recebe o aviso "Defina o custo/hora de Fulano".
2. Se já existir um membro com o mesmo nome ou e-mail, inativo, a tela pergunta **"É esta pessoa?"** (Ligar / Criar novo). Não ligue sozinho.
3. Remover a função **não apaga** o membro: só inativa, com motivo. O histórico de horas fica.
4. Com isso passam a funcionar:
   - Apontamento ("Responsável" = a própria pessoa);
   - Pauta (o que cada pessoa tem);
   - Carga × capacidade;
   - Painel do gestor (cobertura de apontamento).

---

## PR 3 (genérico, depois das duas) · `fix(acessos): nenhuma vertical vê nível de indústria`
- O "Nível de acesso" vem de `rbac_papel` da **vertical da empresa**.
- Vertical sem papéis próprios (Oficina, Revenda, Odonto, Comércio/GE, EHS, Agro) recebe a lista neutra: Sócio, Gerente, Coordenador, Operador, Comercial, Financeiro, Visualizador.
- Gerente de Planta, Supervisor de Turno, RH Industrial e SST só aparecem em empresa com **Indústria** contratada.

---

## Regras
- **Empresa real é só leitura:** não altere sozinho a função, o nível ou a equipe de **ninguém** da agência piloto. A função de cada pessoa será escolhida pela agência na tela de lote (item 4). Na migration, só catálogo (papéis, subgrupos, matriz, módulos no menu).
- Migrations aditivas, com versão **única** acima da maior da main (confira com as PRs abertas e com o banco). O arquivo inteiro roda em BEGIN…ROLLBACK.
- Funções novas: `SECURITY DEFINER` com guarda (`get_user_company_ids()` / Master) e `REVOKE` para anon. Ajuda "?" de cada campo novo, com `status 'publicado'`.
- **Prova na PR:**
  - **Gate DEMO** (Agência P&M · DEMO): uma pessoa de cada função → lista de telas do menu = a matriz. Produção não vê Margem, Rentabilidade, Equipe com custo nem Financeiro. Produção vê só os jobs dela. Cliente vê só o portal;
  - **Agência piloto, só leitura:** com uma função simulada em BEGIN…ROLLBACK, o menu muda; **sem** função, o menu fica igual ao de hoje;
  - **Print mobile (390px):** Adicionar pessoa com um campo só e o quadro "o que a pessoa vai ver", e a tela de funções em lote.
- Etiquetas `revisao-eng-chefe` + `prioridade`. Sem nomes de pessoas e sem atribuição a IA. Merge pelo botão do CEO.
