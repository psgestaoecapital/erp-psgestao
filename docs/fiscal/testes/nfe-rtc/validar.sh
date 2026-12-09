#!/usr/bin/env bash
# Valida os GRUPOS RTC dos fragmentos de referência contra o PL_010i v1.02 (RD-107).
# Uso: bash docs/fiscal/testes/nfe-rtc/validar.sh
# Requer: xmllint (libxml2). Saída: uma linha OK/FALHA por grupo; exit!=0 se algo falhar.
set -u
cd "$(dirname "$0")"
XSD="_schema/validar-rtc.xsd"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
rc=0
val() { # $1=arquivo $2=xpath(elemento) $3=rótulo
  local f="$1" xp="$2" rot="$3" frag="$tmp/frag.xml"
  if ! xmllint --xpath "$xp" "$f" > "$frag" 2>/dev/null; then
    echo "FALHA  $rot ($f): elemento $xp não encontrado"; rc=1; return
  fi
  if xmllint --noout --schema "$XSD" "$frag" >/dev/null 2>&1; then
    echo "OK     $rot ($f)"
  else
    echo "FALHA  $rot ($f):"; xmllint --noout --schema "$XSD" "$frag" 2>&1 | sed 's/^/        /'; rc=1
  fi
}
# item (det/imposto/IBSCBS -> TTribNFe)
val esperado/crt1-cst000-simples.xml '//IBSCBS' 'CRT1 Simples  IBSCBS (CST 000)'
val esperado/crt3-cst000-normal.xml  '//IBSCBS' 'CRT3 Normal   IBSCBS (CST 000)'
val esperado/crt4-cst000-mei.xml     '//IBSCBS' 'CRT4 MEI      IBSCBS (CST 000)'
# esqueletos estruturais CST 400/410/550 (choice omitido; cClassTrib = A CONFIRMAR na NT v1.60)
val esperado/crt3-cst400-nao-incidencia.xml '//IBSCBS' 'CRT3 Normal   IBSCBS (CST 400)'
val esperado/crt3-cst410-isencao.xml        '//IBSCBS' 'CRT3 Normal   IBSCBS (CST 410)'
val esperado/crt3-cst550-suspensao.xml      '//IBSCBS' 'CRT3 Normal   IBSCBS (CST 550)'
# esqueletos CRT 1 Simples CST 400/410/550 (gTribSN omitido na não-tributação; cClassTrib = A CONFIRMAR)
val esperado/crt1-cst400-nao-incidencia.xml '//IBSCBS' 'CRT1 Simples  IBSCBS (CST 400)'
val esperado/crt1-cst410-isencao.xml        '//IBSCBS' 'CRT1 Simples  IBSCBS (CST 410)'
val esperado/crt1-cst550-suspensao.xml      '//IBSCBS' 'CRT1 Simples  IBSCBS (CST 550)'
# total (total/IBSCBSTot -> TIBSCBSMonoTot)
val esperado/total-ibscbs-simples.xml '//IBSCBSTot' 'Total Simples IBSCBSTot'
# NT 2026.006: vínculo de pagamento (infNFe/gPgtoVinc -> TPgtoVinc); evento 110300 = núcleo
val esperado/vinc-pagamento-gpgtovinc.xml '//gPgtoVinc' 'NT006 Vínculo gPgtoVinc'
exit $rc
