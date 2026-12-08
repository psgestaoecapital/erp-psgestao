#!/usr/bin/env bash
# FILA QUE SE REACORDA (CEO 08/12 — DEMO-primeiro pós-merge, cadência 5 min). Roda no fim de cada rodada da
# fila-merge.yml, DEPOIS do fila-merge.sh. Dispara a própria fila (workflow_dispatch, com o FILA_MERGE_TOKEN) quando
# TODAS as condições valem:
#   1. a rodada PUBLICOU algo (merges>0 no arquivo que o fila-merge.sh grava no fim) — a main andou, as próximas PRs
#      podem estar prontas; rodada que não publicou não se redispara (o schedule */5 continua como rede de segurança);
#   2. ainda há PR Ready ELEGÍVEL (aberta, não-draft, na main, do próprio repo, sem `nao-publicar`);
#   3. não existe outra rodada da fila `queued` ou `pending` (o push na main pode já ter acordado uma);
#   4. a cota do PAT está acima de COTA_MINIMA (padrão 1000).
# Espera REDISPARO_ESPERA_MIN..MAX segundos (padrão 60–120) antes de disparar e confere (3) de novo depois da espera.
# NO MÁXIMO 1 disparo por rodada. Nunca falha o job: qualquer erro = não dispara (o schedule cobre).
set -uo pipefail
REPO=${REPO:?REPO}
ARQ=${FILA_REDISPARO_ARQ:-}
WF=${FILA_WORKFLOW:-fila-merge.yml}
COTA_MINIMA=${COTA_MINIMA:-1000}
ESPERA_MIN=${REDISPARO_ESPERA_MIN:-60}
ESPERA_MAX=${REDISPARO_ESPERA_MAX:-120}
LABEL_FORA=${LABEL_NAO_PUBLICAR:-nao-publicar}

nao() { echo "redisparo: não disparo — $*"; exit 0; }

merges=0
[ -n "$ARQ" ] && [ -f "$ARQ" ] && merges=$(sed -n 's/^merges=\([0-9]*\)$/\1/p' "$ARQ" | tail -1)
[ "${merges:-0}" -gt 0 ] 2> /dev/null || nao "a rodada não publicou nada (o schedule */5 segue como rede de segurança)"

cota=$(gh api rate_limit --jq '.resources.core.remaining' 2> /dev/null) || nao "cota ilegível"
[ "${cota:-0}" -gt "$COTA_MINIMA" ] 2> /dev/null || nao "cota do PAT baixa ($cota <= $COTA_MINIMA)"

elegiveis=$(gh api "repos/$REPO/pulls?state=open&base=main&per_page=100" \
  --jq "[.[] | select(.draft == false and .head.repo.full_name == \"$REPO\" and ((.labels // []) | map(.name) | index(\"$LABEL_FORA\") | not))] | length" 2> /dev/null) \
  || nao "lista de PRs ilegível"
[ "${elegiveis:-0}" -gt 0 ] 2> /dev/null || nao "nenhuma PR Ready elegível sobrou"

rodada_pendente() {
  local st q
  for st in queued pending; do
    q=$(gh api "repos/$REPO/actions/workflows/$WF/runs?status=$st&per_page=1" --jq '.total_count' 2> /dev/null) || return 0
    [ "${q:-0}" -gt 0 ] 2> /dev/null && return 0
  done
  return 1
}
rodada_pendente && nao "já há rodada da fila queued/pending"

espera=$ESPERA_MIN
[ "$ESPERA_MAX" -gt "$ESPERA_MIN" ] && espera=$((ESPERA_MIN + RANDOM % (ESPERA_MAX - ESPERA_MIN + 1)))
echo "redisparo: $merges publicada(s), $elegiveis PR(s) elegível(is), cota $cota — espero ${espera}s"
${REDISPARO_SLEEP:-sleep} "$espera"
rodada_pendente && nao "outra rodada entrou na fila durante a espera"

if gh api -X POST "repos/$REPO/actions/workflows/$WF/dispatches" -f ref=main > /dev/null 2>&1; then
  echo "redisparo: disparei 1 rodada nova da fila (workflow_dispatch)"
else
  echo "::warning::redisparo: o workflow_dispatch falhou (o schedule */5 cobre)"
fi
exit 0
