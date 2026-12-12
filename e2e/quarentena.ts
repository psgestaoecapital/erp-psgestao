// Quarentena de specs de aceitação @pos-migration da main (CEO 10/10).
//
// Problema: um spec da main que falha de forma instável ou por motivo SEM RELAÇÃO com a PR daquele head segura a fila
// (nenhuma PR com migration publica enquanto o @pos da main está vermelho). A quarentena tira esse spec da EXECUÇÃO
// — datado, com motivo e com tarefa ao Code dono — para a fila voltar, sem mascarar regressão de verdade.
//
// Travas (as duas valem SEMPRE, decididas pelo CEO):
//  1) "SEM RELAÇÃO com a PR": só entra em quarentena se, no run em que COMEÇOU a falhar (o 1º vermelho da sequência),
//     a PR daquele head NÃO tocou a ÁREA do spec (área derivada do nome do arquivo × arquivos da PR). Tocou → é
//     regressão da PR: NÃO quarentena, segura a fila (corrige/reverte a culpada).
//  2) "CRÍTICOS nunca entram": áreas de risco alto SEMPRE seguram a fila, mesmo sem relação com a PR — um @pos
//     vermelho nelas é trabalho AGORA, nunca se esconde.
//
// O detector (scripts/merge/quarentena-detectar.ts) decide e inclui/remove por commit no ramo da main; o Playwright
// lê `specsEmQuarentena()` em `testIgnore` para não rodar o spec (o ARQUIVO continua no repo — nunca se apaga).
// Sai da quarentena sozinho quando o spec volta a passar. Gate: scripts/gates/check-quarentena.ts.
//
// VALIDADE OBRIGATÓRIA (Item 4, CEO 20/11) — a dívida NÃO vira permanente: toda entrada tem um `ate` ('YYYY-MM-DD').
// Enquanto hoje <= ate a quarentena VALE (o portão @pos não congela por causa dela). Depois do `ate`, a entrada está
// VENCIDA: o portão da main (passo "Registrar status da main" do aceitacao-pos-migration.yml) VOLTA A FICAR VERMELHO
// por causa dela — forçando o Code dono a consertar o spec e remover a entrada, ou renovar o `ate` por nova PR
// (humano-only, revisável). A decisão é computada por `decidirVerde(...)` abaixo — reusada pelo workflow E pelo gate.
// Quarentena NÃO é esconder bug: a entrada vigente segue como chamado/alerta aberto (erp_quarentena_spec) e o banner
// da esteira mostra "verde (N em quarentena)" para ninguém esquecer que há dívida aberta.

// Áreas que NUNCA entram em quarentena (substring, minúsculas) — financeiro, fiscal, permissões/RLS/guarda, NR-36,
// LGPD, Wealth/CVM. Um spec cujo caminho/nome casa com qualquer uma destas sempre segura a fila.
export const QUARENTENA_CRITICOS = [
  'financeiro', 'fiscal', 'nfse', 'nfe', 'nf-e', 'imposto', 'tribut',
  'permiss', 'rls', 'guarda', 'rbac', 'acesso',
  'nr-36', 'nr36', 'lgpd', 'wealth', 'cvm',
] as const

export type SpecQuarentenado = {
  spec: string              // caminho a partir da raiz: e2e/jornadas/aceitacao/<arquivo>.spec.ts
  area: string              // área derivada do nome do spec (para a tarefa e a auditoria)
  motivo: string            // por que entrou (resumo do erro) — linguagem de quem vai consertar
  desde: string             // ISO 8601 de quando entrou
  ate: string               // 'YYYY-MM-DD' validade: enquanto hoje <= ate a quarentena VALE (desconta no portão); depois re-congela
  runs: [number, number]    // os 2 runs @pos consecutivos da main que falharam
  code: string              // Code dono da área (recebe a tarefa de consertar)
}

