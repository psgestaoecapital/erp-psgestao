#!/usr/bin/env bash
# FRENTE C — FILA QUE SE REACORDA (Eng. Chefe 09/12, caixas 744cc3b6 / c3a500fd; desenho reaproveitado da #8193 do
# gilberto-esteira). Roda no fim de cada rodada da fila-merge.yml, DEPOIS do fila-merge.sh (passo com `if: always()`).
# Dispara a própria fila (workflow_dispatch, com o FILA_MERGE_TOKEN) UMA vez quando TODAS valem:
#   1. a rodada PUBLICOU (merges>0 no arquivo que o fila-merge.sh grava no trap EXIT) OU a rodada NÃO TERMINOU (o passo
#      estourou o tempo / foi cancelado — RODADA_RESULTADO != success — e as PRs do fim da lista nem foram avaliadas,
#      como na rodada das 17:04Z de 09/12). Rodada que terminou sem publicar não se redispara: o próximo evento (build da
#      PR verde, autorização, push na main) ou o schedule */5 acordam a fila — sem polling;
#   2. ainda há PR Ready ELEGÍVEL (aberta, não-draft, na main, do próprio repo, sem `nao-publicar`);
#   3. não há outra rodada da fila `queued`/`pending` (o push na main do merge costuma já ter acordado uma) — conferido
#      antes E depois da espera;
#   4. a cota do PAT está ACIMA de REDISPARO_COTA_MINIMA (padrão 2000 — P0 COTA 09/12: sobra cota para as rodadas de
#      EVENTO; a própria rodada adia abaixo de 1000).
# Debounce: espera REDISPARO_ESPERA_MIN..MAX (padrão 60–90 s) antes de disparar. Nunca falha o job: erro = não dispara.
set -uo pipefail
REPO=${REPO:?REPO}
ARQ=${FILA_REDISPARO_ARQ:-}
WF=${FILA_WORKFLOW:-fila-merge.yml}
COTA_MINIMA=${REDISPARO_COTA_MINIMA:-2000}
ESPERA_MIN=${REDISPARO_ESPERA_MIN:-60}
ESPERA_MAX=${REDISPARO_ESPERA_MAX:-90}
LABEL_FORA=${LABEL_NAO_PUBLICAR:-nao-publicar}
RESULTADO=${RODADA_RESULTADO:-success}

nao() { echo "redisparo: não disparo — $*"; exit 0; }

merges=0
[ -n "$ARQ" ] && [ -f "$ARQ" ] && merges=$(sed -n 's/^merges=\([0-9]*\)$/\1/p' "$ARQ" | tail -1)
[ "${merges:-0}" -eq "${merges:-0}" ] 2> /dev/null || merges=0
if [ "${merges:-0}" -gt 0 ]; then
  motivo="a rodada publicou $merges PR(s)"
elif [ "$RESULTADO" = failure ] || [ "$RESULTADO" = cancelled ]; then
  motivo="a rodada não terminou ($RESULTADO) — as PRs do fim da lista não foram avaliadas"
else
  nao "a rodada terminou sem publicar (o próximo evento ou o schedule */5 acordam a fila)"
fi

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
echo "redisparo: $motivo, $elegiveis PR(s) elegível(is), cota $cota — espero ${espera}s (debounce)"
${REDISPARO_SLEEP:-sleep} "$espera"
rodada_pendente && nao "outra rodada entrou na fila durante a espera"

if gh api -X POST "repos/$REPO/actions/workflows/$WF/dispatches" -f ref=main > /dev/null 2>&1; then
  echo "redisparo: disparei 1 rodada nova da fila (workflow_dispatch)"
else
  echo "::warning::redisparo: o workflow_dispatch falhou (o schedule */5 cobre)"
fi
exit 0
