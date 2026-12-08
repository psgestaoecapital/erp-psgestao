#!/usr/bin/env bash
# patch-id do CONTEÚDO de uma PR (CEO 06/10, regra c): o "MERGE AUTORIZADO" vale para o conteúdo, não para o SHA.
# É o `git patch-id --stable` do diff da PR contra o ponto onde ela sai da main (merge-base). Atualizar a PR com a
# main (merge da main no ramo) NÃO muda o patch-id; mudar o código da PR muda — e a autorização deixa de valer.
#
# Uso:  scripts/merge/patch-id.sh <nº da PR>        (busca refs/pull/N/head e a main no origin)
#       scripts/merge/patch-id.sh <commit-ish>      (ex.: HEAD, para conferir o próprio ramo antes de pedir revisão)
# O gilberto-revisor cola no comentário:  MERGE AUTORIZADO #N — gilberto-revisor · patch-id <40 hex>
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/patch-id-lib.sh"
alvo="${1:?uso: scripts/merge/patch-id.sh <nº da PR | commit>}"
git fetch -q origin main
if [[ "$alvo" =~ ^[0-9]+$ ]]; then
  git fetch -q origin "pull/$alvo/head:refs/fila/pr-$alvo" --force
  alvo="refs/fila/pr-$alvo"
fi
# merge-base pode não existir em clone raso (--depth): aprofunda o histórico e tenta de novo (Eng. Chefe 03/12).
# Sem isso, em clone raso saía vazio sem erro claro e o patch-id só aparecia depois de aprofundar à mão.
base=$(git merge-base origin/main "$alvo" 2>/dev/null || true)
if [[ -z "$base" ]]; then
  git fetch -q --deepen=500 origin main 2>/dev/null || true
  if [[ "$alvo" == refs/fila/pr-* ]]; then
    git fetch -q --deepen=500 origin "pull/${alvo#refs/fila/pr-}/head:$alvo" --force 2>/dev/null || true
  fi
  base=$(git merge-base origin/main "$alvo" 2>/dev/null || true)
fi
if [[ -z "$base" ]]; then
  git fetch -q --unshallow origin 2>/dev/null || true
  base=$(git merge-base origin/main "$alvo" 2>/dev/null || true)
fi
if [[ -z "$base" ]]; then
  echo "patch-id.sh: merge-base de origin/main com '$alvo' não encontrado (clone raso?). Rode: git fetch --unshallow origin" >&2
  exit 1
fi
# estável à renumeração de migration (CEO 16/10): renumerar o arquivo não muda o id e a autorização continua valendo
patch_id_estavel "$base" "$alvo"