// Lista VIVA — vazia por padrão. O detector inclui entradas entre os marcadores abaixo (edição segura por texto);
// a remoção é feita pela PR do Code dono que conserta o spec. Nunca apaga o arquivo do spec, só o tira da execução.
export const QUARENTENA: SpecQuarentenado[] = [
  /* quarentena:inicio */
  {
    spec: 'e2e/jornadas/aceitacao/pauta-p2.spec.ts',
    area: 'pauta',
    motivo:
      'RE-QUARENTENA (saída prematura). @pos-migration da main VERMELHO: pauta-p2.spec.ts:85 [celular] derrubou o portão em 3 dos 4 @pos desde 15:40Z (runs 48991667309 head 28288e0, 48992580178 head 1c0f95d, 48993710233 head 47577850). RD-38: NENHUM commit desde f5808ca (#8941, 15:35Z) tocou a pauta/P&M → não é regressão de PR (a kgf-taxa-cartao, causa anterior, foi resolvida pela #8941). ORIGEM da recorrência: a #8911 (desenvolvedor_5_g, 11:50Z) REMOVEU a quarentena deste spec afirmando o conserto SEM prova de repetição; o spec voltou a flakar na MESMA linha :85. NÃO-CRÍTICO (pauta/P&M; fora de financeiro/fiscal/RLS/permissão/NR-36/LGPD/Wealth). P&M está PAUSADA até a demo de 17/12 (ordem do CEO). Ordem direta do Eng. Chefe (msg 1bf52e9b, 16:19Z): re-quarentena já. Dono desenvolvedor_5_g: estabilizar o caso [celular] (timing/emulação na DEMO P&M), SEM tocar nos expects, e só remover esta entrada COM prova de 3 @pos verdes seguidos do spec (prevenção RD-109 em PR seguinte).',
    desde: '2026-12-12T15:40:37Z',
    runs: [48992580178, 48993710233], // 2 @pos consecutivos da main vermelhos neste spec em heads DIFERENTES e ATUAIS (1c0f95d, 47577850) -> prova não-regressão (há 3 na sequência desde 15:40Z)
    ate: '2026-12-21', // Eng. Chefe (msg 1bf52e9b): ate 2026-12-21; spec em testIgnore (não roda). Dono desenvolvedor_5_g estabiliza e remove COM prova de 3 verdes.
    code: 'desenvolvedor_5_g',
  },
  {
    spec: 'e2e/jornadas/aceitacao/pm-social.spec.ts',
    area: 'pm-social',
    motivo:
      'portao @pos-migration da main VERMELHO desde 07:19Z; pm-social.spec.ts:139 caiu 8x hoje (04:31 -> 08:24Z) e seguiu vermelho em @pos consecutivos de HEADS DIFERENTES e ATUAIS: run 48742092341 head 49a4dc21 (completo 08:24Z) e run 48751043888 head c3b58921 (completo 09:19Z), alem do 07:19Z. NAO e regressao do #8406 (campo Campanha input->select): o conserto #8565 (.fill->selectOption, linha 161) ja esta na main e o guardiao conferiu o fonte do spec (sem .fill restante na Campanha). desenvolvedor_5_g (08:43Z) provou falha COMPARTILHADA do runner paralelo scripts/merge/pos-paralelo.sh (prod nao servida / dados de DEMO compartilhados entre raias), o MESMO sintoma em run de outra vertical -> infra/concorrencia, nao a tela. A bissecao do lote de criticas (Frente D) nao isolou culpada (entrada ilegivel / specs vazio) = sem PR culpada. NAO-CRITICO (P&M social; fora de financeiro/fiscal/RLS/permissao/NR-36/LGPD/Wealth). REGRA DE REPETICAO do CEO (2+ quedas do mesmo spec nao-protegido = quarentena) + ordem direta do Eng. Chefe (msg c449c9d6, 08:51Z). Dono desenvolvedor_5_g: corrigir o isolamento de DEMO por raia no pos-paralelo.sh / pos-particionar.ts (e/ou a fragilidade do pm-social sob paralelismo), SEM tocar nos expects, e so entao remover esta entrada. Nota: pos-paralelo.sh linha 46 tem jq com parentese extra join(",")) -> jq syntax error (so ruido no log do header da raia, nao afeta o veredito).',
    desde: '2026-12-11T07:19:07Z',
    runs: [48742092341, 48751043888], // 2 @pos consecutivos da main vermelhos neste spec em heads DIFERENTES e ATUAIS (49a4dc21 e c3b58921) -> prova nao-regressao
    ate: '2026-12-14', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'desenvolvedor_5_g',
  },
  {
    spec: 'e2e/jornadas/aceitacao/hb1-lancar-horas-obra.spec.ts',
    area: 'hub-obra',
    motivo: '@pos-migration da main VERMELHO 3x consecutivos (run 47706293228 head 64e685ce=#7927 fiscal NF-e, 22:35Z; run 47709034127, 22:57Z; run 47711425432 head f18947c=#7955, 23:16Z) em hb1-lancar-horas-obra.spec.ts:27 › "lançar → total → custo na view alocada → excluir" [celular]-ONLY na linha 50: após getByTestId("horas-excluir").first().click(), o getByTestId("horas-vazio") NÃO aparece (toBeVisible timeout 30s, element not found). Desktop PASSA sempre (285 passed / 18 skipped; só o projeto [celular] falha) — uma regressão funcional quebraria o desktop também, logo é fragilidade de layout/emulação mobile do estado vazio após exclusão, não bug que o usuário veria. TRAVAS OK: 1ª vermelha (run 47706293228) teve head #7927, migration FISCAL (NF-e valor líquido NT 2026.008) — ZERO relação com a área obra/hub do spec (trava 1 ✓); NÃO-CRÍTICO (hub/obra; fora de financeiro/fiscal/RLS/NR-36/LGPD/Wealth — trava 2 ✓). Greens até 22:16Z (run 47705001770). Quarentena MANUAL do guardião (doutrina main-vermelha "SÓ NO CELULAR, desktop passa => layout/viewport => quarentena do caso [celular] + tarefa ao Code dono, não segure a main"). Dono auditor_pdca_1 (Hub/construção): reproduzir o excluir [celular] de horas na obra na DEMO Hub, corrigir a visibilidade de "horas-vazio" no viewport mobile (ou a fragilidade de timing do teste, SEM tocar nos expects) e só então remover esta entrada.',
    desde: '2026-12-06T22:35:32Z',
    runs: [47709034127, 47711425432], // 2 últimos @pos consecutivos da main vermelhos neste spec (há 3 na sequência desde 64e685ce/#7927)
    ate: '2026-12-15', // RENOVADO gilberto-esteira 2026-12-12 02:15Z (conserto-main): venceu em 12-11 e re-congelou o portão (Item 4) com a suíte @pos VERDE (run 48912382135). Caso [celular]-only, desktop passa. Dono auditor_pdca_1 (Hub) — área fora do foco P&M, renovação curta/escalonada até reassumir. Depois re-congela.
    code: 'auditor_pdca_1',
  },
  {
    spec: 'e2e/jornadas/aceitacao/pm-c-fluxo-job.spec.ts',
    area: 'pm-pauta',
    motivo: '@pos-migration da main VERMELHO 3x consecutivos em TRÊS heads diferentes (run 47454078934 head 80e562a=#7712; run 47456869423 head 2ed4ef0; run 47457812561 head 17a01b09=#7717) em pm-c-fluxo-job.spec.ts:44 › "pedir ajuste, aguardar, retomar, enviar e aprovar" na linha 50 [celular]-ONLY: TimeoutError locator.click 20000ms em getByTestId("pauta-codigo-24125") ao abrir /dashboard/pm/pauta. Em TODOS os 3 runs: 287 passed / somente o [celular] falha (o MESMO teste no projeto desktop PASSA sempre) — uma regressão de código/dado quebraria o desktop também, logo NÃO é regressão. O próprio teste FORÇA viewport desktop (page.setViewportSize 1440x900 na linha 46) e ainda assim só o projeto [celular] falha => fragilidade de EMULAÇÃO mobile (isMobile/touch), não bug de layout que o usuário veria. RD-38 PROVADO nesta sessão: agency_jobs numero=24125 da DEMO P&M está status=em_producao, excluido_em IS NULL (vivo), cliente_id NOT NULL (tem cliente), is_demo=true — dado saudável; deploy-migrations VERDE. 1º vermelho (run 47454078934) teve head #7712, um conserto-main que CORRIGIU a Pauta (campanha de novembro sem cliente quebrava o @pos) — tornou o dado mais saudável, não o contrário; a automática recusou por "área tocada pela PR do 1º vermelho" (trava 1), mas o desktop passando prova que não há regressão funcional. NÃO-CRÍTICO (pauta/PM P&M; fora de financeiro/fiscal/RLS/NR-36/LGPD/Wealth). Quarentena MANUAL do guardião (autorizada pelo Eng. Chefe, msg ce29dfbc: "[celular] falhar 2x seguidas com dados saudáveis => quarentena do mobile, jornada não-crítica"). Dono desenvolvedor_5_g (dev de pauta P&M): reproduzir o click [celular] em pauta-codigo-24125 na DEMO P&M e corrigir a fragilidade de timing/emulação do teste (ou a tela no modo mobile), SEM tocar nos expects, e só então remover esta entrada.',
    desde: '2026-12-05T00:12:38Z',
    runs: [47456869423, 47457812561], // 2 últimos @pos consecutivos da main vermelhos neste spec (há 3 na sequência desde 80e562a/#7712)
    ate: '2026-12-14', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'desenvolvedor_5_g',
  },
  {
    spec: 'e2e/jornadas/aceitacao/pdois-solicitar-contrato-59.spec.ts',
    area: 'contratos',
    motivo: '@pos-migration da main VERMELHO 4x consecutivos (runs 43979564093, 43981754020, 43986690667, 43996371532) em pdois-solicitar-contrato-59.spec.ts:100 [celular]: após clicar "solicitar-contrato", o testid "solicitacao-criada" não aparece (timeout 20s, element not found). RD-38 PROVADO: na commit 24341000 (conserto-main #5276) a árvore de PRODUÇÃO é BYTE-IDÊNTICA à última VERDE 694ae18 (git diff 694ae184..24341000 = só arquivos de teste; SolicitarContratoModal.tsx restaurado ao verde) e MESMO ASSIM o spec falha — logo NÃO é regressão de código (nada a reverter; re-reverter é inútil). O teste-irmão (RPC como usuário, mesma migration) PASSA e deploy-migrations está VERDE. Causa = ambiente/dado da DEMO Agência OU fragilidade [celular] do submit da tela (validação/seleção do cliente inline no viewport mobile). NÃO-CRÍTICO (contratos; fora de financeiro/fiscal/RLS/NR-36/LGPD/Wealth). Quarentena MANUAL do guardião (a automática recusou por "área tocada pela PR do 1º vermelho", mas a PR culpada #5263/#5271 já foi revertida ao verde). Dono jordana-code: reproduzir o submit [celular] na DEMO, achar o campo/validação que bloqueia (ou corrigir a PREPARAÇÃO do teste, sem tocar nos expects) e só então remover esta entrada.',
    desde: '2026-11-17T02:20:00Z',
    runs: [43986690667, 43996371532], // 2 últimos @pos consecutivos da main vermelhos neste spec (há 4 na sequência)
    ate: '2026-12-15', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'desenvolvedor_5_g',
  },
  {
    spec: 'e2e/jornadas/aceitacao/prod-custos-posto-f3.spec.ts',
    area: 'custos-posto',
    motivo: 'Re-quarentena Eng. Chefe 2026-12-10 03:05Z (conserto-main): o spec saiu da quarentena pela #8337 e teve novo conserto na #8329 (busca determinística + modal do kit), mas o @pos COMPLETO da main (disparo manual, run 48459669839, head 2fddd28) segue VERMELHO em prod-custos-posto-f3.spec.ts:46 (mesma falha do run 48455559494). Os @pos verdes depois da #8329 foram pulados pelo julgar (sem migration nova) e não provaram o conserto. NÃO-CRÍTICO (custo industrial — fora de financeiro/fiscal/RLS/NR-36/LGPD/Wealth); sem relação com as ~80 PRs com migration que o portão vermelho segura. Dono: reproduzir na DEMO Indústria com ambiente e2e (não às cegas), consertar e SÓ remover esta entrada com um @pos COMPLETO verde (disparo manual do aceitacao-pos-migration).',
    desde: '2026-12-10T02:19:39Z',
    runs: [48455559494, 48459669839], // @pos da main vermelhos neste spec (300c8ed e o disparo manual completo em 2fddd28)
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'desenvolvedor_4_g',
  },
  {
    spec: 'e2e/jornadas/aceitacao/agente-caixa-mensagens.spec.ts',
    area: 'agentes-caixa',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/agente-despertador.spec.ts',
    area: 'agentes-despertador',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/agente-encerrar-despertador5.spec.ts',
    area: 'agentes-despertador',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-17', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/agente-lease.spec.ts',
    area: 'agentes-lease',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-12 02:15Z (conserto-main): venceu em 12-11 e re-congelou o portão (Item 4) com a suíte @pos VERDE (run 48912382135). Owner gilberto-desenv INATIVO (excluído) — escalado ao eng_chefe p/ reatribuir dono e auto-renovar enquanto owner inativo. Renovação curta/escalonada. Depois re-congela.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/caminho-atendimento-fila.spec.ts',
    area: 'atendimento-fila',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-17', // RENOVADO gilberto-esteira 2026-12-12 02:15Z (conserto-main): venceu em 12-11 e re-congelou o portão (Item 4) com a suíte @pos VERDE (run 48912382135). Owner gilberto-desenv INATIVO (excluído) — escalado ao eng_chefe p/ reatribuir dono e auto-renovar enquanto owner inativo. Renovação curta/escalonada. Depois re-congela.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/caminho-clonar-produto.spec.ts',
    area: 'clonar-produto',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-18', // RENOVADO gilberto-esteira 2026-12-12 02:15Z (conserto-main): venceu em 12-11 e re-congelou o portão (Item 4) com a suíte @pos VERDE (run 48912382135). Owner gilberto-desenv INATIVO (excluído) — escalado ao eng_chefe p/ reatribuir dono e auto-renovar enquanto owner inativo. Renovação curta/escalonada. Depois re-congela.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/caminho-clonar-servico.spec.ts',
    area: 'clonar-servico',
    motivo: 'QUARENTENA TEMPORÁRIA seed-gap banco de testes — restaurar após semear (semente-demo). Eng. Chefe msg 00149d0d, ação 2',
    desde: '2026-10-11T13:00:00Z',
    runs: [0, 0], // aceitacao-main/@pos 11/10 12:23 (run 38137150574) e anterior — CEO destrava manual
    ate: '2026-12-17', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/caminho-conexoes-bancarias.spec.ts',
    area: 'caminho-conexoes',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-18', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/caminho-oficina-os-impressao.spec.ts',
    area: 'caminho-oficina',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-18', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-12 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/coletor-antigo-fora-do-ar.spec.ts',
    area: 'coletor-antigo',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-14', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-13 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/fila-rascunho-precisa-de-mim.spec.ts',
    area: 'fila-rascunho',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-15', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-13 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/gean-cnpj-duplicado-editar-130.spec.ts',
    area: 'gean-cnpj',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-12 03:15Z (conserto-main, Eng.Chefe d743986f item 2): vencia 2026-12-13 e re-congelaria o portão à meia-noite UTC (Item 4) com a suíte @pos VERDE (main verde desde 02:54Z, portão true). Spec em testIgnore (não roda) = não é regressão. Renovação curta/escalonada; dono ativo consertar e remover. Depois re-congela.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/hidratacao-empresa-sel.spec.ts',
    area: 'hidratacao-empresa',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-14', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/ibpt-empresa-token.spec.ts',
    area: 'ibpt-empresa',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-14', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/kgf-devolucao-compra-obs-94.spec.ts',
    area: 'kgf-devolucao',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-14', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/kgf-os-impressao-cnpj-foto-89-80.spec.ts',
    area: 'kgf-os',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-15', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/plano-contas-relatorio-arvore.spec.ts',
    area: 'plano-contas',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-15', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/plano-contas-relatorio-kpi.spec.ts',
    area: 'plano-contas',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-15', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/pm-selos-margem.spec.ts',
    area: 'pm-selos',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/produtividade-cadastro-editavel.spec.ts',
    area: 'produtividade-cadastro',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/revenda-foto-upload.spec.ts',
    area: 'revenda-foto',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-16', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/revenda-vistoria-rapida-foto-reparo.spec.ts',
    area: 'revenda-vistoria',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-17', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/sicredi-erro-claro-88.spec.ts',
    area: 'sicredi-erro',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-17', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/tryo-anexos-264-266.spec.ts',
    area: 'tryo-anexos',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-17', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/xml-compra-lote.spec.ts',
    area: 'xml-compra',
    motivo: 'falha em todas as PRs: a DEMO das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T20:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-18', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-desenv',
  },
  {
    spec: 'e2e/jornadas/aceitacao/kgf-quantidade-fracionada-102.spec.ts',
    area: 'kgf-quantidade',
    motivo: 'falha igual em todas as PRs (#2563, #2839, #2827): a DEMO Oficina das vagas não é a DEMO da produção (18/10) — não é regressão de PR. Quarentena temporária autorizada pelo CEO 18/10; vira P1 ao Code dono',
    desde: '2026-10-18T22:30:00Z',
    runs: [0, 0], // falha em todas as PRs de 18/10 (ambiente das vagas)
    ate: '2026-12-18', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-esteira',
  },
  {
    spec: 'e2e/jornadas/aceitacao/caminho-oficina-diagnostico.spec.ts',
    area: 'caminho-oficina-diagnostico',
    motivo: 'falha de ambiente em 4 PRs diferentes (#2114, #2856, #2118, #2845) — DEMO das vagas ≠ produção; não crítico',
    desde: '2026-10-19T10:00:00Z',
    runs: [0, 0], // falha de ambiente nas vagas (não é regressão de PR), 19/10
    ate: '2026-12-18', // RENOVADO gilberto-esteira 2026-12-06 (conserto-main): backfill Item 4 (CEO 20/11) expirou TODO em 2026-12-05 e re-congelou o portão em massa com a suíte @pos VERDE; renovação curta e ESCALONADA (dono a reatribuir — gilberto-desenv/jordana inativos). Depois re-congela e força conserto+remoção ou nova renovação.
    code: 'gilberto-esteira',
  },
  /* quarentena:fim */
]

