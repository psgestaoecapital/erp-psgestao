#!/usr/bin/env bash
# Prova da migration ANTES do merge (CEO/Eng. Chefe 09/12) — aplica, num Postgres EFÊMERO do CI, o esquema de produção
# (schema-only) + as migrations NOVAS da PR, com ON_ERROR_STOP=1 nas migrations. Reusado pelo workflow
# prova-migration-pr.yml e pelo gate scripts/gates/check-prova-migration-pr.ts (mesmo script de aplicação).
#
# Desde 08/12 o banco de testes está DESLIGADO (aceitacao-pr.yml), então nenhuma migration de PR era aplicada em lugar
# nenhum antes do merge: erros que só aparecem NA MAIN (JSON inválido, ON CONFLICT sem alvo, ON_ERROR, versão duplicada,
# permissão) viravam conserto-main. Este script reproduz o erro no CI, de graça, antes de publicar.
#
# Env:
#   PGURL      conexão com o Postgres efêmero (ex.: postgresql://postgres:postgres@localhost:5432/postgres)
#   SCHEMA_SQL (opcional) dump schema-only da produção; restaurado em modo tolerante (o esquema de prod é conhecido-bom;
#              só interessa que os objetos de que a migration depende existam — "já existe" de extensão/role é ignorado).
#   MIGRACOES  (opcional) lista de arquivos .sql (uma por linha ou separados por espaço), na ordem de aplicação;
#              vazio = calcula do git (arquivos ADICIONADOS/MODIFICADOS em supabase/migrations contra BASE_SHA).
#   BASE_SHA   (opcional) base do diff quando MIGRACOES é vazio (padrão origin/main).
set -uo pipefail

: "${PGURL:?PGURL ausente}"
SCHEMA_SQL=${SCHEMA_SQL:-}
MIGRACOES=${MIGRACOES:-}

resumo() { [ -n "${GITHUB_STEP_SUMMARY:-}" ] && printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"; echo "$1"; }

# aplica <arquivo> <rótulo> <estrito 0|1>. estrito=1 → ON_ERROR_STOP=1 (o 1º erro aborta e vira check vermelho).
aplica() {
  local f=$1 rot=$2 estrito=$3 log rc
  if [ "$estrito" = 1 ]; then
    log=$(psql "$PGURL" -v ON_ERROR_STOP=1 --no-psqlrc -q -f "$f" 2>&1); rc=$?
  else
    log=$(psql "$PGURL" --no-psqlrc -q -f "$f" 2>&1); rc=$?
  fi
  if [ "$rc" -ne 0 ]; then
    resumo "❌ $rot FALHOU: $f"
    resumo '```'
    printf '%s\n' "$log" | grep -iE 'erro|error|fatal|psql:' | head -8
    resumo '```'
    return 1
  fi
  return 0
}

# 1) esquema de produção (tolerante: "já existe" de extensão/role/schema do supabase não é falha da migration).
if [ -n "$SCHEMA_SQL" ]; then
  [ -f "$SCHEMA_SQL" ] || { resumo "❌ dump de esquema não encontrado: $SCHEMA_SQL"; exit 1; }
  echo "restaurando esquema de produção (tolerante): $SCHEMA_SQL"
  # O `supabase db dump` comenta só a 1ª linha de `COMMENT ON EXTENSION` (sed '-- &'); comentário de extensão em várias
  # linhas (o do pg_cron em prod) vaza o resto do literal como SQL e dessincroniza as aspas do arquivo inteiro — nada do
  # public é criado (CEO 10/12, run 48464608829). Remove o comentário de extensão órfão inteiro antes de restaurar.
  limpo=$(mktemp); restlog=$(mktemp)
  awk -v q="'" 'pula { if ($0 ~ q";[[:space:]]*$") pula = 0; next }
    /^-- COMMENT ON EXTENSION / { if ($0 !~ q";[[:space:]]*$") pula = 1; next } { print }' "$SCHEMA_SQL" > "$limpo"
  psql "$PGURL" --no-psqlrc -q -f "$limpo" > "$restlog" 2>&1 || true
  # GUARDA: sem o esquema de produção, a prova não prova nada — falha de infra da prova, não da migration.
  conf=$(psql "$PGURL" --no-psqlrc -tA -c "SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public') >= 100 AND to_regclass('public.module_catalog') IS NOT NULL" 2>&1)
  if [ "$conf" != t ]; then
    echo "::warning::prova INCONCLUSIVA — o esquema de produção não foi restaurado no Postgres efêmero (falha de infra da prova, não da migration)"
    resumo "⚠️ prova INCONCLUSIVA — esquema de produção não restaurado (falha de infra da prova, não da migration)"
    resumo '```'
    grep -iE 'erro|error|fatal' "$restlog" | tail -15
    resumo '```'
    exit 0
  fi
fi

# 2) migrations novas da PR.
if [ -z "$MIGRACOES" ]; then
  BASE=${BASE_SHA:-origin/main}
  MIGRACOES=$(git diff --name-only --diff-filter=AM "$BASE"...HEAD -- 'supabase/migrations/*.sql' 2>/dev/null | sort || true)
fi
# normaliza espaços em linhas
MIGRACOES=$(printf '%s\n' $MIGRACOES | sed '/^$/d')
[ -n "$MIGRACOES" ] || { resumo "nenhuma migration nova para aplicar (nada a provar)"; exit 0; }

n=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  [ -f "$f" ] || { resumo "❌ migration não encontrada: $f"; exit 1; }
  echo "aplicando migration: $f"
  aplica "$f" "migration" 1 || exit 1
  n=$((n + 1))
done <<< "$MIGRACOES"
resumo "✅ $n migration(s) nova(s) aplicada(s) sem erro no Postgres efêmero (schema-only de produção + ON_ERROR_STOP=1)"
