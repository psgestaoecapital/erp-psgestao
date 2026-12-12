#!/usr/bin/env bash
# Fila de merge própria (CEO 06/10, regras a–d · erp_contexto_projeto 5c30d735). O merge queue do GitHub exige plano
# pago de organização (RD-42); esta fila é um workflow gratuito, acordado por EVENTOS (sem polling).
#
# Entra na fila (CEO 08/10 08:15, "ok fila sem etiqueta"): TODA PR aberta, NÃO-draft (Ready), base main, do próprio
# repositório, com todos os checks obrigatórios verdes. A label `fila-merge` virou OPCIONAL (continua aceita: a hora
# em que foi posta conta como entrada na fila). A label `nao-publicar` tira a PR da fila (a fila comenta o motivo UMA vez). Ordem: hora em que a PR
# entrou (label fila-merge; senão a última vez que ficou Ready; senão a criação). LOTE (CEO 09/10): numa mesma rodada a
# fila publica VÁRIAS PRs SEM migration (squash, cada uma travada no seu SHA conferido), até o teto LOTE_MAX; PR COM
# migration é sempre UMA por rodada e encerra a rodada (a próxima espera o deploy + @pos-migration da main). O `atras` é
# medido contra a main do INÍCIO da rodada (MAIN0): uma PR em dia no começo segue publicável mesmo depois de a fila ter
# mergeado outras à frente dela nesta rodada (sem rebuild só porque a main andou no próprio lote).
# SEM BLOQUEIO PELA CABEÇA (CEO 07/10): a PR que está atrás da main é atualizada (update-branch) e a PR cujos checks
# ainda rodam fica esperando — e a rodada SEGUE para a próxima PR da fila (antes saía e uma PR lenta segurava todas).
# Várias PRs podem ser atualizadas na mesma rodada. Migration: só a PR com migration que espera a MAIN (deploy-migrations
# ou @pos-migration da anterior, estado_main) segura as outras COM migration — uma migration por vez na main. PR com
# migration que espera os PRÓPRIOS checks ou foi atualizada NÃO segura ninguém (incidente 07/10: a #2118, via revisada
# esperando a aceitação, travou a #2133 e todas as PRs com migration por horas; o db push --include-all não exige ordem).
#
#   (a) run CANCELADO do @pos-migration não é vermelho: re-roda; se a última migration da main já teve run verde, libera.
#   (b) PR SEM migration não espera o @pos-migration: exige checks verdes + gates + Vercel + aceitação (preview).
#       PR só de .md/docs/.github não tem preview (Ignored Build Step, CEO 07/10): exige só os checks + gates.
#   (c) PR sensível (label revisao-eng-chefe) exige "MERGE AUTORIZADO #N — gilberto-revisor · patch-id <hex>" com o
#       patch-id do CONTEÚDO atual (scripts/merge/patch-id.sh). Atualizar com a main mantém; mudar o código derruba.
#   (e) ESTEIRA EM 2 VELOCIDADES (CEO 07/10 08:05 — TEMPORÁRIA, até haver um banco de testes por vaga):
#       VIA RÁPIDA  = PR SEM a label revisao-eng-chefe: checks rápidos + preview (Vercel, build real) verdes; a
#                     aceitação (checks aceitacao/triagem/@pos-migration informativo) é só informativa — não entra
#                     em pendente/vermelho/cancelado e não é exigida. A aceitação da main roda de hora em hora
#                     (aceitacao-main.yml, banco de testes): vermelho = corrigir em 1 h ou reverter.
#       VIA REVISADA = PR COM revisao-eng-chefe: aceitação verde + MERGE AUTORIZADO pelo patch-id (como antes).
#   (d) vermelho de verdade (conflito, check falho, autorização inválida) → comenta o motivo UMA vez por commit (marca
#       escondida no comentário) e tira a label se houver; a PR volta a ser avaliada sozinha no próximo commit.
#
# Uso: GH_TOKEN=<PAT> REPO=dono/repo scripts/merge/fila-merge.sh   (num checkout da main com histórico completo)
# GH_TOKEN precisa ser um PAT: merge feito com o GITHUB_TOKEN NÃO dispara o deploy-migrations na main.
set -euo pipefail
# shellcheck source=scripts/merge/patch-id-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/patch-id-lib.sh"
# REGIME DE CONSTRUÇÃO (CEO 19/10): fonte ÚNICA do núcleo e da validade (REGIME_FIM, REGIME_NUCLEO_RE, regime_janela).
# shellcheck source=scripts/merge/regime-nucleo.sh
source "$(dirname "${BASH_SOURCE[0]}")/regime-nucleo.sh"
: "${GH_TOKEN:?GH_TOKEN (PAT) ausente}" "${REPO:?REPO ausente}"
LABEL='fila-merge'
NAO_PUBLICAR='nao-publicar'
SENSIVEL=revisao-eng-chefe
RODAPE=$'\n\n<sub>fila-merge · '"${RUN_URL:-local}"'</sub>'
SUMARIO="${GITHUB_STEP_SUMMARY:-/dev/null}"