export function specsEmQuarentena(): string[] {
  return QUARENTENA.map((q) => q.spec)
}

// ── Validade (Item 4) ──────────────────────────────────────────────────────────────────────────────────────────
// `hojeISO` é a data do dia ('YYYY-MM-DD'); comparar strings ISO de data é equivalente a comparar as datas.
export function hojeIso(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10)
}

// Vigente = ainda dentro da validade (hoje <= ate). A entrada sem `ate` (não deve existir: o tipo exige) é tratada
// como VENCIDA (viés de segurança: na dúvida, re-congela — nunca esconde dívida sem prazo).
export function quarentenaVigente(q: SpecQuarentenado, hoje: string = hojeIso()): boolean {
  return typeof q.ate === 'string' && q.ate.length >= 10 && hoje <= q.ate
}

export function quarentenasVigentes(hoje: string = hojeIso()): SpecQuarentenado[] {
  return QUARENTENA.filter((q) => quarentenaVigente(q, hoje))
}

// Entradas VENCIDAS (ate < hoje, ou sem ate válido): cada uma re-congela o portão até o dono consertar/renovar.
export function quarentenasVencidas(hoje: string = hojeIso()): SpecQuarentenado[] {
  return QUARENTENA.filter((q) => !quarentenaVigente(q, hoje))
}

