/**
 * Gate (teste unitário) — RD-107 · dossiê NF-e/NFC-e SC-PR, item 2c: "duplicidade com diferença na chave" (cStat 539)
 * e "dígito verificador da chave de acesso composta inválida" (cStat 253). Sem rede (o fetch do emissor é simulado e
 * só CAPTURA a requisição montada).
 *
 * Causa provada nas notas reais (SELECT agregado no corpo da PR):
 *  - 253 (10 casos): TODOS com a data de emissão em UTC ("...Z") e enviados na virada do mês (01/10 00:58–02:11 UTC =
 *    30/09 21:58–23:11 em Brasília) — o mês da chave não batia com o mês da data de emissão. Corrigido pelo horário de
 *    Brasília (#1944, src/lib/fiscal/dataBrasil.ts); 0 casos desde então. Este gate TRAVA a regressão na virada do mês.
 *  - 539 (6 casos): o ERP NÃO manda número nem chave (o emissor numera por série; cada tentativa tem referência nova).
 *    A chave citada pela SEFAZ era de OUTRA nota que já ocupava o número da série (emitida fora do ERP na mesma série,
 *    ou numeração do emissor atrasada) — não um reenvio do ERP com chave nova. A mensagem passa a dizer isso e qual
 *    número estava ocupado.
 *  - DV módulo 11 (Manual de Orientação do Contribuinte, chave de acesso): pesos 2..9 da direita p/ a esquerda;
 *    resto 0 ou 1 → DV 0; senão 11 − resto.
 *
 *   tsx scripts/gates/check-nfe-chave-dv-duplicidade-rd107.ts   (ou `npm run gates -- chave-dv-duplicidade`)
 */
import { readFileSync } from 'node:fs'
import { FocusNFeProvider } from '../../src/lib/fiscal/providers/focusnfe'
import { dataBrasil, isoBrasilia } from '../../src/lib/fiscal/dataBrasil'
import { dvChaveNumerica } from '../../src/lib/fiscal/rtcAntecipacao'
import {
  extrairCodigoRejeicao, traduzirRejeicaoSefaz, orientacaoRejeicao, numeracaoDaChaveCitada,
} from '../../src/lib/fiscal/rejeicoes-sefaz'
import type { NFeRequest } from '../../src/lib/fiscal/types'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// ── DV módulo 11 (MOC) — implementação de referência independente, escrita a partir da regra do manual ──
function dvReferencia(c43: string): number {
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9]
  const digitos = c43.split('').reverse().map(Number)
  const soma = digitos.reduce((s, d, i) => s + d * pesos[i % 8], 0)
  const resto = soma % 11
  return resto === 0 || resto === 1 ? 0 : 11 - resto
}
// chave = cUF(2) AAMM(4) CNPJ(14) mod(2) série(3) nNF(9) tpEmis(1) cNF(8) + cDV(1). CNPJ fictício (00.000.000/0001-91 é
// de teste do manual; aqui só a estrutura importa).
function montarChave43(p: { cuf: string; aamm: string; cnpj: string; mod: string; serie: number; nnf: number; tpEmis: string; cnf: string }): string {
  return p.cuf + p.aamm + p.cnpj + p.mod + String(p.serie).padStart(3, '0') + String(p.nnf).padStart(9, '0') + p.tpEmis + p.cnf
}
{
  let iguais = 0
  let semente = 12345
  const rnd = () => { semente = (semente * 1103515245 + 12345) & 0x7fffffff; return semente }
  for (let k = 0; k < 2000; k++) {
    const c43 = Array.from({ length: 43 }, () => String(rnd() % 10)).join('')
    if (dvChaveNumerica(c43) === dvReferencia(c43)) iguais++
  }
  ok(iguais === 2000, `DV módulo 11: a função do ERP bate com a regra do manual em 2000 chaves (${iguais}/2000)`)
  // casos de borda do manual: resto 0 e resto 1 → DV 0
  const achaResto = (alvo: number) => {
    for (let n = 1; n < 100000; n++) {
      const c = montarChave43({ cuf: '42', aamm: '2609', cnpj: '00000000000191', mod: '55', serie: 1, nnf: n, tpEmis: '1', cnf: '00000001' })
      const soma = c.split('').reverse().map(Number).reduce((s, d, i) => s + d * [2, 3, 4, 5, 6, 7, 8, 9][i % 8], 0)
      if (soma % 11 === alvo) return c
    }
    return ''
  }
  const r0 = achaResto(0); const r1 = achaResto(1); const r5 = achaResto(5)
  ok(!!r0 && dvChaveNumerica(r0) === 0, 'DV módulo 11: resto 0 → DV 0')
  ok(!!r1 && dvChaveNumerica(r1) === 0, 'DV módulo 11: resto 1 → DV 0')
  ok(!!r5 && dvChaveNumerica(r5) === 6, 'DV módulo 11: resto 5 → DV 11 − 5 = 6')
}

