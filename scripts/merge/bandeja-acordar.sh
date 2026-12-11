#!/usr/bin/env bash
# BANDEJA DOS SÓCIOS ACORDA PELA FILA (Eng. Chefe 10/12, com o CEO presente pedindo vazão).
# O bandeja-socios.yml (cron */15) dependia do schedule do GitHub, que quase não entrega: em 09–10/12 rodou 3 vezes em
# 36 h. Efeito medido: PR sensível nova não aparecia na bandeja da Central (o sócio não via o que aprovar: 1 PR na tela,
# 12 de verdade) e o OK dado no ERP não virava a etiqueta `ceo-aprovado` até a rodada seguinte.
# Este passo roda no fim de cada rodada da fila (que acorda por evento, FRENTE C) e dispara o bandeja-socios
# (workflow_dispatch) quando TODAS valem:
#   1. não há run do bandeja-socios queued/pending/in_progress;
#   2. o último run do bandeja-socios começou há BANDEJA_INTERVALO_MIN (padrão 10) minutos ou mais (debounce);
#   3. a cota do PAT está acima de COTA_MINIMA (padrão 1000).
# Não muda autorização (o OK continua preso ao patch-id); só a ENTREGA fica rápida. Nunca falha o job: erro = não dispara.
set -uo pipefail
REPO=${REPO:?REPO}
WF=${BANDEJA_WORKFLOW:-bandeja-socios.yml}
INTERVALO_MIN=${BANDEJA_INTERVALO_MIN:-10}
COTA_MINIMA=${COTA_MINIMA:-1000}
AGORA=${BANDEJA_AGORA:-$(date -u +%s)}
nao() { echo "bandeja: não disparo — $*"; exit 0; }

cota=$(gh api rate_limit --jq '.resources.core.remaining' 2> /dev/null) || nao "cota ilegível"
[ "${cota:-0}" -gt "$COTA_MINIMA" ] 2> /dev/null || nao "cota do PAT baixa ($cota <= $COTA_MINIMA)"

for st in queued pending in_progress; do
  q=$(gh api "repos/$REPO/actions/workflows/$WF/runs?status=$st&per_page=1" --jq '.total_count' 2> /dev/null) || nao "runs ilegíveis"
  [ "${q:-0}" -gt 0 ] 2> /dev/null && nao "já há run da bandeja $st"
done

ultimo=$(gh api "repos/$REPO/actions/workflows/$WF/runs?per_page=1" --jq '.workflow_runs[0].created_at // ""' 2> /dev/null) || nao "último run ilegível"
if [ -n "$ultimo" ]; then
  t=$(date -u -d "$ultimo" +%s 2> /dev/null) || nao "data do último run ilegível ($ultimo)"
  idade=$(((AGORA - t) / 60))
  [ "$idade" -ge "$INTERVALO_MIN" ] || nao "último run há ${idade} min (< ${INTERVALO_MIN})"
fi

if gh api -X POST "repos/$REPO/actions/workflows/$WF/dispatches" -f ref=main > /dev/null 2>&1; then
  echo "bandeja: disparei o espelho da bandeja dos sócios (último run: ${ultimo:-nenhum})"
else
  echo "::warning::bandeja: o workflow_dispatch do $WF falhou (o schedule */15 cobre)"
fi
exit 0
