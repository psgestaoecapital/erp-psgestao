#!/usr/bin/env bash
# Conferencia dos fragmentos esperados da DPS NFS-e RTC (NT 009 v1.02).
#
# ATENCAO (RD-107 / RD-38): o pacote de SCHEMA (.xsd) oficial da NFS-e Nacional NAO esta vendorizado no
# repo (ha so o PDF da NT 009 v1.02 e a planilha de leiaute em docs/fiscal/xsd/nfse/v1.04.00/). Por isso,
# diferente de ../nfe-rtc/validar.sh (que valida com `xmllint --schema` contra o PL_010i), aqui a prova e
# apenas de BOA FORMACAO XML. A validacao estrutural contra o schema fica PENDENTE da vendorizacao do
# pacote oficial da NFS-e Nacional (ex.: DPS_v1.00.xsd / tiposComplexos). Ver README.md.
set -euo pipefail
cd "$(dirname "$0")"

fail=0
for f in esperado/*.xml; do
  if xmllint --noout "$f" 2>/dev/null; then
    printf 'OK     %s\n' "$f"
  else
    printf 'FALHOU %s\n' "$f"
    xmllint --noout "$f" || true
    fail=1
  fi
done

if [ "$fail" -ne 0 ]; then
  echo "Ha fragmento mal formado." >&2
  exit 1
fi
echo "Todos os fragmentos bem formados (validacao contra XSD oficial PENDENTE — ver README.md)."
