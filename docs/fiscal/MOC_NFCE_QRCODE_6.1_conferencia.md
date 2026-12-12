# MOC NFC-e / QR Code v6.1 — conferência de aderência e responsabilidade do provedor

RD-107 · norma `MOC-NFCE-QRCODE-6.1` (ATC nº 14/2026, art. 1º, II — DOU extra 04/12/2026) · Code: aud8claudeps · 11/12/2026.
Trilha: `erp_conformidade_legal` id `8df96a12-be20-4dae-b189-0fc71f156e49` · prazo_erp 14/12/2026.

**Norma.** O Ato COTEPE/ICMS nº 14/2026 (art. 1º, II) aprovou o **Manual de Orientação ao Contribuinte — Padrões
Técnicos de Comunicação do DANFE NFC-e e do QR Code, versão 6.1**. O manual define como o **DANFE NFC-e** (modelo 65)
é impresso e como o **QR Code** é montado (grupo `infNFeSupl` com `qrCode`/`urlChave`, hash a partir de CSC/idToken,
chave de acesso, ambiente etc.).

**Pergunta da conferência (a0 CEO 11/12 18:56).** Provar, com evidência, que o QR Code emitido pelo ERP segue o manual
6.1. Se a geração do DANFE NFC-e e do QR Code for **responsabilidade do provedor**, registrar o evento com a evidência.

---

## 1. Como o ERP emite NFC-e hoje (prova RD-38, leitura de código em 11/12/2026)

O ERP **não monta** o DANFE NFC-e nem a string do QR Code localmente — ele **delega integralmente** a emissão da NFC-e
(modelo 65) ao provedor **Focus NFe** e apenas persiste a URL do DANFE devolvida pelo provedor:

| Evidência no código | O que prova |
|---|---|
| `src/lib/fiscal/providers/focusnfe.ts:816` — comentário `O CSC/idToken vive na config da empresa NO FOCUS (habilita_nfce); aqui só emitimos.` | O **CSC/idToken** (insumos do QR Code segundo o MOC 6.1) ficam na configuração da empresa **no provedor**, não no ERP. |
| `focusnfe.ts:818` — `async emitirNFCe(req)` faz `POST /v2/nfce` | A emissão da NFC-e é uma chamada ao provedor; o ERP envia só os dados da venda, não o grupo `infNFeSupl`/`qrCode`. |
| `focusnfe.ts:1022` — `danfeUrl: data.caminho_danfe ? ${baseUrl}${caminho_danfe} : data.url_danfe` | A **URL do DANFE NFC-e** (com o QR Code impresso) vem **pronta na resposta do provedor**; o ERP não renderiza DANFE. |
| `src/app/api/fiscal/nfce/emitir/route.ts:124` — `resposta = await svc.emitirNFCe(nfceReq)`; `:147` `danfe_url: resposta.danfeUrl` | A rota de emissão só repassa a venda ao provedor e **persiste a URL do DANFE** do provedor em `erp_nfe_emitidas`. |

**Busca negativa (RD-38).** Em `src/`, **não existe** montagem de QR Code de NFC-e: não há `infNFeSupl`, `cHashQRCode`
nem assinatura de QR de documento fiscal. As únicas ocorrências de QR Code no `src/` são alheias à NFC-e:

- `src/components/comum/InstalarApp.tsx` — QR do **PWA** (instalar o app);
- `src/lib/banco/bb/cobranca.ts`, `src/lib/banco/sicoob/index.ts`, `src/lib/boleto/gerarPdfBoleto.ts` — QR Code **PIX de
  boleto/cobrança bancária** (não é documento fiscal NFC-e).

Não há renderizador local de DANFE NFC-e (busca por `danfe*nfce`/`nfce*danfe` em `src/lib` e `src/app` = 0).

---

## 2. Conclusão

**A geração do DANFE NFC-e e do QR Code (MOC 6.1) é responsabilidade do provedor Focus NFe**, não do ERP. O ERP:

1. não assembla a string do QR Code (grupo `infNFeSupl`) — nenhuma linha em `src/` faz isso para NFC-e;
2. não guarda o CSC/idToken que alimentam o hash do QR Code — eles vivem na conta da empresa **no provedor**;
3. não imprime o DANFE NFC-e — consome a `danfe_url` que o provedor devolve.

Portanto o ERP **não pode emitir um QR Code fora do padrão 6.1** por conta própria: quem monta o QR Code e imprime o
DANFE é o provedor, e a aderência ao manual 6.1 acompanha a versão que o provedor publica. **Não há risco de induzir o
cliente a erro (RD-107)** por montagem local divergente, porque não existe montagem local.

---

## 3. Pendência honesta (RD-72/RD-73) — para marcar "cumprida"

A **evidência direta do provedor** (print da documentação pública do Focus NFe declarando a versão do MOC/QR Code que ele
emite, ou um **DANFE NFC-e de homologação** com o QR Code lido e conferido contra o 6.1) **não pôde ser obtida nesta
sessão**: `focusnfe.com.br` está **fora dos domínios de rede liberados** para a sessão (resolução DNS falhou — `getaddrinfo
ENOTFOUND`), e a emissão de NFC-e de homologação depende de credenciais do provedor (fora do escopo desta sessão).

Para fechar o item como **cumprido**, falta uma destas evidências, a ser anexada à trilha quando houver acesso:

- **(a)** consulta à documentação/painel do Focus NFe confirmando a versão do Manual DANFE NFC-e/QR Code que o provedor
  emite (liberar `focusnfe.com.br` na rede da sessão); **ou**
- **(b)** um DANFE NFC-e de **homologação** emitido por uma empresa de teste, com o QR Code decodificado e conferido
  campo a campo contra o MOC 6.1.

Enquanto isso, a conferência de **código** acima prova a **responsabilidade do provedor** — o ponto central do a0 — e
nenhuma ação de montagem de QR Code é devida ao ERP.
