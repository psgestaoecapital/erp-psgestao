# Casos de teste esperados — saída DPS NFS-e no RTC (IBS/CBS)

Norma: **NFS-e Nacional NT 009 v1.02** (SE-CGNFS-e, 23/10/2026) · leiaute RTC IBS/CBS v1.04.00 · **RD-107**.
Code: **aud8claudeps** (catálogo/regras/testes). A geração da **DPS** no emissor é **núcleo**
(`code-desenvolvedor-3`). Estes arquivos são a **referência de saída** que o gate da PR do emissor usa para
conferir a DPS real gerada a partir da DEMO GE.

Fontes **no repo** (citáveis, nada inventado):
- Planilha oficial de leiaute: `docs/fiscal/xsd/nfse/v1.04.00/anexovi-leiautesrn_rtc_ibscbs-v1-04-02-nt009.xlsx`
  (aba **"LEIAUTE DPS_NFS-e - RT"**) — caminho, ordem, tipo e ocorrência de cada tag.
- PDF da NT: `docs/fiscal/xsd/nfse/v1.04.00/nt-009-se-cgnfse-v1-02.pdf`.
- Catálogo na `main`: `public.fiscal_nfse_rtc_leiaute` (142 linhas; coluna `a_confirmar`, `dominio`, `norma_ref`).

> **RD-107 (não induzir a erro).** `CST` e `cClassTrib` da NFS-e RTC **não têm domínio** no catálogo
> (`dominio = NULL`): ficam **`A CONFIRMAR`** (placeholder `\d{3}` / `\d{6}`), **não** são valor legal. Já
> têm domínio confirmado no catálogo (NT 009 v1.02), e por isso aparecem com código real nos fragmentos:
> `opSimpNac` (1 Não Optante · 2 MEI · 3 ME/EPP · 4 Optante Pendente), `regApIBSCBSSN`
> (1 IBS+CBS pelo SN · 2 CBS pelo SN e IBS regular · 3 ambos regular) e `tpMeioPgto`
> (15 Boleto · 17 Pix QRCode dinâmico · 18 TED · 20 PIX estático · 23 Pix automático · 24 TEF).
> Percentuais/valores numéricos são **ilustrativos** (coerência aritmética para o gate), nunca alíquota legal.

## Estrutura da DPS RTC (do leiaute oficial)

O emissor monta, dentro de `NFSe/infNFSe/DPS/infDPS/`:

- `prest/regTrib/` — regime do prestador: `opSimpNac`, `regApTribSN` (0-1), `regApIBSCBSSN` (0-1), `regEspTrib` (0-1).
- `IBSCBS/` (grupo 0-1) — declarações do emitente para o IBS/CBS:
  - marcadores: `indFinal`, `cIndOp`, `indZFMALC`, `tpOper`, `gRefNFSe/refNFSe`, `tpEnteGov`, `indDoacao`;
  - `imovel/` (locação/unidades imobiliárias), `bensMoveis/`, `condominios/` (casos específicos);
  - `valores/trib/` (1-1):
    - `CST` (1-1, 3 díg.) · `cClassTrib` (1-1, 6 díg.);
    - `gIBSCBS` (0-1) — **só em situações especiais**, com os subgrupos, nesta ordem (todos 0-1):
      `cCredPres`, `gIBSCBSAjuste` (`vIBS`,`vCBS`), `gTribRegular` (`CSTReg`,`cClassTribReg`),
      `gDif` (`pDifUF`,`pDifMun`,`pDifCBS`), `gEstornoCred` (`vIBSEstCred`,`vCBSEstCred`),
      `gPagAntecipado` (`refNFSe`);
  - `gPgtoVinc/pgto/` (NT 2026.006) — vínculo de pagamento: `nPag`, `idTransacao`, `tpMeioPgto`,
    `CNPJReceb`, `CNPJBasePSP` (no leiaute NFS-e são **elementos**, não atributos).

Os totais IBS/CBS (`vIBSTot`, `vCBS`, `gTribSN` do Simples, `totCIBS`…) ficam em
`NFSe/infNFSe/IBSCBS/totCIBS/…`, **gerados pelo sistema** (calculadora nacional), fora da DPS que o emissor envia.

## Arquivos de referência (`esperado/`)

- `dps-trib-cst000.xml` — `valores/trib`, tributação integral (CST 000), `gIBSCBS` **omitido** (0-1). `cClassTrib` A CONFIRMAR.
- `dps-trib-gibscbs-dif.xml` — `valores/trib` com `gIBSCBS/gDif` (diferimento) para exercitar o subgrupo `gIBSCBS`.
- `dps-regtrib-simples.xml` — `prest/regTrib` de prestador ME/EPP optante do Simples (`opSimpNac=3`, `regApIBSCBSSN=1`).
- `dps-gpgtovinc-nt006.xml` — `IBSCBS/gPgtoVinc/pgto` (NT 2026.006), `tpMeioPgto=17` (Pix QRCode dinâmico).

## Como o gate do emissor (núcleo) usa

1. Gera a DPS real da DEMO GE (`b0700000-…`): um caso normal, um do Simples e um com vínculo de pagamento.
2. Confere que os grupos presentes por caso batem com esta referência (presença de `regTrib/opSimpNac`;
   `valores/trib/CST`+`cClassTrib` sempre; `gPgtoVinc/pgto` quando há pagamento vinculado; ordem dos filhos).
3. O que está `A CONFIRMAR` aqui **não** é exigido (não reprova por falta do que a norma ainda não cravou).

## Validação (`validar.sh`)

```
bash docs/fiscal/testes/nfse-rtc/validar.sh
```

Confere **boa formação** XML de cada fragmento. A validação **estrutural contra o schema** depende do
**pacote `.xsd` oficial da NFS-e Nacional**, que **ainda não está vendorizado no repo** (há só o PDF e a
planilha de leiaute). Enquanto o CEO/radar não anexar o pacote de schemas da NFS-e (ex.: `DPS_v1.00.xsd` +
tipos) em `docs/fiscal/xsd/nfse/`, o `validar.sh` aqui fica em boa-formação, e a conformidade de tipos sai
só com o schema — exatamente como `../nfe-rtc/` ganhou o `xmllint --schema` quando o PL_010i entrou.
