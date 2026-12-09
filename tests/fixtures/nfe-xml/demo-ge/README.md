# XMLs da DEMO GE para o gate PL_010i (RD-107)

Coloque aqui **só** XMLs gerados na empresa DEMO GE (`b0700000-0000-4000-a000-000000000004`), em homologação.
Nenhum dado de cliente real (LGPD/RD-69).

Nomes esperados (gate `scripts/gates/check-xml-nfe-pl010i.ts`):
- `a-venda-ibscbs.xml` — venda normal com IBS/CBS;
- `b-simples-cativsn.xml` — emitente do Simples com `cAtivSN` (depois da PR D de `cAtivSN`);
- `c-valor-liquido.xml` — item com `vUnComLiq`/`vProdLiq` (depois da PR D de valor líquido).

Pode ser o `<NFe>` ou o `<nfeProc>` autorizado. Todo `.xml` desta pasta precisa validar no PL_010i v1.02
(`scripts/fiscal/validar-xml-nfe.sh arquivo.xml`). XML que não validar: anotar o campo e corrigir o gerador na PR D.
