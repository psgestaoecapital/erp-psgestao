// NFS-e Nacional (gov.br) — constantes do padrão nacional usadas pela revenda (itens 2 e 4 do spec de 26/11).
//
// ENDPOINTS OFICIAIS do ADN (Ambiente de Dados Nacional), portal gov.br/nfse
// (biblioteca › documentação técnica › APIs - Prod. Restrita e Produção):
//   produção           → https://adn.nfse.gov.br
//   produção restrita  → https://adn.producaorestrita.nfse.gov.br  (= ambiente de testes / homologação)
// A EMISSÃO em si sai pelo provedor (Focus, endpoint /v2/nfsen) quando o município aderiu — este valor é
// gravado em erp_fiscal_provider_config.gov_nfse_endpoint_base como REFERÊNCIA do ADN nacional do ambiente
// (item 2: sincronizar a adesão do município na config da empresa). Não é a URL de transmissão.
export const ADN_NACIONAL_PRODUCAO = 'https://adn.nfse.gov.br'
export const ADN_NACIONAL_PRODUCAO_RESTRITA = 'https://adn.producaorestrita.nfse.gov.br'

/** Base do ADN nacional por ambiente ('producao' → produção; qualquer outro → produção restrita/homologação). */
export function adnEndpointBase(ambiente: string | null | undefined): string {
  return String(ambiente ?? '').trim().toLowerCase() === 'producao'
    ? ADN_NACIONAL_PRODUCAO
    : ADN_NACIONAL_PRODUCAO_RESTRITA
}

// ───────────────────────────────────────────────────────────────────────────
// NFS-e Nacional · NT 009 v1.02 (releases 1-3 em produção 07/12/2026)
// Norma: NT SE/CGNFS-e nº 009 v1.02 (23/10/2026) · Link oficial:
//   https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc · RD-107
//
// SEFIN NACIONAL = endpoint de EMISSÃO (recepção da DPS, geração da NFS-e). Os HOSTS NÃO mudam com a
// NT 009 v1.02 — o que muda é o LEIAUTE da DPS (novos grupos/campos IBS/CBS, domínios de finNFSe, etc.),
// que entra por VERSÃO, não por host novo. Mesmos hosts oficiais do portal gov.br/nfse (APIs - Produção e
// Prod. Restrita): emissão em sefin.nfse.gov.br / sefin.producaorestrita.nfse.gov.br; caminho do envio da DPS
// é /sefinnacional/dps (ver gov-nfse-provider, "Fase 2").
export const SEFIN_NACIONAL_PRODUCAO = 'https://sefin.nfse.gov.br'
export const SEFIN_NACIONAL_PRODUCAO_RESTRITA = 'https://sefin.producaorestrita.nfse.gov.br'

/** Base do Sefin Nacional (emissão) por ambiente ('producao' → produção; qualquer outro → produção restrita/homologação). */
export function sefinEndpointBase(ambiente: string | null | undefined): string {
  return String(ambiente ?? '').trim().toLowerCase() === 'producao'
    ? SEFIN_NACIONAL_PRODUCAO
    : SEFIN_NACIONAL_PRODUCAO_RESTRITA
}

// Versão do LEIAUTE da DPS. A NT 009 v1.02 (releases 1-3) entra em produção em 07/12/2026 e roda EM PARALELO
// com a v1.01 (NT 004) "até data a ser definida em nova NT" — por isso há uma CHAVE para alternar as versões,
// mantendo a v1.01 como FALLBACK padrão (recomendação oficial: adaptar até 01/01/2027).
export type NfseLeiauteVersao = 'v1.01' | 'v1.02'

/** Versão padrão do leiaute = v1.01 (fallback vigente). A v1.02 só é usada quando explicitamente habilitada. */
export const NFSE_LEIAUTE_PADRAO: NfseLeiauteVersao = 'v1.01'

/**
 * CHAVE de alternância v1.01 ↔ v1.02 da DPS.
 * RD-107: o construtor da DPS v1.02 (grupos IBS/CBS, CST/cClassTrib, novos domínios de finNFSe) depende do
 * XSD oficial PL/NT 009 v1.02 (schema V1.04.00), ainda NÃO disponível nesta sessão (gov.br fora da allowlist
 * de rede). Enquanto o XSD não é anexado e conferido, a v1.02 fica "a confirmar e NÃO aplicada": esta função
 * só devolve 'v1.02' quando `habilitarV102 === true` E o chamador garante que o leiaute v1.02 já foi conferido
 * contra o XSD oficial. Sem isso, cai no fallback v1.01 — nunca induz o cliente a erro com leiaute não validado.
 */
export function nfseLeiauteVersao(habilitarV102?: boolean): NfseLeiauteVersao {
  return habilitarV102 === true ? 'v1.02' : NFSE_LEIAUTE_PADRAO
}

// Serviço de INTERMEDIAÇÃO (padrão único da revenda — "toda nota de serviço sai assim"): agenciamento /
// corretagem / intermediação de financiamento de veículo. Código de tributação NACIONAL 10.02.01
// (item 10.02 · subitem 01) → 6 dígitos "100201". A LC 116 do item é "10.02".
// IMPORTANTE (spec 26/11): aqui ficam só o CÓDIGO e a descrição padrão. O VALOR FISCAL (CST de PIS/COFINS/ISS
// e a alíquota) NÃO é hardcode — vem da parametrização: ISS por município (fiscal_iss_municipio, lido pela
// rota /api/fiscal/nfse/emitir) e retenções do cadastro. A contabilidade confirma.
export const INTERMEDIACAO_CODIGO_TRIBUTACAO_NACIONAL = '100201'
export const INTERMEDIACAO_CODIGO_LC116 = '10.02'
export const INTERMEDIACAO_DESCRICAO_PADRAO = 'Intermediação de financiamento de veículo'
