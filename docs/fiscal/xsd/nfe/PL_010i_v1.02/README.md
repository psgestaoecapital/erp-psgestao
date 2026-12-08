# PL_010i v1.02 — schemas NF-e/NFC-e (RTC)

Pacote oficial de schemas XSD da NF-e/NFC-e modelo 55/65, gravado **como recebido**: nenhum `.xsd`
foi alterado nem renomeado. Este README é o único arquivo acrescentado à pasta.

| Item | Valor |
|---|---|
| Origem | Portal Nacional da NF-e — <https://dfe-portal.svrs.rs.gov.br/NFe/Documentos> (pacote obtido e anexado pelo CEO em 07/12/2026) |
| Arquivo recebido | `PL_010i_v1.02.zip` — 74.509 bytes |
| sha256 do zip | `47816c411efac8b585e98d2f7526e9ccf30c96aa4824599f3684270adaf5f25b` (conferido nesta PR) |
| NTs que cobre | NT 2025.002 **v1.60** RTC (ATC RFB/CGIBS nº 14/2026) · NT 2026.005 (Simples Nacional, `cAtivSN`) · NT 2026.006 (vinculação de pagamento) · NT 2026.008 (valor líquido, `vUnComLiq`/`vProdLiq`) |
| Substitui (notas novas) | `../PL_010b_NT2025_002_v1.30/` — **mantido** para notas já autorizadas e conferência histórica |

> **A confirmar (RD-107).** O `tiposBasico_v4.00.xsd` deste pacote também traz o **CNPJ
> alfanumérico** (padrões `[0-9A-Z]{12}[0-9]{2}` e chave de acesso `[0-9]{6}[0-9A-Z]{12}[0-9]{26}`),
> mudança que o repositório associa à NT 2026.004 (`docs/fiscal/nt/`). Qual NT rege isso neste
> pacote fica **a confirmar** no PDF da NT 2025.002 v1.60, que ainda não foi anexado. Nenhuma regra
> de rejeição é derivada deste pacote: as regras vêm do PDF.

## Conteúdo e data de cada arquivo (data gravada no zip)

### `NFe/` — validação do XML da nota (raiz: `nfe_v4.00.xsd`)

| Arquivo | Data no zip | sha256 |
|---|---|---|
| `leiauteNFe_v4.00.xsd` | 30/11/2026 20:32 | `920eaf722fb4bf1dc807ae23629cc6dca2829a5db46661f635392a1e32cd44ea` |
| `DFeTiposBasicos_v1.00.xsd` | 04/12/2026 16:52 | `e7e675cf0be2842487ed2b50da946f1acc1d9a527d981b6e47bc3f761af3e851` |
| `tiposBasico_v4.00.xsd` | 23/06/2026 23:17 | `772619c85723e598840667ca66e7298a250442df47eeb94b397d2a333ce62047` |
| `nfe_v4.00.xsd` | 22/06/2026 11:18 | `adce3646c13ceb54922ec3142fc1dc45bd4fb839ac35ad583e86c733c07d27df` |
| `xmldsig-core-schema_v1.01.xsd` | 22/06/2026 11:18 | `f56744a5f51c03f027de13f39f869307091781a9ef1d91b1ebe14719ce28e1ac` |

### `Evento/` — 20 schemas de evento RTC + `tiposBasico_v1.03.xsd`