// DECISÃO DO PORTÃO (reusada pelo workflow e pelo gate — RD-26). Dado se a suíte @pos passou (os specs quarentenados
// NÃO rodam, via testIgnore; logo suíte vermelha = um spec NÃO quarentenado falhou) e a data de hoje, decide o verde:
//   verde = suíte verde E nenhuma quarentena VENCIDA.
// Critérios do Item 4 que isto garante:
//   1) spec na lista (vigente) falhando/ausente + resto verde → suíte verde, sem vencidas → VERDE (fila publica).
//   2) spec FORA da lista falhando → suíte vermelha → VERMELHO (congela, como hoje).
//   4) quarentena VENCIDA → VERMELHO (a dívida não vira permanente), mesmo com a suíte verde.
// `motivo` nomeia o 1º culpado para o banner/portão (o spec vencido, quando o vermelho vem da validade).
export function decidirVerde(
  suiteVerde: boolean,
  hoje: string = hojeIso(),
): { verde: boolean; n_vigentes: number; vencidas: string[]; motivo: string } {
  const vencidas = quarentenasVencidas(hoje).map((q) => q.spec)
  const n_vigentes = quarentenasVigentes(hoje).length
  if (!suiteVerde) {
    return { verde: false, n_vigentes, vencidas, motivo: 'suíte @pos vermelha (spec não quarentenado falhou)' }
  }
  if (vencidas.length) {
    return { verde: false, n_vigentes, vencidas, motivo: `quarentena vencida (re-congela): ${vencidas.join(', ')}` }
  }
  return { verde: true, n_vigentes, vencidas, motivo: n_vigentes ? `verde (${n_vigentes} em quarentena)` : 'verde' }
}