# Leitura (GET, sem -X) tenta até 3x: resposta vazia/transitória da API ("unexpected end of JSON input") derrubava a rodada
# inteira (set -e) e deixava a esteira parada (runs 14909/14916, 14/10). Escrita (-X) NUNCA repete: não é idempotente.
# `timeout 60` (19/10): um `gh api` pendurado (sem resposta) segurava o passo até os 8 min, o runner matava a rodada na PR
# #2608 e nenhuma PR depois dela era avaliada (nada publicado por 80 min). Estourou → falha como qualquer erro de API.
api() {
  local t=1 out
  case " $* " in *" -X "*) timeout 60 gh api -H 'Accept: application/vnd.github+json' "$@"; return;; esac
  until out=$(timeout 60 gh api -H 'Accept: application/vnd.github+json' "$@"); do
    [ "$t" -ge 3 ] && return 1
    sleep $((t * 2)); t=$((t + 1))
  done
  [ -z "$out" ] || printf '%s\n' "$out"
}
# Observabilidade (CEO 10/10): toda linha "#<pr> ..." também vai p/ o snapshot que a fila grava no fim (flush_estado).
log() { echo "$*"; echo "- $*" >> "$SUMARIO"; case "$*" in \#[0-9]*) [ -n "${TMPF:-}" ] && printf '%s\n' "$*" >> "$TMPF/estado" 2>/dev/null || true;; esac; }
# Grava "por que cada PR está presa" em erp_esteira_pr_estado (a aba /dashboard/dev lê). No trap EXIT: roda sempre, mesmo
# quando a rodada encerra num `exit 0` após um merge. Guardado: sem SUPABASE_URL/SERVICE_KEY, é no-op (nunca quebra a fila).
flush_estado() {
  [ -n "${TMPF:-}" ] && [ -f "$TMPF/estado" ] || return 0
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  local payload
  payload=$(ESTADO_FILE="$TMPF/estado" RUN_URL="${RUN_URL:-}" python3 scripts/merge/esteira-estado-json.py 2>/dev/null) || return 0
  [ -n "$payload" ] || return 0
  curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/fn_esteira_pr_estado_gravar" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
    -H 'Content-Type: application/json' -d "$payload" >/dev/null 2>&1 || true
}
# Painel enxerga as publicações (CEO 03/12, /dashboard/dev cego desde 02/12 21:22): o registrar-entrega.yml depende do
# pull_request_target, que voltou a dar 100% startup_failure. A própria fila grava (a) a ORDEM REAL da rodada e (b) cada
# merge como evento 'publicada' em erp_dev_entrega — mesmo upsert (pr_numero, evento, sha) do registrar-entrega.mjs, então
# o cron e o webhook não duplicam. Guardado: sem SUPABASE_URL/SERVICE_KEY é no-op; falha só loga (NUNCA derruba o merge).
supa_upsert() {
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  curl -fsS --max-time 15 -X POST "$SUPABASE_URL/rest/v1/$1" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
    -H 'Content-Type: application/json' -H 'Prefer: resolution=merge-duplicates,return=minimal' -d "$2" > /dev/null 2>&1
}
gravar_ordem_fila() {   # $1 = fila na ordem da rodada · $2 = FILA_FRENTE presente
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  local j
  j=$(jq -cn --arg o "$1" --arg f "$2" --arg r "${RUN_URL:-}" \
    '{id: 1, ordem: ($o | split(" ") | map(select(test("^[0-9]+$")) | tonumber)), frente: ($f | split(" ") | map(select(test("^[0-9]+$")) | tonumber)),
      run_url: (if $r == "" then null else $r end), atualizado_em: (now | todate)}' 2> /dev/null) || return 0
  supa_upsert 'erp_esteira_fila_ordem?on_conflict=id' "$j" || echo "::warning::fila: não gravei a ordem da fila (segue a rodada)"
  return 0
}
registrar_publicada() { # $1 = PR · $2 = sha do merge · $3 = título · $4 = via (rapida|revisada)
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  local code linha agora
  agora=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  # Code = o mesmo dos eventos 'aberta'/'pronta' da PR (o registrar-entrega.mjs resolveu pela linha "Code:" ou pela caixa)
  code=$(curl -fsS --max-time 15 "$SUPABASE_URL/rest/v1/erp_dev_entrega?pr_numero=eq.$1&evento=in.(aberta,pronta)&select=code&order=criado_em.desc&limit=1" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" 2> /dev/null | jq -r '.[0].code // empty' 2> /dev/null)
  linha=$(jq -cn --argjson n "$1" --arg sha "$2" --arg t "$3" --arg via "$4" --arg code "${code:-não identificado}" --arg url "https://github.com/$REPO/pull/$1" --arg em "$agora" \
    '[{pr_numero: $n, titulo: $t, code: $code, via: (if $via == "revisada" then "revisada" else "rapida" end), url: $url, evento: "publicada", sha: $sha, ocorrido_em: $em}]' 2> /dev/null) || return 0
  if supa_upsert 'erp_dev_entrega?on_conflict=pr_numero,evento,sha' "$linha"; then echo "#$1 publicada registrada em erp_dev_entrega (${2:0:7})"
  else echo "::warning::fila: #$1 mergeada, mas não gravei 'publicada' em erp_dev_entrega (o cron do registrar-entrega cobre)"; fi
  supa_upsert 'erp_esteira_fila_ordem?on_conflict=id' "$(jq -cn --argjson n "$1" --arg em "$agora" '{id: 1, ultimo_merge_em: $em, ultimo_merge_pr: $n}')" || true
  return 0
}
# Comentário é informativo: falha (ex.: rate limit secundário, 403, 12/10) NUNCA derruba a rodada — senão a fila morre no
# meio e as PRs seguintes não são avaliadas nem publicadas. Sempre retorna 0; COMENTOU=0 sinaliza a falha ao
# comentar_uma_vez (que então não marca como "já comentado" e tenta de novo na próxima rodada).
COMENTOU=1
comentar() {
  if api -X POST "repos/$REPO/issues/$1/comments" -f body="$2$RODAPE" > /dev/null 2>&1; then COMENTOU=1
  else COMENTOU=0; echo "::warning::fila: comentário na #$1 falhou (rate limit?) — segue a rodada"; fi
  return 0
}
# FRENTE B (Eng. Chefe 09/12 — rodada < 1 min; medido: 7,7 min/rodada, 105 de 114 PRs gastando ~3,8 s cada só para
# concluir "espera o @pos da crítica anterior"). Dois caches:
#  · POR RODADA ($TMPF): leituras do estado da main (deploy/@pos) feitas uma vez, não uma por PR;
#  · ENTRE RODADAS ($FILA_CACHE_DIR, restaurado/salvo pelo actions/cache no workflow): o que só depende do CONTEÚDO —
#    a lista de arquivos de um head SHA e a classificação da migration (catálogo/criticidade/SOLO/autorização) de um head
#    SHA + etiquetas + comentários. Qualquer commit, etiqueta ou comentário novo muda a chave → recalcula. Sem a variável
#    (gates, execução local), o cache entre rodadas fica desligado e tudo é calculado como antes.
api_rodada() {
  local f="$TMPF/ar-$(printf '%s' "$*" | md5sum | cut -c1-16)"
  if [ ! -f "$f" ]; then api "$@" > "$f.tmp" || { rm -f "$f.tmp"; return 1; }; mv "$f.tmp" "$f"; fi
  cat "$f"
}
CACHE=${FILA_CACHE_DIR:-}
[ -z "$CACHE" ] || mkdir -p "$CACHE" 2> /dev/null || CACHE=''
# poda: o cache só guarda o que é útil por alguns dias (SHA antigo não volta); sem isso ele cresceria a cada rodada
[ -z "$CACHE" ] || find "$CACHE" -type f -mtime +"${FILA_CACHE_DIAS:-7}" -delete 2> /dev/null || true
cache_ler() { [ -n "$CACHE" ] && [ -f "$CACHE/$1" ] && cat "$CACHE/$1"; }
cache_gravar() { [ -n "$CACHE" ] || return 0; printf '%s\n' "$2" > "$CACHE/$1.tmp" 2> /dev/null && mv "$CACHE/$1.tmp" "$CACHE/$1" 2> /dev/null; return 0; }
# comentários da PR lidos UMA vez por rodada (cada corpo numa linha, em JSON) — a fila agora olha todas as PRs Ready
# FRENTE C — FILA QUE SE REACORDA (Eng. Chefe 09/12; mesmo desenho da #8193): no fim da rodada grava quantas PRs publicou
# em $FILA_REDISPARO_ARQ (se definido). O passo seguinte do workflow (scripts/merge/fila-redisparo.sh) decide se dispara a
# própria fila. Arquivo AUSENTE = a rodada morreu antes do fim (estouro de tempo) — o redisparo também trata.
gravar_redisparo() {
  [ -n "${FILA_REDISPARO_ARQ:-}" ] || return 0
  printf 'merges=%s\n' "${merges:-0}" > "$FILA_REDISPARO_ARQ" 2> /dev/null || true
}
TMPF=$(mktemp -d); trap 'gravar_redisparo; flush_estado; rm -rf "$TMPF"' EXIT
# Comentários da PR (um corpo JSON por linha), baixados 1× por rodada em $TMPF/c-N. CONSERTO (09/12, #7593 recusada com
# MERGE AUTORIZADO válido logo após a #8302): (1) leitura que FALHA não vira cache — o `> arquivo` direto criava o
# arquivo vazio/parcial mesmo com o `api` falhando, e a rodada inteira via "nenhum comentário" (= sem autorização);
# agora baixa em .tmp e só move no sucesso (como o api_rodada); falhou → devolve 1 e a próxima chamada tenta de novo.
# (2) Nada de `comentarios | grep -q`: com `set -o pipefail`, o grep -q sai no 1º acerto, o produtor leva SIGPIPE (141)
# e o pipeline inteiro "falha" — o acerto vira ERRO. Quem só pergunta "tem tal texto?" usa comentarios_tem (lê o arquivo).
comentarios_baixar() {
  [ -f "$TMPF/c-$1" ] && return 0
  if api "repos/$REPO/issues/$1/comments" --paginate --jq '.[].body | @json' > "$TMPF/c-$1.tmp"; then
    mv "$TMPF/c-$1.tmp" "$TMPF/c-$1"
  else
    rm -f "$TMPF/c-$1.tmp"; return 1
  fi
}
comentarios() {
  comentarios_baixar "$1" || return 0   # ilegível: lista vazia SEM cache (status 0, como antes — chamadores sob set -e)
  cat "$TMPF/c-$1"
}
# "a PR tem um comentário contendo este texto literal?" — sem pipe (imune ao SIGPIPE do grep -q sob pipefail).
comentarios_tem() {
  comentarios_baixar "$1" || return 1
  grep -qF -- "$2" "$TMPF/c-$1"
}
# marca escondida recém-postada: anota no cache da rodada SÓ se a lista já foi baixada (nunca cria um cache parcial)
comentarios_anotar() {
  [ -f "$TMPF/c-$1" ] || return 0
  printf '%s\n' "\"$2\"" >> "$TMPF/c-$1"
}
# comenta só se a marca escondida <!-- fila:CHAVE --> ainda não está na PR (a fila roda a cada evento: sem spam)
comentar_uma_vez() {
  local n=$1 chave=$2 texto=$3
  if comentarios_tem "$n" "<!-- fila:$chave -->"; then return 0; fi
  comentar "$n" "$texto
<!-- fila:$chave -->"
  [ "$COMENTOU" = 1 ] || return 0
  comentarios_anotar "$n" "<!-- fila:$chave -->"
}
# vermelho de verdade: comenta o motivo uma vez por commit + motivo e tira a label (se houver). Sem a label a PR
# continua candidata (a etiqueta é opcional): volta a ser avaliada sozinha no próximo commit.
tirar_da_fila() {
  local n=$1 motivo=$2 sha=${3:-} chave
  chave="v-${sha:0:12}-$(printf '%s' "$motivo" | md5sum | cut -c1-8)"
  log "#$n fora desta rodada: $motivo"
  comentar_uma_vez "$n" "$chave" "🚫 **Fila de merge:** #$n não foi publicada — $motivo

Corrija e empurre o commit: a fila avalia de novo sozinha (a label \`$LABEL\` é opcional). Para a fila ignorar esta PR, use a label \`$NAO_PUBLICAR\`."
  api -X DELETE "repos/$REPO/issues/$n/labels/$LABEL" > /dev/null 2>&1 || true
}

# re-roda um run cancelado (no máximo até a 3ª tentativa, para não girar em falso)
rerodar() {
  local id=$1 tent
  tent=$(api "repos/$REPO/actions/runs/$id" --jq '.run_attempt')
  if [ "$tent" -lt 3 ]; then api -X POST "repos/$REPO/actions/runs/$id/rerun" > /dev/null && log "run $id re-disparado (tentativa $((tent + 1)))"
  else log "run $id já teve $tent tentativas: não re-roda de novo (avise o Eng. Chefe)"; return 1; fi
}

# Janela temporária do @pos-migration por LINHA-DE-BASE (CEO 15/10, contexto e89e0d62, com o CEO presente): até
# 2026-10-17 11:00 America/Sao_Paulo (= 2026-10-17T14:00:00Z), o @pos-migration da main VERMELHO só BLOQUEIA a PR COM
# migration se houver falha NOVA — um spec fora da LINHA-DE-BASE (os specs que falharam no run #496 da aceitação @pos,
# às 10:19 BRT de 15/10, antes das PRs do Hub). Mesma lista (ou subconjunto) → segue publicando (1 migration/rodada).
# Spec novo → bloqueia, comenta na PR que entrou por último e propõe reversão ao Eng. Chefe. Depois do limite, qualquer
# vermelho volta a bloquear sozinho. FILA_AGORA_EPOCH (o mesmo da janela da aceitação) deixa o gate provar os dois lados.
JANELA_POS_BASELINE_FIM='2026-10-17T14:00:00Z'
pos_baseline_ativa() { [ "${FILA_AGORA_EPOCH:-$(date -u +%s)}" -lt "$(date -u -d "$JANELA_POS_BASELINE_FIM" +%s)" ]; }
# Linha-de-base: specs que falharam no run #496 do "Aceitação @pos-migration (produção)" (run 38741770350, head
# 01a39b72, 2026-10-15T13:19:51Z). Provado no log do job falho (RD-38). FILA_POS_BASELINE sobrescreve (para o gate).
POS_BASELINE_496=${FILA_POS_BASELINE:-'e2e/jornadas/aceitacao/atak-status-equipe-rls.spec.ts
e2e/jornadas/aceitacao/pauta-p2.spec.ts'}
# specs que falharam num run @pos: pelas ANOTAÇÕES do check-run do job falho (CEO 15/10 17:50). O id do job É o id do
# check-run; `check-runs/<id>/annotations` NÃO baixa o log do job (que dá 404 com o token da integração/PAT). Pega os
# e2e/.../*.spec.ts das anotações de FALHA (campo path + título + mensagem) e do resumo "🎭 Playwright Run Summary".
# Um por linha, ordenado e único.
pos_specs_falhos() {
  local run=$1 jid
  for jid in $(api "repos/$REPO/actions/runs/$run/jobs" --jq '.jobs[] | select(.conclusion=="failure") | .id' 2>/dev/null); do
    api "repos/$REPO/check-runs/$jid/annotations" --paginate \
      --jq '.[] | select(.annotation_level == "failure" or ((.title // "") | test("Playwright Run Summary"))) | (.path // ""), (.title // ""), (.message // "")' 2>/dev/null
  done | grep -oE 'e2e/[A-Za-z0-9_./-]+\.spec\.ts' | sort -u
}
# Arquivos de teste (e2e/**/*.spec.ts) que a PR criou ou alterou (não os removidos). Um por linha, ordenado e único.
pr_specs_proprios() {
  api "repos/$REPO/pulls/$1/files" --paginate --jq '.[] | select(.status != "removed") | .filename' 2>/dev/null \
    | grep -E '^e2e/.*\.spec\.ts$' | sort -u
}

# Parte 2 (CEO 16/10): aciona AUTOMATICAMENTE o Code autor da PR (erp_dev_entrega.code) com o spec e o erro, sem esperar
# triagem — via fn_agente_mensagem_enviar (conexão de serviço). No-op sem SUPABASE_URL/SERVICE_KEY (nunca quebra a fila).
# Envia como de='eng_chefe' (quem despacha tarefa) com enviado_por='fila-merge' no rastro; tipo 'tarefa' aciona a rotina do Code.
acionar_autor_pos() {
  local pr=$1 novos=$2 run=$3 code assunto corpo
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  code=$(curl -fsS "$SUPABASE_URL/rest/v1/erp_dev_entrega?pr_numero=eq.$pr&select=code&order=criado_em.desc&limit=1" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" 2>/dev/null \
    | jq -r '.[0].code // empty' 2>/dev/null)
  [ -n "$code" ] || { log "@pos: PR #$pr sem Code em erp_dev_entrega — não dá para acionar o autor automaticamente (Eng. Chefe, acione à mão)"; return 0; }
  assunto="@pos vermelho: spec da sua PR #$pr falhou na main (run $run)"
  corpo="A fila detectou falha NOVA no @pos-migration da main (run $run), fora da linha-de-base do #496, logo após a publicação da PR #$pr (sua). Spec(s) que falhou(aram): $(tr '\n' ' ' <<< "$novos"). Investigue e corrija ou reverta o quanto antes — as PRs COM migration ficam seguras até o @pos voltar ao verde. Run: https://github.com/$REPO/actions/runs/$run"
  if curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/fn_agente_mensagem_enviar" \
       -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
       -d "$(jq -nc --arg para "$code" --arg assunto "$assunto" --arg corpo "$corpo" --arg ep "fila-merge · acionamento automático (@pos run $run)" \
             '{p_para:$para, p_de:"eng_chefe", p_tipo:"tarefa", p_assunto:$assunto, p_corpo:$corpo, p_requer_ok_ceo:false, p_enviado_por:$ep}')" \
       >/dev/null 2>&1; then
    log "@pos: Code $code acionado automaticamente (tarefa) para a falha NOVA da PR #$pr"
  else
    log "@pos: NÃO consegui acionar o Code $code (fn_agente_mensagem_enviar falhou) — Eng. Chefe, acione à mão a PR #$pr"
  fi
}

# Escala uma falha NOVA do @pos (dentro da janela): comenta UMA vez na PR do head do run @pos (a que entrou por último),
# propõe reversão ao Eng. Chefe E aciona o Code autor (Parte 2, CEO 16/10). Sem PR associada, só loga.
escalar_pos_novo() {
  local run=$1 novos=$2 hsha pr
  hsha=$(api "repos/$REPO/actions/runs/$run" --jq '.head_sha' 2>/dev/null)
  pr=$(api "repos/$REPO/commits/$hsha/pulls" --jq '.[0].number' 2>/dev/null || true)
  { [ -n "$pr" ] && [ "$pr" != null ]; } || { log "@pos falha NOVA ($(tr '\n' ' ' <<< "$novos"), run $run) sem PR no head $hsha — Eng. Chefe, reverter manualmente"; return; }
  # uma vez por run: a marca escondida controla comentário E acionamento (não reenvia tarefa a cada rodada)
  comentarios_tem "$pr" "<!-- fila:pos-novo-$run -->" && return 0
  comentar "$pr" "🔴 **Fila de merge — Eng. Chefe:** o \`@pos-migration\` da main está VERMELHO com **falha NOVA** fora da linha-de-base do run #496 (janela temporária CEO 15/10): \`$(tr '\n' ' ' <<< "$novos")\` (run $run). Como esta PR entrou por último, a **proposta é revertê-la**. Enquanto não resolver, as PRs COM migration ficam seguras (as SEM migration seguem). O Code autor foi acionado automaticamente.
<!-- fila:pos-novo-$run -->"
  [ "$COMENTOU" = 1 ] || return 0   # comentário falhou (rate limit): não registra nem aciona; tenta tudo de novo na próxima rodada
  comentarios_anotar "$pr" "<!-- fila:pos-novo-$run -->"
  acionar_autor_pos "$pr" "$novos" "$run"
}

# FRENTE D — bisseção automática do LOTE DE CRÍTICAS (CEO 08/12 21:59, caixa 34644ae5), só com LOTE_CRITICAS_ATIVO=1.
# NÃO mexe na main: um `git revert` de PR com migration apaga o arquivo e deixa o deploy-migrations vermelho (o db push vê
# versão remota sem arquivo), e não desfaz o que rodou no banco. A bisseção ISOLA a culpada com os dados que já existem:
# o lote = PRs com migration publicadas desde o último @pos VERDE (git log da main), os specs que falharam (anotações do
# check-run) e o SQL/arquivos de cada PR → bissecao-lote.ts. Resultado: comentário 1× por run na PR do head do @pos (ou na
# culpada) + tarefa ao guardião (gilberto-esteira) com a culpada ou o plano de metades. A fila segue SEGURANDO as críticas.
bissecar_lote() {
  local run=$1 hsha base pr specs json res linha h s n prs_json='[]' arqs sql culpada alvo texto
  # 1× por rodada (estado_main roda para cada PR com migration) e 1× por run entre rodadas (marca no comentário)
  [ -f "$TMPF/bissecao-$run" ] && return 0; : > "$TMPF/bissecao-$run"
  hsha=$(api "repos/$REPO/actions/runs/$run" --jq '.head_sha' 2> /dev/null || true)
  [ -n "$hsha" ] || { log "bisseção: não li o head do @pos $run — guardião bissecta à mão"; return 0; }
  pr=$(api "repos/$REPO/commits/$hsha/pulls" --jq '.[0].number // empty' 2> /dev/null || true)
  alvo=${pr:-}
  if [ -n "$alvo" ] && comentarios_tem "$alvo" "<!-- fila:bissecao-$run -->"; then return 0; fi
  base=$(api "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&status=success&per_page=1" --jq '.workflow_runs[0].head_sha // empty' 2> /dev/null || true)
  if [ -n "$base" ] && git cat-file -e "$base^{commit}" 2> /dev/null && git cat-file -e "$hsha^{commit}" 2> /dev/null; then
    while IFS=$'\t' read -r h s; do
      n=$(sed -nE 's/^.* \(#([0-9]+)\)$/\1/p' <<< "$s"); [ -n "$n" ] || continue
      arqs=$(git show --name-only --format= "$h" 2> /dev/null | jq -R . | jq -sc . 2> /dev/null || echo '[]')
      sql=$(git show --format= "$h" -- supabase/migrations 2> /dev/null | sed -n 's/^+//p' | grep -v '^++' || true)
      prs_json=$(jq -c --argjson n "$n" --argjson a "$arqs" --arg q "$sql" '. + [{n: $n, arquivos: $a, sql: $q}]' <<< "$prs_json")
    done < <(git log --reverse --format='%H%x09%s' "$base..$hsha" -- supabase/migrations 2> /dev/null)
  fi
  specs=$(pos_specs_falhos "$run" | jq -R . | jq -sc 'map(select(. != ""))' 2> /dev/null || echo '[]')
  json=$(jq -nc --argjson p "$prs_json" --argjson s "${specs:-[]}" '{prs: $p, specs: $s}')
  res=$(npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/bissecao-lote.ts" <<< "$json" 2> /dev/null || true)
  [ -n "$res" ] || res='{"culpada":null,"suspeitas":[],"plano":[],"motivo":"bisseção sem resposta — guardião bissecta à mão"}'
  culpada=$(jq -r '.culpada // empty' <<< "$res" 2> /dev/null || true)
  [ -n "$culpada" ] && alvo=$culpada
  linha="lote $(jq -r '[.prs[].n | "#\(.)"] | join(", ")' <<< "$json") · specs: $(jq -r '.specs | join(" ")' <<< "$json") · $(jq -r '.motivo' <<< "$res")"
  if [ -n "$culpada" ]; then
    texto="🔎 **Fila de merge — bisseção do lote de críticas (Frente D):** o @pos da main falhou (run $run). **Culpada isolada: #$culpada** — $linha. Reverter SÓ ela (código + migration que devolve o estado) com \`conserto-main\`; as inocentes continuam publicadas."
  else
    texto="🔎 **Fila de merge — bisseção do lote de críticas (Frente D):** o @pos da main falhou (run $run) e a culpada não ficou isolada pela área — $linha. **Plano:** $(jq -r '[.plano[] | "[" + (map("#\(.)") | join(", ")) + "]"] | join(" → ")' <<< "$res") (reverter a 1ª metade com a migration de volta, rodar o @pos e seguir para a metade que mantém o vermelho; pior caso $(jq -r '.rodadas_max // "?"' <<< "$res") rodada(s) de @pos)."
  fi
  log "bisseção (@pos $run): $linha"
  # sem PR para marcar (head sem PR), só registra no log: sem marca persistente, não reenvia tarefa a cada rodada
  [ -n "$alvo" ] || return 0
  comentarios_tem "$alvo" "<!-- fila:bissecao-$run -->" && return 0
  comentar "$alvo" "$texto
<!-- fila:bissecao-$run -->"
  [ "$COMENTOU" = 1 ] || return 0   # comentário falhou (rate limit): tenta tudo de novo na próxima rodada
  comentarios_anotar "$alvo" "<!-- fila:bissecao-$run -->"
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/fn_agente_mensagem_enviar" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
    -d "$(jq -nc --arg assunto "bisseção do lote de críticas — @pos run $run" --arg corpo "$texto Run: https://github.com/$REPO/actions/runs/$run" --arg ep "fila-merge · bisseção Frente D (@pos run $run)" \
          '{p_para:"gilberto-esteira", p_de:"eng_chefe", p_tipo:"tarefa", p_assunto:$assunto, p_corpo:$corpo, p_requer_ok_ceo:false, p_enviado_por:$ep}')" \
    > /dev/null 2>&1 || log "bisseção: não consegui enviar a tarefa ao guardião (fn_agente_mensagem_enviar) — Eng. Chefe, acione à mão"
  return 0
}

# (a) Estado da main para PR COM migration. $1 = via (rapida | revisada). Ecoa: livre | esperar:<motivo>
# MODELO CEO 21/10 ("produto novo na produção, crítico no banco de testes"):
#   - VIA RÁPIDA (Mundo 1 = produto novo, migration ADITIVA não-crítica): gate é SÓ o deploy-migrations (PRODUÇÃO, a
#     rede de segurança real do RD-52, que aplica a migration na produção). NÃO espera o @pos-migration (aceitação e2e)
#     — esse fica para o crítico. Assim a migration aditiva não fica represada por @pos vermelho de causa ambiental
#     (incidente 21/10: 22 PRs prontas travadas; @pos vermelho com 3 specs de ambiente, produção provada limpa).
#   - VIA REVISADA (Mundo 2 = núcleo crítico): comportamento intacto — espera deploy-migrations E @pos-migration verdes.
# P0 inanição (Eng. Chefe 09/12 20:27Z, rodada 48396899952): o deploy-migrations — e com ele o @pos — roda em TODO push na
# main, inclusive de commit SEM migration. Com a fila rápida (C+B), a via rápida publica sem parar e sempre há um @pos "em
# andamento" de um commit sem migration; como o estado_main lia só o ÚLTIMO run, a migration CRÍTICA esperava para sempre
# (#8297 e outras 5, com a última migration da main, 7cfd5c5, já verde no run 48388521358). O que a crítica precisa é que a
# ÚLTIMA MIGRATION da main já tenha um @pos VERDE: devolve o id do run success cujo head contém a última migration (vazio
# se não houver). Mesma lógica que já valia para o run cancelado. Lista de success lida 1× por rodada (api_rodada).
# P0 inanição 2 (Eng. Chefe 09/12 22:47Z): a "última migration" tem de ser a última CRÍTICA. A migration ADITIVA (via
# rápida, Mundo 1) entra SEM esperar o @pos, por desenho; com a régua "última migration qualquer", cada aditiva que entrava
# reiniciava o relógio da crítica (precisava de um @pos novo, 20–30 min). Caso real: @pos verde 22:40Z; a #8285 (crítica
# autorizada, 1ª da ordem, esperando desde 20:42Z) devia sair e às 22:47Z a fila publicou a #8313 (aditiva, migration
# 20261211170045) na frente — a #8285 voltou para o fim da espera; com o fluxo de seeds/aditivas, ~100 críticas quase
# nunca saíam. Agora o estado_main mede o @pos contra a última migration CRÍTICA da main (ult_mig_critica). O que a
# aditiva faz de errado continua pego: deploy-migrations não-verde segura TODAS, e o @pos VERMELHO (de qualquer commit)
# segura as críticas e dispara a bisseção do lote D (ramos inalterados).
pos_verde_da_ult_mig() {
  local ult_mig=$1 rid h
  while read -r rid h; do
    [ -n "$h" ] || continue
    git cat-file -e "$h^{commit}" 2> /dev/null || continue
    if [ -z "$ult_mig" ] || git merge-base --is-ancestor "$ult_mig" "$h"; then echo "$rid"; return 0; fi
  done < <(api_rodada "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&status=success&per_page=30" --jq '.workflow_runs[] | "\(.id) \(.head_sha)"' 2> /dev/null)
  return 1
}

# P0 inanição 2: sha do commit mais novo da main (até FILA_ULT_MIG_LIMITE = 40 commits que tocam supabase/migrations) com
# alguma migration CRÍTICA — classificada por ultima-migration-critica.ts com os MESMOS classificadores que a fila usa
# para a PR (soCatalogo → migracaoCriticidade). Viés de segurança: .sql ilegível/vazio, commit sem arquivo legível (só
# remoção, sem pai no clone raso) ou com mais de FILA_ULT_MIG_ARQS (30) arquivos → crítico. Vazio = não achou (ou o
# classificador falhou): o estado_main cai na régua antiga (última migration qualquer) — fail-closed. Calculado 1× por
# head da main na rodada (cache em $TMPF, como o api_rodada; o estado_main roda em subshell por PR).
ult_mig_critica() {
  local head f e h p nomes nome narq res
  head=$(git rev-parse -q --verify origin/main 2> /dev/null) || return 0
  f="$TMPF/ult-mig-crit-$head"
  [ -f "$f" ] && { cat "$f"; return 0; }
  e="$TMPF/ult-mig-crit-$head.entrada"; : > "$e"
  while read -r h; do
    [ -n "$h" ] || continue
    : > "$e.arqs"; narq=0
    if p=$(git rev-parse -q --verify "$h^1" 2> /dev/null) \
       && nomes=$(git diff-tree -r --no-commit-id --name-only --diff-filter=d "$p" "$h" -- supabase/migrations 2> /dev/null); then
      narq=$(grep -c . <<< "$nomes" || true)
      if [ "$narq" -le "${FILA_ULT_MIG_ARQS:-30}" ]; then
        while IFS= read -r nome; do
          [ -n "$nome" ] || continue
          if git show "$h:$nome" > "$e.sql" 2> /dev/null; then jq -Rsc --arg n "$nome" '{nome: $n, sql: .}' < "$e.sql" >> "$e.arqs"
          else jq -nc --arg n "$nome" '{nome: $n, sql: null}' >> "$e.arqs"; fi
        done <<< "$nomes"
        jq -sc --arg s "$h" '{sha: $s, arquivos: .}' < "$e.arqs" >> "$e"
      else
        jq -nc --arg s "$h" '{sha: $s, arquivos: [], ilegivel: true}' >> "$e"
      fi
    else
      jq -nc --arg s "$h" '{sha: $s, arquivos: [], ilegivel: true}' >> "$e"
    fi
  done < <(git log -n "${FILA_ULT_MIG_LIMITE:-40}" --format=%H origin/main -- supabase/migrations 2> /dev/null)
  res=''
  if [ -s "$e" ] && jq -sc . < "$e" > "$e.json" 2> /dev/null; then
    res=$(npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/ultima-migration-critica.ts" "$e.json" 2> /dev/null | jq -r '.sha // empty' 2> /dev/null || true)
    # só um sha que EXISTE na main conta; qualquer outra coisa = sem resposta (régua antiga)
    { [ -n "$res" ] && git merge-base --is-ancestor "$res" "$head" 2> /dev/null; } || res=''
  fi
  printf '%s' "$res" > "$f"
  printf '%s' "$res"
}

estado_main() {
  local via=${1:-revisada} ult_mig r st conc id falhos novos verde
  # deploy-migrations: rodando ou vermelho → espera (vermelho é trabalho AGORA de quem quebrou)
  r=$(api_rodada "repos/$REPO/actions/workflows/deploy-migrations.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.id) \(.status) \(.conclusion)"')
  read -r id st conc <<< "$r"
  [ "$st" = completed ] || { echo "esperar:deploy-migrations da main em andamento ($id)"; return; }
  [ "$conc" = success ] || { echo "esperar:deploy-migrations da main não está verde ($conc, run $id)"; return; }

  # Via rápida (Mundo 1): deploy-migrations verde basta — a migration aditiva já está na produção. Não espera o @pos (banco de testes).
  [ "$via" = rapida ] && { echo livre; return; }

  # P0 inanição 2: régua = última migration CRÍTICA da main (aditiva não reinicia a espera da crítica); sem resposta do
  # classificador → última migration qualquer (comportamento anterior, fail-closed).
  ult_mig=$(ult_mig_critica)
  [ -n "$ult_mig" ] || ult_mig=$(git log -1 --format=%H origin/main -- supabase/migrations)
  r=$(api_rodada "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.id) \(.status) \(.conclusion)"')
  read -r id st conc <<< "$r"
  if [ "$st" != completed ]; then
    # @pos em andamento/na fila: se a ÚLTIMA MIGRATION CRÍTICA já teve @pos verde, o run em andamento é de commit SEM
    # migration ou só com migration ADITIVA (ou de crítica anterior já julgada) — não segura a crítica. Se o run em
    # andamento é o da própria última crítica (nenhum verde a contém ainda), espera como antes.
    if verde=$(pos_verde_da_ult_mig "$ult_mig"); then
      log "@pos em andamento ($id) é de commit sem migration; a última migration (${ult_mig:0:7}) já teve @pos verde (run $verde) · régua = última migration CRÍTICA (aditiva não reinicia a espera)" >&2
      echo livre; return
    fi
    echo "esperar:@pos-migration da main em andamento ($id)"; return
  fi
  case "$conc" in
    success) echo livre; return;;
    failure)
      # Janela CEO 15/10: vermelho só bloqueia se houver falha NOVA fora da linha-de-base do #496.
      if pos_baseline_ativa; then
        falhos=$(pos_specs_falhos "$id")
        if [ -n "$falhos" ]; then
          novos=$(comm -23 <(printf '%s\n' "$falhos") <(printf '%s\n' "$POS_BASELINE_496" | sed '/^$/d' | sort -u))
          if [ -z "$novos" ]; then
            log "@pos da main VERMELHO (run $id) só com falhas da linha-de-base do #496 (janela CEO 15/10): migration liberada" >&2
            echo livre; return
          fi
          escalar_pos_novo "$id" "$novos" >&2
          echo "esperar:@pos da main VERMELHO com falha NOVA fora da linha-de-base ($(tr '\n' ' ' <<< "$novos"), run $id) — reverter a última PR"; return
        fi
        # vermelho sem spec de teste identificado (falha de infra/ambiente): fail-closed, bloqueia
        echo "esperar:@pos da main VERMELHO sem spec de teste identificado (run $id) — bloqueia (janela CEO 15/10)"; return
      fi
      # FRENTE D (LOTE_CRITICAS_ATIVO=1): bisseção automática do lote — isola a culpada pela área ou devolve o plano em
      # metades; comenta 1× por run e manda ao guardião. Continua SEGURANDO as críticas (nada afrouxa).
      [ "$LOTE_CRITICAS_ATIVO" = 1 ] && bissecar_lote "$id" >&2
      echo "esperar:@pos-migration da main VERMELHO (run $id) — reverter a PR culpada"; return;;
  esac
  # cancelado / pulado / estourou tempo: não é vermelho. A última migration CRÍTICA da main já teve run verde?
  pos_verde_da_ult_mig "$ult_mig" > /dev/null && { echo livre; return; }
  rerodar "$id" >&2
  echo "esperar:@pos-migration da main $conc (run $id) sem verde depois da última migration — re-rodando"
}

# (a2) Deadlock do deploy vermelho (Eng. Chefe 14/10, #2542): o deploy-migrations da main quebrou numa migration; a PR que a
# CONSERTA também tem migration e esperaria o deploy ficar verde — que só fica verde com ela. Exceção estreita: a main está
# com o deploy VERMELHO (completed/failure) e TODA migration da PR é um arquivo MODIFICADO (nenhuma adicionada) que um
# commit do STREAK VERMELHO trouxe. Sem versão nova, a régua de versão não se aplica. Ecoa 1 (é o conserto) ou 0.
#
# CORREÇÃO DO DEADLOCK (code-desenvolvedor-3, 29/11, incidente #6508/#6545): antes exigíamos que o arquivo estivesse no
# commit do ÚLTIMO run do deploy. Quando a main AVANÇA (outras PRs entram por cima) enquanto o deploy fica vermelho, o
# commit do último run já não tem mais a migration que quebrou — ela foi trazida por um commit ANTERIOR do streak. Aí o
# conserto autorizado+verde nunca entrava (tratado como "migration esperando a main") e TRAVAVA toda a fila de migrations.
# Agora varremos os commits de TODOS os runs de deploy VERMELHOS (FAILURE ou CANCELADO) desde o último VERDE (o streak)
# e exigimos que cada arquivo modificado tenha sido trazido por um deles — alvo igualmente estreito, mas imune ao avanço
# da main. CANCELADO entra no streak (conserto-esteira 11/12): um commit cujo run de deploy foi cancelado pela
# concorrência também deixou a migration não aplicada, então o arquivo que ele trouxe é parte legítima da quebra.
corrige_deploy_vermelho() {
  local n=$1 r st conc hsha mods quebrados rid status filename prev changes alvo
  r=$(api_rodada "repos/$REPO/actions/workflows/deploy-migrations.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.status) \(.conclusion) \(.head_sha)"')
  read -r st conc hsha <<< "$r"
  { [ "$st" = completed ] && [ "$conc" = failure ] && [ -n "$hsha" ]; } || { echo 0; return; }
  # arquivos de migration tocados pela PR, em TSV: status <TAB> filename <TAB> previous_filename <TAB> changes
  mods=$(api "repos/$REPO/pulls/$n/files" --paginate --jq '.[] | select(.filename | startswith("supabase/migrations/")) | [.status, .filename, (.previous_filename // ""), (.changes // 0)] | @tsv')
  [ -n "$mods" ] || { echo 0; return; }
  # Só é conserto do deploy quando a PR SÓ toca migration MODIFICADA (conteúdo) ou RENOMEADA PURA (0 linhas alteradas,
  # git diff -M sem mudança de conteúdo — Eng. Chefe 29/11, caso #6585/#6592). Add/delete, ou rename COM mudança de
  # conteúdo, NÃO entram por esta via rápida: seguem a regra normal (esperam a main/@pos).
  while IFS=$'\t' read -r status filename prev changes; do
    [ -n "$status" ] || continue
    case "$status" in
      modified) ;;
      renamed) [ "${changes:-0}" = 0 ] || { echo 0; return; } ;;
      *) echo 0; return ;;
    esac
  done <<< "$mods"
  # SHAs dos runs de deploy FAILURE **ou CANCELADO** desde o último SUCCESS (para no 1º verde).
  # CANCELADO conta (conserto-esteira 11/12, incidente deploy vermelho desde 12:32Z / conserto #8660): o commit que
  # TROUXE a migration que quebrou o deploy pode ter tido o run de deploy CANCELADO pela concorrência (não FAILURE) —
  # ex.: ehs_m14 (20261211195245) veio do run cancelado 5e001e14. Sem incluir os cancelados, o arquivo de origem não
  # entrava no streak, corrige_deploy devolvia 0 e o conserto de renumeração (verde+autorizado) ficava preso para
  # sempre em "migration esperando a main" — a fila nunca o publicava (deadlock). per_page sobe de 15 → 100: com a main
  # avançando sob deploy vermelho (cada push sem migration gera um run que falha nas mesmas colisões), o streak passa de
  # 15 runs e o commit de origem cai fora da janela; o awk para no 1º SUCCESS, então só varre o streak de fato.
  quebrados=$(
    for rid in $(api "repos/$REPO/actions/workflows/deploy-migrations.yml/runs?branch=main&per_page=100" \
                   --jq '.workflow_runs[] | select(.status=="completed") | "\(.conclusion) \(.head_sha)"' \
                 | awk '$1=="success"{exit} $1=="failure" || $1=="cancelled"{print $2}'); do
      api "repos/$REPO/commits/$rid" --jq '.files[].filename'
    done | sort -u
  )
  [ -n "$quebrados" ] || { echo 0; return; }
  # Cada arquivo tocado tem de pertencer ao streak vermelho: a MODIFICADA pelo nome ATUAL; a RENOMEADA PURA pelo nome
  # ORIGINAL (previous_filename) — é o arquivo que quebrou o deploy, agora só renomeado para uma versão válida.
  while IFS=$'\t' read -r status filename prev changes; do
    [ -n "$status" ] || continue
    if [ "$status" = renamed ]; then alvo=$prev; else alvo=$filename; fi
    grep -qxF "$alvo" <<< "$quebrados" || { echo 0; return; }
  done <<< "$mods"
  echo 1
}

# (a3) Deadlock do @pos-migration VERMELHO (conserto-esteira 12/12, RD-109, incidente #8970): o @pos-migration da main está
# VERMELHO num spec que uma PR de conserto-main CORRIGE (ex.: a #8934 deixou a tabela blueprint_tela_requisito_bkp_rd100_1214
# legível por anon → fn_seguranca_rls_auditar().ok=false → seguranca-search-path-prb.spec.ts VERMELHO; o conserto #8970 faz
# ENABLE ROW LEVEL SECURITY + REVOKE). Essa PR de conserto tem migration CRÍTICA e seria segurada por critica_na_main — mas
# o @pos só volta ao verde COM ela, que só publica com o @pos verde: deadlock. É o ESPELHO do corrige_deploy_vermelho para o
# @pos. Exceção estreita: a PR tem a etiqueta conserto-main, o deploy-migrations da main está VERDE (a migration aplica — se
# o deploy estivesse vermelho, quem trata é o corrige_deploy_vermelho) e o @pos-migration da main tem como 1º VEREDITO
# TERMINAL (failure|success, pulando cancelled/pending) o `failure` (vermelho de verdade). Uma rajada de merges cancela os
# @pos por concorrência, soterrando o failure real sob cancelados — por isso pulamos o cancelado (igual ao portão e à régua
# (a): cancelado re-roda, não é vermelho). A régua de versão NÃO é bypassada aqui (roda depois, igual a qualquer migration)
# e o conserto continua SOLO (1 por @pos). Ecoa 1 ou 0.
corrige_pos_vermelho() {
  local n=$1 pj=$2 r st conc
  jq -e '.labels | map(.name) | index("conserto-main")' <<< "$pj" > /dev/null 2>&1 || { echo 0; return; }
  # deploy-migrations VERDE: senão a migration nem aplica e o caso é do corrige_deploy_vermelho (deploy vermelho).
  r=$(api_rodada "repos/$REPO/actions/workflows/deploy-migrations.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.status) \(.conclusion)"')
  read -r st conc <<< "$r"
  { [ "$st" = completed ] && [ "$conc" = success ]; } || { echo 0; return; }
  # @pos-migration da main: o 1º run com VEREDITO TERMINAL (failure|success), IGNORANDO cancelled/pending/skipped/null.
  # failure = vermelho real (deadlock) → 1; success → 0; sem veredito terminal (só pending/cancelado) → 0 (ainda decide).
  # Incidente 12/12 19:15Z (RD-109, lição-esteira): uma rajada de merges (aditivas/sem-migration) cancela os @pos por
  # concorrência; pegar só o 1º `completed` soterrava o `failure` real sob cancelados (o 1º completed vinha cancelado → 0),
  # e o conserto #8970 nunca destravava. Pular o cancelado e achar o 1º veredito terminal é o mesmo critério do portão e
  # da régua (a): "run CANCELADO do @pos não é vermelho". Lê 20 runs (rajada pode encadear vários cancelados).
  conc=$(api_rodada "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&per_page=20" --jq '[.workflow_runs[] | select(.status=="completed" and (.conclusion=="failure" or .conclusion=="success"))][0].conclusion // ""')
  [ "$conc" = failure ] && { echo 1; return; }
  echo 0
}

# checks da aceitação: na VIA RÁPIDA são só informativos (não contam e não são exigidos)
ACEITACAO_INFORMATIVA='^(aceitacao|triagem|@pos-migration [(]informativo[)])$'

# ESTEIRA CONTÍNUA (CEO 22/10): a aceitação e2e NÃO é mais porteiro do merge. O banco de testes (frágil, serial) saiu
# do caminho do merge — ele parava a fila toda a cada instabilidade de infra. A aceitação virou verificação PÓS-MERGE
# (smoke nas empresas DEMO de produção, com revert no vermelho). No caminho do merge ela é SEMPRE informativa.
# Continuam valendo (sem banco no caminho): gates/checks estáticos, guarda de funções/RLS, réguas, preview (Vercel),
# e, se sensível, o MERGE AUTORIZADO do revisor. FILA_ACEITACAO_BLOQUEIA=1 força o bloqueio — usado SÓ nos testes dos
# gates para exercer o caminho antigo; em produção a variável fica vazia e a aceitação nunca segura a fila.
aceitacao_dispensada() { [ "${FILA_ACEITACAO_BLOQUEIA:-0}" != 1 ]; }

# QUARENTENA DE JORNADAS (CEO 17/10, presente): spec que falha na aceitação da PR mas JÁ está em
# scripts/merge/quarentena-jornadas.txt (falha também na main, sem relação com a PR) NÃO bloqueia PR alheia — vira P1 ao
# Code dono (uma vez por run, sem repetir enquanto houver tarefa aberta). Continuam bloqueando: spec da PRÓPRIA PR,
# falha NOVA (spec fora da lista) e falha ilegível (fail-closed). FILA_QUARENTENA_JORNADAS sobrescreve o arquivo (gate).
QUARENTENA_JORNADAS=${FILA_QUARENTENA_JORNADAS:-"$(dirname "${BASH_SOURCE[0]}")/quarentena-jornadas.txt"}
quarentena_specs() { [ -f "$QUARENTENA_JORNADAS" ] && grep -v '^[[:space:]]*#' "$QUARENTENA_JORNADAS" | cut -d'|' -f1 | sed '/^$/d' | sort -u; return 0; }
quarentena_dono() { grep -F "$1|" "$QUARENTENA_JORNADAS" 2> /dev/null | head -1 | cut -d'|' -f3; }
# P1 automático ao dono do spec em quarentena que falhou na aceitação da PR $1 (run $3). No-op sem SUPABASE (nunca quebra a fila).
p1_quarentena() {
  local pr=$1 specs=$2 run=$3 spec code assunto corpo ja
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 0
  while IFS= read -r spec; do
    [ -n "$spec" ] || continue
    code=$(quarentena_dono "$spec"); [ -n "$code" ] || continue
    assunto="P1 quarentena: jornada $(basename "$spec") falha na main e nas PRs"
    ja=$(curl -fsS "$SUPABASE_URL/rest/v1/erp_agente_mensagem?assunto=eq.$(jq -rn --arg a "$assunto" '$a|@uri')&status=neq.concluida&select=id&limit=1" \
      -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" 2> /dev/null | jq -r 'if type=="array" then length else 0 end' 2> /dev/null || echo 0)
    [ "${ja:-0}" = 0 ] || continue
    corpo="O spec $spec está em QUARENTENA na fila de merge (falha também na main; não bloqueia PR alheia). Prioridade P1: corrija o spec (teste desatualizado/instável no celular) ou o código (regressão real, RD-97) e remova a linha de scripts/merge/quarentena-jornadas.txt na mesma PR. Último run visto: https://github.com/$REPO/actions/runs/$run (PR #$pr)."
    curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/fn_agente_mensagem_enviar" \
      -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
      -d "$(jq -nc --arg para "$code" --arg assunto "$assunto" --arg corpo "$corpo" --arg ep "fila-merge · quarentena de jornadas (run $run)" \
            '{p_para:$para, p_de:"eng_chefe", p_tipo:"tarefa", p_assunto:$assunto, p_corpo:$corpo, p_requer_ok_ceo:false, p_enviado_por:$ep}')" \
      > /dev/null 2>&1 && log "quarentena: P1 enviado a $code para $spec" || log "quarentena: NÃO consegui enviar o P1 de $spec a $code — Eng. Chefe, acione à mão"
  done <<< "$specs"
}

# COMPARAÇÃO COM A MAIN (CEO 17/10 14:35 BRT, aprovada; Eng. Chefe msg bad99b31): a aceitação da main #462 falhou (ambiente de
# teste doente) e travava PRs sem culpa. REGRA TEMPORÁRIA: se TODOS os specs que falharam na aceitação da PR já falharam na
# ÚLTIMA aceitação da main (workflow aceitacao-main.yml), a aceitação da PR não bloqueia (comentário na PR com as falhas
# herdadas). Qualquer falha que a main não tem → bloqueia; spec da PRÓPRIA PR → bloqueia sempre (checado antes); falha
# ilegível → fail-closed. VALIDADE: 24 h a partir de BASELINE_MAIN_INICIO e desliga SOZINHA quando a última aceitação da main
# concluída não for falha (voltou a passar). FILA_BASELINE_MAIN_SPECS (mesmo vazio) sobrescreve a lista da main (para o gate).
BASELINE_MAIN_INICIO='2026-10-17T17:35:00Z'
BASELINE_MAIN_FIM='2026-10-18T17:35:00Z'
# PERMANENTE (CEO 21/10): a regra vale SEMPRE, não só na janela 17–18/10. Motivo (observação do CEO 21/10 + prova no
# código): as janelas de tolerância expiraram sábado 17/10 11:00 BRT e foi EXATAMENTE aí que a publicação constante
# virou travamento recorrente — toda falha de vaga suja (drift do banco de testes) passou a BLOQUEAR. Esta regra já
# se AUTO-LIMITA: baseline_main_specs só devolve specs quando a ÚLTIMA aceitação da main TAMBÉM está vermelha nos MESMOS
# specs (ambiente/vaga suja); main verde → lista vazia → regra INERTE. Falha que a main não tem, spec da PRÓPRIA PR
# (checado antes) e falha ilegível (fail-closed) continuam BLOQUEANDO. Logo é seguro ser permanente: não mascara
# regressão de verdade, só impede a PR de ser refém de uma vaga suja que a própria main está sofrendo.
baseline_main_ativa() { return 0; }
# specs que falharam na última aceitação da main (vazio = regra desligada: main verde, sem run ou ilegível). Um por linha.
baseline_main_specs() {
  local r id= conc=
  if [ "${FILA_BASELINE_MAIN_SPECS+x}" = x ]; then printf '%s\n' "$FILA_BASELINE_MAIN_SPECS" | sed '/^$/d' | sort -u; return 0; fi
  baseline_main_ativa || return 0
  # só conta run em que a suíte RODOU (job aceitacao-main success/failure): run só com o "decide" e a suíte pulada
  # fecha como success em segundos (#464) e desligava a regra por engano (CEO 17/10).
  local rid
  for rid in $(api "repos/$REPO/actions/workflows/aceitacao-main.yml/runs?branch=main&status=completed&per_page=10" --jq '.workflow_runs[].id' 2> /dev/null || true); do
    conc=$(api "repos/$REPO/actions/runs/$rid/jobs" --jq '[.jobs[]|select(.name=="aceitacao-main")|.conclusion]|first // empty' 2> /dev/null || true)
    case "$conc" in success|failure) id=$rid; break ;; esac
  done
  [ "$conc" = failure ] && [ -n "$id" ] || return 0   # main voltou a passar (ou sem run): a regra desliga sozinha
  pos_specs_falhos "$id"
}
# Comenta UMA vez por run na PR $1 as falhas herdadas da main. $2 = specs herdados, $3 = run da aceitação da PR.
comentar_herdadas_main() {
  local pr=$1 specs=$2 run=$3
  comentarios_tem "$pr" "<!-- fila:baseline-main-$run -->" && return 0
  comentar "$pr" "Fila de merge: a aceitação desta PR está vermelha, mas **todas** as falhas já ocorrem na última aceitação da \`main\` (ambiente de teste / vaga suja — regra permanente CEO 21/10; some sozinha quando a main volta a passar): \`$(tr '\n' ' ' <<< "$specs")\`. Não bloqueia a publicação. Falha que a main não tem, ou spec desta PR, continua bloqueando.
<!-- fila:baseline-main-$run -->"
  [ "$COMENTOU" = 1 ] || return 0
  comentarios_anotar "$pr" "<!-- fila:baseline-main-$run -->"
}

# [CELULAR] INFORMATIVO (CEO 17/10 19:30Z, msg 7dd43fa6; REGRA TEMPORÁRIA): aceitação vermelha da PR só com falhas no projeto
# [celular] NÃO bloqueia (comentário na PR lista como informativas). Falha em QUALQUER spec do projeto computador (desktop, ou
# anotação sem a marca [celular] → fail-closed) bloqueia como hoje; spec da PRÓPRIA PR bloqueia em qualquer projeto; falha
# ilegível bloqueia. VALIDADE: até CELULAR_INFO_FIM OU até a aceitação da main passar no [celular] DUAS vezes seguidas (as 2 últimas
# aceitações da main com suíte real sem falha [celular]; uma passada isolada não desliga) — o que vier primeiro; depois volta a bloquear sozinha.
# FILA_CELULAR_MAIN_FALHA (0|1) sobrescreve a leitura da main (para o gate).
CELULAR_INFO_INICIO='2026-10-17T19:30:00Z'
CELULAR_INFO_FIM='2026-10-18T19:30:00Z'
celular_info_janela() {
  local agora=${FILA_AGORA_EPOCH:-$(date -u +%s)}
  [ "$agora" -ge "$(date -u -d "$CELULAR_INFO_INICIO" +%s)" ] && [ "$agora" -lt "$(date -u -d "$CELULAR_INFO_FIM" +%s)" ]
}
# specs que falharam num run, SÓ os que têm falha fora do [celular]: uma anotação (path+título+mensagem) sem a marca
# "[celular]" conta como desktop; o resumo do Playwright é avaliado linha a linha. Um por linha, ordenado e único.
pos_specs_falhos_desktop() {
  local run=$1 jid
  for jid in $(api "repos/$REPO/actions/runs/$run/jobs" --jq '.jobs[] | select(.conclusion=="failure") | .id' 2>/dev/null); do
    api "repos/$REPO/check-runs/$jid/annotations" --paginate \
      --jq '.[] | select(.annotation_level == "failure" or ((.title // "") | test("Playwright Run Summary")))
            | if ((.title // "") | test("Playwright Run Summary")) then ((.message // "") | split("\n")[])
              else ([(.path // ""), (.title // ""), (.message // "")] | join(" ") | gsub("\n"; " ")) end' 2>/dev/null
  done | grep -v '\[celular\]' | grep -oE 'e2e/[A-Za-z0-9_./-]+\.spec\.ts' | sort -u
}
# a main ainda NÃO provou estabilidade no [celular]? (0 = sim, regra segue; 1 = não, regra desliga). Uma passada isolada não
# prova nada (CEO 17/10, msg de5bc80b): só desliga quando as DUAS últimas aceitações da main com suíte real (success|failure)
# não têm falha [celular]. FILA_CELULAR_MAIN_SEQ="falha,ok" (mais recente primeiro) sobrescreve a leitura (para o gate).
celular_main_falhando() {
  if [ -n "${FILA_CELULAR_MAIN_SEQ:-}" ]; then
    local r n=0
    for r in ${FILA_CELULAR_MAIN_SEQ//,/ }; do
      n=$((n + 1)); [ "$r" = ok ] || return 0
      [ "$n" -ge 2 ] && return 1
    done
    return 0
  fi
  [ -z "${FILA_CELULAR_MAIN_FALHA:-}" ] || { [ "$FILA_CELULAR_MAIN_FALHA" = 1 ]; return; }
  local rid conc jid achados=0 lidos=0
  for rid in $(api "repos/$REPO/actions/workflows/aceitacao-main.yml/runs?branch=main&status=completed&per_page=10" --jq '.workflow_runs[].id' 2> /dev/null || true); do
    conc=$(api "repos/$REPO/actions/runs/$rid/jobs" --jq '[.jobs[]|select(.name=="aceitacao-main")|.conclusion]|first // empty' 2> /dev/null || true)
    case "$conc" in success|failure) ;; *) continue ;; esac
    lidos=$((lidos + 1))
    if [ "$conc" = failure ]; then
      for jid in $(api "repos/$REPO/actions/runs/$rid/jobs" --jq '.jobs[] | select(.conclusion=="failure") | .id' 2>/dev/null); do
        api "repos/$REPO/check-runs/$jid/annotations" --paginate --jq '.[] | [(.title // ""), (.message // "")] | join(" ")' 2>/dev/null
      done | grep -q '\[celular\]' && return 0
    fi
    achados=$((achados + 1))
    [ "$achados" -ge 2 ] && return 1
  done
  # sem NENHUMA aceitação da main legível (API falhou/vazia): fail-closed, a regra desliga e a PR bloqueia como antes
  [ "$lidos" -gt 0 ]
}
# Comenta UMA vez por run na PR $1 as falhas do celular tratadas como informativas. $2 = specs, $3 = run da aceitação da PR.
comentar_celular_info() {
  local pr=$1 specs=$2 run=$3
  comentarios_tem "$pr" "<!-- fila:celular-info-$run -->" && return 0
  comentar "$pr" "Fila de merge: a aceitação desta PR está vermelha **só no projeto [celular]** — falhas informativas (regra temporária 17/10, vale até $CELULAR_INFO_FIM ou até a aceitação da \`main\` passar no [celular]): \`$(tr '\n' ' ' <<< "$specs")\`. Não bloqueia a publicação. Falha no projeto computador, ou em spec desta PR, continua bloqueando.
<!-- fila:celular-info-$run -->"
  [ "$COMENTOU" = 1 ] || return 0
  comentarios_anotar "$pr" "<!-- fila:celular-info-$run -->"
}

# FALHA COMUM = AMBIENTE (CEO 18/10, presente; REGRA TEMPORÁRIA): as aceitações de PR nas vagas 0/2 falham em ~28 specs de
# ambiente (dados acumulados na vaga, "Sem acesso a esta empresa", "Invalid API key", timeouts) que NÃO são das PRs e
# falham igual em PRs diferentes; a main (vaga 1) passa, então a comparação-com-a-main não libera. Regra: para a aceitação
# vermelha de uma PR, cada spec que falhou TAMBÉM na aceitação de ≥2 OUTRAS PRs distintas nas últimas 6 h (qualquer vaga de
# PR) é AMBIENTE e não bloqueia. Continuam bloqueando: spec da PRÓPRIA PR (checado antes); qualquer falha que NÃO apareça em
# ≥2 outras PRs (inclui "dados insuficientes": < 2 outras PRs → nenhum spec alcança o limiar); falha ilegível; falha de
# setup/guarda (a PR nem rodou → sem spec); e LISTA TRUNCADA (Eng. Chefe 18/10): se o total que falhou (resumo "N failed")
# for MAIOR que o nº de specs nomeados que lemos, a lista é parcial → não dá pra concluir "todas comuns" → bloqueia
# (fail-closed). VALIDADE: até FALHA_COMUM_FIM; depois volta sozinha ao comportamento atual.
# FILA_FALHA_COMUM_CONTAGEM (linhas "spec<TAB>N<TAB>pr1,pr2") sobrescreve a contagem das OUTRAS PRs (para o gate).
FALHA_COMUM_FIM='2026-10-21T21:00:00Z'   # 21/10/2026 18:00 America/Sao_Paulo (BRT = UTC-3)
falha_comum_janela() { [ "${FILA_AGORA_EPOCH:-$(date -u +%s)}" -lt "$(date -u -d "$FALHA_COMUM_FIM" +%s)" ]; }
# LISTA COMPLETA pelo LOG do job (Eng. Chefe/CEO 18/10 — P3): as anotações do check-run são limitadas a 10; o log do job
# traz o relatório "list" do Playwright com TODAS as falhas numeradas ("  1) [celular] › e2e/x.spec.ts:10:7 › ...") e o
# resumo "  N failed". Ecoa, por job falho, uma linha "N<TAB>spec" por falha numerada (spec vazio = número sem arquivo
# legível) e uma "T<TAB>total" (vazio = resumo ilegível). Log ilegível/ausente → nenhuma linha T → quem chama bloqueia.
pos_log_limpo() {
  api "repos/$REPO/actions/jobs/$1/logs" 2>/dev/null \
    | sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g; s/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z //'
}
# Fonte 1 (19/10): a anotação única PW-FALHAS-COMPLETAS que a aceitação publica (aceitacao-pr.yml › scripts/merge/anotar-falhas-completas.cjs):
# "total=N" + uma linha por teste que falhou (arquivo do spec ou "?"). O log do job dá 404 com o token da fila (run da 03:13 de 19/10:
# total='?' numeradas=0 em 25 PRs); a anotação é o mesmo canal que pos_specs_falhos já lê. Mesmo formato de saída do log: N<TAB>spec e T<TAB>total.
pos_anot_falhas() {
  api "repos/$REPO/check-runs/$1/annotations" --paginate \
    --jq '.[] | select((.title // "") == "PW-FALHAS-COMPLETAS") | (.message // "")' 2>/dev/null \
    | awk '
      NR == 1 { achou = 1 }
      /^total=/ { t = substr($0, 7); next }
      /^[[:space:]]*$/ { next }
      { s = ($0 ~ /^e2e\/[A-Za-z0-9_.\/-]+\.spec\.ts$/) ? $0 : ""; print "N\t" s }
      END { if (achou) print "T\t" (t ~ /^[0-9]+$/ ? t : "") }'
}
pos_log_falhas() {
  local run=$1 jid anot
  for jid in $(api "repos/$REPO/actions/runs/$run/jobs" --jq '.jobs[] | select(.conclusion=="failure") | .id' 2>/dev/null); do
    anot=$(pos_anot_falhas "$jid" || true)
    if [ -n "$anot" ]; then printf '%s\n' "$anot"; continue; fi
    { pos_log_limpo "$jid" || true; } | awk '
      /^[[:space:]]*[0-9]+\) / { s = ""; if (match($0, /e2e\/[A-Za-z0-9_.\/-]+\.spec\.ts/)) s = substr($0, RSTART, RLENGTH); print "N\t" s }
      /^[[:space:]]*[0-9]+ failed[[:space:]]*$/ { t = $1 }
      END { print "T\t" t }'
  done
}
# Para a PR $1: ecoa "spec<TAB>N<TAB>pr1,pr2,…" — N = nº de OUTRAS PRs distintas (≠ $1) cuja aceitação FALHOU naquele spec
# nas últimas 6 h. Lê os runs do aceitacao-pr.yml que falharam na janela, mapeia run→PR e junta os specs falhos (anotações,
# técnica da #2677). Os pares (spec,PR) são calculados UMA vez por rodada e cacheados em $TMPF.
falha_comum_contagem() {
  local this=$1
  if [ "${FILA_FALHA_COMUM_CONTAGEM+x}" = x ]; then printf '%s\n' "$FILA_FALHA_COMUM_CONTAGEM" | sed '/^$/d'; return 0; fi
  falha_comum_janela || return 0
  local pares="$TMPF/falha-comum-pares" desde rid created hsha prn
  if [ ! -f "$pares" ]; then
    desde=$(( ${FILA_AGORA_EPOCH:-$(date -u +%s)} - 6*3600 ))
    while read -r rid created hsha; do
      [ -n "$rid" ] || continue
      [ "$(date -u -d "$created" +%s 2>/dev/null || echo 0)" -ge "$desde" ] || break   # runs vêm do mais recente p/ o mais antigo
      prn=$(api "repos/$REPO/commits/$hsha/pulls" --jq '.[0].number // empty' 2>/dev/null || true)
      [ -n "$prn" ] || continue
      { pos_specs_falhos "$rid" || true; pos_log_falhas "$rid" | awk -F'\t' '$1=="N" && $2!="" {print $2}'; } | sort -u \
        | while IFS= read -r s; do [ -n "$s" ] && printf '%s\t%s\n' "$s" "$prn"; done
    done < <(api "repos/$REPO/actions/workflows/aceitacao-pr.yml/runs?status=completed&per_page=80" \
               --jq '.workflow_runs[] | select(.conclusion=="failure") | "\(.id)\t\(.created_at)\t\(.head_sha)"' 2>/dev/null) \
      | sort -u > "$pares"
  fi
  awk -F'\t' -v this="$this" '$2!=this{prs[$1]=prs[$1]","$2; c[$1]++} END{for(s in c){sub(/^,/,"",prs[s]); print s"\t"c[s]"\t"prs[s]}}' "$pares"
}
# Comenta UMA vez por run na PR $1 as falhas tratadas como AMBIENTE. $2 = linhas "spec (também em #prs)", $3 = run da aceitação.
comentar_falha_comum() {
  local pr=$1 lista=$2 run=$3
  comentarios_tem "$pr" "<!-- fila:falha-comum-$run -->" && return 0
  comentar "$pr" "Fila de merge: a aceitação desta PR está vermelha, mas **todas** as falhas são de **ambiente** — cada uma falhou também em **≥2 outras PRs** nas últimas 6 h (regra temporária CEO 18/10, vale até $FALHA_COMUM_FIM):
$(printf '%s' "$lista" | sed '/^$/d; s/^/- /')
Não bloqueia a publicação. Falha só desta PR, spec da própria PR, ou que não apareça em ≥2 outras PRs, continua bloqueando. (Registro de plantão no log da fila.)
<!-- fila:falha-comum-$run -->"
  [ "$COMENTOU" = 1 ] || return 0
  comentarios_anotar "$pr" "<!-- fila:falha-comum-$run -->"
}

# REGIME DE CONSTRUÇÃO (CEO 19/10) — REDE DE SEGURANÇA: antes de dispensar a suíte de uma PR elegível, a fila confere se a
# ÚLTIMA aceitacao-main (vaga 1, suíte real) está VERDE. Se não estiver verde OU não for legível, o regime DESLIGA nesta
# rodada (toda elegível volta a exigir a suíte) e a fila REGISTRA o aviso. SEM subshell: `log` escreve direto (stderr +
# sumário + snapshot), para o aviso não se perder (se isto rodasse dentro de $(...), o aviso iria para o valor capturado).
# Resultado cacheado por rodada em REGIME_MAIN_OK. FILA_REGIME_MAIN (sim|nao) sobrescreve a leitura (para o gate).
regime_main_ok() {
  if [ -z "${REGIME_MAIN_OK:-}" ]; then
    local conc=''
    if [ -n "${FILA_REGIME_MAIN:-}" ]; then
      [ "$FILA_REGIME_MAIN" = sim ] && conc=success || conc=nao
    else
      local rid
      for rid in $(api "repos/$REPO/actions/workflows/aceitacao-main.yml/runs?branch=main&status=completed&per_page=10" --jq '.workflow_runs[].id' 2> /dev/null || true); do
        conc=$(api "repos/$REPO/actions/runs/$rid/jobs" --jq '[.jobs[]|select(.name=="aceitacao-main")|.conclusion]|first // empty' 2> /dev/null || true)
        [ -n "$conc" ] && break
      done
    fi
    REGIME_MAIN_OK=$([ "$conc" = success ] && echo sim || echo nao)
    [ "$REGIME_MAIN_OK" = sim ] || log "REGIME DE CONSTRUÇÃO DESLIGADO nesta rodada: a última aceitacao-main (vaga 1) não está verde/legível (conclusão='${conc:-ilegível}') — as PRs elegíveis voltam a exigir a suíte (rede de segurança, CEO 19/10)"
  fi
  [ "$REGIME_MAIN_OK" = sim ]
}
# Comenta UMA vez por run as falhas tratadas como informativas pelo regime. $2 = specs (um por linha), $3 = run da aceitação.
comentar_regime() {
  local pr=$1 lista=$2 run=$3
  comentarios_tem "$pr" "<!-- fila:regime-$run -->" && return 0
  comentar "$pr" "Fila de merge: **regime de construção** (CEO 19/10, revisão semanal, vale até $REGIME_FIM). Esta PR é elegível (sem migration e sem núcleo) e a última aceitacao-main (vaga 1) está verde, então a **suíte completa é informativa** — não bloqueia. Falhas observadas:
$(printf '%s' "$lista" | sed '/^$/d; s/^/- /')
Continuam obrigatórios: gates, guarda de funções, réguas, compilação, preview e, se sensível, o MERGE AUTORIZADO do revisor. **Spec da própria PR continua bloqueando.**
<!-- fila:regime-$run -->"
  [ "$COMENTOU" = 1 ] || return 0
  comentarios_anotar "$pr" "<!-- fila:regime-$run -->"
}

# Verificação de checks do commit de cabeça. $2 = rapida | revisada. Ecoa: ok | esperar:<motivo> | vermelho:<motivo>
estado_checks() {
  local sha=$1 via=${2:-revisada} so_docs=${3:-0} n=${4:-} regime_disp=${5:-0} acc_quar=0 base_main falhos quar_novos linhas pend verm canc acc esgotou id vercel_ok bp acc_conc acc_url acc_run proprios
  linhas=$(api "repos/$REPO/commits/$sha/check-runs?per_page=100" --paginate \
    --jq '.check_runs[] | select(.name != "fila") | [.name, .status, (.conclusion // "-"), .details_url] | @tsv')
  # REGRA DO TESTE PRÓPRIO (CEO 16/10): dentro da janela da aceitação revisada (#2665) a aceitação é informativa — MAS se um
  # spec que FALHOU na aceitação é da PRÓPRIA PR (arquivo e2e/*.spec.ts que ela criou/alterou), NÃO publica. Specs de outras
  # áreas seguem informativos. (A #2506 entrou com o próprio spec vermelho e só foi pega pelo @pos, travando 24 PRs.)
  if [ "$via" = revisada ] && aceitacao_dispensada && [ -n "$n" ]; then
    acc_conc=$(awk -F'\t' '$1 == "aceitacao" {print $3}' <<< "$linhas" | tail -1)
    acc_url=$(awk -F'\t' '$1 == "aceitacao" {print $4}' <<< "$linhas" | tail -1)
    if [ "$acc_conc" = failure ] && [ -n "$acc_url" ]; then
      acc_run=$(sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' <<< "$acc_url")
      if [ -n "$acc_run" ]; then
        # specs que falharam na aceitação (anotações, técnica da #2677) ∩ specs e2e que a PR tocou
        proprios=$(comm -12 <(pos_specs_falhos "$acc_run") <(pr_specs_proprios "$n"))
        [ -z "$proprios" ] || { echo "vermelho:spec da própria PR falhando: $(tr '\n' ' ' <<< "$proprios")"; return; }
      fi
    fi
  fi
  # QUARENTENA DE JORNADAS (CEO 17/10): aceitação vermelha FORA da janela (a dentro já é informativa). Spec da própria PR
  # bloqueia; se TODO spec falho está na quarentena → a aceitação vira informativa + P1 ao dono; qualquer spec fora da
  # lista (falha NOVA) ou falha ilegível → segue bloqueando como sempre.
  if [ "$via" = revisada ] && ! aceitacao_dispensada && [ -n "$n" ]; then
    acc_conc=$(awk -F'\t' '$1 == "aceitacao" {print $3}' <<< "$linhas" | tail -1)
    acc_url=$(awk -F'\t' '$1 == "aceitacao" {print $4}' <<< "$linhas" | tail -1)
    acc_run=$(sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' <<< "$acc_url")
    if [ "$acc_conc" = failure ] && [ -n "$acc_run" ]; then
      falhos=$(pos_specs_falhos "$acc_run")
      proprios=$(comm -12 <(printf '%s\n' "$falhos" | sed '/^$/d') <(pr_specs_proprios "$n"))
      [ -z "$proprios" ] || { echo "vermelho:spec da própria PR falhando: $(tr '\n' ' ' <<< "$proprios")"; return; }
      if [ -n "$falhos" ]; then
        quar_novos=$(comm -23 <(printf '%s\n' "$falhos") <(quarentena_specs))
        if [ -n "$quar_novos" ] && baseline_main_ativa; then
          # o que sobrou também falha na última aceitação da main? (comparação com a main, CEO 17/10)
          base_main=$(baseline_main_specs)
          if [ -n "$base_main" ] && [ -z "$(comm -23 <(printf '%s\n' "$quar_novos") <(printf '%s\n' "$base_main"))" ]; then
            acc_quar=1
            log "#$n: aceitação vermelha só com falhas que a main também tem ($(tr '\n' ' ' <<< "$quar_novos")) — não bloqueia (CEO 17/10)" >&2
            comentar_herdadas_main "$n" "$quar_novos" "$acc_run" >&2
          fi
        fi
        if [ -z "$quar_novos" ]; then
          acc_quar=1
          log "#$n: aceitação vermelha só com specs em quarentena ($(tr '\n' ' ' <<< "$falhos")) — não bloqueia (CEO 17/10)" >&2
          p1_quarentena "$n" "$falhos" "$acc_run" >&2
        fi
      fi
    fi
  fi
  # FALHA COMUM = AMBIENTE (CEO 18/10, regra temporária): aceitação vermelha cujas falhas são TODAS comuns a ≥2 outras PRs
  # (últimas 6 h) → ambiente, não bloqueia. Spec da própria PR bloqueia; qualquer falha fora de ≥2 outras PRs, ilegível ou
  # de setup bloqueia (fail-closed: fica acc_quar=0 e o caminho normal reprova a aceitação vermelha).
  if [ "$via" = revisada ] && ! aceitacao_dispensada && [ "$acc_quar" != 1 ] && [ -n "$n" ] && falha_comum_janela; then
    acc_conc=$(awk -F'\t' '$1 == "aceitacao" {print $3}' <<< "$linhas" | tail -1)
    acc_url=$(awk -F'\t' '$1 == "aceitacao" {print $4}' <<< "$linhas" | tail -1)
    acc_run=$(sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' <<< "$acc_url")
    if [ "$acc_conc" = failure ] && [ -n "$acc_run" ]; then
      falhos=$(pos_specs_falhos "$acc_run")
      proprios=$(comm -12 <(printf '%s\n' "$falhos" | sed '/^$/d') <(pr_specs_proprios "$n"))
      [ -z "$proprios" ] || { echo "vermelho:spec da própria PR falhando: $(tr '\n' ' ' <<< "$proprios")"; return; }
      if [ -n "$falhos" ]; then
        local contagem restantes amb_lines info n_out prs spec total nomeados numerados logf
        # LISTA COMPLETA PELO LOG (P3, CEO 18/10): as anotações do check-run têm teto de 10; a lista vem do LOG do job
        # (falhas numeradas do relatório do Playwright). Só classifica como ambiente se o TOTAL do resumo "N failed"
        # estiver legível E for igual ao nº de falhas numeradas lidas E todas tiverem arquivo de spec. Log ilegível,
        # incompleto, total ausente ou divergente → bloqueia (fail-closed).
        logf=$(pos_log_falhas "$acc_run" || true)
        total=$(awk -F'\t' '$1=="T" { if ($2 == "") ruim = 1; soma += $2; achou = 1 } END { if (achou && !ruim) print soma }' <<< "$logf")
        numerados=$(awk -F'\t' '$1=="N"' <<< "$logf" | wc -l | tr -d ' ')
        nomeados=$(awk -F'\t' '$1=="N" && $2!=""' <<< "$logf" | wc -l | tr -d ' ')
        falhos=$(awk -F'\t' '$1=="N" && $2!="" {print $2}' <<< "$logf" | sort -u)
        proprios=$(comm -12 <(printf '%s\n' "$falhos" | sed '/^$/d') <(pr_specs_proprios "$n"))
        [ -z "$proprios" ] || { echo "vermelho:spec da própria PR falhando: $(tr '\n' ' ' <<< "$proprios")"; return; }
        if [ -z "$total" ] || [ "$total" -eq 0 ] || [ "$total" -ne "$numerados" ] || [ "$numerados" -ne "$nomeados" ]; then
          log "#$n: aceitação vermelha sem lista COMPLETA de falhas no log (total='${total:-?}' numeradas=$numerados com spec=$nomeados) — bloqueia (fail-closed, P3 18/10)" >&2
        else
          contagem=$(falha_comum_contagem "$n")
          restantes=""; amb_lines=""
          while IFS= read -r spec; do
            [ -n "$spec" ] || continue
            info=$(awk -F'\t' -v s="$spec" '$1==s{print; exit}' <<< "$contagem")
            n_out=$(cut -f2 <<< "$info"); prs=$(cut -f3 <<< "$info")
            if [ -n "$info" ] && [ "${n_out:-0}" -ge 2 ] 2>/dev/null; then
              amb_lines+="$spec (também em $(sed 's/\([0-9][0-9]*\)/#\1/g' <<< "$prs"))"$'\n'
            else
              restantes+="$spec"$'\n'
            fi
          done <<< "$falhos"
          restantes=$(printf '%s' "$restantes" | sed '/^$/d')
          if [ -z "$restantes" ] && [ -n "$amb_lines" ]; then
            acc_quar=1
            log "#$n: aceitação vermelha só com falhas de AMBIENTE (comuns a ≥2 outras PRs nas últimas 6 h) — não bloqueia (CEO 18/10 · registro de plantão): $(tr '\n' ' ' <<< "$amb_lines")" >&2
            comentar_falha_comum "$n" "$amb_lines" "$acc_run" >&2
          fi
        fi
      fi
    fi
  fi
  # REGIME DE CONSTRUÇÃO (CEO 19/10, regra temporária até REGIME_FIM): PR ELEGÍVEL (sem migration e sem núcleo; a elegibilidade
  # e a rede de segurança da main verde são decididas no laço, que só passa regime_disp=1 quando valem). Aqui a SUÍTE COMPLETA
  # é dispensada (acc_quar=1 → sai do cálculo de pendentes/vermelhos e a fila NÃO espera o job). Continua obrigatório: spec da
  # PRÓPRIA PR bloqueia (abaixo); gates/guardas/réguas/compilação/preview e, se sensível, o MERGE AUTORIZADO (fora daqui).
  if [ "$regime_disp" = 1 ] && [ "$acc_quar" != 1 ] && [ -n "$n" ]; then
    acc_conc=$(awk -F'\t' '$1 == "aceitacao" {print $3}' <<< "$linhas" | tail -1)
    acc_url=$(awk -F'\t' '$1 == "aceitacao" {print $4}' <<< "$linhas" | tail -1)
    acc_run=$(sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' <<< "$acc_url")
    if [ "$acc_conc" = failure ] && [ -n "$acc_run" ]; then
      falhos=$(pos_specs_falhos "$acc_run")
      proprios=$(comm -12 <(printf '%s\n' "$falhos" | sed '/^$/d') <(pr_specs_proprios "$n"))
      [ -z "$proprios" ] || { echo "vermelho:spec da própria PR falhando: $(tr '\n' ' ' <<< "$proprios")"; return; }
      acc_quar=1
      log "#$n: REGIME DE CONSTRUÇÃO — elegível (sem migration, sem núcleo; main verde): suíte informativa, não bloqueia (CEO 19/10): $(tr '\n' ' ' <<< "$falhos")" >&2
      comentar_regime "$n" "$falhos" "$acc_run" >&2
    else
      # aceitação verde/pulada/pendente/ausente: dispensada de qualquer forma (a fila não espera o job)
      acc_quar=1
      log "#$n: REGIME DE CONSTRUÇÃO — elegível (sem migration, sem núcleo; main verde): aceitação (${acc_conc:-ausente}) dispensada, não espera o job (CEO 19/10)" >&2
    fi
  fi
  # [CELULAR] INFORMATIVO (CEO 17/10, regra temporária): vermelho só no [celular], sem spec da própria PR → não bloqueia
  if [ "$via" = revisada ] && ! aceitacao_dispensada && [ "$acc_quar" != 1 ] && [ -n "$n" ] && celular_info_janela; then
    acc_conc=$(awk -F'\t' '$1 == "aceitacao" {print $3}' <<< "$linhas" | tail -1)
    acc_url=$(awk -F'\t' '$1 == "aceitacao" {print $4}' <<< "$linhas" | tail -1)
    acc_run=$(sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' <<< "$acc_url")
    if [ "$acc_conc" = failure ] && [ -n "$acc_run" ]; then
      falhos=$(pos_specs_falhos "$acc_run")
      proprios=$(comm -12 <(printf '%s\n' "$falhos" | sed '/^$/d') <(pr_specs_proprios "$n"))
      [ -z "$proprios" ] || { echo "vermelho:spec da própria PR falhando: $(tr '\n' ' ' <<< "$proprios")"; return; }
      if [ -n "$falhos" ] && [ -z "$(pos_specs_falhos_desktop "$acc_run")" ] && celular_main_falhando; then
        acc_quar=1
        log "#$n: aceitação vermelha só no [celular] ($(tr '\n' ' ' <<< "$falhos")) — informativa, não bloqueia (CEO 17/10)" >&2
        comentar_celular_info "$n" "$falhos" "$acc_run" >&2
      fi
    fi
  fi
  # ESTEIRA CONTÍNUA / NOVO MODELO (CEO 22/10, sessão ao vivo): a suíte 'gates' (100+ checagens estáticas de
  # scripts/gates/, que "sempre trava em lugar diferente") SAI do caminho de bloqueio nas DUAS vias. Continuam
  # bloqueando os guardas críticos FOCADOS e confiáveis (check_fn_guards/RLS, check_menu, check_migrations) e o
  # preview (build real da Vercel). 'gates' segue rodando e aparecendo — informativo, não segura o merge; a
  # verificação pesada é pós-merge (aceitação da main + reverter-automatico). Gate: check-vercel-build.ts.
  linhas=$(awk -F'\t' '$1 != "gates"' <<< "$linhas")
  # PROVA DA MIGRATION (prova-migration-pr.yml, #8315, CEO 09/12 18:51): nasceu INFORMATIVA — "só vira OBRIGATÓRIO depois
  # de 2 dias verdes (quem liga a proteção é o CEO)". Mas a fila tratava o check "prova" como qualquer outro e o vermelho
  # dele (gpg #8341, pooler #8355, esquema restaurado incompleto — "erp_ajuda_campo does not exist") segurou ~28 PRs com
  # migration na noite de 09→10/12. Até o CEO ligar (PROVA_BLOQUEIA=1, variável do repositório), sai do cálculo.
  [ "${PROVA_BLOQUEIA:-0}" = 1 ] || linhas=$(awk -F'\t' '$1 != "prova"' <<< "$linhas")
  # META-CHECKS DA PRÓPRIA ESTEIRA (CEO 22/10, sessão ao vivo): a própria 'fila' posta um check-run que a concorrência
  # CANCELA (checks cancelados são normais quando uma rodada substitui a anterior); 'acionar'/'etiquetar'/'varredura'/
  # 'liberar-reserva' e o comentário da Vercel são automações, não portões de qualidade. Nenhum deles pode segurar o
  # merge — senão a fila trava na PRÓPRIA marca cancelada (era o que segurava TODAS as PRs). Saem do cálculo de
  # pendentes/vermelhos/cancelados. Continuam bloqueando: preview (build real), check_fn_guards/menu/migrations, aceitação.
  linhas=$(awk -F'\t' '$1 !~ /^(fila|acionar|etiquetar|varredura|liberar-reserva|Vercel Preview Comments)$/' <<< "$linhas")
  # via rápida SEMPRE, e via revisada DENTRO DA JANELA (CEO 15/10): tira a aceitação do cálculo de pendentes/vermelhos/cancelados
  if [ "$via" = rapida ] || aceitacao_dispensada || [ "$acc_quar" = 1 ]; then linhas=$(awk -F'\t' -v re="$ACEITACAO_INFORMATIVA" '$1 !~ re' <<< "$linhas"); fi
  pend=$(awk -F'\t' '$2 != "completed" {print $1}' <<< "$linhas" | sort -u | paste -sd, -)
  verm=$(awk -F'\t' '$3 ~ /^(failure|timed_out|action_required|startup_failure|stale)$/ {print $1}' <<< "$linhas" | sort -u | paste -sd, -)
  # conserto-esteira (09/12): com `concurrency: cancel-in-progress` por PR nos workflows de PR, dois eventos no MESMO SHA
  # (ex.: synchronize + reopened do reacende) deixam um run "cancelled" ao lado do que completou. Cancelado só conta se o
  # check NÃO tem outro run no mesmo SHA (verde/vermelho/rodando já decidem acima) — senão a fila re-rodaria à toa.
  canc=$(awk -F'\t' '$3 == "cancelled" {c[$1] = c[$1] "\n" $4; next} {outro[$1] = 1} END {for (k in c) if (!(k in outro)) print c[k]}' <<< "$linhas" \
           | sed -nE 's#.*/actions/runs/([0-9]+).*#\1#p' | sort -u)
  [ -z "$verm" ] || { echo "vermelho:check vermelho: $verm"; return; }
  [ -z "$pend" ] || { echo "esperar:checks rodando: $pend"; return; }
  if [ -n "$canc" ]; then
    esgotou=0
    for id in $canc; do rerodar "$id" >&2 || esgotou=1; done
    # run cancelado que já gastou as 3 tentativas nunca vai completar: sai da fila com motivo (era "re-disparado" eterno, 12/10)
    [ "$esgotou" = 1 ] && { echo "vermelho:check cancelado 3 vezes seguidas (use /re-rodar ou empurre um commit)"; return; }
    echo "esperar:check cancelado re-disparado"; return
  fi
  # gates (scripts/gates/): INFORMATIVO desde o novo modelo (CEO 22/10) — já retirado de 'linhas' acima, não bloqueia
  # nenhuma via. Os guardas críticos focados (check_fn_guards, check_menu, check_migrations) seguem no cálculo de
  # pend/verm acima, e o preview (Vercel) logo abaixo; a suíte completa é julgada pós-merge na aceitação da main.
  # PR só de .md/docs/.github não tem preview nem aceitação (Ignored Build Step): basta checks + gates
  [ "$so_docs" = 1 ] && { echo ok; return; }
  # aceitação (preview): na via REVISADA tem de existir e estar verde (ou dispensada pela triagem) — salvo DENTRO da janela (CEO 15/10)
  if [ "$via" = revisada ] && ! aceitacao_dispensada && [ "$acc_quar" != 1 ]; then
    acc=$(awk -F'\t' '$1 == "aceitacao" {print $3}' <<< "$linhas" | tail -1)
    case "$acc" in success|skipped|neutral) ;; '') echo "esperar:aceitação (preview) ainda não rodou"; return;; *) echo "vermelho:aceitação $acc"; return;; esac
  fi
  # COMPILAÇÃO (CEO 10/11, custo da Vercel): o `next build` SAIU do preview da Vercel (desligado em
  # scripts/vercel-ignore.mjs) e roda no GitHub Actions (build-pr.yml → check "build-pr"), de graça. O check "build-pr"
  # já entra no cálculo geral de pendentes/vermelhos acima (pendente = espera; failure = vermelho); aqui exigimos que ele
  # EXISTA e esteja verde — como se exigia o preview da Vercel. Preview pulado ("Canceled by Ignored Build Step") nunca
  # contou e segue sem contar. TRANSIÇÃO: aceita também um preview REAL da Vercel já verde (head antigo, aberto antes
  # desta mudança, que ainda não ganhou o build-pr — ao sincronizar com a main ele passa a ter o build-pr). Gate:
  # check-vercel-build.ts.
  # build-pr verde se QUALQUER invocação do build-pr.yml concluiu `success` nesta SHA. Duas check-runs "build-pr"
  # podem coexistir no mesmo commit (uma real `success` e uma `skipped` do caminho pulado): o antigo `tail -1` pegava a
  # ÚLTIMA da lista da API e às vezes caía na `skipped`, segurando a PR para SEMPRE (drenagem travada — #5170, 15/11).
  # Qualquer success já prova que compilou.
  if awk -F'\t' '$1 == "build-pr" && $3 == "success" { ok = 1 } END { exit ok ? 0 : 1 }' <<< "$linhas"; then echo ok; return; fi
  vercel_ok=$( { api "repos/$REPO/commits/$sha/status" --jq '.statuses[] | select(.context | startswith("Vercel"))
                   | if (.state == "success" and ((.description // "") | test("cancel|ignor"; "i"))) then "pending" else .state end' 2> /dev/null
                 awk -F'\t' '$1 ~ /^Vercel/ {print $3}' <<< "$linhas"; } | sort -u)
  grep -qx success <<< "$vercel_ok" && { echo ok; return; }
  echo "esperar:compilação (build-pr) ainda não rodou"; return
}

# (CEO 30/11) OK de SÓCIO do banco vale como autorização. Ecoa "nome · em" e retorna 0 se há decisão APROVADA de sócio
# em erp_pr_aprovacao cujo patch-id casa com o CONTEÚDO ATUAL (pid/pid_cru). A fonte da verdade é o BANCO (usuário
# logado no ERP), NUNCA só o texto do comentário (todos os comentários saem da mesma conta do GitHub). Sem
# SUPABASE_URL/SERVICE_KEY → 1 (nunca libera; igual ao resto da fila que fala com o banco).
autorizacao_socio() {
  local n=$1 pid=$2 pid_cru=$3 resp psoc nome em
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 1
  resp=$(curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/fn_pr_aprovacao_valida" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
    -H 'Content-Type: application/json' -d "{\"p_pr\": $n}" 2> /dev/null || true)
  [ -n "$resp" ] || return 1
  while IFS=$'\t' read -r psoc nome em; do
    [ -n "$psoc" ] || continue
    autorizacao_casa "$psoc" "$pid" "$pid_cru" && { echo "$nome · $em"; return 0; }
  done < <(jq -r '.[]? | [.patch_id, .aprovado_nome, .aprovado_em] | @tsv' <<< "$resp" 2> /dev/null)
  return 1
}
# FRENTE B: existe ALGUMA aprovação de sócio no banco para a PR (de qualquer conteúdo)? Barato (1 chamada, sem patch-id).
# Só serve para NÃO descartar cedo; quem decide se ela vale para o conteúdo atual continua sendo autorizacao_socio.
tem_aprovacao_socio_banco() {
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 1
  local resp
  resp=$(curl -fsS --max-time 15 -X POST "$SUPABASE_URL/rest/v1/rpc/fn_pr_aprovacao_valida" \
    -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
    -H 'Content-Type: application/json' -d "{\"p_pr\": $1}" 2> /dev/null) || return 0   # erro → não descarta (fail-safe)
  [ "$(jq -r 'if type == "array" then length else 1 end' <<< "$resp" 2> /dev/null || echo 1)" != 0 ]
}
# Atalho a partir do nº da PR (calcula o patch-id e consulta o banco). Usado no desvio do `nao-publicar`.
tem_ok_socio() {
  local n=$1 base pid pid_cru
  [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_ROLE_KEY:-}" ] || return 1
  git fetch -q origin "pull/$n/head:refs/fila/pr-$n" --force 2> /dev/null || true
  base=$(git merge-base origin/main "refs/fila/pr-$n" 2> /dev/null || true); [ -n "$base" ] || return 1
  pid=$(patch_id_estavel "$base" "refs/fila/pr-$n" || true); pid_cru=$(patch_id_cru "$base" "refs/fila/pr-$n" || true)
  [ -n "$pid" ] || return 1
  autorizacao_socio "$n" "$pid" "$pid_cru"
}

# Saída cedo da revisada (FRENTE B): há ALGUM comentário cuja 1ª linha é MERGE AUTORIZADO #N do revisor ou FORA DA LISTA?
# Ecoa sim | nao | erro (comentários ilegíveis). O jq lê a lista INTEIRA (-s) e responde true/false: sem grep -q no pipe.
sinal_autorizacao() {
  local n=$1 r
  comentarios_baixar "$n" || { echo erro; return 0; }
  r=$(jq -rs --arg n "$n" 'any(.[]; type == "string"
        and (split("\n")[0] | test("^(MERGE AUTORIZADO #" + $n + " — gilberto-revisor|FORA DA LISTA DE REVISÃO)")))' \
      "$TMPF/c-$n" 2> /dev/null) || { echo erro; return 0; }
  case "$r" in true) echo sim;; false) echo nao;; *) echo erro;; esac
}
# FRENTE B (ajuste da #8302): patch-id da autorização do REVISOR que vale hoje — as MESMAS regras do autorizacao() abaixo
# (1ª linha "MERGE AUTORIZADO #N — gilberto-revisor · patch-id …" ou "FORA DA LISTA DE REVISÃO" mais recente). A autorização
# em cache fica PRESA a este patch-id: se o comentário que vale mudar, a classificação é recalculada.
pid_aut_comentario() {
  local n=$1 corpo fora
  corpo=$(comentarios "$n" | jq -rs --arg re "^MERGE AUTORIZADO #$n — gilberto-revisor · patch-id [0-9a-f]{8,40}([ \\t\\r]*|[:\\s].*)\$" \
    '[.[] | select((contains("<!-- fila:") | not) and (startswith("Fila de merge:") | not) and (split("\n")[0] | test($re)))] | last // empty | split("\n")[0]')
  fora=$(comentarios "$n" | jq -rs --arg n "$n" \
    '[.[] | select((contains("<!-- fila:") | not) and (startswith("Fila de merge:") | not)
        and (split("\n")[0] | test("^(MERGE AUTORIZADO #" + $n + " — gilberto-revisor|FORA DA LISTA DE REVISÃO|AJUSTES ANTES DO MERGE|AGUARDANDO ENG\\. CHEFE)")))]
      | last // empty | split("\n")[0] | select(test("^FORA DA LISTA DE REVISÃO — pode mergear.*\\(patch-id [0-9a-f]{8,40}\\)[ \\t\\r]*$"))')
  [ -n "$fora" ] && corpo=$fora
  grep -oE 'patch-id[: ]+[0-9a-f]{8,40}' <<< "$corpo" | tail -1 | grep -oE '[0-9a-f]{8,40}$' || true
}

# (c) autorização pelo conteúdo. Ecoa: ok | vermelho:<motivo>. Vale o MERGE AUTORIZADO do gilberto-revisor OU o OK de
# sócio no banco (CEO 30/11) — qualquer um casando com o patch-id do conteúdo atual.
autorizacao() {
  local n=$1 pid pid_cru corpo pid_aut base socio fora
  git fetch -q origin "pull/$n/head:refs/fila/pr-$n" --force
  # CEO 16/10 16:45: patch-id ESTÁVEL à renumeração de migration (scripts/merge/patch-id-lib.sh); o cru entra só para
  # autorizações antigas. PR sem patch-id calculável é dita, nunca pulada em silêncio.
  base=$(git merge-base origin/main "refs/fila/pr-$n" 2> /dev/null || true)
  [ -n "$base" ] || { echo "vermelho:não consegui calcular o patch-id (sem merge-base com a main) — a fila tenta de novo no próximo commit"; return; }
  pid=$(patch_id_estavel "$base" "refs/fila/pr-$n" || true); pid_cru=$(patch_id_cru "$base" "refs/fila/pr-$n" || true)
  [ -n "$pid" ] || { echo "vermelho:não consegui calcular o patch-id do conteúdo (diff vazio ou falha do git) — a fila tenta de novo no próximo commit"; return; }
  # só vale comentário cuja PRIMEIRA linha é exatamente a autorização do revisor; aviso da fila (marca escondida ou
  # "Fila de merge:") cita o texto mas nunca conta (todos os comentários saem da mesma conta do GitHub)
  corpo=$(comentarios "$n" | jq -rs --arg re "^MERGE AUTORIZADO #$n — gilberto-revisor · patch-id [0-9a-f]{8,40}([ \\t\\r]*|[:\\s].*)\$" \
    '[.[] | select((contains("<!-- fila:") | not) and (startswith("Fila de merge:") | not) and (split("\n")[0] | test($re)))] | last // empty | split("\n")[0]')
  # CEO 16/10: "FORA DA LISTA DE REVISÃO — pode mergear … (patch-id <hex>)" também libera, com as MESMAS travas (primeira
  # linha, sem marca da fila, patch-id que casa com o conteúdo atual) e só se for o comentário MAIS RECENTE do revisor
  # (um AJUSTES ANTES DO MERGE / AGUARDANDO ENG. CHEFE depois dele cancela; AJUSTES nunca libera).
  fora=$(comentarios "$n" | jq -rs --arg n "$n" \
    '[.[] | select((contains("<!-- fila:") | not) and (startswith("Fila de merge:") | not)
        and (split("\n")[0] | test("^(MERGE AUTORIZADO #" + $n + " — gilberto-revisor|FORA DA LISTA DE REVISÃO|AJUSTES ANTES DO MERGE|AGUARDANDO ENG\\. CHEFE)")))]
      | last // empty | split("\n")[0] | select(test("^FORA DA LISTA DE REVISÃO — pode mergear.*\\(patch-id [0-9a-f]{8,40}\\)[ \\t\\r]*$"))')
  [ -n "$fora" ] && corpo=$fora
  if [ -n "$corpo" ]; then
    pid_aut=$(grep -oE 'patch-id[: ]+[0-9a-f]{8,40}' <<< "$corpo" | tail -1 | grep -oE '[0-9a-f]{8,40}$' || true)
    if [ -n "$pid_aut" ] && autorizacao_casa "$pid_aut" "$pid" "$pid_cru"; then echo ok; return; fi
  fi
  # sem MERGE AUTORIZADO válido para o conteúdo atual → vale o OK de sócio do banco (CEO 30/11). O log vai para o stderr
  # (o stdout é lido como "ok"/"vermelho:..." por quem chama autorizacao).
  if socio=$(autorizacao_socio "$n" "$pid" "$pid_cru"); then
    echo "fila: #$n autorizada por OK de sócio ($socio)" >&2
    echo ok; return
  fi
  [ -n "$corpo" ] || { echo "vermelho:PR sensível ($SENSIVEL) sem a autorização do revisor nem OK de sócio para o conteúdo atual"; return; }
  [ -n "$pid_aut" ] || { echo "vermelho:a autorização do revisor não traz o identificador do conteúdo — o revisor repete após rodar \`scripts/merge/patch-id.sh $n\`"; return; }
  echo "vermelho:o conteúdo mudou depois da autorização do revisor (e sem OK de sócio para o conteúdo atual) — exige nova revisão"
}

# ITEM 2 (CEO 02/12) — CI QUE NÃO DISPAROU → a fila reacende. Um `git push` de SESSÃO (do Code) NÃO gera o evento
# `pull_request`, então build-pr/check-migrations podem NUNCA rodar e a PR fica presa em "ainda não rodou" para sempre
# (hoje 12 PRs). Quando a fila vê a PR Ready SEM o build-pr e o head tem mais de REACENDE_IDADE_MIN (20) min, faz
# close+reopen pela API (o evento do PAT reacende build-pr E check-migrations — AMBOS rodam em `reopened`). Guardas:
#  · 1× por SHA PERSISTENTE entre rodadas (marca de comentário <!-- fila:reacende-$sha -->; $TMPF é por-rodada e não serve);
#  · teto REACENDE_MAX (3) por rodada; · idade >= 20 min (dá tempo de o CI disparar sozinho, se fosse disparar);
#  · REABRE com retry — NUNCA deixa a PR fechada (se o reopen falhar, erro alto + intervenção, não repete). so_docs não
#    chega aqui (estado_checks devolve ok antes do build-pr). Ecoa 0 quando reacendeu; 1 em qualquer guarda (segue a fila).
REACENDE_MAX=${REACENDE_MAX:-3}
REACENDE_IDADE_MIN=${REACENDE_IDADE_MIN:-20}
reacendidos=0
reacender_ci_parado() {
  local n=$1 sha=$2 criado idade_s tent ok=0 agora
  # 1× por SHA, PERSISTENTE entre rodadas: a marca vive na PR (não em $TMPF, que é recriado a cada rodada → evita loop de close/reopen)
  if comentarios_tem "$n" "<!-- fila:reacende-$sha -->"; then
    log "#$n: build-pr não disparou, mas já reacendi este commit (${sha:0:7}) — espera o CI do reopen"; return 1
  fi
  [ "$reacendidos" -lt "$REACENDE_MAX" ] || { log "#$n: build-pr não disparou, mas já reacendi $reacendidos nesta rodada (teto $REACENDE_MAX) — próxima rodada"; return 1; }
  criado=$(api "repos/$REPO/commits/$sha" --jq '.commit.committer.date' 2> /dev/null || true)
  [ -n "$criado" ] || { log "#$n: não li a data do head $sha para decidir o reacende — segue"; return 1; }
  agora=$(date -u +%s)
  idade_s=$(( agora - $(date -u -d "$criado" +%s 2> /dev/null || echo "$agora") ))
  if [ "$idade_s" -lt $((REACENDE_IDADE_MIN * 60)) ]; then
    log "#$n: build-pr ainda não rodou, mas o head tem $((idade_s / 60)) min (< $REACENDE_IDADE_MIN) — ainda pode disparar sozinho, espera"; return 1
  fi
  api -X PATCH "repos/$REPO/pulls/$n" -f state=closed > /dev/null 2>&1 || { log "#$n: não consegui fechar para reacender o CI — segue"; return 1; }
  sleep 2
  for tent in 1 2 3 4; do api -X PATCH "repos/$REPO/pulls/$n" -f state=open > /dev/null 2>&1 && { ok=1; break; }; sleep $((tent * 2)); done
  [ "$ok" = 1 ] || { log "::error::#$n: FECHEI mas NÃO consegui REABRIR no reacende do CI — REABRA MANUALMENTE a PR $n"; echo "::error::fila: #$n fechada e não reaberta (reacende) — intervenção humana"; return 1; }
  reacendidos=$((reacendidos + 1))
  comentar "$n" "🔄 **Fila de merge:** o CI (build-pr/check-migrations) não havia disparado no commit \`${sha:0:7}\` — um \`git push\` de sessão não gera o evento \`pull_request\`. Reabri a PR (close+reopen) para reacender os checks.
<!-- fila:reacende-$sha -->"
  log "#$n: CI não havia disparado (head $((idade_s / 60)) min) — close+reopen reacendeu ($reacendidos/$REACENDE_MAX)"
  return 0
}

git fetch -q origin main
MAIN0=$(git rev-parse origin/main)   # main do INÍCIO da rodada: o `atras` é medido contra ela, não contra a main viva
                                     # (que muda a cada merge do lote). Assim a PR em dia no começo não vira "atrás" sozinha.
echo "## Fila de merge" >> "$SUMARIO"

# Válvula da cota da API (CEO 08/10): a fila agora olha TODAS as PRs Ready a cada rodada e o mesmo PAT serve o
# /re-rodar e o vigia. Com pouca cota, a rodada não roda (o próximo evento depois da renovação retoma) — nunca esgota.
COTA_MINIMA=${COTA_MINIMA:-1000}
cota=$(api rate_limit --jq '.resources.core.remaining' 2> /dev/null || echo 99999)
if [ "${cota:-0}" -lt "$COTA_MINIMA" ]; then log "cota da API baixa ($cota < $COTA_MINIMA): rodada adiada até a renovação"; exit 0; fi

# candidatas: TODA PR aberta, não-draft, na main, do próprio repositório (a label fila-merge é opcional). Draft e PR de
# outro repositório ficam de fora em silêncio. Ordem de entrada: label fila-merge; senão a última vez que ficou Ready;
# senão a criação da PR.
# A lista já traz draft, labels, SHA e título: sem uma chamada por PR para isso (cota da API).
api "repos/$REPO/pulls?state=open&base=main&per_page=100" --paginate \
    --jq ".[] | select(.draft == false and .head.repo.full_name == \"$REPO\") | tojson" > "$TMPF/lista"
# FRENTE B — PR PARADA: SAÍDA ANTECIPADA BARATA, SEM MUDAR A PR (Eng. Chefe 09/12, ajuste da #8302 — opção b). NADA vira
# rascunho: mudar o estado da PR de outro Code é decisão do CEO, e PR autorizada "parada" quase sempre só está esperando
# a vez (as 4 medidas em 09/12 tinham MERGE AUTORIZADO; uma era NR-23). PR Ready criada há mais de FILA_INATIVA_DIAS (14)
# dias, sem commit do autor nem comentário fora da fila nesse prazo, é avaliada A FUNDO no máximo 1× a cada
# FILA_PARADA_REAVALIAR_MIN (30) min — nas outras rodadas sai cedo, sem as contas caras. Volta a ser avaliada na hora
# quando há EVENTO: commit, etiqueta ou comentário (muda o updated_at da PR) ou mudança no estado da main (último run do
# deploy-migrations ou do @pos — a PR autorizada que espera a vez é avaliada assim que a main libera). Não contam como
# atividade: o merge da main que a fila faz no ramo, a renumeração e os avisos da fila. Nunca saem cedo: conserto-main,
# legislação (RD-107/RADAR, NR-, eSocial, NF-e, NFS-e, SPED, Reforma no título) e a FILA_FRENTE. Custo: a conferência
# de atividade (2 chamadas) só para PR antiga, no máximo FILA_INATIVA_MAX (15) por rodada, com o resultado em cache.
FILA_INATIVA_DIAS=${FILA_INATIVA_DIAS:-14}
FILA_INATIVA_MAX=${FILA_INATIVA_MAX:-15}
FILA_PARADA_REAVALIAR_MIN=${FILA_PARADA_REAVALIAR_MIN:-30}
if [ "$FILA_INATIVA_DIAS" -gt 0 ] 2> /dev/null && [ -n "$CACHE" ]; then
  agora_ep=${FILA_AGORA_EPOCH:-$(date -u +%s)}; limite_ep=$((agora_ep - FILA_INATIVA_DIAS * 86400)); conferidas=0; : > "$TMPF/paradas"
  # estado da main (as MESMAS leituras do estado_main, que reaproveita o cache da rodada): muda → reavalia as paradas
  estado_main_fp=$( { api_rodada "repos/$REPO/actions/workflows/deploy-migrations.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.id) \(.status) \(.conclusion)"';
                      api_rodada "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&per_page=1" --jq '.workflow_runs[0] | "\(.id) \(.status) \(.conclusion)"'; } 2> /dev/null | tr '\n' ' ')
  while read -r linha; do
    n=$(jq -r .number <<< "$linha")
    [ "$(date -u -d "$(jq -r .created_at <<< "$linha")" +%s 2> /dev/null || echo "$agora_ep")" -lt "$limite_ep" ] || continue
    jq -e '(.labels | map(.name) | index("conserto-main")) != null or (((.title // "") + " " + (.body // "")) | test("RD-?107|RADAR"; "i")) or ((.title // "") | test("\\bNR-?[0-9]|e-?Social|NF-?e|NFS-?e|NFC-?e|SPED|Reforma"; "i"))' <<< "$linha" > /dev/null 2>&1 && continue
    grep -qw "$n" <<< "${FILA_FRENTE:-8280 8284 8286 8281 6453 7421 7497 7535 7537 7538 7542}" && continue
    ativa_ate=$(cache_ler "ativ-$n" || true)
    [ -n "$ativa_ate" ] && [ "$ativa_ate" -gt "$agora_ep" ] 2> /dev/null && continue
    fp="$(jq -r '.updated_at + "|" + .head.sha' <<< "$linha")|$estado_main_fp"
    parada=$(cache_ler "parada-$n" || true)   # "<fingerprint>\t<última avaliação a fundo (epoch)>"
    if [ -z "$parada" ]; then
      [ "$conferidas" -lt "$FILA_INATIVA_MAX" ] || continue
      conferidas=$((conferidas + 1))
      ult_commit=$(api "repos/$REPO/pulls/$n/commits?per_page=100" --paginate \
        --jq '.[] | select((.commit.message | test("^(Merge branch .main. into|Merge remote-tracking branch .origin/main.|fila: renumera)")) | not) | .commit.committer.date' 2> /dev/null | sort | tail -1) || continue
      ult_coment=$(api "repos/$REPO/issues/$n/comments?per_page=100" --paginate \
        --jq '.[] | select((.body | contains("<!-- fila:") or test("^(Fila de merge|[^A-Za-z]{0,4}\\*\\*Fila de merge)")) | not) | .created_at' 2> /dev/null | sort | tail -1) || continue
      ult=$(printf '%s\n%s\n%s\n' "$ult_commit" "$ult_coment" "$(jq -r .created_at <<< "$linha")" | sed '/^$/d' | sort | tail -1)
      ult_ep=$(date -u -d "$ult" +%s 2> /dev/null || echo "$agora_ep")
      if [ "$ult_ep" -ge "$limite_ep" ]; then cache_gravar "ativ-$n" "$((ult_ep + FILA_INATIVA_DIAS * 86400))"; continue; fi
      cache_gravar "parada-$n" "$fp	$agora_ep"   # parada: avaliada a fundo NESTA rodada
      log "#$n: parada desde ${ult:0:10} (> $FILA_INATIVA_DIAS dias sem commit do autor nem comentário) — avaliada a fundo agora; depois, 1× a cada $FILA_PARADA_REAVALIAR_MIN min ou a cada evento"
      continue
    fi
    fp_ant=${parada%%	*}; ult_aval=${parada##*	}
    if [ "$fp_ant" != "$fp" ] || [ $((agora_ep - ${ult_aval:-0})) -ge $((FILA_PARADA_REAVALIAR_MIN * 60)) ]; then
      cache_gravar "parada-$n" "$fp	$agora_ep"   # evento (PR ou main mudou) ou venceu: avalia a fundo nesta rodada
      continue
    fi
    echo "$n" >> "$TMPF/paradas"
    log "#$n: parada (> $FILA_INATIVA_DIAS dias), sem evento desde a última avaliação a fundo — pula as contas caras nesta rodada (reavalia em até $FILA_PARADA_REAVALIAR_MIN min ou no próximo evento)"
  done < "$TMPF/lista"
  if [ -s "$TMPF/paradas" ]; then
    jq -c --slurpfile fora <(jq -R 'tonumber' "$TMPF/paradas" | jq -s .) 'select(.number as $x | ($fora[0] | index($x)) | not)' "$TMPF/lista" > "$TMPF/lista.ativa"
    mv "$TMPF/lista.ativa" "$TMPF/lista"
  fi
fi
fila=$(while read -r linha; do
    n=$(jq -r .number <<< "$linha"); t=
    if jq -e --arg l "$LABEL" '.labels | map(.name) | index($l)' <<< "$linha" > /dev/null; then
      t=$(api "repos/$REPO/issues/$n/events?per_page=100" --paginate \
          --jq ".[] | select(.event == \"labeled\" and .label.name == \"$LABEL\") | .created_at" | tail -1)
    fi
    echo "${t:-$(jq -r .created_at <<< "$linha")} $n"
  done < "$TMPF/lista" | sort | awk '{print $2}')
[ -n "$fila" ] || { log "fila vazia"; exit 0; }
# Prioridade (CEO 23/10, cliente FC Pisos/Diego — Hub pra terça): a VIA EXPRESSA DO HUB vai na frente de TUDO — toda PR
# com a label 'hub' (não só as de hoje; vale para as próximas ondas conforme ficarem prontas). Depois a FILA_PRIORIDADE
# fixa (FC/FCR #2100) e o resto por ordem de entrada. A label 'hub' também dá via rápida e lote aditivo mais abaixo
# (CEO: "sem trava nenhuma; reauditamos depois") — só as travas ESTRUTURAIS ficam (gates/build/deploy).
# FRIOESTE PRIMEIRO (CEO 03/12 07:19 — cliente Frioeste, reuniões agora; Eng. Chefe a183e9bc): lista fixa de PRs NO
# CÓDIGO (variável, sem evento de label), ANTES de hub e prioridade. Só REORDENA — a PR continua exigindo MERGE
# AUTORIZADO (se revisada), gates, build/preview e aceitação; NÃO libera via rápida, NÃO mexe em crítica-solo nem
# patch-id. PR já publicada some da fila sozinha. Ajuste a lista aqui (ou via env FILA_FRENTE) conforme a ordem do CEO.
# RD-107 PRIMEIRO (CEO 05/12 INEGOCIÁVEL; P0 CEO 07/12 08:23 "a fila NÃO prioriza PR de lei"): item de legislação/norma
# vem na FRENTE de TUDO (a0 — só perde para main vermelha). PR cujo TÍTULO ou CORPO contém "RD-107" ou "RADAR". Só
# REORDENA — continua exigindo MERGE AUTORIZADO (se revisada), gates, build/preview, aceitação e as regras de migration
# (crítica-solo, patch-id, versão única); NÃO libera via rápida nem lote aditivo. "Regra de prioridade sem código na fila
# = regra que não existe" (lição da esteira). Desligar: FILA_RD107=0.
FILA_RD107=${FILA_RD107:-1}
# CEO 11/12 18:56 ("a prioridade máxima é atender às legislações vigentes; termine a parte de legislação primeiro"):
# além de RD-107/RADAR no título/corpo, conta como legislação o TÍTULO com norma/obrigação legal (a mesma família do
# "nunca sai cedo": NR-, eSocial, NF-e/NFS-e/NFC-e, SPED, Reforma, RTC/IBS/CBS, NT 20xx, Decreto, Portaria, SINIEF,
# Ajuste, RENAVE, PGDAS, CONTRAN, LGPD, EC nnn). PR de legislação parada há horas atrás de PR comum foi o que travou
# as NR-1 #8584/#8593 (autorizadas às 10:36, ainda na fila às 18:56).
_rd107=''; [ "$FILA_RD107" = 1 ] && for rn in $fila; do jq -e --argjson rn "$rn" 'select(.number==$rn) | (((.title // "") + " " + (.body // "")) | test("RD-?107|RADAR"; "i")) or ((.title // "") | test("\\bNR-?[0-9]|e-?Social|NF-?e|NFS-?e|NFC-?e|SPED|Reforma|\\bRTC\\b|\\bIBS\\b|\\bCBS\\b|\\bNT 20[0-9][0-9]|Decreto|Portaria|SINIEF|\\bAjuste\\b|RENAVE|PGDAS|CONTRAN|LGPD|\\bEC [0-9]"; "i"))' "$TMPF/lista" >/dev/null 2>&1 && _rd107="$_rd107 $rn"; done
# CHAMADOS DA AGÊNCIA PILOTO P&M NA FRENTE (CEO 10/12 06:47): #8280 (#14617), #8284 (#14616/#14618), #8286 (#14613), #8281 (#14622).
FILA_FRENTE=${FILA_FRENTE:-'8280 8284 8286 8281 6453 7421 7497 7535 7537 7538 7542'}
_frente=''; for f in $FILA_FRENTE; do grep -qw "$f" <<< "$fila" && ! grep -qw "$f" <<< "$_rd107" && _frente="$_frente $f"; done
_hub=''; for hn in $fila; do grep -qw "$hn" <<< "$_rd107" && continue; grep -qw "$hn" <<< "$_frente" && continue; jq -e --argjson hn "$hn" 'select(.number==$hn)|.labels|map(.name)|index("hub")' "$TMPF/lista" >/dev/null 2>&1 && _hub="$_hub $hn"; done
# Prioridade SEM bypass (CEO 29/11 07:56, FOCO P&M — "veja por que a esteira está vazia"): a label 'prioridade' coloca a
# PR logo DEPOIS das 'hub' e ANTES do resto, SEM nenhuma outra exceção. Diferente de 'hub', NÃO libera via rápida nem lote
# aditivo (via/aditiva seguem presas a n_hub, mais abaixo) — a PR continua exigindo MERGE AUTORIZADO, gates e aceitação.
# Só reordena. (PR já na frente por 'frente' ou 'hub' não reconta aqui.)
_prioridade=''; for pn in $fila; do grep -qw "$pn" <<< "$_frente" && continue; grep -qw "$pn" <<< "$_hub" && continue; grep -qw "$pn" <<< "$_rd107" && continue; jq -e --argjson pn "$pn" 'select(.number==$pn)|.labels|map(.name)|index("prioridade")' "$TMPF/lista" >/dev/null 2>&1 && _prioridade="$_prioridade $pn"; done
FILA_PRIORIDADE=${FILA_PRIORIDADE:-'2100'}
_prio=''; for p in $FILA_PRIORIDADE; do grep -qw "$p" <<< "$fila" && ! grep -qw "$p" <<< "$_rd107" && ! grep -qw "$p" <<< "$_frente" && ! grep -qw "$p" <<< "$_hub" && ! grep -qw "$p" <<< "$_prioridade" && _prio="$_prio $p"; done
_resto=''; for q in $fila; do grep -qw "$q" <<< "$_rd107" || grep -qw "$q" <<< "$_frente" || grep -qw "$q" <<< "$_hub" || grep -qw "$q" <<< "$_prioridade" || grep -qw "$q" <<< "$FILA_PRIORIDADE" || _resto="$_resto $q"; done
fila=$(echo $_rd107 $_frente $_hub $_prioridade $_prio $_resto)
log "fila: $(echo $fila | sed 's/\([0-9]*\)/#\1/g')"
gravar_ordem_fila "$fila" "$_frente" || true

# próxima versão de migration > $1 (piso), com os 2 últimos dígitos $2 (faixa do agente); timestamp do momento (UTC).
# TETO RD-52 (CEO 29/11, consertos #6577/#6595): a versão escolhida NUNCA pode passar do limite do check:migrations
# (now+2d). Se o piso (última da main) já está perto/acima do teto, não dá para gerar versão válida — devolve vazio
# (status 1) e quem chama RECUSA com aviso, em vez de gerar versão no futuro que trava o deploy-migrations.
proxima_versao() {
  local piso=$1 ss=$2 t cand limite now piso_epoch
  limite=$(date -u -d '+2 days' +%Y%m%d%H%M%S)
  now=$(date -u +%s)
  # começa no MAIOR entre agora e o instante do piso, para não iterar minuto a minuto desde agora quando o piso está no
  # futuro (o teto abaixo encerra em O(1) nesse caso, em vez de varrer meses de minutos).
  piso_epoch=$(date -u -d "${piso:0:4}-${piso:4:2}-${piso:6:2} ${piso:8:2}:${piso:10:2}:${piso:12:2}" +%s 2> /dev/null || echo "$now")
  t=$(( now > piso_epoch ? now : piso_epoch ))
  while :; do
    cand="$(date -u -d "@$t" +%Y%m%d%H%M)$ss"
    [ "$cand" -gt "$limite" ] && return 1   # passaria do teto now+2d antes de superar o piso: não há versão válida
    [ "$cand" -gt "$piso" ] && break
    t=$((t + 60))
  done
  echo "$cand"
}

# Detecção PURA das migrations da PR que precisam renumerar (testada pelo gate check-fila-colisao-main.ts).
# Entradas: $1 = última versão da main (ult_main, 14 díg); $2 = TODAS as versões (14 díg) presentes nos ARQUIVOS da
# main (uma por linha); stdin = JSON dos arquivos da PR (como a API .../pulls/N/files). Saída: nomes de arquivo (sem o
# prefixo supabase/migrations/) que precisam renumerar, um por linha.
# Dois critérios (UNIÃO):
#   (a) versão <= ult_main  — a régua de sempre (migration abaixo da última da main).
#   (b) COLISÃO EXATA: a versão já existe num ARQUIVO da main — mesmo que > ult_main (incidente 30/11 10:01: #6775/#6801
#       entraram com 20261202060045, versão já usada por pm_pauta_ajuda_pecas_finais; o git/trees da main veio stale e o
#       critério (a) escapou). Dobrar a colisão exata no conjunto de renumeração fecha o buraco sem afrouxar nada.
detectar_renumeracao() {
  local ult="$1" mains="$2"
  jq -r --arg u "$ult" --argjson mv "$(printf '%s\n' "$mains" | jq -R 'select(length>0)' | jq -s 'map(.[0:14])')" '
    .[]
    | select(.status == "added" and (.filename | test("^supabase/migrations/[0-9]{14}_")))
    | (.filename | ltrimstr("supabase/migrations/")) as $f
    | ($f[0:14]) as $v
    | select(($v <= $u) or (($mv | index($v)) != null))
    | $f
  '
}

# Renomeia (commit no ramo da PR, pela API de conteúdo) as migrations NOVAS da PR com versão <= a última da main.
# Retorna 0 se renumerou (a PR segue no próximo commit) e 1 se não pôde (quem chama recusa como antes). Não renumera se
# outro arquivo da PR cita a versão antiga (gate/spec que lê a migration pelo nome): aí a decisão é de quem fez a PR.
renumerar_migrations() {
  local n=$1 pj=$2 ult=$3 baixas=$4 via=$5 ref head tree tree_novo commit piso f v rest novo c fsha lista='' resumo='' entradas='[]'
  ref=$(jq -r .head.ref <<< "$pj"); head=$(jq -r .head.sha <<< "$pj"); piso=$ult
  { [ -n "$head" ] && [ "$head" != null ]; } || return 1
  # Eng. Chefe 10/12 (inanição por renumeração): a PR da FILA_FRENTE renumerada ganha FOLGA de 30 min acima do piso.
  # Sem folga, cada aditiva que publica enquanto os checks da frente rodam de novo (~15 min) leva a "última da main" para
  # cima da versão recém-renumerada e a frente é renumerada outra vez (#8280: 3 vezes em 3,5 h, sem publicar). Com folga,
  # as próximas ~30 renumerações/aditivas ficam ABAIXO dela. Respeita o teto RD-52 (now+2d): sem espaço, usa o piso normal.
  if grep -qw "$n" <<< "${FILA_FRENTE:-}"; then
    local piso_folga piso_ep
    piso_ep=$(date -u -d "${piso:0:4}-${piso:4:2}-${piso:6:2} ${piso:8:2}:${piso:10:2}:${piso:12:2} UTC" +%s 2> /dev/null) || piso_ep=''
    piso_folga=''; [ -n "$piso_ep" ] && piso_folga=$(date -u -d "@$((piso_ep + 1800))" +%Y%m%d%H%M%S)
    if [ -n "$piso_folga" ] && [ "$piso_folga" -lt "$(date -u -d '+2 days -5 minutes' +%Y%m%d%H%M%S)" ]; then
      log "#$n está na FILA_FRENTE: renumera com folga de 30 min acima da última da main ($piso → $piso_folga)"; piso=$piso_folga
    fi
  fi
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    v=${f:0:14}
    if api "repos/$REPO/pulls/$n/files" --paginate | jq -e --arg v "$v" --arg f "supabase/migrations/$f" '.[] | select(.filename != $f and ((.patch // "") | contains($v)))' > /dev/null; then
      log "#$n: outro arquivo da PR cita a versão $v: não renumero sozinha"; return 1
    fi
  done <<< "$baixas"
  # CEO 09/11 (corte de build da Vercel): UM commit só, com o rename (árvore nova = nome novo + nome antigo removido,
  # mesmo blob). O par PUT+DELETE pelo contents gerava 2 commits = 2 builds de preview por renumeração. Base é o head da
  # PR (`pj`) e a ref avança sem force: se a branch andou no meio, o PATCH recusa e a rodada não renumera nada.
  tree=$(api "repos/$REPO/git/commits/$head" --jq .tree.sha) || return 1
  { [ -n "$tree" ] && [ "$tree" != null ]; } || return 1
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    v=${f:0:14}; rest=${f:15}
    novo=$(proxima_versao "$piso" "${v:12:2}") || { log "#$n: NÃO renumero — piso $piso perto do teto RD-52 (now+2d); versão válida não cabe. Recuso e aviso em vez de gerar versão no futuro (consertos #6577/#6595)."; return 1; }
    piso=$novo
    c=$(api "repos/$REPO/contents/supabase/migrations/$f?ref=$head") || return 1
    fsha=$(jq -r .sha <<< "$c")   # sha do BLOB: o conteúdo não muda, só o nome do arquivo
    { [ -n "$fsha" ] && [ "$fsha" != null ]; } || return 1
    entradas=$(jq --arg nw "supabase/migrations/${novo}_$rest" --arg old "supabase/migrations/$f" --arg b "$fsha" \
      '. + [{path: $nw, mode: "100644", type: "blob", sha: $b}, {path: $old, mode: "100644", type: "blob", sha: null}]' <<< "$entradas") || return 1
    lista="$lista
- \`${v}_$rest\` → \`${novo}_$rest\`"
    resumo="$resumo ${v} → ${novo};"
  done <<< "$baixas"
  tree_novo=$(jq -n --arg base "$tree" --argjson t "$entradas" '{base_tree: $base, tree: $t}' \
    | api -X POST "repos/$REPO/git/trees" --input - --jq .sha) || return 1
  { [ -n "$tree_novo" ] && [ "$tree_novo" != null ]; } || return 1
  commit=$(jq -n --arg m "fila: renumera migration(s) acima da última da main $ult (conteúdo idêntico):$resumo" \
    --arg t "$tree_novo" --arg p "$head" '{message: $m, tree: $t, parents: [$p]}' \
    | api -X POST "repos/$REPO/git/commits" --input - --jq .sha) || return 1
  { [ -n "$commit" ] && [ "$commit" != null ]; } || return 1
  jq -n --arg s "$commit" '{sha: $s}' | api -X PATCH "repos/$REPO/git/refs/heads/$ref" --input - > /dev/null || return 1
  log "#$n: migration(s) renumerada(s) pela fila (1 commit:$resumo)"
  # Eng. Chefe 02/11: a renumeração só troca o NOME do arquivo (conteúdo idêntico — e esta função recusa acima se outro
  # arquivo cita a versão). O patch-id ESTÁVEL (patch-id-lib.sh normaliza supabase/migrations/<14 díg>_) NÃO muda, então
  # a autorização do revisor CONTINUA VALENDO (provado em check-fila-patchid-estavel). Por isso NÃO tiramos/recolocamos a
  # etiqueta nem pedimos nova revisão: fazer isso acordava o revisor à toa e devolvia a PR para a espera do revisor
  # (horário) — o ciclo que prendia dezenas de PRs com migration. Mudança REAL de conteúdo muda o patch-id e `autorizacao`
  # já exige nova revisão sozinha.
  comentar "$n" "🔢 **Fila de merge:** a migration desta PR estava com versão NÃO maior que a última da main (\`$ult\`); renumerei sozinha (commit no ramo, conteúdo idêntico):$lista

Os checks rodam de novo no commit novo.$([ "$via" = revisada ] && echo " **Via revisada: autorização mantida — só renumeração; o patch-id do conteúdo é estável, não precisa de nova revisão.**")"
  RENUM_PISO_FINAL=$piso   # último piso atribuído: a rodada reserva isto para a próxima PR com migration (Eng. Chefe 11/11)
  return 0
}

# Serialização de migration em 2 níveis (CEO 23/10 — escala no aditivo, cautela total no crítico):
#  - deploy_travado: o deploy-migrations da main NÃO está verde → segura TODAS as migrations (não dá para aplicar nada).
#  - critica_na_main: o @pos-migration de uma migration CRÍTICA (via revisada) está em andamento/vermelho → segura só as
#    OUTRAS migrations CRÍTICAS; a migration ADITIVA (via rápida) NÃO espera esse @pos (ela já é validada só pelo deploy +
#    auditor PDCA pós-publicação). Assim o aditivo ganha escala sem nunca afrouxar o crítico.
deploy_travado=0; critica_na_main=0
# Teto de PRs "da vez" em PREPARO ao mesmo tempo (CEO 09/10): atualizar com a main dispara preview/aceitação (~3 min/PR).
# Sem teto, a fila atualizava TODA PR verde atrás da main a cada push → dezenas de builds por publicação. Agora prepara só
# as próximas N da ordem; as demais esperam a vez (sem build) até uma da frente mergear.
# CONSERTO-ESTEIRA (Eng. Chefe 09/12, item 3620b90e — "esteira demorando para publicar"): a rodada das 17:04Z de 09/12
# gerou 28 commits novos em PRs (22 RENUMERAÇÕES de migration + 6 update-branch com mergeable=null) = 112 runs de CI de
# uma vez; fila e deploy ficaram QUEUED esperando runner. Agora TODO commit que a fila cria num ramo de PR (update-branch
# OU renumeração) gasta a MESMA vaga, o teto padrão cai para 2 (as próximas 1–2 a publicar) e nunca passa do teto do lote
# da rodada (LOTE_MAX, abaixo). "Em preparo" = PR da cabeça (autorizada ou via rápida) com checks RODANDO, nas duas vias.
ATUALIZA_NA_VEZ=${ATUALIZA_NA_VEZ:-2}
em_preparo=0
# mergeable=null quer dizer "o GitHub ainda está calculando" (a 1ª leitura depois de a main andar dispara o cálculo), NÃO
# conflito. Tratar null como "precisa atualizar" era o que fazia o update-branch em massa. A fila relê algumas vezes antes
# de decidir; só atualiza se continuar desconhecido (e dentro do teto) ou se for conflito (o update-branch então falha e a
# PR sai da rodada com o motivo, sem gerar CI).
MERGEAVEL_TENTATIVAS=${MERGEAVEL_TENTATIVAS:-3}
MERGEAVEL_ESPERA_S=${MERGEAVEL_ESPERA_S:-3}
mergeavel_de() {
  local n=$1 t=1 v
  while :; do
    v=$(api "repos/$REPO/pulls/$n" --jq '.mergeable' 2> /dev/null || true)
    case "$v" in true|false) echo "$v"; return;; esac
    [ "$t" -ge "$MERGEAVEL_TENTATIVAS" ] && { echo "${v:-null}"; return; }
    sleep "$MERGEAVEL_ESPERA_S"; t=$((t + 1))
  done
}
# LOTE (CEO 09/10): PR SEM migration publica em lote na mesma rodada (corta runs/builds de publicação). PR COM migration
# é UMA por rodada e encerra a rodada. merges = quantas já saíram no lote; LOTE_MAX = teto por rodada (teto de risco).
LOTE_MAX=${LOTE_MAX:-10}
# RITMO (CEO 15/10; teto subido para 30 em 23/10 — "produção máxima"): teto de publicações por hora. Conta as PRs já
# mergeadas na main na última hora (fail-open: erro de API/valor não-numérico = 0, a rodada segue). O teto protege contra
# enxurrada; com a via expressa do Hub + o backlog a drenar, 30/h acelera sem virar descontrole.
RITMO_MAX_HORA=${RITMO_MAX_HORA:-30}
pub_hora=${FILA_PUB_HORA:-$(api "search/issues?q=repo:$REPO+is:pr+is:merged+base:main+merged:>=$(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%SZ)" --jq '.total_count' 2>/dev/null || echo 0)}
[ "${pub_hora:-0}" -eq "${pub_hora:-0}" ] 2>/dev/null || pub_hora=0
disp_hora=$((RITMO_MAX_HORA - pub_hora))
if [ "$disp_hora" -le 0 ]; then log "ritmo: $pub_hora publicação(ões) na última hora (teto $RITMO_MAX_HORA/h): rodada adiada"; exit 0; fi
[ "$LOTE_MAX" -gt "$disp_hora" ] && LOTE_MAX=$disp_hora
# conserto-esteira (09/12): nunca prepara (update-branch/renumeração) mais PRs do que a rodada pode publicar.
[ "$ATUALIZA_NA_VEZ" -gt "$LOTE_MAX" ] && ATUALIZA_NA_VEZ=$LOTE_MAX
merges=0
# LOTE DE MIGRATIONS INDEPENDENTES (CEO 16/10): numa rodada publica até LOTE_MIG_MAX PRs COM migration, desde que
# INDEPENDENTES entre si (scripts/merge/migrations-independentes.ts; qualquer dúvida → 1 por rodada, como antes).
# O @pos-migration da main roda uma vez para o lote. LOTE_MIG_MAX=1 desliga (comportamento antigo).
# ESCALA NO ADITIVO, CAUTELA NO CRÍTICO (CEO 23/10): o teto geral do lote (LOTE_MIG_MAX) sobe para drenar o backlog de
# migrations ADITIVAS mais rápido; a migration CRÍTICA (via revisada) tem um teto PRÓPRIO (LOTE_MIG_CRIT_MAX).
# LOTE DE CRÍTICAS (CEO 01/11; teto revisto p/ 10 em CEO 25/11): a fila crítica chegou a 44 com vazão de 2-3/h (cada
# crítica saía sozinha e esperava ~20 min de @pos). O CEO aprovou batelar até LOTE_MIG_CRIT_MAX migrations CRÍTICAS
# BATELÁVEIS (não-SOLO) num MESMO @pos — padrão subiu de 5 para 10 (item B, CEO 25/11), para drenar o backlog crítico
# mais rápido. CARVE-OUT: as categorias perigosas demais (NR-36, fiscal, financeiro de cliente, RLS/permissão/LGPD) e
# qualquer conserto-main continuam SOZINHAS (1 por @pos) — classificador critica-solo.ts, viés de segurança (dúvida →
# SOLO). Se o @pos do lote falhar, o guardião (gilberto-esteira) BISSECTA: reverte metade, roda o @pos, repete até isolar
# a PR culpada, reverte só ela e republica as inocentes (procedimento no AGENTS.md / PROTOCOLO DE MAIN VERMELHA). Com 10,
# o pior caso da bissecção são ~4 rodadas de @pos para isolar a culpada (ceil(log2(10))). LOTE_MIG_CRIT_MAX=1 volta ao
# comportamento antigo (1 crítica por @pos).
# SO-DEMO (CEO 21/11 20:18): migration que SÓ mexe em empresa DEMO (toda escrita guardada por is_demo=true / ids
# b0700000-…) NÃO deve publicar SOZINHA só por cair no carve-out do critica-solo (travava a fila, 1 por @pos de ~45 min).
# O gilberto-revisor, DEPOIS de PROVAR na revisão profunda a guarda is_demo e a ausência de DDL de estrutura, põe a label
# `so-demo` (MERGE AUTORIZADO "SÓ-DEMO comprovado"). A fila então deixa a crítica BATELÁVEL (n_critica=1 mas n_critica_solo=0:
# entra no LOTE DE CRÍTICAS, espera o @pos), NUNCA aditiva/via-rápida. Backstop so-demo-batelavel.ts (viés p/ SOLO): mesmo
# com a label, mantém SOLO se o conteúdo toca risco máximo que is_demo não cobre (fiscal/NR-36/RLS/LGPD/Wealth-CVM) ou faz
# DDL de estrutura em objeto existente. Gate: check-fila-lote-critico.ts.
LOTE_MIG_MAX=${LOTE_MIG_MAX:-6}
LOTE_MIG_CRIT_MAX=${LOTE_MIG_CRIT_MAX:-10}   # item B (CEO 25/11): era 5; sobe p/ 10 (só críticas BATELÁVEIS; SOLO segue 1 por @pos)
# FRENTE D (CEO 08/12 21:59, caixa 34644ae5 · Eng. Chefe 744cc3b6) — atrás de vars.LOTE_CRITICAS_ATIVO, DESLIGADA por
# padrão (o Eng. Chefe liga depois de revisar). LIGADA: (1) o SOLO deixa de ser por CATEGORIA (critica-solo.ts) e passa a
# ser pelo que a migration FAZ (critica-solo-lote.ts: escrita em dado real fora de is_demo/catálogo, ou remoção/mudança de
# estrutura — DROP/ALTER TYPE/RENAME; dúvida → SOLO); (2) o lote de críticas bateláveis cai para LOTE_CRITICAS_MAX (5 — CEO 09/12 18:11; era 3)
# por @pos, que roda a suíte COMPLETA (migration crítica → escopo full); (3) @pos do lote VERMELHO → bisseção automática
# (bissecao-lote.ts: isola a culpada pela área ou devolve o plano em metades), comentada 1× por run e enviada ao guardião.
# DESLIGADA: nada muda (critica-solo.ts + LOTE_MIG_CRIT_MAX, como hoje).
LOTE_CRITICAS_ATIVO=${LOTE_CRITICAS_ATIVO:-0}
LOTE_CRITICAS_MAX=${LOTE_CRITICAS_MAX:-5}   # CEO 09/12 18:11: até 5 críticas por @pos (≤ LOTE_MIG_MAX 6; bisseção ≤ 3 rodadas)
[ "$LOTE_CRITICAS_ATIVO" = 1 ] && LOTE_MIG_CRIT_MAX=$LOTE_CRITICAS_MAX
lote_mig_n=0; lote_mig_crit_n=0; lote_mig_sqls=()
# Eng. Chefe 11/11: PISO de versão RESERVADO na rodada. A renumeração automática calcula a versão nova a partir da
# última da MAIN, mas a main NÃO reflete as versões que a própria rodada já atribuiu aos ramos de outras PRs. Logo duas
# PRs renumeradas na MESMA rodada recebiam a MESMA versão (incidente 20261113140220: #4606 e #4608 → db push pulou uma
# em silêncio e o deploy-migrations ficou vermelho). Agora cada renumeração incrementa sobre o MAIOR entre a última da
# main e as versões já reservadas nesta rodada; renumerar_migrations devolve o seu último piso em RENUM_PISO_FINAL.
piso_reservado_rodada=''
mkdir -p "$TMPF/mig"
# SQL das migrations da PR no SHA conferido → $TMPF/mig/<n>.sql (vazio/falha = dúvida na checagem de independência)
baixar_sql_migrations() {
  local n=$1 sha=$2 f c; : > "$TMPF/mig/$n.sql"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    c=$(api "repos/$REPO/contents/$f?ref=$sha" --jq .content 2> /dev/null | tr -d '\n' | base64 -d 2> /dev/null) || { : > "$TMPF/mig/$n.sql"; return 1; }
    [ -n "$c" ] || { : > "$TMPF/mig/$n.sql"; return 1; }
    printf '%s\n' "$c" >> "$TMPF/mig/$n.sql"
  done <<< "$(grep '^supabase/migrations/' <<< "$arquivos")"
}
for n in $fila; do
  pj=$(jq -c --argjson n "$n" 'select(.number == $n)' "$TMPF/lista")
  sha=$(jq -r .head.sha <<< "$pj"); titulo=$(jq -r .title <<< "$pj")
  # draft (pode ter virado draft depois da lista), outra base ou fork: fora, em silêncio
  [ "$(jq -r .draft <<< "$pj")" = false ] || { log "#$n é rascunho (draft): fora da fila"; continue; }
  [ "$(jq -r .base.ref <<< "$pj")" = main ] || { log "#$n não é para a main: fora da fila"; continue; }
  [ "$(jq -r .head.repo.full_name <<< "$pj")" = "$REPO" ] || { log "#$n é de fork: fora da fila"; continue; }
  # nao-publicar: a fila pula a PR e avisa UMA vez (CEO 08/10) — SALVO se houver OK de sócio para o conteúdo atual
  # (CEO 30/11: "o OK libera"). A entrega da bandeja já tira a label na aprovação; este desvio cobre a janela entre o
  # OK no ERP e a passada da bandeja.
  if jq -e --arg l "$NAO_PUBLICAR" '.labels | map(.name) | index($l)' <<< "$pj" > /dev/null; then
    if socio_npub=$(tem_ok_socio "$n"); then
      log "#$n tem $NAO_PUBLICAR, mas há OK de sócio para o conteúdo atual ($socio_npub): o OK libera (CEO 30/11) — segue na fila"
    else
      log "#$n tem a label $NAO_PUBLICAR: pulada"
      comentar_uma_vez "$n" "$NAO_PUBLICAR" "⏸️ **Fila de merge:** #$n tem a label \`$NAO_PUBLICAR\` — a fila não publica esta PR. Tire a label quando ela puder ser publicada."
      continue
    fi
  fi
  # conflito: a lista não traz o mergeable; aparece no update-branch (PR atrás da main) ou na recusa do merge
  # FRENTE B: PR revisada SEM NENHUM sinal de autorização (nenhum comentário cuja 1ª linha seja MERGE AUTORIZADO/FORA DA
  # LISTA do revisor, sem ceo-aprovado e sem aprovação de sócio no banco) sai AGORA, com o MESMO motivo e a MESMA marca
  # que a autorização daria lá embaixo — sem baixar arquivos, SQL nem rodar classificadores. hub segue a via expressa.
  if jq -e --arg l "$SENSIVEL" '.labels | map(.name) | index($l)' <<< "$pj" > /dev/null 2>&1 \
     && ! jq -e '.labels | map(.name) | (index("hub") != null or index("ceo-aprovado") != null)' <<< "$pj" > /dev/null 2>&1 \
     && sinal_aut=$(sinal_autorizacao "$n") && [ "$sinal_aut" != sim ]; then
    # comentários ilegíveis nesta rodada: NÃO conclui "sem autorização" (era o falso aviso da #7593) — tenta na próxima
    if [ "$sinal_aut" = erro ]; then log "#$n: comentários ilegíveis nesta rodada (API): fica para a próxima, sem aviso"; continue; fi
    if ! tem_aprovacao_socio_banco "$n"; then
      tirar_da_fila "$n" "PR sensível ($SENSIVEL) sem a autorização do revisor nem OK de sócio para o conteúdo atual" "$sha"; continue
    fi
  fi

  com_migration=0; so_docs=0; n_critica=0; autoriz_cache=''   # autoriz_cache (A, CEO 25/11): autorização calculada uma vez, reusada na via revisada (c)
  # VIA EXPRESSA DO HUB (CEO 23/10): label 'hub' = via rápida + lote aditivo, sem revisor nem serialização de crítica
  # ("sem trava nenhuma; reauditamos depois"). Só as travas estruturais ficam (deploy_travado, gates, build, independência).
  n_hub=0; jq -e '.labels | map(.name) | index("hub")' <<< "$pj" > /dev/null 2>&1 && n_hub=1
  # FRENTE B: a lista de arquivos de um head SHA nunca muda — cache entre rodadas
  if ! arquivos=$(cache_ler "arq-$sha"); then
    arquivos=$(api "repos/$REPO/pulls/$n/files" --paginate --jq '.[].filename')
    [ -n "$arquivos" ] && cache_gravar "arq-$sha" "$arquivos"
  fi
  grep -q '^supabase/migrations/' <<< "$arquivos" && com_migration=1
  # mesma regra do scripts/vercel-ignore.mjs: sem preview para PR só de .md/docs/.github
  grep -qvE '(\.md$|^docs/|^\.github/)' <<< "$arquivos" || so_docs=1
  # PR COM migration: deploy não-verde segura todas; @pos de crítica segura só críticas (aditiva segue); merge no lote
  # (merges>0: a main acabou de mudar — a migration vai na próxima rodada, contra a main já assentada/verde).
  # conserto do deploy vermelho da main (corrige_deploy_vermelho): não espera a main nem as outras migrations
  corrige_deploy=0
  [ "$com_migration" = 1 ] && corrige_deploy=$(corrige_deploy_vermelho "$n")
  [ "$corrige_deploy" = 1 ] && log "#$n só corrige migration que quebrou o deploy-migrations da main: não espera a main"
  # conserto do @pos-migration vermelho (corrige_pos_vermelho): conserto-main que destrava o @pos VERMELHO não é segurado
  # pelo @pos da crítica anterior (critica_na_main) — espelha o corrige_deploy acima. Só quando NÃO é conserto do deploy.
  corrige_pos=0
  [ "$com_migration" = 1 ] && [ "$corrige_deploy" = 0 ] && corrige_pos=$(corrige_pos_vermelho "$n" "$pj")
  [ "$corrige_pos" = 1 ] && log "#$n é conserto-main com o @pos-migration da main VERMELHO: publica para destravar o @pos (deadlock, espelha corrige_deploy_vermelho)"
  # lote de migrations já aberto nesta rodada: só entram outras migrations, e só se INDEPENDENTES das do lote
  if [ "$lote_mig_n" -gt 0 ] && [ "$com_migration" = 0 ]; then log "#$n (sem migration): espera a próxima rodada — há lote de migrations nesta"; continue; fi
  if [ "$com_migration" = 1 ] && [ "$corrige_deploy" = 0 ]; then
    # Crítica = tem a etiqueta SENSIVEL (o classificador de conteúdo, mais abaixo, é o backstop: migration crítica SEM
    # etiqueta é rotulada + pulada antes de mergear). Só o crítico é segurado pelo @pos de outra crítica; aditivo segue.
    # hub = tratado como ADITIVO (batela até LOTE_MIG_MAX, não conta no teto de crítica); o resto, SENSIVEL = crítica.
    [ "$n_hub" = 0 ] && jq -e --arg l "$SENSIVEL" '.labels | map(.name) | index($l)' <<< "$pj" > /dev/null 2>&1 && n_critica=1
    # FRENTE B: classificação (catálogo → criticidade → autorização → SOLO) em cache entre rodadas. A chave é o head SHA +
    # etiquetas + comentários + variável da Frente D: qualquer mudança recalcula. Só grava quando o resultado não depende
    # de algo que ainda pode chegar (n_critica=0, ou autorização ok).
    cls_hit=0
    cls_chave="cls-$sha-$(printf '%s|%s|%s' "$(jq -c '[.labels[].name] | sort' <<< "$pj")" "${LOTE_CRITICAS_ATIVO:-0}" "$(comentarios "$n" | md5sum | cut -c1-12)" | md5sum | cut -c1-16)"
    if [ "$n_critica" = 1 ] && cls_val=$(cache_ler "$cls_chave"); then
      read -r c_crit c_solo c_aut <<< "$cls_val"
      # autorização em cache só vale presa ao patch-id do comentário que autoriza HOJE (ok:<patch-id>); mudou → recalcula
      if [ "${c_aut#ok:}" = "$c_aut" ] || [ "${c_aut#ok:}" = "$(pid_aut_comentario "$n")" ]; then
        n_critica=$c_crit; n_critica_solo=$c_solo; autoriz_cache=''
        [ "${c_aut#ok:}" != "$c_aut" ] && autoriz_cache=ok
        cls_hit=1
        log "#$n: classificação da migration em cache (crítica=$n_critica solo=$n_critica_solo autorização=${autoriz_cache:-a conferir})"
      fi
    fi
    # SÓ CATÁLOGO não serializa (CEO 31/10 · Eng. Chefe): a etiqueta SENSIVEL pode vir de uma TELA (RD-95 "?", RD-98 p3)
    # enquanto a migration só grava texto de ajuda/metadado (INSERT em erp_ajuda_*/system_screens). Nesse caso a PR SEGUE
    # via REVISADA (a tela ainda precisa de MERGE AUTORIZADO), mas a migration batela como ADITIVA — não serializa o @pos.
    # Classificador puro e testado (migracao-catalogo.ts), viés de SEGURANÇA: qualquer dúvida → crítica (n_critica=1).
    if [ "$cls_hit" = 0 ] && [ "$n_critica" = 1 ]; then
      baixar_sql_migrations "$n" "$sha" || true
      if [ -s "$TMPF/mig/$n.sql" ] && [ "$(npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/migracao-catalogo.ts" "$TMPF/mig/$n.sql" 2> /dev/null | jq -r '.catalogo // false' 2> /dev/null)" = true ]; then
        n_critica=0
        log "#$n: etiqueta $SENSIVEL (tela), mas a migration só grava catálogo de ajuda/metadado — ADITIVA p/ serialização do @pos (segue via revisada p/ a tela)"
      fi
    fi
    # (A, CEO 25/11) "precisa de revisão" ≠ "migration crítica": a etiqueta $SENSIVEL vem de TELA/cálculo/área crítica, mas
    # a SERIALIZAÇÃO do @pos só precisa acontecer quando a MIGRATION é crítica. Para PR com MERGE AUTORIZADO VÁLIDO
    # (o revisor já olhou), a serialização é decidida pelo CONTEÚDO da migration (migracao-criticidade.ts → migracaoCritica,
    # a MESMA regra da etiqueta, + rede do dinheiro): migration ADITIVA (CREATE novo, CREATE OR REPLACE de função sem tocar
    # tabela crítica, GRANT/REVOKE, índice, FK, catálogo) batela como aditiva (gate = deploy verde, não espera o @pos);
    # DML/ALTER/DROP em objeto existente, RLS/policy existente, CREATE OR REPLACE VIEW, movimento de dinheiro → continua
    # crítica. VIÉS DE SEGURANÇA: sem autorização, SQL ilegível/sem conteúdo, ou saída não-"false" → fica crítica. A
    # autorização é cacheada (autoriz_cache) e reusada na via revisada (c) — sem 2ª chamada à API/git.
    if [ "$cls_hit" = 0 ] && [ "$n_critica" = 1 ]; then
      [ -s "$TMPF/mig/$n.sql" ] || baixar_sql_migrations "$n" "$sha" || true
      autoriz_cache=$(autorizacao "$n")
      # conserto-main é SEMPRE crítico e SOLO (tratado pela etiqueta no bloco de SOLO abaixo): NUNCA rebaixa, mesmo autorizado.
      if [ "$autoriz_cache" = ok ] && [ -s "$TMPF/mig/$n.sql" ] \
         && ! jq -e '.labels | map(.name) | index("conserto-main")' <<< "$pj" > /dev/null 2>&1 \
         && [ "$(npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/migracao-criticidade.ts" "$TMPF/mig/$n.sql" 2> /dev/null | jq -r 'if .critica == false then "nao" else "sim" end' 2> /dev/null)" = nao ]; then
        n_critica=0
        log "#$n: autorizada e migration ADITIVA pelo conteúdo (migracaoCritica) — batela como aditiva, não serializa o @pos (segue via revisada p/ a tela)"
      fi
    fi
    # CARVE-OUT do LOTE DE CRÍTICAS (CEO 01/11): migration crítica de categoria PERIGOSA (NR-36, fiscal, financeiro de
    # cliente, RLS/permissão/LGPD) e qualquer conserto-main publicam SOZINHAS (1 por @pos), fora do lote. Classificador
    # puro e testado (critica-solo.ts), viés de segurança: migration ilegível/dúvida → SOLO.
    [ "$cls_hit" = 1 ] || n_critica_solo=0
    if [ "$cls_hit" = 0 ] && [ "$n_critica" = 1 ]; then
      if jq -e '.labels | map(.name) | index("conserto-main")' <<< "$pj" > /dev/null 2>&1; then
        n_critica_solo=1
      else
        # alimenta o critica-solo.ts com: os caminhos NÃO-migration da PR (detecção por caminho: tela fiscal etc.) + o
        # SQL concatenado da(s) migration(s) no SHA conferido (mesma fonte do baixar_sql_migrations). Não consegui ler o
        # SQL → DÚVIDA → SOLO (viés de segurança, como o exige-via-revisada).
        [ -s "$TMPF/mig/$n.sql" ] || baixar_sql_migrations "$n" "$sha" || true
        if [ ! -s "$TMPF/mig/$n.sql" ]; then
          n_critica_solo=1
        else
          solo_b64=$(base64 -w0 < "$TMPF/mig/$n.sql" 2> /dev/null || base64 < "$TMPF/mig/$n.sql" 2> /dev/null | tr -d '\n')
          # FRENTE D: com LOTE_CRITICAS_ATIVO=1 o SOLO é decidido pelo que a migration FAZ (critica-solo-lote.ts); desligada, por categoria (como hoje)
          solo_classif=critica-solo.ts; [ "$LOTE_CRITICAS_ATIVO" = 1 ] && solo_classif=critica-solo-lote.ts
          solo_json=$({ grep -vE '^supabase/migrations/.*\.sql$' <<< "$arquivos"; printf 'supabase/migrations/_lote_%s.sql\t%s\n' "$n" "$solo_b64"; } | npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/$solo_classif" 2> /dev/null)
          [ "$LOTE_CRITICAS_ATIVO" = 1 ] && log "#$n: Frente D — $(jq -r '.motivo // "classificador sem resposta → SOLO"' <<< "$solo_json" 2> /dev/null)"
          # viés de segurança: SÓ é batelável (não-solo) quando o classificador diz .solo==false EXPLÍCITO. Ausente,
          # saída vazia (crash) ou qualquer dúvida → SOLO. (Não use `.solo // true`: no jq, `false // true` vale true.)
          [ "$(jq -r 'if .solo == false then "nao" else "sim" end' <<< "$solo_json" 2> /dev/null)" = nao ] || n_critica_solo=1
        fi
      fi
      # SO-DEMO (CEO 21/11 20:18): migration que SÓ mexe em empresa DEMO não publica SOZINHA só por cair no carve-out do
      # critica-solo (ex.: #5747 limpeza da DEMO GE, #5779 bot P&M travavam a fila, 1 por @pos de ~45 min). A label
      # `so-demo` (posta pelo gilberto-revisor, que PROVOU na revisão profunda que TODA escrita é guardada por
      # is_demo=true / ids b0700000-… e que NÃO há DDL de estrutura) deixa a crítica BATELÁVEL (entra no lote de
      # críticas), NUNCA aditiva/via-rápida. BACKSTOP de segurança (so-demo-batelavel.ts, viés p/ SOLO): mesmo com a
      # label, mantém SOLO se o conteúdo toca risco máximo que is_demo NÃO cobre (fiscal/NR-36/RLS/LGPD/Wealth-CVM), faz
      # DDL de estrutura em objeto existente, ou é ilegível. conserto-main nunca é so-demo (já saiu como SOLO acima).
      if [ "$n_critica_solo" = 1 ] \
         && jq -e '.labels | map(.name) | index("so-demo")' <<< "$pj" > /dev/null 2>&1 \
         && jq -e --arg l "$SENSIVEL" '.labels | map(.name) | index($l)' <<< "$pj" > /dev/null 2>&1 \
         && ! jq -e '.labels | map(.name) | index("conserto-main")' <<< "$pj" > /dev/null 2>&1 \
         && [ -s "$TMPF/mig/$n.sql" ]; then
        sodemo_b64=$(base64 -w0 < "$TMPF/mig/$n.sql" 2> /dev/null || base64 < "$TMPF/mig/$n.sql" 2> /dev/null | tr -d '\n')
        sodemo_json=$({ grep -vE '^supabase/migrations/.*\.sql$' <<< "$arquivos"; printf 'supabase/migrations/_lote_%s.sql\t%s\n' "$n" "$sodemo_b64"; } | npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/so-demo-batelavel.ts" 2> /dev/null)
        # viés de segurança: SÓ rebaixa p/ batelável quando o classificador diz .batelavel==true EXPLÍCITO (saída vazia/
        # crash/qualquer dúvida → mantém SOLO). Não use `.batelavel // true`: no jq, `false // true` vale true.
        if [ "$(jq -r 'if .batelavel == true then "sim" else "nao" end' <<< "$sodemo_json" 2> /dev/null)" = sim ]; then
          n_critica_solo=0
          log "#$n: label so-demo comprovada — migration crítica BATELÁVEL no lote de críticas, não SOLO ($(jq -r '.motivo // ""' <<< "$sodemo_json" 2> /dev/null))"
        else
          log "#$n: label so-demo, mas o conteúdo mantém SOLO (viés de segurança: $(jq -r '.motivo // "risco máximo/DDL/ilegível"' <<< "$sodemo_json" 2> /dev/null))"
        fi
      fi
      [ "$n_critica_solo" = 1 ] && log "#$n: migration CRÍTICA de categoria SOLO (NR-36/fiscal/financeiro/RLS/LGPD/conserto-main) — publica sozinha (1 por @pos), fora do lote de críticas"
    fi
    # grava: crítica=0 (decisão só do conteúdo) ou autorização ok PRESA ao patch-id do comentário do revisor. Autorização
    # que veio só do OK de sócio no banco não é guardada (a fila a confere de novo na via revisada).
    if [ "$cls_hit" = 0 ]; then
      c_aut=-; [ "$autoriz_cache" = ok ] && pid_c=$(pid_aut_comentario "$n") && [ -n "$pid_c" ] && c_aut="ok:$pid_c"
      if [ "$n_critica" = 0 ] || [ "$c_aut" != - ]; then cache_gravar "$cls_chave" "$n_critica ${n_critica_solo:-0} $c_aut"; fi
    fi
    if [ "$deploy_travado" = 1 ]; then log "#$n tem migration: deploy-migrations da main não está verde — espera (todas as migrations)"; continue; fi
    if [ "$critica_na_main" = 1 ] && [ "$n_critica" = 1 ] && [ "$corrige_pos" = 0 ]; then log "#$n tem migration CRÍTICA: espera o @pos da crítica anterior (aditivas seguem)"; continue; fi
    # SOLO: só começa com o lote de migrations VAZIO (publica sozinha); ao publicar, ENCERRA a rodada (nada batela com ela).
    if [ "$n_critica_solo" = 1 ] && [ "$lote_mig_n" -gt 0 ]; then log "#$n tem migration CRÍTICA SOLO: já há migration(s) no lote desta rodada — publica sozinha, espera a próxima rodada"; continue; fi
    # cautela no crítico (CEO 23/10; lote de críticas CEO 01/11): no MESMO lote, no máximo LOTE_MIG_CRIT_MAX migration(s)
    # CRÍTICA(s) BATELÁVEIS. O aditivo bate até LOTE_MIG_MAX; a crítica excedente espera a próxima rodada (cada lote de
    # críticas tem o seu veredito de @pos; se falhar, o guardião bisseta para isolar a culpada — ver AGENTS.md).
    if [ "$n_critica" = 1 ] && [ "$n_critica_solo" = 0 ] && [ "$lote_mig_crit_n" -ge "$LOTE_MIG_CRIT_MAX" ]; then log "#$n tem migration CRÍTICA: já há $lote_mig_crit_n crítica(s) no lote (teto LOTE_MIG_CRIT_MAX=$LOTE_MIG_CRIT_MAX) — espera a próxima rodada"; continue; fi
    if [ "$merges" -gt 0 ] && [ "$lote_mig_n" = 0 ]; then log "#$n tem migration: espera a main (atrás da anterior)"; continue; fi
    if [ "$lote_mig_n" -gt 0 ]; then
      baixar_sql_migrations "$n" "$sha" || true
      ind=$(npx --yes tsx "$(dirname "${BASH_SOURCE[0]}")/migrations-independentes.ts" "$TMPF/mig/$n.sql" "${lote_mig_sqls[@]}" 2> /dev/null || echo "duvida:checagem falhou")
      if [ "$ind" != ok ]; then log "#$n tem migration não comprovadamente independente do lote (${ind#duvida:}): espera a próxima rodada"; continue; fi
      log "#$n: migration independente das $lote_mig_n já no lote"
    fi
  fi

  # (e) via: COM revisao-eng-chefe = revisada (aceitação + autorização); SEM = rápida (aceitação informativa).
  # hub (via expressa): SEMPRE via rápida, mesmo com revisao-eng-chefe — sem revisor (reauditamos depois).
  via=rapida
  [ "$n_hub" = 0 ] && jq -e --arg l "$SENSIVEL" '.labels | map(.name) | index($l)' <<< "$pj" > /dev/null && via=revisada
  # Eng. Chefe 14/10: tela/cálculo/migration/área crítica NUNCA publica pela via rápida, mesmo sem etiqueta (furo da #2592):
  # a fila coloca a etiqueta e espera o MERGE AUTORIZADO do revisor (o patch-id é conferido na próxima rodada).
  # Modelo CEO 21/10: produto novo/aditivo publica direto; só o CRÍTICO espera verde. O classificador decide pelo conteúdo
  # (para .sql anexa o patch em base64), com viés de segurança (migration ilegível → crítica).
  if [ "$via" = rapida ] && [ "$n_hub" = 0 ] && [ "$(api "repos/$REPO/pulls/$n/files" --paginate --jq '.[] | select(.status != "removed") | if (.filename | test("\\.sql$")) then .filename + "\t" + ((.patch // "") | split("\n") | map(select(startswith("+")) | ltrimstr("+")) | join("\n") | @base64) else .filename end' 2>/dev/null | npx --yes tsx scripts/merge/exige-via-revisada.ts 2>/dev/null | jq -r '.revisada // false' 2>/dev/null)" = true ]; then
    log "#$n toca núcleo crítico (fiscal/financeiro/RLS/LGPD/migration não-aditiva) sem etiqueta: ponho $SENSIVEL e espero a autorização"
    api -X POST "repos/$REPO/issues/$n/labels" -f "labels[]=$SENSIVEL" > /dev/null 2>&1 || true
    continue
  fi
  # Espelho (19/10): o tem_migration do erp_esteira_pr_estado vem do texto do log; sem esta marca, PR com migration que
  # seguia o caminho normal ("checks rodando: aceitacao") aparecia com tem_migration=false (12 PRs de 19/10 — diagnóstico errado).
  log "#$n segue a $([ "$via" = rapida ] && echo 'via rápida (checks + preview; aceitação informativa)' || echo 'via revisada (aceitação verde + MERGE AUTORIZADO)')$([ "$com_migration" = 1 ] && echo ' (com migration)')"

  # (c) sensível → autorização pelo conteúdo
  if [ "$via" = revisada ]; then
    a=${autoriz_cache:-$(autorizacao "$n")}   # (A) reusa a autorização já calculada no bloco de criticidade (sem 2ª chamada)
    [ "$a" = ok ] || { tirar_da_fila "$n" "${a#vermelho:}" "$sha"; continue; }
    log "#$n: autorização do gilberto-revisor confere com o conteúdo (patch-id)"
  fi

  # REGIME DE CONSTRUÇÃO (CEO 19/10): PR ELEGÍVEL = dentro da janela, SEM migration e SEM núcleo (REGIME_NUCLEO_RE, fonte
  # única em regime-nucleo.sh). REDE DE SEGURANÇA: só dispensa a suíte se a última aceitacao-main (vaga 1) estiver verde
  # (regime_main_ok, sem subshell, registra o aviso e desliga o regime se não estiver). Núcleo/migration/janela vencida/
  # main não-verde → regime_disp=0 (a PR volta a exigir a suíte como hoje).
  regime_disp=0
  if regime_janela && [ "$com_migration" = 0 ] && ! grep -qiE "$REGIME_NUCLEO_RE" <<< "$arquivos"; then
    regime_main_ok && regime_disp=1
  fi
  # checks ANTES de atualizar com a main (CEO 08/10, fila sem etiqueta): só a PR verde é atualizada — a vermelha
  # recebe o aviso e fica como está (sem empurrar merge da main no ramo de quem ainda não acabou a PR).
  c=$(estado_checks "$sha" "$via" "$so_docs" "$n" "$regime_disp")
  case "$c" in
    vermelho:*)
      # Deadlock 12/10: vermelho SÓ de guarda que lê o estado da main (check_fn_guards etc.) numa PR atrás da main costuma ser
      # a main já corrigida depois do commit da PR; como a fila não atualiza PR vermelha, ela nunca re-rodava. Atualiza uma vez
      # (o novo commit re-roda os guardas); se continuar vermelho com a PR em dia, cai na recusa normal.
      if [[ "${c#vermelho:check vermelho: }" =~ ^(check_fn_guards|check_menu|check_migrations)(,(check_fn_guards|check_menu|check_migrations))*$ ]] \
         && [ "$(api "repos/$REPO/compare/$MAIN0...$sha" --jq '.behind_by')" -gt 0 ] && [ "$em_preparo" -lt "$ATUALIZA_NA_VEZ" ]; then
        if api -X PUT "repos/$REPO/pulls/$n/update-branch" -f expected_head_sha="$sha" > /dev/null 2>&1; then
          em_preparo=$((em_preparo + 1))
          log "#$n vermelha só de guarda (${c#vermelho:}) e atrás da main: atualizada para re-rodar os guardas — segue para a próxima"; continue
        fi
      fi
      tirar_da_fila "$n" "${c#vermelho:} (commit ${sha:0:7})" "$sha"; continue;;
    # Stall 13/10: PR estagnada (aberta antes do gates.yml) nunca teve o check "gates"; como a fila só atualiza PR verde, ela
    # esperava para sempre. Atrás da main e com vaga → update-branch (o novo commit roda os gates), como no deadlock acima.
    esperar:'gates ainda não rodaram')
      if [ "$(api "repos/$REPO/compare/$MAIN0...$sha" --jq '.behind_by')" -gt 0 ] && [ "$em_preparo" -lt "$ATUALIZA_NA_VEZ" ]; then
        # Stall 13/10 14:00: só gasta vaga se o update-branch FUNCIONOU (PR velha com conflito falhava e queimava as 4 vagas).
        if api -X PUT "repos/$REPO/pulls/$n/update-branch" -f expected_head_sha="$sha" > /dev/null 2>&1; then
          em_preparo=$((em_preparo + 1))
          log "#$n sem o check gates e atrás da main: atualizada para rodar os gates — segue para a próxima"; continue
        fi
      fi
      log "#$n aguardando: gates ainda não rodaram — segue para a próxima"; continue;;
    # Só conta como "em preparo" o PREVIEW que a própria fila dispara: PR VIA RÁPIDA com check rodando (não "gates ainda
    # não rodaram", que é PR estagnada). A aceitação (demo-e2e, serial/lenta) das PRs via REVISADA NÃO é preparo da fila —
    # contá-la inflava o em_preparo (13-14 no run 9299) e esfomeava as via-rápida atrás da main. (Correção da regressão do #2361.)
    esperar:*)
      # ITEM 2 (CEO 02/12): CI que NÃO disparou (push de sessão não gera `pull_request`) → reacende com close+reopen
      # (guardas: 1×/SHA persistente, idade >= 20 min, teto/rodada, reabre com retry). so_docs não chega aqui.
      if [ "${c#esperar:}" = 'compilação (build-pr) ainda não rodou' ]; then reacender_ci_parado "$n" "$sha" || true; fi
      # conserto-esteira (09/12): "em preparo" = PR da CABEÇA com checks RODANDO, nas DUAS vias (a revisada só chega aqui
      # já autorizada; a aceitação, informativa, já saiu do cálculo). Enquanto as da cabeça compilam, a fila não cria commit
      # novo em mais ninguém — é isso que segura a rajada de CI. "Ainda não rodou" (CI que nem disparou) não ocupa vaga.
      case "${c#esperar:}" in 'checks rodando:'*) em_preparo=$((em_preparo + 1));; esac
      log "#$n aguardando: ${c#esperar:} — segue para a próxima"; continue;;
  esac

  # atrás da main → atualiza (merge da main no ramo, sem reescrever histórico), MAS só as próximas ATUALIZA_NA_VEZ da
  # ordem; as demais esperam a vez (sem disparar preview/aceitação agora). Cada publicação gera ~N builds, não um por PR.
  # VAZÃO / LOTE SEM MOER (CEO 22/10, com o CEO presente): se a PR está atrás MAS o GitHub garante merge limpo
  # (mergeable=true — não há "require up to date": proteção sem strict, sem ruleset, sem merge queue), NÃO atualiza antes:
  # segue direto para o merge 3-way. Assim o lote (até LOTE_MIG_MAX migrations / LOTE_MAX comuns) sai numa rodada só, sem o
  # "moedor" em que cada publicação deixava as de trás atrás e forçava re-update (era o que limitava migration a ~1 por @pos).
  # Só atualiza antes quando NÃO está comprovadamente limpa (conflito, ou o GitHub ainda calculando o mergeable): aí vale o
  # caminho seguro de sempre (update-first, teto ATUALIZA_NA_VEZ). Conflito real cai na recusa do merge mais abaixo.
  atras=$(api "repos/$REPO/compare/$MAIN0...$sha" --jq '.behind_by')
  if [ "$atras" -gt 0 ]; then
    mergeavel=$(mergeavel_de "$n")
    if [ "$mergeavel" = true ]; then
      log "#$n está $atras atrás da main mas mergeable=true: segue para o merge 3-way sem atualizar antes (vazão — CEO 22/10)"
    else
      # conserto-esteira (09/12): PR com migration que ainda vai ESPERAR a main (deploy rodando/vermelho ou @pos da crítica
      # anterior) não é atualizada agora — o commit novo só geraria CI que vai envelhecer de novo durante a espera (o @pos
      # leva 20–38 min). Ela é atualizada quando a main liberar. Mesma regra de estado da main do bloco (b) abaixo.
      if [ "$com_migration" = 1 ] && [ "$corrige_deploy" = 0 ] && [ "$corrige_pos" = 0 ] && [ "$lote_mig_n" = 0 ]; then
        m_pre=$(estado_main "$([ "$n_critica" = 1 ] && echo revisada || echo rapida)")
        if [ "$m_pre" != livre ]; then
          log "#$n (com migration) está $atras atrás da main, mas a main não liberou (${m_pre#esperar:}): NÃO atualiza agora — atualiza quando a main liberar"
          case "$m_pre" in *deploy-migrations*) deploy_travado=1 ;; *) critica_na_main=1 ;; esac
          continue
        fi
      fi
      if [ "$em_preparo" -ge "$ATUALIZA_NA_VEZ" ]; then
        log "#$n está $atras atrás da main (mergeable=$mergeavel), mas já há $em_preparo PR(s) da vez em preparo (teto $ATUALIZA_NA_VEZ): espera a vez — sem build agora"; continue
      fi
      # Só gasta vaga se o update-branch FUNCIONOU: PR com conflito não prepara build e não pode ocupar o teto (16/10: 4 PRs
      # em conflito queimavam as 4 vagas e travavam 7 PRs prontas por horas).
      if api -X PUT "repos/$REPO/pulls/$n/update-branch" -f expected_head_sha="$sha" > /dev/null 2>&1; then
        em_preparo=$((em_preparo + 1))
        log "#$n estava $atras commit(s) atrás da main (mergeable=$mergeavel): atualizada (vaga $em_preparo/$ATUALIZA_NA_VEZ); aguardando os checks do novo commit — segue para a próxima"
      else
        tirar_da_fila "$n" "não consegui atualizar com a main (conflito?)" "$sha"
      fi
      continue
    fi
  fi

  # (b) só PR COM migration depende da main (deploy + @pos-migration)
  if [ "$com_migration" = 1 ] && [ "$corrige_deploy" = 0 ] && [ "$corrige_pos" = 0 ] && [ "$lote_mig_n" = 0 ]; then
    # o ESTADO DA MAIN depende da criticidade da MIGRATION (n_critica), não da via de AUTORIZAÇÃO: uma migration só de
    # catálogo (n_critica=0) segue Mundo 1 (deploy-migrations verde basta, não espera o @pos) mesmo quando a PR é revisada
    # por causa da TELA. Só a migration crítica (n_critica=1) espera o @pos (Mundo 2). CEO 31/10 · Eng. Chefe.
    mig_via=$([ "$n_critica" = 1 ] && echo revisada || echo rapida)
    m=$(estado_main "$mig_via")
    if [ "$m" != livre ]; then
      log "#$n (com migration) aguardando a main: ${m#esperar:} — PRs sem migration atrás dela podem seguir"
      # deploy-migrations não-verde segura TODAS as migrations; @pos (só a via revisada chega nele) segura só as CRÍTICAS.
      case "$m" in
        *deploy-migrations*) deploy_travado=1 ;;
        *) critica_na_main=1 ;;
      esac
      continue
    fi
  fi
  # Régua de versão vale para TODA PR com migration — inclusive a 2ª, 3ª… do LOTE de migrations (lote_mig_n > 0).
  # Incidente 12/12 14:51 (main vermelha, deploy-migrations falhou 2×): a régua morava dentro do bloco "lote_mig_n = 0"
  # e a #8496 entrou como "lote 2/6" com 20261214102445, versão já usada na main pela #8913 → duas migrations com a mesma
  # versão (o db push pula a segunda em silêncio). Agora só a ESPERA pela main fica restrita à 1ª do lote; a régua roda sempre.
  if [ "$com_migration" = 1 ] && [ "$corrige_deploy" = 0 ]; then
    # Régua de versão NA HORA do merge (incidente 08/10: #2239 entrou com 20261008140005 abaixo da 150005 já aplicada e o
    # `db push` recusou — deploy vermelho por horas). Recalcula a última migration da main agora (não usa o check antigo
    # da PR). Com o deploy-migrations verde (estado_main livre), a última da main = a última aplicada em produção.
    # Lê a árvore da main UMA vez: dela sai a última versão (ult_main) E o conjunto de TODAS as versões já usadas por
    # arquivo da main (main_versoes), para detectar colisão EXATA (incidente 30/11 10:01).
    main_tree=$(api "repos/$REPO/git/trees/main:supabase/migrations")
    ult_main=$(jq -r '[.tree[].path | select(test("^[0-9]{14}_")) | .[0:14]] | max' <<< "$main_tree")
    main_versoes=$(jq -r '.tree[].path | select(test("^[0-9]{14}_")) | .[0:14]' <<< "$main_tree")
    # Quais migrations precisam renumerar (detecção pura, testada no gate): ABAIXO da última da main (por $ult_main — NÃO
    # pelo piso reservado, que é timestamp de agora e varreria migrations legítimas acima da main) OU COLISÃO EXATA com
    # uma versão já usada por arquivo da main.
    baixas=$(detectar_renumeracao "$ult_main" "$main_versoes" <<< "$(api "repos/$REPO/pulls/$n/files" --paginate)")
    # PISO EFETIVO (só o CHÃO da renumeração, não a detecção) = maior entre a última da main e o já reservado NESTA rodada
    # (Eng. Chefe 11/11), para 2 PRs renumeradas na mesma rodada não receberem a mesma versão. Comparação de string vale
    # para timestamps de 14 dígitos de largura fixa.
    piso_efetivo=$ult_main
    { [ -n "$piso_reservado_rodada" ] && [ "$piso_reservado_rodada" '>' "$piso_efetivo" ]; } && piso_efetivo=$piso_reservado_rodada
    if [ -n "$baixas" ]; then
      # Renumeração AUTOMÁTICA (Eng. Chefe 09/10): em vez de recusar, a fila renomeia a(s) migration(s) da PR com um commit
      # no ramo dela (versão nova = timestamp do momento, mantendo os 2 últimos dígitos = faixa do agente). O commit roda
      # os checks de novo; a PR revisada MANTÉM a autorização: só o nome muda, o patch-id ESTÁVEL do conteúdo não (Eng. Chefe 02/11).
      # Usa o PISO EFETIVO (acima também do que esta rodada já reservou) e reserva o último piso para a próxima PR da rodada.
      # conserto-esteira (09/12): a renumeração é um COMMIT no ramo (roda toda a CI de novo) — gasta a MESMA vaga do
      # update-branch. Sem isto, a rodada das 17:04Z de 09/12 renumerou 22 PRs seguidas (nenhuma publicou nessa rodada).
      if [ "$em_preparo" -ge "$ATUALIZA_NA_VEZ" ]; then
        log "#$n: migration precisa renumerar, mas já há $em_preparo PR(s) da vez em preparo (teto $ATUALIZA_NA_VEZ): espera a vez — sem commit agora"; continue
      fi
      if renumerar_migrations "$n" "$pj" "$piso_efetivo" "$baixas" "$via"; then piso_reservado_rodada=$RENUM_PISO_FINAL; em_preparo=$((em_preparo + 1)); continue; fi
      tirar_da_fila "$n" "migration com versão NÃO maior que a última da main ($ult_main): $(tr '\n' ' ' <<< "$baixas") — não consegui renumerar sozinha; renumere para uma versão acima e atualize com a main (o db push recusa versão abaixo da última aplicada)" "$sha"; continue
    fi
  fi

  # merge travado no SHA conferido (se alguém empurrou no meio, o GitHub recusa). O GitHub faz o 3-way contra a main VIVA:
  # PR sem migration que só está "atrás" das outras deste lote (não conflitante) é mergeada; conflito real → recusa abaixo.
  if out=$(api -X PUT "repos/$REPO/pulls/$n/merge" -f merge_method=squash -f sha="$sha" -f commit_title="$titulo (#$n)" 2>&1); then
    # CEO 03/12: registra a publicação na hora (sha do merge; sem ele, o head conferido). Falha só loga.
    msha=$(jq -r '.sha // empty' <<< "$out" 2> /dev/null || true)
    registrar_publicada "$n" "${msha:-$sha}" "$titulo" "$via" || true
    if [ "$com_migration" = 1 ]; then
      # migration: publica e abre/segue o LOTE de migrations independentes (até LOTE_MIG_MAX); fechado o lote, ENCERRA a rodada
      # (a próxima migration espera o deploy + @pos-migration do lote)
      lote_mig_n=$((lote_mig_n + 1)); merges=$((merges + 1))
      [ "$n_critica" = 1 ] && lote_mig_crit_n=$((lote_mig_crit_n + 1))   # cautela no crítico: conta as críticas do lote (teto LOTE_MIG_CRIT_MAX)
      [ -s "$TMPF/mig/$n.sql" ] || baixar_sql_migrations "$n" "$sha" || true
      lote_mig_sqls+=("$TMPF/mig/$n.sql")
      log "#$n MERGEADA (squash, ${sha:0:7}) pela via $([ "$via" = rapida ] && echo rápida || echo revisada) — tem migration: lote de migrations $lote_mig_n/$LOTE_MIG_MAX (críticas $lote_mig_crit_n/$LOTE_MIG_CRIT_MAX)"
      comentar "$n" "✅ **Fila de merge:** mergeada (squash) no commit conferido \`${sha:0:7}\` pela **via $([ "$via" = rapida ] && echo 'rápida**' || echo 'revisada**'). Tem migration (lote $lote_mig_n/$LOTE_MIG_MAX de migrations independentes): veredito no @pos-migration da main (vermelho = reverter a PR que quebrou)."
      # CARVE-OUT (CEO 01/11): migration crítica SOLO publica sozinha — ENCERRA a rodada para nada batelar no @pos dela.
      if [ "$n_critica_solo" = 1 ]; then log "#$n era migration CRÍTICA SOLO: encerra a rodada (publica sozinha, @pos só dela)"; exit 0; fi
      if [ "$lote_mig_n" -ge "$LOTE_MIG_MAX" ] || [ "$merges" -ge "$LOTE_MAX" ]; then exit 0; fi
      continue
    fi
    # LOTE (CEO 09/10): PR SEM migration publica em lote na mesma rodada. A aceitação da via rápida é informativa e a
    # aceitação da main (de hora em hora, banco de testes) é a rede de segurança; teto LOTE_MAX por rodada.
    merges=$((merges + 1))
    log "#$n MERGEADA (squash, ${sha:0:7}) pela via $([ "$via" = rapida ] && echo rápida || echo revisada) — lote $merges/$LOTE_MAX"
    comentar "$n" "✅ **Fila de merge:** mergeada (squash, lote) no commit conferido \`${sha:0:7}\` pela **via $([ "$via" = rapida ] && echo 'rápida** (aceitação informativa; a aceitação da main roda de hora em hora)' || echo 'revisada**')."
    if [ "$merges" -ge "$LOTE_MAX" ]; then log "teto do lote ($LOTE_MAX) atingido nesta rodada: as próximas seguem na próxima rodada"; exit 0; fi
    continue
  fi
  tirar_da_fila "$n" "o GitHub recusou o merge: $(tr '\n' ' ' <<< "$out" | cut -c1-300)" "$sha"
done
log "nenhuma PR pronta para merge nesta rodada"
