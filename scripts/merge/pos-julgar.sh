#!/usr/bin/env bash
# Decide se o @pos-migration precisa RODAR A SUÍTE neste commit da main (job `julgar` do aceitacao-pos-migration.yml).
# O deploy-migrations — e, com ele, o @pos — roda em TODO push na main, inclusive em commit SEM migration; cada run
# ocupa a raia demo-e2e ~20 min e as PRs críticas esperam atrás. Aqui: se NÃO houve migration nova desde o último
# @pos VERDE, não há o que julgar → rodar=0 (o job `producao` é pulado pela condição do needs). É o MESMO critério do
# pos_verde_da_ult_mig da #8304: só `success` conta (vermelho e cancelado não mudam nada).
#
# Env: REPO, COMMIT, EVENTO, GITHUB_OUTPUT (e GH_TOKEN para o gh). Fail-safe: qualquer dúvida → rodar=1 (roda tudo).
set -uo pipefail

julga() {
  echo "rodar=1" >> "$GITHUB_OUTPUT"
  echo "julgar: RODA a suíte — $1"
  exit 0
}

# 1. Disparo manual roda SEMPRE completo.
[ "${EVENTO:-}" = "workflow_dispatch" ] && julga "disparo manual roda SEMPRE completo"

# 2. Commit da última migration que ESTE commit conhece (a mais recente no histórico até COMMIT).
ult=$(git log -1 --format=%H "$COMMIT" -- supabase/migrations 2>/dev/null) || julga "git log falhou — conservador"
[ -n "$ult" ] || julga "nenhuma migration no histórico até $COMMIT"

# 3. Runs VERDES do @pos-migration na main (id + head_sha).
verdes=$(gh api "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&status=success&per_page=30" \
  --jq '.workflow_runs[] | "\(.id) \(.head_sha)"' 2>/dev/null) || julga "não consegui listar os @pos verdes — conservador"

# 4. Se algum @pos verde já cobre a última migration (ult é ancestral do head do run), nada a julgar → rodar=0.
while read -r rid h; do
  [ -n "$h" ] || continue
  git cat-file -e "$h^{commit}" 2>/dev/null || continue
  if git merge-base --is-ancestor "$ult" "$h" 2>/dev/null; then
    echo "rodar=0" >> "$GITHUB_OUTPUT"
    msg="sem migration desde o último @pos verde: nada a julgar (última migration $ult, run $rid, head $h)"
    echo "::notice::$msg"
    [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "$msg" >> "$GITHUB_STEP_SUMMARY"
    exit 0
  fi
done <<< "$verdes"

# 5. Nenhum verde cobre a última migration → ela ainda não foi julgada.
julga "a última migration ainda não teve @pos verde"
