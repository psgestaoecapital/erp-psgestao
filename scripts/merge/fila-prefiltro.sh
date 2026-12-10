#!/usr/bin/env bash
# FRENTE C — pré-filtro do gatilho "Build da PR (compilação)" verde (Eng. Chefe 09/12). Com o pull_request_target
# bloqueado pelo GitHub (repo público, desde 02/12/2026), quem acorda a fila quando uma PR fica pronta é o fim do build-pr.
# 738 builds verdes em 24 h (08/12 19:29Z → 09/12 19:29Z; actions/workflows/build-pr.yml/runs?status=success, total_count):
# rodar a fila inteira (~110 PRs, centenas de chamadas) a cada um esgotaria a cota do PAT. Roda num JOB próprio, fora da
# concorrência da fila (ver fila-merge.yml), para o descarte não tomar o lugar da rodada pendente de outra PR.
# Este passo custa 1–2 chamadas e só deixa a rodada seguir se ESSA PR pode publicar agora:
#   - aberta, Ready (não-draft), na main, do próprio repositório, sem `nao-publicar`;
#   - via rápida (sem `revisao-eng-chefe`), ou `hub`, ou `ceo-aprovado`, ou com comentário cuja 1ª linha é
#     "MERGE AUTORIZADO #N — gilberto-revisor" / "OK DE SÓCIO #N". (O patch-id e todas as travas continuam na fila.)
# Qualquer outro evento, ou qualquer dúvida/erro de API → rodar=1 (fail-open: nunca deixa a fila dormir por erro aqui).
# Saída: rodar=0|1 em $GITHUB_OUTPUT.
set -uo pipefail
out=${GITHUB_OUTPUT:-/dev/stdout}
sim() { echo "rodar=1" >> "$out"; echo "pré-filtro: rodada segue — $*"; exit 0; }
nao() { echo "rodar=0" >> "$out"; echo "pré-filtro: rodada dispensada — $*"; exit 0; }

[ "${EVENTO:-}" = workflow_run ] && [ "${WF_NOME:-}" = 'Build da PR (compilação)' ] || sim "evento ${EVENTO:-?} (não é o build da PR)"
: "${REPO:?REPO}"
n=${PR_NUMERO:-}
if [ -z "$n" ] && [ -n "${HEAD_SHA:-}" ]; then
  n=$(gh api "repos/$REPO/commits/$HEAD_SHA/pulls" --jq '.[0].number // empty' 2> /dev/null) || sim "não li a PR do build (API)"
fi
[ -n "$n" ] || nao "build sem PR aberta associada"
pj=$(gh api "repos/$REPO/pulls/$n" 2> /dev/null) || sim "não li a PR #$n (API)"
[ "$(jq -r .state <<< "$pj")" = open ] || nao "#$n não está aberta"
[ "$(jq -r .draft <<< "$pj")" = false ] || nao "#$n é rascunho"
[ "$(jq -r .base.ref <<< "$pj")" = main ] || nao "#$n não é para a main"
[ "$(jq -r .head.repo.full_name <<< "$pj")" = "$REPO" ] || nao "#$n é de fork"
labels=$(jq -r '[.labels[].name] | join(",")' <<< "$pj")
case ",$labels," in *,nao-publicar,*) nao "#$n tem nao-publicar";; esac
case ",$labels," in *,revisao-eng-chefe,*) ;; *) sim "#$n é via rápida e a compilação ficou verde";; esac
case ",$labels," in *,hub,*|*,ceo-aprovado,*) sim "#$n tem hub/ceo-aprovado";; esac
aut=$(gh api "repos/$REPO/issues/$n/comments" --paginate --jq '.[].body | split("\n")[0]' 2> /dev/null) || sim "não li os comentários da #$n (API)"
grep -qE "^(MERGE AUTORIZADO #$n — gilberto-revisor|OK DE SÓCIO #$n)" <<< "$aut" && sim "#$n revisada e com autorização (a fila confere o patch-id)"
nao "#$n é revisada e ainda não tem MERGE AUTORIZADO/OK de sócio (a autorização acorda a fila pelo comentário)"
