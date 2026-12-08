# Catálogo PL_010i v1.02 — diff de schema × o que o ERP preenche (RD-107)

Norma: **NT 2025.002 v1.60 RTC** · Pacote **PL_010i v1.02** · Portal NF-e · RD-107 · trilha `RADAR-8640f2dce6`.
Link oficial do índice de schemas: https://dfe-portal.svrs.rs.gov.br/NFE/Documentos

Comparação **campo a campo** entre o pacote anterior `PL_010b_NT2025_002_v1.30` e o novo
`PL_010i_v1.02` (`NFe/leiauteNFe_v4.00.xsd`, `NFe/DFeTiposBasicos_v1.00.xsd` e
`NFe/tiposBasico_v4.00.xsd`). É a **PR B** da seção 5 de `RTC_14-12-2026.md`.

## Como o diff foi levantado (RD-38)

Nomes de `element`/`attribute`/`complexType`/`simpleType` extraídos dos dois pacotes e comparados
(`comm`). Em seguida cada nome **novo** foi procurado em `src/**` (`git grep -w`) para marcar
`preenche` (há ao menos um arquivo que já cita o campo), `parcial` (citado, mas fora do caminho de
emissão) ou `falta` (nenhuma citação). A coluna **NT** indica a norma de origem provável;
onde o PDF da norma ainda não foi aberto, fica **a confirmar** e **nenhuma regra é aplicada** até a
confirmação (RD-107).

> **Fonte do campo do emissor é NÚCLEO** (`code-desenvolvedor-3`): o preenchimento efetivo (PR D) e o
> validador do emissor (PR C) tocam o builder/XML e saem por aquele Code. Este catálogo é o insumo.

---

## 1. `leiauteNFe_v4.00.xsd` — nomes novos no PL_010i v1.02

Nenhum nome foi **removido** do leiaute (só acréscimos — compatível com o leiaute anterior).

| Campo | NT (provável) | O ERP hoje | Evidência |
|---|---|---|---|
| `tpRegimeIBSCBS` | NT 2025.002 v1.60 (regime de apuração IBS/CBS) | parcial (1 arq.) | citado em `src/**`; confirmar se vai no XML do emissor |
| `cAtivSN` | NT 2026.005 (atividade do Simples) | parcial (1 arq.) | citado em `src/**` |
| `gTribSN` / `cAtivSN` | NT 2026.005 (grupo tributos Simples) | parcial (2 arq.) | citado em `src/**` |
| `vUnComLiq` | NT 2026.008 (valor líquido) | **falta** | 0 citações |
| `vProdLiq` | NT 2026.008 (valor líquido por item) | parcial (1 arq.) | citado em `src/**` |
| `vProdLiqTot` | NT 2026.008 (valor líquido total) | parcial (1 arq.) | citado em `src/**` |
| `cIndOp` | NT 2026.006 (indicador de operação) | parcial (4 arq.) | citado em `src/**` |
| `cIndOpCN` / `gContranotaPR` / `TcIndOpCN` | NT 2026.006 (contranota PR) | **falta** | 0 citações |
| `gIdentificacaoAdicional` / `TIdentificacaoAdicional` | a confirmar (identificação adicional) | **falta** | 0 citações |
| `identProd` / `tpIdentProd` / `cIdentProd` | a confirmar (identificação de produto) | **falta** | 0 citações |
| `indAutomotor` | a confirmar (operação automotor) | **falta** | 0 citações |
| `cCIBObra` | a confirmar (CIB de obra — construção) | **falta** | 0 citações |
| `gPgtoVinc` / `gRefNFe` | NT 2026.006 (vínculo nota × pagamento) | **falta** | 0 citações |
| `ICMSPrevistoPagtoAntecip` / `vICMSPrevisto` | a confirmar (ICMS previsto antecipação) | **falta** | 0 citações |
| `indRefPerda` / `nDPI` | a confirmar | **falta** | 0 citações |
| `infPAA` / `CNPJPAA` / `PAASignature` / `pk_gPgto_idTransacao` / `pk_gPgto_nPag` | a confirmar (PAA / chaves) | **falta** | assinatura/infra; não é dado de negócio do ERP |
| `CNPJAdicional` / `CPFAdicional` | a confirmar | **falta** | 0 citações |
| `ISUFEmit` | a confirmar (IS da UF do emitente) | **falta** | 0 citações |
| `RSAKeyValue` / `SignatureValue` / `RSAKeyValueType` / `Modulus` / `Exponent` (em `tiposBasico`) | infra de assinatura (não é NT de negócio) | não se aplica | tipos de assinatura XML |

