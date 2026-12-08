# Casos de teste esperados — Eventos RTC da NF-e/NFC-e (NT 2026.011 v1.00, onda 1)

Norma: **Ato Técnico Conjunto RFB/CGIBS nº 14/2026** (DOU extra 04/12/2026) · **NT 2026.011 v1.00**
(Eventos da NF-e/NFC-e) · schemas **PL_010i v1.02** · RD-107 · Conformidade `NT-NFE-2026.011`.
Code: **aud8claudeps** (catálogo/regras/testes). A **geração/envio do evento no emissor é núcleo**
(`code-desenvolvedor-3`). Estes arquivos são a **referência** que o gate da PR do emissor usa para
conferir o `detEvento` real montado a partir da DEMO GE (`xmllint` contra o XSD do evento).

Envio **individual** (sem lote). Autorizador: SVRS, exceto o **211122**, que vai ao **Ambiente Nacional**.
Catálogo nacional na main: `public.fiscal_nfe_evento_rtc` (PR #8121).

> **RD-107 (não induzir a erro).** A estrutura abaixo vem **só** do schema `PL_010i v1.02` (elementos, tipos,
> ocorrências — citável, no repo) e do catálogo já na main. Os **valores numéricos são ilustrativos**
> (ex.: `vCredCBS`); **nenhuma alíquota ou valor legal foi cravado**. O que depende de texto da norma ainda
> não anexado fica **`A CONFIRMAR`**.

## Onda 1 (NT 2026.011) — testes 11/01/2027, produção 18/01/2027

| tpEvento | Descrição | Autor | Autorizador | Cancelável | Schema |
|---|---|---|---|---|---|
| **211122** | Apropriação de crédito de CBS sobre bens devolvidos (vendas anteriores a 2027) | destinatário | **AN** | sim | `e211122_v1.00.xsd` |
| **211134** | Aceite de crédito na apuração (nota de débito tipo 09) | destinatário | SVRS | não | `e211134_v1.00.xsd` |
| **412150** | Apresentação para Desembaraço Fiscal em área incentivada | **Fisco** (tpAutor=5) | SVRS | A CONFIRMAR | `e412150_v1.00.xsd` |
| **412154** | Conclusão do Desembaraço Fiscal em área incentivada | **Fisco** (tpAutor=5) | SVRS | A CONFIRMAR | `e412154_v1.00.xsd` |

> 412150/412154: o **XSD define inteiramente o `detEvento`** (`descEvento` enum fixo, `tpAutor`=5=Fisco
> enum fixo, `verAplic`, `xObs` opcional). O fragmento de referência é montado **só a partir do schema**
> (citável, no repo), por isso agora vem com arquivo esperado. O que continua **`A CONFIRMAR`** é a
> semântica de negócio da NT (cancelabilidade, obrigatoriedade/gatilho) — que não altera a estrutura
> validada. Como `tpAutor`=5=Fisco, são eventos **autorados pelo Fisco**, não emitidos pelo ERP.

## Estrutura (schema `e211134_v1.00.xsd`)

`detEvento` (sequência fixa): `descEvento` (enum "Aceite de crédito na apuração por emissão de nota de
débito") → `cOrgaoAutor` (`TCodUfIBGE`) → `tpAutor` (**2** = destinatário) → `verAplic` (`TVerAplic`) →
`indAceitacao` (**0** = não aceite, **1** = aceite). Atributo `versao="1.00"`. Substitutivo, não cancelável.

## Estrutura (schema `e211122_v1.00.xsd`)

`detEvento`: `descEvento` (enum longo da devolução) → `cOrgaoAutor` → `tpAutor` (1 ou 2) → `verAplic` →
`gCreditoCBS` (1-990, cada um com `vCredCBS` `TDec_1302` e atributo `nItem`, único por `pk_nItem`).
Atributo `versao="1.00"`. Cancelável; só uma ocorrência ativa (rejeição 825). Vai ao Ambiente Nacional
(rejeição 1355 se enviado à SEFAZ estadual).

## Arquivos de referência (`esperado/`)

- `e211134-aceite-credito.xml` — `detEvento` do 211134 (tpAutor=2, indAceitacao=1).
- `e211122-cred-cbs-devolucao.xml` — `detEvento` do 211122 (tpAutor=2, 1 item com `vCredCBS` ilustrativo).
- `e412150-desembaraco-apresentacao.xml` — `detEvento` do 412150 (tpAutor=5=Fisco; `descEvento` enum fixo; `xObs` omitido).
- `e412154-desembaraco-conclusao.xml` — `detEvento` do 412154 (tpAutor=5=Fisco; `descEvento` enum fixo; `xObs` omitido).

## Como validar (RD-38)

```
xmllint --noout --schema docs/fiscal/xsd/nfe/PL_010i_v1.02/Evento/e211134_v1.00.xsd \
  docs/fiscal/testes/nfe-eventos-rtc/esperado/e211134-aceite-credito.xml
xmllint --noout --schema docs/fiscal/xsd/nfe/PL_010i_v1.02/Evento/e211122_v1.00.xsd \
  docs/fiscal/testes/nfe-eventos-rtc/esperado/e211122-cred-cbs-devolucao.xml
```

Ambos retornam `... validates`. O gate da PR do emissor (núcleo) monta o `detEvento` a partir de uma nota
de débito tipo 09 da DEMO GE (`b0700000-…`) e confere o XML real contra o mesmo XSD e contra estes
fragmentos.

## Validação executável (`validar.sh`)

A conformidade estrutural dos fragmentos contra o schema oficial agora é um script, não só uma afirmação:

```
bash docs/fiscal/testes/nfe-eventos-rtc/validar.sh
```

Cada `detEvento` valida (`xmllint --schema`) contra o XSD do seu `tpEvento` em
`docs/fiscal/xsd/nfe/PL_010i_v1.02/Evento/` (root `detEvento`, namespace `http://www.portalfiscal.inf.br/nfe`).
Saída atual (ambos conformes ao PL_010i v1.02):

```
OK     211122 Aprop. crédito CBS devolução (AN)  (e211122-cred-cbs-devolucao.xml -> e211122_v1.00.xsd)
OK     211134 Aceite de crédito na apuração (SVRS)  (e211134-aceite-credito.xml -> e211134_v1.00.xsd)
```

Os 412150/412154 seguem **A CONFIRMAR** (sem fragmento fechado) até o texto da NT 2026.011 ser anexado.
Valores ilustrativos; a prova é só de estrutura/tipos do schema oficial, nunca de valor legal (RD-107).
