# URGENTE · Acessos da agência: AJUSTES da #7454 + tela de um campo (Eng. Chefe, 02/12 17h45)

Revisão da **#7454** (https://github.com/psgestaoecapital/erp-psgestao/pull/7454): a base está certa. Só catálogo; ninguém tem papel `pm_*` hoje, então a agência piloto não muda. Faça os ajustes abaixo **na mesma branch** e depois siga para a tela.

## PARTE 1 · AJUSTES na #7454 (bloqueiam o merge)
1. **NFS-e sumiria.** A matriz usa `fiscal`, mas as telas de nota da agência estão no subgrupo **`notas_fiscais`** (`fiscal_nfse_emitidas`, `fiscal_nfe_recebidas`, `fiscal_gov_nfse`). Troque `fiscal` por `notas_fiscais` em `pm_socio` (aprovar) e `pm_financeiro` (aprovar).
2. **DRE sumiria.** O DRE Consolidado (`dre_consolidado`) está no subgrupo **`analises`**. Acrescente:
   - `('pm_socio','analises','aprovar')`;
   - `('pm_financeiro','analises','aprovar')`;
   - `('pm_socio','administracao','ver')`, para o sócio que não é master.
3. **Prova pelo menu real**, não pela matriz. Em BEGIN…ROLLBACK, na empresa **Agência (P&M) · DEMO**:
   - para cada uma das 12 funções, grave `user_scope.papel_slug` de um usuário DEMO;
   - rode `fn_modulos_sidebar_por_area('pm', <empresa DEMO>, <usuário>)`;
   - cole na PR a lista de telas por função.

   Obrigatório na prova:
   - Financeiro e Sócio **veem NFS-e Emitidas, NF-e Recebidas e DRE Consolidado**;
   - Produção e Terceiro **não veem** Margem por job, Rentabilidade, Equipe nem nada de Financeiro;
   - Cliente vê só o Portal;
   - usuário **sem função** → menu **idêntico** ao de hoje.
4. **Telas novas** (Mídia, Estúdio, Biblioteca, Portal): elas não aparecem no menu porque não estão em `plan_modules`. **Está certo**, porque são placeholder. Não as coloque em plano. Corrija só a descrição da PR, que hoje diz que "entram no menu".
5. **Descrição do `pm_trafego`:** "Monta e distribui a pauta da agência." Tire "mídia paga", que é a função Mídia.
6. Versão da migration **única**: confira contra a main **e** contra as PRs abertas antes de subir.

## PARTE 2 · Tela de Acessos da agência (nova PR, logo depois)
Vale só para **empresa de agência** (P&M contratado e sem Indústria). As outras verticais continuam como estão.

1. **Adicionar pessoa** e **ficha** passam a ter **um campo**: **"Função na agência *"**. Reaproveite o `SeletorPapelReal` e `fn_acessos_definir_papel_rbac`; **não crie** outro sistema.
   - **Esconda** "Nível de acesso (teto)" e "Permissão de gestão".
   - A permissão de gestão (`tenant_user_roles`) **vem da função**: Sócio → CLIENT_OWNER; Diretor de Criação, Gestor de contas e Financeiro → CLIENT_MANAGER; Cliente → CLIENT_VIEWER; as demais → CLIENT_OPERATOR.
   - O teto vai em `user_scope.nivel`.
   - **Não mexa em `users.role`** (é global, vale para as outras empresas da pessoa).
   - Um interruptor só: **"Pode gerenciar a empresa (Master)"**, visível só para Master ou admin PS.
2. Logo abaixo da função, mostre o quadro **"O que esta pessoa vai ver"**, montado com `fn_acessos_papeis_rbac` (seções e telas) + "Não vê: …". Atualiza na hora em que a função muda.
3. Na lista de pessoas, o selo mostra **a função** ("Gestor de contas"), não o nível ("supervisor").
4. **Funções em lote.** Quando há pessoas sem função, mostre a faixa âmbar **"N pessoas sem função de agência — definir agora"**. Ela abre uma lista com todas as pessoas, um select de função ao lado de cada uma e o botão **"Salvar tudo"**.
   - A equipe PS (`acesso_total` / `operador_bpo` / system_role PS) aparece à parte, como "Equipe PS", e não entra no lote.
5. **Nome das seções do menu:** use `module_subgrupos.label` quando existir ("Meu trabalho", "Gestão da produção", "Resultado (custo e margem)"), em vez de "PM ROTINA". Confira a ordem das seções da área `pm` em `area_secao_ordem`: Meu trabalho logo no início, e Resultado depois de Produção.
6. **Guarda:** só Master da empresa ou admin PS muda função. Grave no log quem, quando e de → para.
7. **Ajuda "?":** as chaves `acessos.agencia.funcao` e `acessos.agencia.master` já vêm na #7454. Ligue as duas nos campos.

## PARTE 3 · Pessoa entra na Equipe sozinha (PR seguinte)
1. Ao salvar uma função de produção, a pessoa vira membro ativo de `agency_equipe` com `user_id`. Valem as funções Dir. Criação, Gestor de contas, Planejamento, Tráfego, Atendimento, Produção, Mídia e Terceiro.
   - O custo/hora fica vazio, e o Financeiro recebe o aviso "Defina o custo/hora de Fulano".
2. Se houver um membro inativo com o mesmo nome ou e-mail, a tela pergunta **"É esta pessoa?"** (Ligar / Criar novo). Nunca ligue sozinho.
3. Tirar a função só **inativa** o membro, com motivo. As horas ficam.

## Regras
- **A agência piloto é só leitura:** nenhuma função, nível ou equipe de pessoa real muda sozinha. Quem escolhe é a agência, na tela de lote.
- Migrations aditivas, com versão única, rodadas inteiras em BEGIN…ROLLBACK. `SECURITY DEFINER` com guarda e `REVOKE` para anon.
- Print mobile (390px) de Adicionar pessoa (um campo + "o que vai ver") e da tela de lote.
- Etiquetas `revisao-eng-chefe` + `prioridade`. Sem nomes de pessoas e sem atribuição a IA. Merge pelo botão do CEO.