## 2. `DFeTiposBasicos_v1.00.xsd` — nomes novos no PL_010i v1.02

| Campo | NT (provável) | O ERP hoje | Observação |
|---|---|---|---|
| `TTribSN` / `gTribSN` / `gCBSSN` / `gIBSSN` / `pCBSSN` / `pIBSSN` / `vCBSSN` / `vIBSSN` | NT 2026.005 (Simples) | parcial | tributos IBS/CBS do Simples |
| `TCIBS_NFe` / `vRedBCCBS` / `vRedBCIBS` / `gRedBC` / `TTribSN` | NT 2025.002 v1.60 | **falta** | redução de BC IBS/CBS |
| `gCBSMonoAdRem` / `gCBSMonoAdValorem` / `gIBSMonoAdRem` / `gIBSMonoAdValorem` / `vBCMono` / `vBCMonoReten` / `pAliqMonoCBS` / `pAliqMonoUF` / `pAliqMonoMun` / `pAliqMonoReten` / `vIBSMonoUF` / `vIBSMonoMun` / `adRemIS` | NT 2025.002 v1.60 (monofásico IBS/CBS/IS) | **falta** | grupos monofásicos novos |
| `gPgto` / `TPgtoVinc` / `TPagRef` / `idTransacao` / `nPag` / `tpMeioPgto` / `refDFe` / `refDFeAnt` / `xDecPag` | NT 2026.006 (vínculo pagamento) | **falta** | pagamento vinculado |
| `gALCZFMCBS` / `TALCZFMCBS` / `TALCZFMCBS_NFe` / `tpALCZFMCBS` | a confirmar (ZFM — CBS) | **falta** | Zona Franca |
| `gpBioDiferenca` / `qBCBioComb` | a confirmar (biocombustível) | **falta** | |
| `vCBSDiferenca` / `vIBSDiferenca` / `TEstornoCred_NFe` / `pDevTrib` | NT 2025.002 v1.60 (diferença/estorno de crédito) | **falta** | |
| `nProcSuframa` / `CNPJBasePSP` / `CNPJReceb` / `indTransicao408` / `dPerda` / `refNFe`(`gRefNFe`) | a confirmar | **falta** | |
| `TChDFeRTC` / `TCnpjRTC` / `TCnpjBaseRTC` / `TDataRTC` | tipos-base RTC (NT 2025.002 v1.60) | não se aplica | tipos auxiliares |

### Removidos no PL_010i (estavam no v1.30 e saíram)

`adRemCBSRet`, `adRemIBSRet`, `gMonoDif`, `pDifCBS`, `pDifIBS`, `pISEspec`, `qBCMonoRet`,
`vCBSMonoDif`, `vIBSMonoDif` — grupos de **diferimento/retenção monofásica** reorganizados no v1.60.
O ERP não cita nenhum deles em `src/**` (0 citações), então a remoção **não quebra** a emissão atual.

## 3. `tiposBasico_v4.00.xsd`

Só acréscimos de infra de assinatura (`TRSAKeyValueType`, `Modulus`, `Exponent`) — **não se aplica**
ao preenchimento de negócio.

> **CNPJ alfanumérico:** o `tiposBasico_v4.00.xsd` do pacote traz o CNPJ alfanumérico. NT de origem
> **a confirmar** — não aplicar regra de validação até o PDF (RD-107).

---

## 4. Ordem de preenchimento (PR D, núcleo)

Da seção 5 de `RTC_14-12-2026.md`, um PR por grupo, pelo risco para 14/12:
`vUnComLiq`/`vProdLiq` → `cAtivSN`/`gTribSN` → `tpRegimeIBSCBS` → `cIndOp`/vínculo pagamento → demais.

## 5. Pendências (RD-107 — nada aplicado sem prova)

- **Regras de validação/rejeição da v1.60:** dependem do **PDF da NT 2025.002 v1.60** (o CEO vai
  anexar). Nenhuma regra é aplicada até o PDF chegar.
- **NT de origem dos campos marcados "a confirmar":** confirmar contra os PDFs das NTs.
- **Nomes das chaves do provedor de emissão** para os campos novos: doc do provedor — a confirmar.

---

_Norma: NT 2025.002 v1.60 RTC / Pacote PL_010i v1.02 / Portal NF-e · Link oficial https://dfe-portal.svrs.rs.gov.br/NFE/Documentos · RD-107 · trilha RADAR-8640f2dce6_
_Code: aud8claudeps · preenchimento efetivo (PR C/D): code-desenvolvedor-3 (núcleo)_