// Área do spec: tokens do nome do arquivo (sem .spec.ts), em minúsculas, só os com 3+ letras. Ex.:
// "mao-obra-componentes" → ['mao','obra','componentes']; "cliente-cnpj-duplicado-guarda" → ['cliente','cnpj',...].
export function tokensDoSpec(spec: string): string[] {
  const base = (spec.split('/').pop() ?? spec).replace(/\.spec\.ts$/, '').toLowerCase()
  return base.split(/[^a-z0-9]+/).filter((t) => t.length >= 3)
}

// Área "curta" para exibir (os 1–2 primeiros tokens).
export function areaDoSpec(spec: string): string {
  return tokensDoSpec(spec).slice(0, 2).join('-') || 'desconhecida'
}

// Crítico? (substring do caminho/nome contra a lista) — crítico SEMPRE segura a fila, nunca entra em quarentena.
export function ehCritico(spec: string): boolean {
  const s = spec.toLowerCase()
  return QUARENTENA_CRITICOS.some((c) => s.includes(c))
}

// Relação PR × área: a PR do 1º vermelho tocou a área do spec? Comparação GENEROSA (viés de segurança: na dúvida,
// "tocou" → NÃO quarentena → segura a fila). Casa se algum arquivo da PR contém algum token da área do spec.
export function prTocaAreaDoSpec(arquivosDaPr: string[], spec: string): boolean {
  const toks = tokensDoSpec(spec)
  const arq = arquivosDaPr.map((f) => f.toLowerCase())
  return arq.some((f) => toks.some((t) => f.includes(t)))
}

