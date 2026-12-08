#!/usr/bin/env bash
# RD-107 · Valida XML de NF-e/NFC-e contra o pacote de schemas (xmllint).
# Norma: NT 2025.002 v1.60 RTC · Pacote PL_010i v1.02 · Portal NF-e.
#
# Uso: scripts/fiscal/validar-xml-nfe.sh [--pacote atual|historico] arquivo.xml [...]
#   atual     = docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe (padrão; notas novas)
#   historico = docs/fiscal/xsd/nfe/PL_010b_NT2025_002_v1.30 (conferência de notas antigas)
# Aceita <NFe> ou <nfeProc> (nota autorizada): do nfeProc valida só o <NFe>, porque o pacote não traz o procNFe.
# Sai 0 se todos validam; 1 se algum falha (a saída do xmllint lista o campo).
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/../.." && pwd)"
PACOTE=atual
if [[ "${1:-}" == "--pacote" ]]; then PACOTE="$2"; shift 2; fi
case "$PACOTE" in
  atual) XSD="$RAIZ/docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/nfe_v4.00.xsd" ;;
  historico) XSD="$RAIZ/docs/fiscal/xsd/nfe/PL_010b_NT2025_002_v1.30/nfe_v4.00.xsd" ;;
  *) echo "pacote inválido: $PACOTE (use atual|historico)" >&2; exit 2 ;;
esac
command -v xmllint >/dev/null || { echo "xmllint não encontrado (pacote libxml2-utils)" >&2; exit 2; }
[[ $# -ge 1 ]] || { echo "informe ao menos um XML" >&2; exit 2; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
falhas=0
for f in "$@"; do
  alvo="$f"
  raiz="$(xmllint --xpath 'local-name(/*)' "$f" 2>/dev/null || true)"
  if [[ "$raiz" == "nfeProc" ]]; then
    alvo="$TMP/$(basename "$f").NFe.xml"
    { echo '<?xml version="1.0" encoding="UTF-8"?>'; xmllint --xpath "/*[local-name()='nfeProc']/*[local-name()='NFe']" "$f"; } > "$alvo"
  fi
  echo "== $f (raiz: ${raiz:-?}) · pacote $PACOTE"
  if xmllint --noout --schema "$XSD" "$alvo"; then :; else falhas=$((falhas+1)); fi
done
exit $(( falhas > 0 ? 1 : 0 ))
