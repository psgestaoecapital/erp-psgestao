#!/usr/bin/env bash
# Aplica, EM ORDEM, uma lista de arquivos de migration num Postgres (string de conexão em DBURL) com ON_ERROR_STOP=1.
# É o ÚNICO ponto de aplicação da prova de migration — reusado pelo workflow .github/workflows/prova-migration-pr.yml
# (o VEREDITO da PR) e pelo gate scripts/gates/check-prova-migration-pr.ts (os 3 cenários). Para na PRIMEIRA migration
# que não aplica, ecoando a linha do erro (e, se houver GITHUB_STEP_SUMMARY, também no resumo do job).
#
# Uso: DBURL='postgresql://user:pass@host:porta/db' scripts/merge/prova-migration-aplicar.sh m1.sql m2.sql ...
set -uo pipefail

: "${DBURL:?defina DBURL (string de conexão do Postgres)}"
if [ "$#" -eq 0 ]; then
  echo "uso: DBURL=... $0 <migration.sql> [mais.sql ...]" >&2
  exit 2
fi

sumario() { if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$*" >> "$GITHUB_STEP_SUMMARY"; fi; }

n=$#
for f in "$@"; do
  if [ ! -f "$f" ]; then
    echo "::error::arquivo de migration não encontrado: $f"
    sumario "### ❌ Arquivo não encontrado: \`$f\`"
    exit 1
  fi
  echo "→ aplicando $f"
  # stdout da migration vai para /dev/null; stderr (onde o Postgres escreve ERROR/FATAL) é capturado.
  err=$(psql "$DBURL" -v ON_ERROR_STOP=1 -X -q -f "$f" 2>&1 >/dev/null)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    linha=$(printf '%s\n' "$err" | grep -iE 'ERROR:|FATAL:|PANIC:' | head -1)
    [ -n "$linha" ] || linha=$(printf '%s\n' "$err" | tail -1)
    echo "::error file=$f::$linha"
    sumario "### ❌ Migration reprovada no Postgres efêmero: \`$f\`"
    sumario ""
    sumario '```'
    sumario "$linha"
    sumario '```'
    exit 1
  fi
done

echo "✅ todas as $n migration(s) aplicaram sem erro"
sumario "### ✅ Prova de migration: $n migration(s) aplicada(s) sem erro num Postgres efêmero (esquema de produção)"
exit 0
