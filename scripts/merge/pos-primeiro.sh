#!/usr/bin/env bash
# @pos TEM PRIORIDADE NO demo-e2e (CEO 08/12 — DEMO-primeiro pós-merge). Roda ANTES dos jobs do pdca-noturno,
# jornadas-revenda e juiz-revenda (fora do grupo demo-e2e, sem ocupar a vez): enquanto houver run do
# aceitacao-pos-migration.yml ESPERANDO (queued/waiting/pending), espera em ciclos de POS_PRIMEIRO_CICLO s (padrão 60) até
# POS_PRIMEIRO_ESPERA_MAX s (padrão 900). Se o @pos sair da espera, segue (ceder=false); se ainda esperar no fim, DESISTE
# (ceder=true — o job pesado é pulado com aviso; a próxima agenda roda). Erro de API = segue (não trava as varreduras).
set -uo pipefail
REPO=${REPO:?REPO}
WF=${POS_WORKFLOW:-aceitacao-pos-migration.yml}
CICLO=${POS_PRIMEIRO_CICLO:-60}
MAX=${POS_PRIMEIRO_ESPERA_MAX:-900}
saida() { echo "ceder=$1" >> "${GITHUB_OUTPUT:-/dev/null}"; echo "pos-primeiro: ceder=$1 — $2"; exit 0; }
pos_esperando() {
  local st q
  for st in queued waiting pending; do
    q=$(gh api "repos/$REPO/actions/workflows/$WF/runs?status=$st&per_page=1" --jq '.total_count' 2> /dev/null) || return 1
    [ "${q:-0}" -gt 0 ] 2> /dev/null && return 0
  done
  return 1
}
gasto=0
while pos_esperando; do
  [ "$gasto" -ge "$MAX" ] && { echo "::notice::@pos-migration esperando a vez no demo-e2e há ${gasto}s: esta varredura DESISTE (o @pos tem prioridade; a próxima agenda roda)"; saida true "desisti"; }
  echo "pos-primeiro: há @pos-migration esperando o demo-e2e — espero ${CICLO}s (${gasto}/${MAX}s)"
  ${POS_PRIMEIRO_SLEEP:-sleep} "$CICLO"; gasto=$((gasto + CICLO))
done
saida false "nenhum @pos esperando"