| Arquivo | Data no zip | sha256 |
|---|---|---|
| `e110001_v1.00.xsd` | 04/12/2026 16:31 | `40f755a7c4019eee38e547e1f84f8121cd638314c1dfec31e1a471b57e60938d` |
| `e112110_v1.00.xsd` | 01/12/2026 04:16 | `4df2a14f07177e62f5ed9c1ae398af323e57de7ca6b32c91e605a2425c2b33ac` |
| `e112120_v1.00.xsd` | 01/12/2026 04:17 | `44bf55675fd441a8193682c40fbcf8ed6722a0ebb2b18343268dba483374ba3c` |
| `e112130_v1.00.xsd` | 07/12/2026 02:13 | `044ac18973411b001c70bb01943a86f5a6909339eb89dc7b7b0ebf2765a3e6c5` |
| `e112140_v1.00.xsd` | 01/12/2026 03:45 | `6e4c2dc5e2437f9de229229d515b682f2f7e4dfa1818b1175a0bd00edb6dc7dd` |
| `e112150_v1.00.xsd` | 01/12/2026 03:03 | `e926af5147dd44465d0ecaaa906441d907fc1ea5d1589345dd1a4d2677e305eb` |
| `e211110_v1.00.xsd` | 07/12/2026 02:04 | `b74f8949efdca0fcc20d0807f182686e81ba4bce065aaaafa6272752d528ba3f` |
| `e211122_v1.00.xsd` | 01/12/2026 03:44 | `e78c362c9154319cd15550cd236bb35242a24c80268be3161507dd2e916c8568` |
| `e211124_v1.00.xsd` | 07/12/2026 02:04 | `a5e922ad6a90923bdc20988b33cf1d5547404db66817d4e4e92f9fe2b2908072` |
| `e211128_v1.00.xsd` | 01/12/2026 03:52 | `61b2c949d3cd1b1476c348f22621cd51e745ee4e7babe92540766fb62c881fb5` |
| `e211130_v1.00.xsd` | 01/12/2026 03:53 | `3f2e5a670019ad1d9af12133f400d8287018eebe77553b4e87fb993da8c3c8c4` |
| `e211134_v1.00.xsd` | 01/12/2026 02:31 | `694e2aa9ae96010d98f96cf3d898d032644256eea7bd362b365e666fdf554287` |
| `e211140_v1.00.xsd` | 01/12/2026 03:54 | `8b9a7cc6c4f4f0e4c43335fd4a9f517e91382bd6183ae322f03006f7ea95b62f` |
| `e211150_v1.00.xsd` | 01/12/2026 03:56 | `32e52ae061a6def4ddfdaaf066eacd99c34488024167859013ef554b47016666` |
| `e212110_v1.00.xsd` | 01/12/2026 04:06 | `9b4b1aeb669f149d45dc61931de5dfe89d232253bdd0d08ff1d035265a732c3f` |
| `e212120_v1.00.xsd` | 01/12/2026 04:08 | `2fbb4aa1eb14155debb805309bffdc9763a8afa1b890b2361b787604e2e2c08a` |
| `e412120_v1.00.xsd` | 01/12/2026 04:09 | `56dc2f19baf652574df4fe16bddf5815eecc23d63c32484b5dd0b0d5a0a49f32` |
| `e412130_v1.00.xsd` | 01/12/2026 04:10 | `7155501c2e14785beb7a17f21939a06a243900076bffbc52661a5dca47e4b9b9` |
| `e412150_v1.00.xsd` | 01/12/2026 04:13 | `3d6e5c49f6327d0327b64dff07395b8f86f8267b76893c47a452d52e57297508` |
| `e412154_v1.00.xsd` | 01/12/2026 04:13 | `531e00032feca1f3fe991a3d5f631892e5b37fba30928b64570125562c5480fc` |
| `tiposBasico_v1.03.xsd` | 01/12/2026 03:29 | `1fa8e763cafb07cc570afc126c3ee55a5adba071d160eaa2bff4903b0c7fbcd4` |

Conferir localmente: `cd docs/fiscal/xsd/nfe/PL_010i_v1.02 && sha256sum NFe/* Evento/*`.

## Comparação rápida com o que já estava no repositório

- `NFe/`: `leiauteNFe`, `DFeTiposBasicos`, `tiposBasico` e `nfe_v4.00` **diferem** do PL_010b v1.30
  (o `nfe_v4.00.xsd` muda só o comentário de cabeçalho e a quebra de linha final); `xmldsig-core-schema_v1.01.xsd` é
  **idêntico**. O diff campo a campo do leiaute é a PR B (`docs/fiscal/catalogo_PL_010i.md`).
- `Evento/` × `../Eventos_RTC/`: 15 schemas de evento com o mesmo nome e o `tiposBasico_v1.03.xsd` **mudaram**; **novos** neste pacote:
  `e211122`, `e211134`, `e412150`, `e412154` (e `e112120`, que lá está gravado com um espaço no
  nome, `e112120_v1.00 .xsd`, e também difere deste). O `e211120` de `Eventos_RTC/` **não** vem neste pacote.
  `Eventos_RTC/` fica como está (histórico).

## Uso

Raiz de validação da nota: `NFe/nfe_v4.00.xsd` (inclui `leiauteNFe` → `tiposBasico`,
`DFeTiposBasicos`, `xmldsig`). Exemplo: `xmllint --noout --schema NFe/nfe_v4.00.xsd nota.xml`.
O validador do emissor passa a usar este pacote nas notas novas na PR C (RD-107).

Norma: NT 2025.002 v1.60 RTC · Pacote PL_010i v1.02 · Portal NF-e · RD-107 · trilha `RADAR-8640f2dce6`.