// ── A causa do 253: o mês da chave vem da data de emissão. Na virada do mês, UTC ≠ Brasília ──
const VIRADA = new Date('2026-10-01T01:00:00Z')   // 30/09/2026 22:00 em Brasília — a mesma janela dos 10 casos reais
ok(dataBrasil(VIRADA) === '2026-09-30' && isoBrasilia(VIRADA) === '2026-09-30T22:00:00-03:00',
  'virada do mês: 01/10 01:00 UTC é 30/09 22:00 em Brasília (mesmo instante, mês 09)')
ok(VIRADA.toISOString().slice(0, 7) === '2026-10', 'virada do mês: em UTC (formato antigo "...Z") o mês já era 10 — era a causa do 253')
{
  // mesma nota, duas datas: a chave composta com o mês de Brasília tem DV diferente da composta com o mês UTC
  const base = { cuf: '42', cnpj: '00000000000191', mod: '55', serie: 1, nnf: 184, tpEmis: '1', cnf: '12345678' }
  const cBr = montarChave43({ ...base, aamm: '2609' })
  const cUtc = montarChave43({ ...base, aamm: '2610' })
  ok(cBr !== cUtc, 'mês diferente → chave composta diferente (a SEFAZ recompõe pelo mês da data de emissão e o DV não confere)')
}

