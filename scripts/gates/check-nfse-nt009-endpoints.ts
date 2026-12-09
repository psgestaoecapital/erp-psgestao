/**
 * Gate · NFS-e Nacional NT 009 v1.02 — config de endpoints + chave de leiaute (Code: aud8claudeps).
 * Norma: NT SE/CGNFS-e nº 009 v1.02 (23/10/2026) · Link oficial:
 *   https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/rtc · RD-107
 *
 * Trava estática (sem rede/banco) da PRIMEIRA fatia: endpoints oficiais do Sefin Nacional (emissão) por
 * ambiente + CHAVE v1.01 ↔ v1.02 com fallback v1.01 (NT 009 roda em paralelo com a v1.01). RD-107 #2:
 * a v1.02 fica "a confirmar e NÃO aplicada" até o XSD oficial (V1.04.00) ser anexado e conferido — por isso
 * o padrão é v1.01 e a v1.02 só sai com habilitação explícita.
 */
import {
  sefinEndpointBase, SEFIN_NACIONAL_PRODUCAO, SEFIN_NACIONAL_PRODUCAO_RESTRITA,
  adnEndpointBase, ADN_NACIONAL_PRODUCAO, ADN_NACIONAL_PRODUCAO_RESTRITA,
  nfseLeiauteVersao, NFSE_LEIAUTE_PADRAO,
} from '../../src/lib/fiscal/govNfseNacional'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// Hosts oficiais do Sefin Nacional (emissão) — os mesmos da produção/produção restrita do portal gov.br/nfse.
ok(SEFIN_NACIONAL_PRODUCAO === 'https://sefin.nfse.gov.br', 'Sefin: URL oficial de produção')
ok(SEFIN_NACIONAL_PRODUCAO_RESTRITA === 'https://sefin.producaorestrita.nfse.gov.br', 'Sefin: URL oficial de produção restrita (homologação)')
ok(sefinEndpointBase('producao') === SEFIN_NACIONAL_PRODUCAO, 'Sefin: ambiente producao → endpoint de produção')
ok(sefinEndpointBase('homologacao') === SEFIN_NACIONAL_PRODUCAO_RESTRITA, 'Sefin: homologacao → produção restrita')
ok(sefinEndpointBase(null) === SEFIN_NACIONAL_PRODUCAO_RESTRITA && sefinEndpointBase(undefined) === SEFIN_NACIONAL_PRODUCAO_RESTRITA, 'Sefin: ambiente ausente → produção restrita (nunca produção por engano)')

// A NT 009 v1.02 NÃO troca os hosts — o ADN segue inalterado (apenas o leiaute muda, por versão).
ok(adnEndpointBase('producao') === ADN_NACIONAL_PRODUCAO && adnEndpointBase(null) === ADN_NACIONAL_PRODUCAO_RESTRITA, 'ADN: hosts inalterados pela NT 009 (leiaute muda por versão, não por host)')

// Chave de leiaute: padrão v1.01 (fallback) e v1.02 só com habilitação EXPLÍCITA (RD-107 #2).
ok(NFSE_LEIAUTE_PADRAO === 'v1.01', 'leiaute: padrão é v1.01 (fallback vigente)')
ok(nfseLeiauteVersao() === 'v1.01', 'leiaute: sem habilitação → v1.01 (nunca v1.02 por omissão)')
ok(nfseLeiauteVersao(false) === 'v1.01', 'leiaute: habilitarV102=false → v1.01')
ok(nfseLeiauteVersao(true) === 'v1.02', 'leiaute: habilitarV102=true → v1.02 (chave de alternância)')
// Qualquer valor "truthy" que não seja estritamente true NÃO liga a v1.02 (segurança: não vazar leiaute não validado).
ok(nfseLeiauteVersao(1 as unknown as boolean) === 'v1.01', 'leiaute: só true liga v1.02 (comparação estrita)')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
console.log('\nOK')