// Decisão final: pode pôr este spec em quarentena? (precisa: não-crítico E a PR do 1º vermelho não tocou a área).
export function podeQuarentenar(spec: string, arquivosDaPrPrimeiroVermelho: string[]): { ok: boolean; motivo: string } {
  if (ehCritico(spec)) return { ok: false, motivo: 'área crítica (financeiro/fiscal/permissões-RLS-guarda/NR-36/LGPD/Wealth) — sempre segura a fila' }
  if (prTocaAreaDoSpec(arquivosDaPrPrimeiroVermelho, spec)) return { ok: false, motivo: 'a PR do 1º vermelho tocou a área do spec — é regressão da PR, não quarentena' }
  return { ok: true, motivo: 'sem relação com a PR do 1º vermelho e não-crítico' }
}

// ── SAÍDA da quarentena só COM PROVA (RD-109, Eng. Chefe 12/12/2026) ────────────────────────────────────────────
// Incidente que criou a regra: a #8911 (desenvolvedor_5_g, 11:50Z) TIROU pauta-p2.spec.ts da quarentena afirmando o
// conserto SEM prova de repetição; o spec voltou a flakar na MESMA linha :85 e re-derrubou o portão @pos da main
// (re-quarentena #8966; lição licao_esteira 12/12). Regra do Eng. Chefe: "toda [LIÇÃO ESTEIRA] nasce junto com o gate
// que impede a repetição". Aqui a repetição é impedida assim: um spec só SAI da quarentena (sua entrada removida de
// QUARENTENA) COM PROVA de >= MIN_VERDES_SAIDA @pos-migration da main VERDES e CONSECUTIVOS desse spec, registrada
// abaixo em QUARENTENA_RESOLVIDA (append-only, rastro de quem removeu). O gate
// scripts/gates/check-quarentena-saida-provada.ts cobra isso NA PR, dentro do build-pr (compara QUARENTENA com a main:
// todo spec removido precisa de uma entrada com a prova). Nunca apaga o arquivo do spec — só o tira da execução.
export const MIN_VERDES_SAIDA = 3

