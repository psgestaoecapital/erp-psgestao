#!/usr/bin/env bash
# @pos EM PARALELO POR DEMO (Eng. Chefe 09/12, decisão c — etapa intermediária, sem migration e sem mudar spec). Chamado pelo
# aceitacao-pos-migration.yml SÓ com vars.POS_PARALELO_ATIVO=1 (desligado = o comando único de sempre).
#  1. particiona o alvo do @pos (ACEITACAO_ALVO) com scripts/merge/pos-particionar.ts: fase SERIAL (global/catálogo, mais
#     de uma DEMO, ilegível) + até POS_RAIAS (3) RAIAS com DEMOs disjuntas;
#  2. roda a fase SERIAL sozinha (1 worker), como hoje;
#  3. roda as RAIAS ao mesmo tempo, cada uma num processo Playwright próprio (1 worker, storageState e pasta de saída
#     próprios, trava `demo:<id>` de cada DEMO dela);
#  4. junta os logs em PW_LOG (/tmp/pw-pos.log) na ordem serial → raia 1 → raia 2 → raia 3 e sai com erro se QUALQUER
#     fase falhou. O reset da demo é do passo seguinte (scripts/e2e-pos-final.ts), depois de tudo.
# Os argumentos do Playwright são os mesmos de sempre: --project=celular --pass-with-no-tests --grep @pos-migration.
set -uo pipefail
PW_LOG=${PW_LOG:-/tmp/pw-pos.log}
DIR=${POS_PARALELO_DIR:-/tmp/pos-paralelo}
PW=${POS_PLAYWRIGHT:-npx playwright test}   # sobrescrito nos gates por um playwright falso
ARGS=(--project=celular --pass-with-no-tests --grep @pos-migration)
mkdir -p "$DIR"; : > "$PW_LOG"
inicio=$(date +%s)

particao=$(npx --yes tsx scripts/merge/pos-particionar.ts ${ACEITACAO_ALVO:-e2e/jornadas/aceitacao} 2> "$DIR/particionar.err") \
  || { echo "::warning::pos-paralelo: particionamento falhou ($(head -c 300 "$DIR/particionar.err")) — roda tudo em série (como hoje)"; \
       $PW ${ACEITACAO_ALVO:-e2e/jornadas/aceitacao} "${ARGS[@]}" 2>&1 | tee "$PW_LOG"; exit "${PIPESTATUS[0]}"; }
printf '%s' "$particao" > "$DIR/particao.json"
n_serial=$(jq '.serial | length' <<< "$particao"); n_raias=$(jq '.raias | length' <<< "$particao")
echo "pos-paralelo: fase serial com $n_serial spec(s) (~$(jq '.serialSegundos | floor' <<< "$particao") s) + $n_raias raia(s): $(jq -r '[.raias[] | "[\(.demos | map(.[-2:]) | join(","))] \(.specs | length) specs ~\(.segundos | floor) s"] | join(" · ")' <<< "$particao")"

falhou=0
if [ "$n_serial" -gt 0 ]; then
  echo "===== FASE SERIAL ($n_serial spec(s)) =====" | tee -a "$PW_LOG"
  # shellcheck disable=SC2046
  POS_RAIA=serial $PW $(jq -r '.serial[]' <<< "$particao") "${ARGS[@]}" --output=test-results/raia-serial > "$DIR/serial.log" 2>&1 || falhou=1
  cat "$DIR/serial.log" | tee -a "$PW_LOG" > /dev/null
fi
t_serial=$(( $(date +%s) - inicio ))

pids=()
for i in $(seq 1 "$n_raias"); do
  demos=$(jq -r --argjson i "$((i - 1))" '.raias[$i].demos | join(" ")' <<< "$particao")
  # shellcheck disable=SC2046
  POS_RAIA=$i POS_RAIA_DEMOS="$demos" $PW $(jq -r --argjson i "$((i - 1))" '.raias[$i].specs[]' <<< "$particao") "${ARGS[@]}" \
    --output="test-results/raia-$i" > "$DIR/raia-$i.log" 2>&1 &
  pids+=("$!")
done
for i in "${!pids[@]}"; do
  wait "${pids[$i]}" || falhou=1
  { echo "===== RAIA $((i + 1)) (DEMOs: $(jq -r --argjson i "$i" '.raias[$i].demos | map(.[-2:]) | join(","))' <<< "$particao")) ====="; cat "$DIR/raia-$((i + 1)).log"; } | tee -a "$PW_LOG" > /dev/null
done
t_total=$(( $(date +%s) - inicio ))
echo "pos-paralelo: fase serial ${t_serial}s · total ${t_total}s · $([ "$falhou" = 0 ] && echo VERDE || echo VERMELHO)" | tee -a "$PW_LOG"
exit "$falhou"
