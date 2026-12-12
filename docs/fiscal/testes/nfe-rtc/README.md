# Casos de teste esperados — saída NF-e/NFC-e no RTC (por CRT × CST IBS/CBS)

Norma: NT 2025.002 v1.60 RTC · pacote **PL_010i v1.02** · NT 2026.005 v1.01 (Simples) · NT 2026.008
(valor líquido) · **NT 2026.006 v1.02 (vínculo de pagamento)** · RD-107 · trilha `RADAR-8640f2dce6`.
Code: **aud8claudeps** (catálogo/regras/testes). A geração do XML no emissor é **núcleo**
(`code-desenvolvedor-3`, PR D). Estes arquivos são a **referência que o gate da PR C** usa para conferir
o XML real gerado a partir da DEMO GE (`xmllint` contra o PL_010i + conferência dos grupos RTC).

> **RD-107 (não induzir a erro).** O que está abaixo vem **só** do schema `PL_010i v1.02` (estrutura, tipos,
> ocorrências — citável, no repo) e do catálogo nacional já na main (`fiscal_nfe_simples_rtc` /
> `fiscal_nfe_simples_rtc_regra`, NT 2026.005 v1.01). **O `cClassTrib` exato por CST, as alíquotas e quando
> cada `choice` de `gIBSCBS`/`gTribSN` é obrigatório** continuam marcados **`A CONFIRMAR`** e **não** cravados
> em valor. Nenhum valor legal foi inventado.
>
> **PDF da NT 2025.002 v1.60 agora no repo** (`docs/fiscal/nt/NT_2025.002_v1.60_RTC_NF-e_IBS_CBS_IS.pdf`).
> A conferência dele mudou dois pontos desta referência, ambos citáveis:
> - **A tabela `cClassTrib` NÃO vem no PDF da NT.** O **Anexo III** da própria NT v1.60 ("CÓDIGO DE
>   CLASSIFICAÇÃO TRIBUTÁRIA DO IBS E DA CBS (cClassTrib)") diz: *"Tabela publicada na aba 'Documentos',
>   opção 'Diversos' do Portal Nacional da Nota Fiscal Eletrônica"*. Logo o `cClassTrib` por CST **segue
>   externo ao repo** e permanece `A CONFIRMAR` — não é o PDF da NT que o resolve, e sim essa tabela
>   separada do Portal (o CEO/radar precisa anexá-la).
> - **MEI (CRT 4) confirmado adiado.** O PDF v1.60 diz literalmente: *"CRT=4-MEI e Tributação Monofásica
>   serão publicadas em NT futura"*. Então os casos de CRT 4 além do esqueleto genérico (qualquer CST)
>   **não são montados** — o tratamento do MEI no RTC só sai em NT futura. Era uma suposição; agora é fato citado.

## Fonte da estrutura (schema PL_010i v1.02)

`det/imposto/IBSCBS` é do tipo **`TTribNFe`** (`docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/DFeTiposBasicos_v1.00.xsd`):

```
IBSCBS (TTribNFe)
├─ CST          (TCST, \d{3})            — Código Situação Tributária do IBS/CBS
├─ cClassTrib   (TcClassTrib)            — Classificação tributária (define quais subgrupos vêm)
├─ indDoacao    (0-1)                    — doação/amostra grátis
├─ choice (0-1):
│   ├─ gIBSCBS       (TCIBS_NFe)         — operação tributada normal
│   ├─ gIBSCBSMono   (TMonofasia)        — CST 620 (monofásico)
│   ├─ gTransfCred   (TTransfCred)       — CST 800
│   └─ gAjusteCompet (TAjusteCompet)     — CST 811
├─ gTribSN      (TTribSN, 0-1)           — composição IBS/CBS do Simples Nacional
│   ├─ gIBSSN { pIBSSN, vIBSSN }
│   └─ gCBSSN { pCBSSN, vCBSSN }
├─ gEstornoCred (0-1)
└─ choice (0-1): gCredPresOper | gCredPresIBSZFM
```

`det/prod` (NT 2026.008, `leiauteNFe_v4.00.xsd`) traz o par opcional **`vUnComLiq` + `vProdLiq`** (valor
líquido sem tributos) numa `sequence` 0-1, logo após `vProd`; `vProdLiqTot` no total.

`emit/tpRegimeIBSCBS` (0-1, enum 1..4) — **domínio confirmado** no catálogo `fiscal_nfe_simples_rtc`
(NT 2026.005 v1.01):

| tpRegimeIBSCBS | Significado (NT 2026.005 v1.01) |
|---|---|
| 1 | Contribuinte do Simples Nacional (CRT=1 ou 2) **optante** pelo Regime Regular do IBS/CBS |
| 2 | Optante pendente do Simples (CRT=1) e **não** optante do regime regular do IBS/CBS |
| 3 | Optante pendente do Simples, excesso de sublimite (CRT=2), não optante do regime regular |
| 4 | Optante pendente do Simples (migra para CRT=1 ou 2) e optante do regime regular do IBS/CBS |

## Matriz CRT × CST (o que a saída deve conter)

- **CRT 1 — Simples Nacional.** O item traz `tpRegimeIBSCBS` no `emit` e o grupo **`gTribSN`**
  (`gIBSSN`+`gCBSSN`) no item; os totais trazem `IBSCBSTot/gTribSN` com `vIBSSN`/`vCBSSN` = soma dos itens
  (rejeições W59h-10/20, W59i-10, W59j-10 — catálogo `fiscal_nfe_simples_rtc_regra`).
- **CRT 3 — Regime Normal.** Sem `gTribSN` e sem `tpRegimeIBSCBS`; o item usa o grupo regular **`gIBSCBS`**
  (`TCIBS_NFe`) conforme o CST/`cClassTrib`.
- **CRT 4 — MEI.** **Adiado por NT futura** (fato citado: o PDF v1.60 diz *"CRT=4-MEI e Tributação
  Monofásica serão publicadas em NT futura"*). Só há o esqueleto genérico CST 000 (sem `gTribSN`); CRT 4 ×
  CST 400/410/550 **não é montado** até a NT do MEI.

| CST | Situação (semântica exata = **A CONFIRMAR** na NT v1.60) | CRT 1 (Simples) | CRT 3 (Normal) | CRT 4 (MEI) |
|---|---|---|---|---|
| **000** | Tributação integral | `gTribSN` + totais `gTribSN` | `gIBSCBS` com `gIBSUF/gIBSMun/gCBS` | esqueleto (sem `gTribSN`); adiado |
| **400** | Não incidência / imune (A CONFIRMAR) | esqueleto `CST`+`cClassTrib`, `gTribSN` omitido | `gIBSCBS` pode ser omitido (choice 0-1) | adiado (NT futura) |
| **410** | Isenção / desoneração (A CONFIRMAR) | esqueleto `CST`+`cClassTrib`, `gTribSN` omitido | A CONFIRMAR (gIBSCBS/sem valor) | adiado (NT futura) |
| **550** | Suspensão / diferimento (A CONFIRMAR) | esqueleto `CST`+`cClassTrib`, `gTribSN` omitido | A CONFIRMAR | adiado (NT futura) |

> O `cClassTrib` que acompanha cada CST, as alíquotas `pIBS*/pCBS*` e a obrigatoriedade de cada `choice` só
> são cravados quando o PDF da NT 2025.002 v1.60 entrar no repo. Até lá, os fragmentos de CST 400/410/550
> são **esqueletos estruturais** (tags válidas no schema, valores `A CONFIRMAR`), não casos fechados.

## Arquivos de referência (`esperado/`)

Cada `.xml` é o grupo `det` esperado (fragmento, não a NF-e inteira) para o gate casar contra o XML real:

- `crt1-cst000-simples.xml` — Simples, CST 000, item com `gTribSN` + `vProdLiq`.
- `crt3-cst000-normal.xml`  — Regime Normal, CST 000, item com `gIBSCBS` + `vProdLiq`.
- `crt4-cst000-mei.xml`     — MEI, CST 000, esqueleto (sem `gTribSN` até a NT v1.60; marcado A CONFIRMAR).
- `crt3-cst400-nao-incidencia.xml` — Regime Normal, CST 400 (não incidência/imune): esqueleto `CST`+`cClassTrib`, `choice` gIBSCBS **omitido** (minOccurs=0). A CONFIRMAR.
- `crt3-cst410-isencao.xml` — Regime Normal, CST 410 (isenção/desoneração): esqueleto `CST`+`cClassTrib`, `choice` omitido. A CONFIRMAR.
- `crt3-cst550-suspensao.xml` — Regime Normal, CST 550 (suspensão/diferimento): esqueleto `CST`+`cClassTrib`, `choice` omitido. A CONFIRMAR.
- `crt1-cst400-nao-incidencia.xml` — Simples, CST 400 (não incidência/imune): esqueleto `CST`+`cClassTrib`, `gTribSN` omitido (minOccurs=0). A CONFIRMAR.
- `crt1-cst410-isencao.xml` — Simples, CST 410 (isenção/desoneração): esqueleto `CST`+`cClassTrib`, `gTribSN` omitido. A CONFIRMAR.
- `crt1-cst550-suspensao.xml` — Simples, CST 550 (suspensão/diferimento): esqueleto `CST`+`cClassTrib`, `gTribSN` omitido. A CONFIRMAR.
- `total-ibscbs-simples.xml`— totais `IBSCBSTot/gTribSN` do Simples (soma dos itens).
- `vinc-pagamento-gpgtovinc.xml` — **NT 2026.006**, grupo `infNFe/gPgtoVinc` (tipo `TPgtoVinc`): vínculo
  com a transação de pagamento iniciada **antes** da emissão (boleto/Pix dinâmico). É o grupo do **corpo
  da NF-e**, não o evento `110300` (esse é do emissor = núcleo). Pela estrutura do schema (não do catálogo),
  `nPag` e `idTransacao` são **atributos** de `gPgto`, e os filhos, em ordem, são `tpMeioPgto`, `CNPJReceb`,
  `CNPJBasePSP`. `tpMeioPgto` fica **A CONFIRMAR** (domínio da Tabela Nacional de Meios de Pagamento,
  IT DFe 2026.001, ainda não vendorizada); CNPJs/idTransacao ilustrativos.

> Os esqueletos CST 400/410/550 provam **só** que `CST`+`cClassTrib` sem o `choice` de operação
> tributada é estruturalmente válido em `TTribNFe` (o `choice` é `minOccurs=0`). `cClassTrib` é
> **placeholder `\d{6}` A CONFIRMAR** — não é valor legal; a semântica exata de cada CST (se 410/550
> exigem `gIBSCBS` com alíquota 0 / `pDif`) sai só com o PDF da NT 2025.002 v1.60.

Os valores numéricos são **ilustrativos** (aritmética coerente entre item e total, para o gate conferir a
soma), nunca alíquota legal. Alíquota real/`cClassTrib` = A CONFIRMAR na NT v1.60.

## Como o gate da PR C usa

1. Gera 3 XMLs reais da DEMO GE (`b0700000-…`): Simples (CRT 1), Normal (CRT 3), e um com valor líquido.
2. Valida com `xmllint --schema` contra `docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd`.
3. Confere que, por CRT, os grupos presentes batem com esta matriz (presença de `gTribSN` só em Simples;
   `tpRegimeIBSCBS` ∈ {1,2,3,4}; `vProdLiq` ≤ `vProd`; soma dos `vIBSSN`/`vCBSSN` = total).
4. O que estiver `A CONFIRMAR` aqui **não** é exigido pelo gate (não reprova por falta do que a norma ainda
   não definiu).

## Validação dos fragmentos contra o schema oficial (`validar.sh`)

Até aqui os fragmentos só eram conferidos por leitura. Agora há prova de conformidade **estrutural**
contra o pacote oficial PL_010i v1.02, sem depender do PDF da NT (que ainda não chegou):

```
bash docs/fiscal/testes/nfe-rtc/validar.sh
```

O driver `_schema/validar-rtc.xsd` **inclui** o schema oficial `DFeTiposBasicos_v1.00.xsd` (sem redefinir
nada) e só declara como raiz global os grupos que o gate confere:

- `IBSCBS`    → tipo real **`TTribNFe`** (grupo `det/imposto/IBSCBS` do item);
- `IBSCBSTot` → tipo real **`TIBSCBSMonoTot`** (é esse o tipo do `total/IBSCBSTot` em
  `leiauteNFe_v4.00.xsd:5846` — a seção "Fonte da estrutura" acima citava `TIBSCBSTot`, que é o tipo
  antigo; o total RTC usa `TIBSCBSMonoTot`, que tem o ramo `gTribSN` do Simples).
- `gPgtoVinc` → tipo real **`TPgtoVinc`** (`infNFe/gPgtoVinc` em `leiauteNFe_v4.00.xsd:6359`, definido em
  `DFeTiposBasicos_v1.00.xsd:1923`) — NT 2026.006 vínculo de pagamento.

Saída atual (todos os grupos conformes ao PL_010i v1.02):

```
OK     CRT1 Simples  IBSCBS (CST 000) (esperado/crt1-cst000-simples.xml)
OK     CRT3 Normal   IBSCBS (CST 000) (esperado/crt3-cst000-normal.xml)
OK     CRT4 MEI      IBSCBS (CST 000) (esperado/crt4-cst000-mei.xml)
OK     CRT3 Normal   IBSCBS (CST 400) (esperado/crt3-cst400-nao-incidencia.xml)
OK     CRT3 Normal   IBSCBS (CST 410) (esperado/crt3-cst410-isencao.xml)
OK     CRT3 Normal   IBSCBS (CST 550) (esperado/crt3-cst550-suspensao.xml)
OK     CRT1 Simples  IBSCBS (CST 400) (esperado/crt1-cst400-nao-incidencia.xml)
OK     CRT1 Simples  IBSCBS (CST 410) (esperado/crt1-cst410-isencao.xml)
OK     CRT1 Simples  IBSCBS (CST 550) (esperado/crt1-cst550-suspensao.xml)
OK     Total Simples IBSCBSTot (esperado/total-ibscbs-simples.xml)
OK     NT006 Vínculo gPgtoVinc (esperado/vinc-pagamento-gpgtovinc.xml)
```

A validação revelou (e esta PR corrigiu) dois descompassos estruturais nos fragmentos de referência:

1. `crt3-cst000-normal.xml`: faltava **`vIBS`** — obrigatório em `TCIBS_NFe` logo após `gIBSMun`
   (`vIBS = vIBSUF + vIBSMun`). Sem ele, `xmllint` acusava *"Element 'gCBS': This element is not
   expected. Expected is ( vIBS )"*.
2. `total-ibscbs-simples.xml`: faltava **`vBCIBSCBS`** — primeiro filho obrigatório de
   `TIBSCBSMonoTot`. Valor ilustrativo (A CONFIRMAR na NT v1.60), coerente com o item.

Como `det`/`IBSCBS`/`IBSCBSTot` são elementos **locais** no leiaute (sem raiz global), o `validar.sh`
recorta o grupo com `xmllint --xpath` e valida contra o driver. Os valores seguem ilustrativos; a prova
aqui é **só de estrutura/tipos** do schema oficial, nunca de valor legal.