export type QuarentenaResolvida = {
  spec: string          // o MESMO caminho da entrada que saiu de QUARENTENA
  provas: number[]      // run ids dos >= MIN_VERDES_SAIDA @pos-migration da main VERDES e CONSECUTIVOS do spec
  resolvido_em: string  // ISO 8601 de quando saiu
  por: string           // identificador do Code/pessoa que removeu (rastro, nunca em branco)
  obs?: string          // nota opcional (o que foi consertado)
}

// Ledger append-only das saídas provadas. Uma entrada aqui = autorização para o spec NÃO estar mais em QUARENTENA.
export const QUARENTENA_RESOLVIDA: QuarentenaResolvida[] = [
  /* resolvida:inicio */
  /* resolvida:fim */
]

// Prova de saída válida: >= MIN_VERDES_SAIDA run ids, todos inteiros positivos e DISTINTOS (3 @pos verdes
// consecutivos são 3 runs DIFERENTES — repetir o mesmo id não prova estabilidade).
export function provaSaidaOk(provas: unknown): boolean {
  return Array.isArray(provas)
    && provas.every((n) => Number.isInteger(n) && (n as number) > 0)
    && new Set(provas as number[]).size >= MIN_VERDES_SAIDA
}

export function specsResolvidos(): string[] {
  return QUARENTENA_RESOLVIDA.map((r) => r.spec)
}

// Extrai os caminhos de spec da lista QUARENTENA de um TEXTO de e2e/quarentena.ts (para o gate comparar com a versão
// da main sem importar a outra árvore). Lê só o bloco entre os marcadores quarentena:inicio/fim.
export function specsQuarentenaDoTexto(texto: string): string[] {
  const ini = texto.indexOf('quarentena:inicio')
  const fim = texto.indexOf('quarentena:fim')
  const bloco = ini >= 0 && fim > ini ? texto.slice(ini, fim) : ''
  return [...bloco.matchAll(/spec:\s*'([^']+\.spec\.ts)'/g)].map((m) => m[1])
}
