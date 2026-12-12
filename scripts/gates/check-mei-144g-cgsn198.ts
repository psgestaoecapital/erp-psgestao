/**
 * Gate (RD-107 · RES-CGSN-198/2026, art. 144-G do Anexo): prova a classificação PURA da transição do
 * MEI para 2027 rodando classificar144G nos limiares exatos do inciso (dentro / I / II / III), com os
 * limites do parâmetro legal (2026 = 81.000, 2027 = 110.000; excesso 20% → teto 97.200).
 * Estático: só importa a função pura e roda casos — sem rede, banco ou child_process.
 */
import { classificar144G } from '../../src/lib/fiscal/meiTransicao144G'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

const L26 = 81000
const L27 = 110000
// Teto do excesso de 20% sobre 2026: 81.000 × 1,20 = 97.200.
const base = { limite2026: L26, limite2027: L27 }

// ── Dentro do limite de 2026 ──
ok(classificar144G({ ...base, receita2026: 0 }).faixa === 'dentro', 'receita 0 → dentro')
ok(classificar144G({ ...base, receita2026: 81000 }).faixa === 'dentro', 'receita = 81.000 (no limite) → dentro')
{
  const r = classificar144G({ ...base, receita2026: 80000 })
  ok(r.podeOptar2027 && r.permaneceAutomatico && !r.aConfirmar, 'dentro: pode optar, automático, não a confirmar')
}

// ── Inciso I: excesso até 20% (81.000,01 .. 97.200) → permanece automático ──
ok(classificar144G({ ...base, receita2026: 81000.01 }).faixa === 'I', 'receita logo acima de 81.000 → faixa I')
ok(classificar144G({ ...base, receita2026: 95000 }).faixa === 'I', 'receita 95.000 (excesso 17%) → faixa I')
ok(classificar144G({ ...base, receita2026: 97200 }).faixa === 'I', 'receita = 97.200 (exatos 20%) → faixa I (limite inclusivo)')
{
  const r = classificar144G({ ...base, receita2026: 97200 })
  ok(r.permaneceAutomatico && r.podeOptar2027, 'faixa I: continua automaticamente no SIMEI')
  ok(r.orientacao.includes('144-G, I'), 'faixa I: orientação cita o inciso I')
}

// ── Inciso II: acima de 20% e até 110.000 → novo pedido em jan/2027 ──
ok(classificar144G({ ...base, receita2026: 97200.01 }).faixa === 'II', 'receita logo acima de 97.200 → faixa II')
ok(classificar144G({ ...base, receita2026: 110000 }).faixa === 'II', 'receita = 110.000 (no teto 2027) → faixa II (inclusivo)')
{
  const r = classificar144G({ ...base, receita2026: 105000 })
  ok(r.podeOptar2027 && !r.permaneceAutomatico, 'faixa II: pode optar, mas NÃO automático (precisa de novo pedido)')
  ok(r.orientacao.includes('144-G, II') && r.orientacao.includes('janeiro de 2027'), 'faixa II: orientação cita o inciso II e jan/2027')
}

// ── Inciso III: acima de 110.000 → não pode optar em jan/2027 ──
ok(classificar144G({ ...base, receita2026: 110000.01 }).faixa === 'III', 'receita logo acima de 110.000 → faixa III')
{
  const r = classificar144G({ ...base, receita2026: 150000 })
  ok(!r.podeOptar2027 && !r.permaneceAutomatico, 'faixa III: NÃO pode optar e não é automático')
  ok(r.orientacao.includes('144-G, III'), 'faixa III: orientação cita o inciso III')
}

// ── RD-107 item 2: teto de 2027 a_confirmar propaga para as faixas que dependem dele (II e III) ──
ok(classificar144G({ ...base, receita2026: 105000, limite2027AConfirmar: true }).aConfirmar === true, 'faixa II com teto 2027 a confirmar → aConfirmar=true')
ok(classificar144G({ ...base, receita2026: 150000, limite2027AConfirmar: true }).aConfirmar === true, 'faixa III com teto 2027 a confirmar → aConfirmar=true')
ok(classificar144G({ ...base, receita2026: 90000, limite2027AConfirmar: true }).aConfirmar === false, 'faixa I NÃO depende do teto 2027 → aConfirmar=false mesmo com o flag')

// ── Sem valor cravado: a função respeita OUTROS limites/percentuais vindos do parâmetro ──
ok(classificar144G({ receita2026: 120000, limite2026: 100000, limite2027: 140000 }).faixa === 'I',
  'parâmetro diferente (limite 100k, excesso até 120k): 120.000 → faixa I (nada cravado)')
ok(classificar144G({ receita2026: 130000, limite2026: 100000, limite2027: 140000, pctExcesso: 20 }).faixa === 'II',
  'parâmetro diferente: 130.000 (acima de 120k, até 140k) → faixa II')

// ── Entrada inválida é recusada (nunca classifica no escuro) ──
let lancou = false
try { classificar144G({ receita2026: NaN, limite2026: L26, limite2027: L27 }) } catch { lancou = true }
ok(lancou, 'receita NaN → lança (não classifica com dado inválido)')

if (falhas) { console.error(`\n[check-mei-144g-cgsn198] ${falhas} falha(s) — build bloqueado.`); process.exit(1) }
console.log('\n[check-mei-144g-cgsn198] transição do MEI 2027 (art. 144-G) classificada nos limiares I/II/III.')
