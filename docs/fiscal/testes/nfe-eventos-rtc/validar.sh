#!/usr/bin/env bash
# Valida os fragmentos detEvento de referência (esperado/*.xml) contra os XSDs oficiais dos
# eventos RTC no pacote PL_010i v1.02 (NT 2026.011 v1.00 · RD-107).
# Uso: bash docs/fiscal/testes/nfe-eventos-rtc/validar.sh
# Requer: xmllint (libxml2). Cada arquivo valida contra o XSD do seu tpEvento (root detEvento,
# namespace http://www.portalfiscal.inf.br/nfe). Exit!=0 se algo falhar.
set -u
cd "$(dirname "$0")"
XSDDIR="../../xsd/nfe/PL_010i_v1.02/Evento"
rc=0
val() { # $1=arquivo $2=xsd $3=rótulo
  if xmllint --noout --schema "$XSDDIR/$2" "esperado/$1" >/dev/null 2>&1; then
    echo "OK     $3  ($1 -> $2)"
  else
    echo "FALHA  $3  ($1 -> $2):"; xmllint --noout --schema "$XSDDIR/$2" "esperado/$1" 2>&1 | sed 's/^/        /'; rc=1
  fi
}
val e211122-cred-cbs-devolucao.xml e211122_v1.00.xsd '211122 Aprop. crédito CBS devolução (AN)'
val e211134-aceite-credito.xml     e211134_v1.00.xsd '211134 Aceite de crédito na apuração (SVRS)'
val e412150-desembaraco-apresentacao.xml e412150_v1.00.xsd '412150 Desembaraço: apresentação (SVRS)'
val e412154-desembaraco-conclusao.xml    e412154_v1.00.xsd '412154 Desembaraço: conclusão (SVRS)'
exit $rc
