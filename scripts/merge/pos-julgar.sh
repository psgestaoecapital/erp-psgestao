#!/usr/bin/env bash
# @pos NÃO roda a suíte em commit SEM migration (Eng. Chefe 09/12). O deploy-migrations — e, com ele, o
# aceitacao-pos-migration — rodam em TODO push na main, inclusive em commit SEM migration. Cada @pos ocupa a raia
# demo-e2e por ~20 min e segura as PRs críticas atrás. A #8304 já fez a FILA não esperar nesse caso; falta o próprio
# @pos não gastar a raia. Este julgador decide, ANTES de entrar na raia, se o commit precisa da suíte completa.
#
# Critério = o mesmo pos_verde_da_ult_mig da #8304: se a ÚLTIMA migration do histórico do commit já teve um @pos
# VERDE (é ancestral de algum head de run success), então não há migration nova desde o último veredito → nada a
# julgar (rodar=0). Só `success` conta: vermelho e cancelado não mudam a decisão. Fail-safe: qualquer dúvida ou erro
# → rodar=1 (roda a suíte completa, conservador).
#
# Uso: REPO=dono/repo COMMIT=<sha> EVENTO=<github.event_name> GITHUB_OUTPUT=<arquivo> scripts/merge/pos-julgar.sh
# (opcional GH_TOKEN para o gh). Escreve rodar=1|0 no GITHUB_OUTPUT, ecoa o motivo e sai com exit 0.
set -uo pipefail

: "${REPO:?REPO ausente}" "${COMMIT:?COMMIT ausente}" "${GITHUB_OUTPUT:?GITHUB_OUTPUT ausente}"
EVENTO=${EVENTO:-}

julga() {
  echo "rodar=1" >> "$GITHUB_OUTPUT"
  echo "@pos roda a suíte completa: $1"
  exit 0
}

# 1. Disparo manual roda SEMPRE completo.
[ "$EVENTO" = workflow_dispatch ] && julga "disparo manual roda SEMPRE completo"

# 2. Última migration do histórico do commit.
ult=$(git log -1 --format=%H "$COMMIT" -- supabase/migrations 2>/dev/null || true)
[ -n "$ult" ] || julga "nenhuma migration no histórico do commit (ou erro no git log)"

# 3. Heads dos @pos-migration VERDES da main (só success).
verdes=$(gh api "repos/$REPO/actions/workflows/aceitacao-pos-migration.yml/runs?branch=main&status=success&per_page=30" \
  --jq '.workflow_runs[] | "\(.id) \(.head_sha)"' 2>/dev/null || true)
[ -n "$verdes" ] || julga "não consegui ler os @pos verdes da main"

# 4. A última migration já teve @pos verde? (é ancestral de algum head success)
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

# 5. Nenhum verde servindo → a última migration ainda não teve @pos verde.
julga "a última migration ainda não teve @pos verde"