// ── Montagem da requisição ao emissor (NF-e 55 e NFC-e 65) às 22h de Brasília do último dia do mês ──
type Capturado = { url: string; metodo: string; corpo: Record<string, unknown> }
const capturados: Capturado[] = []
const fetchReal = globalThis.fetch
const DateReal = Date
let agoraMs = VIRADA.getTime()   // relógio parado na virada; avança 1 min entre as tentativas
class RelogioVirada extends DateReal {
  constructor(...a: unknown[]) { if (a.length) super(...(a as [string])); else super(agoraMs) }
  static now() { return agoraMs }
}
const reqNFe = (): NFeRequest => ({
  serie: '1', naturezaOperacao: 'Venda', finalidade: 'normal',
  emitente: { cnpj: '00000000000191', razaoSocial: 'Empresa Teste', inscricaoEstadual: '000000000' },
  destinatario: { cpf: '00000000191', razaoSocial: 'Consumidor Teste' },
  itens: [{
    codigo: 'P1', descricao: 'Produto', cfop: '5102', unidade: 'UN', quantidade: 1, valorUnitario: 10, valorTotal: 10,
    ncm: '00000000', origem: 0, icms: { cst: '102' }, pis: { cst: '49' }, cofins: { cst: '49' },
  }] as unknown as NFeRequest['itens'],
})
async function capturar(): Promise<void> {
  ;(globalThis as { Date: DateConstructor }).Date = RelogioVirada as unknown as DateConstructor
  ;(globalThis as { fetch: typeof fetch }).fetch = (async (url: string, init?: RequestInit) => {
    capturados.push({ url: String(url), metodo: String(init?.method), corpo: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(JSON.stringify({ status: 'processando_autorizacao', ref: 'x' }), { status: 202 })
  }) as unknown as typeof fetch
  try {
    const p = new FocusNFeProvider({ apiKey: 'teste', ambiente: 'homologacao', cnpjEmpresa: '00000000000191' })
    await p.emitirNFe(reqNFe())
    agoraMs += 60_000
    await p.emitirNFe(reqNFe())   // "emitir de novo" 1 min depois de uma recusa
    agoraMs = VIRADA.getTime()
    await p.emitirNFCe({ ...reqNFe(), serie: '2' })
  } finally {
    ;(globalThis as { Date: DateConstructor }).Date = DateReal
    ;(globalThis as { fetch: typeof fetch }).fetch = fetchReal
  }
}

capturar().then(() => {
  const [nfe1, nfe2, nfce] = capturados
  ok(capturados.length === 3, 'emissor recebeu 3 requisições (2 NF-e + 1 NFC-e), nenhuma rede real')
  ok(!!nfe1 && nfe1.url.includes('/v2/nfe?ref=') && nfe1.metodo === 'POST', 'NF-e 55 vai ao endpoint de emissão da NF-e')
  ok(!!nfce && nfce.url.includes('/v2/nfce?ref=') && nfce.metodo === 'POST', 'NFC-e 65 vai ao endpoint de emissão da NFC-e')
  for (const [nome, c] of [['NF-e', nfe1], ['NFC-e', nfce]] as const) {
    const de = String(c?.corpo.data_emissao ?? '')
    ok(de === '2026-09-30T22:00:00-03:00', `${nome}: data de emissão às 22h do último dia do mês sai 2026-09-30T22:00:00-03:00 (mês 09 = mês da chave) — obtido ${de}`)
    ok(!/Z$/.test(de), `${nome}: data de emissão nunca em UTC ("Z")`)
    ok(!('numero' in (c?.corpo ?? {})) && !('chave_nfe' in (c?.corpo ?? {})) && !('chave' in (c?.corpo ?? {})),
      `${nome}: o ERP não manda número nem chave (o emissor numera pela série) — logo o ERP não reaproveita número com chave nova`)
  }
  ok(nfe1?.corpo.serie === 1 && nfce?.corpo.serie === 2, 'a série vai sempre explícita (sem ela o emissor caía na série 1 e colidia com numeração antiga — 3 dos 6 casos de 539, jun/2026)')
  ok(!!nfe1 && !!nfe2 && nfe1.url !== nfe2.url, 'emitir de novo usa referência NOVA no emissor (não reaproveita a tentativa recusada)')

  // fonte: as rotas de emissão não montam número/chave por conta própria
  const fonte = readFileSync('src/lib/fiscal/providers/focusnfe.ts', 'utf8')
  ok(!/^\s*numero\s*:/m.test(fonte.slice(fonte.indexOf('async emitirNFe('), fonte.indexOf('async consultarNFe('))),
    'fonte do emissor: nenhum campo "numero" no corpo da NF-e/NFC-e')

  // ── Mensagens (texto real da SEFAZ, sem o código no texto) ──
  const CH = '42261000000000000191550010000001841123456780'   // chave fictícia: série 1, nº 184
  const t539 = `Rejeicao: Duplicidade de NF-e, com diferença na Chave de Acesso [chNFe:${CH}]`
  const t253 = 'Rejeicao: Digito Verificador da chave de acesso composta invalida'
  ok(extrairCodigoRejeicao(t539) === '539', '539 reconhecido pelo texto oficial (o emissor não manda o código no texto)')
  ok(extrairCodigoRejeicao(t253) === '253', '253 reconhecido pelo texto oficial')
  const n = numeracaoDaChaveCitada(t539)
  ok(n?.serie === '1' && n?.numero === '184', 'número ocupado extraído da chave citada: série 1, nº 184')
  const m539 = traduzirRejeicaoSefaz(t539)
  ok(/outra NF-e da mesma série/.test(m539) && /nº 184, série 1/.test(m539) && /O que fazer: Emita de novo/.test(m539) && m539.includes(`detalhe SEFAZ: ${t539}`),
    '539: explica o porquê (número já usado por outra nota da série), qual número e o que fazer; preserva o texto original')
  ok(!/poss[ií]vel reenvio/i.test(m539), '539: não diz mais "possível reenvio" (a prova mostrou que não era)')
  const m253 = traduzirRejeicaoSefaz(t253)
  ok(/dígito verificador/.test(m253) && /virada do mês/.test(m253) && /O que fazer: Emita a nota de novo/.test(m253), '253: explica o porquê e o que fazer')
  // painel "Rejeições por motivo": o motivo chega normalizado (sem o [chNFe:...]) e às vezes sem código
  ok(orientacaoRejeicao('Rejeicao: Duplicidade de NF-e, com diferença na Chave de Acesso', null)?.acao.startsWith('Emita de novo') === true,
    'painel: orientação do 539 mesmo sem código e sem a chave')
  ok(orientacaoRejeicao(t253, null) !== undefined && orientacaoRejeicao('qualquer coisa', null) === undefined,
    'painel: 253 orientado; motivo desconhecido não inventa orientação')
  ok(orientacaoRejeicao('texto', '539')?.amigavel === orientacaoRejeicao(t539, null)?.amigavel, 'painel: código do banco tem precedência')
  // não regride: código numérico conhecido continua mandando
  ok(extrairCodigoRejeicao('Rejeicao: 204 - Duplicidade de NF-e') === '204', 'não regride: "204 - Duplicidade" continua 204')

  // telas ligadas
  ok(/traduzirRejeicaoSefaz\(json\.motivoRejeicao\)/.test(readFileSync('src/components/fiscal/NFePreviewModal.tsx', 'utf8')),
    'tela de emissão da NF-e mostra a rejeição traduzida (porquê + o que fazer)')
  ok(/orientacaoRejeicao\(r\.motivo, r\.codigo_rejeicao\)/.test(readFileSync('src/app/dashboard/fiscal/nfe/NFeListClient.tsx', 'utf8')),
    'painel "Rejeições por motivo" mostra a orientação de cada motivo')

  if (falhas) { console.error(`\ncheck-nfe-chave-dv-duplicidade-rd107: ${falhas} falha(s)`); process.exit(1) }
  console.log('\ncheck-nfe-chave-dv-duplicidade-rd107: ok')
}).catch((e) => { console.error('check-nfe-chave-dv-duplicidade-rd107: erro', e); process.exit(1) })
