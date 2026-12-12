// Gate (RD-107 · RADAR-8640f2dce6 · NT 2025.002-RTC v1.60/v1.61 · prazo produção 14/12/2026 · Code: aud8claudeps).
// "PR D": a 1ª etapa de produção da NT 2025.002 v1.60 removeu duas rejeições e restringiu uma. O ERP NÃO pode, a
// partir de 14/12, bloquear uma NF-e por causa delas. Este gate TRAVA a regressão — se alguém reintroduzir qualquer
// uma dessas validações locais na emissão, o build quebra ANTES de a nota ser rejeitada falsamente na frente do cliente.
//
// Regras tratadas (delta v1.60→v1.61, docs/fiscal/NT_2025.002_v1.61_delta.md):
//   • UB62a-10 REMOVIDA (rej. 1188 — pDevTrib obrigatório): o ERP não pode exigir pDevTrib.
//   • UB63-10  REMOVIDA (rej. 1189 — CBS devolvida × calculada): o ERP não pode rejeitar por divergência de CBS devolvida.
//   • UB62-10  passou a valer SÓ na NFC-e (modelo 65): o grupo de devolução de CBS não é validado na NF-e modelo 55.
//   • UB122-12 CRIADA (rej. 1368 — cCredPres com "Apropria crédito presumido via NF"=0): pré-validação é do montador
//     (núcleo), e só quando o ERP passar a emitir cCredPres — hoje 0 notas. Não se introduz validação local dela aqui.
//
// Prova RD-38 (lida no banco em 11/12): das 271 NF-e emitidas, a devolução sai com finNFe=4 e NÃO carrega o grupo RTC
// de devolução de CBS; nenhuma das 271 é afetada. Chokepoint único de emissão = validateNFeRequest (src/lib/fiscal/
// nfe-validator.ts). Este gate é estático (sem rede/banco) e roda no build.
import { readFileSync } from 'node:fs'
import { validateNFeRequest } from '../../src/lib/fiscal/nfe-validator'
import type { NFeRequest } from '../../src/lib/fiscal/types'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// 1) ESTÁTICO: o validador de emissão não cita nenhuma das rejeições removidas/restringidas. Qualquer reintrodução
//    (um throw por pDevTrib ausente, por CBS devolvida divergente, ou um UB62/1188/1189 solto) reprova o build.
const validador = readFileSync('src/lib/fiscal/nfe-validator.ts', 'utf8')
const proibidos: Array<[RegExp, string]> = [
  [/pDevTrib/i, 'pDevTrib (UB62a-10 / rej. 1188 removida)'],
  [/vCBSDev|vBCCBSDev|CBSDev/i, 'CBS devolvida (UB63-10 / rej. 1189 removida)'],
  [/\bUB62a?\b|\bUB63\b/i, 'código de regra UB62a/UB62/UB63'],
  [/\b1188\b|\b1189\b/, 'rejeição 1188/1189 (removidas na v1.60)'],
]
for (const [re, desc] of proibidos) {
  ok(!re.test(validador), `validateNFeRequest NÃO valida ${desc}`)
}

// 2) FUNCIONAL: uma NF-e de DEVOLUÇÃO (finNFe=4), modelo 55, item completo e SEM o grupo de devolução de CBS
//    (pDevTrib/vCBSDev ausentes) passa no chokepoint — não é barrada por falta desses campos.
const base = (finalidade: NFeRequest['finalidade']): NFeRequest => ({
  naturezaOperacao: 'Devolucao de venda', finalidade, consumidorFinal: true, serie: '1',
  emitente: { cnpj: '12345678000199', razaoSocial: 'Emitente', inscricaoEstadual: '123', simplesNacional: true },
  destinatario: { razaoSocial: 'Cliente', cnpj: '98765432000199', indicadorIE: 9,
    endereco: { logradouro: 'Rua', numero: '1', bairro: 'Centro', cidade: 'Chapecó', uf: 'SC', cep: '89800000', codigoMunicipio: '4204202' } },
  itens: [{
    codigo: '660', descricao: 'ARGAMASSA AC3', ncm: '32145000', cfop: '5202', unidade: 'UN', quantidade: 1, valorUnitario: 10, valorTotal: 10,
    origem: '0', icms: { cst: '102' }, pis: { cst: '49', aliquota: 0 }, cofins: { cst: '49', aliquota: 0 },
  }] as unknown as NFeRequest['itens'],
} as unknown as NFeRequest)

const erroDe = (req: NFeRequest) => { try { validateNFeRequest(req); return '' } catch (e) { return e instanceof Error ? e.message : String(e) } }

for (const fin of ['devolucao', 'normal'] as const) {
  const erro = erroDe(base(fin))
  ok(!/pDevTrib|CBS devolvid|1188|1189|UB62|UB63/i.test(erro),
    `NF-e modelo 55 (${fin}) sem grupo de devolução de CBS não é rejeitada por isso`)
  ok(erro === '', `NF-e modelo 55 (${fin}) com item completo não trava no chokepoint (erro: "${erro}")`)
}

if (falhas) { console.error(`\ncheck-nfe-rtc-rejeicoes-removidas-nt2025002: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-nfe-rtc-rejeicoes-removidas-nt2025002: ok')
