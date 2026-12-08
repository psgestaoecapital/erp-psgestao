/**
 * Gate (teste unitário da F2 · fatia 1) — regime de apuração do IBS/CBS na NF-e/NFC-e.
 * Prova o módulo src/lib/fiscal/rtc-regime.ts contra a NT 2026.005 (produção SEFAZ 14/12/2026)
 * e contra o texto SUJO real de companies.regime_tributario (prova RD-38, 03/12).
 *
 *   tsx scripts/gates/check-rtc-regime.ts   (ou `npm run gates -- rtc-regime`)
 *
 * Cobre os 3 casos exigidos pela ordem F2 (Simples, MEI, Lucro Presumido) + a normalização do
 * texto livre. Qualquer falha sai com código 1 e QUEBRA O BUILD.
 */
import {
  normalizarRegimeTributario,
  crtDoRegime,
  grupoIbsCbsDaNota,
  type RegimeCanonico,
  type CRT,
} from '../../src/lib/fiscal/rtc-regime'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) {
    falhas++
    console.error(`✘ ${msg}`)
  } else {
    console.log(`✓ ${msg}`)
  }
}

// ── Normalização do texto livre (as 7 variantes vistas em produção em 03/12) ──
const variantesSimples = ['simples_nacional', 'simples', 'Simples Nacional', 'SIMPLES NACIONAL', ' Simples ']
for (const v of variantesSimples) {
  ok(normalizarRegimeTributario(v) === 'simples_nacional', `'${v}' normaliza para simples_nacional`)
}
ok(normalizarRegimeTributario('lucro_presumido') === 'lucro_presumido', "'lucro_presumido' normaliza")
ok(normalizarRegimeTributario('lucro_real') === 'lucro_real', "'lucro_real' normaliza")
ok(normalizarRegimeTributario('pessoa_fisica') === 'pessoa_fisica', "'pessoa_fisica' normaliza")
ok(normalizarRegimeTributario('PF') === 'pessoa_fisica', "'PF' normaliza para pessoa_fisica")
ok(normalizarRegimeTributario('') === 'desconhecido', "vazio → desconhecido")
ok(normalizarRegimeTributario(null) === 'desconhecido', 'null → desconhecido')
ok(normalizarRegimeTributario(undefined) === 'desconhecido', 'undefined → desconhecido')
ok(normalizarRegimeTributario('qualquer coisa') === 'desconhecido', 'texto desconhecido → desconhecido')

// ── CASO 1 · SIMPLES NACIONAL (CRT 1) → grupo gTribSN ──
{
  const regime: RegimeCanonico = normalizarRegimeTributario('simples_nacional')
  const crt: CRT = crtDoRegime(regime)
  ok(crt === 1, 'Simples comum → CRT 1')
  ok(grupoIbsCbsDaNota({ crt }) === 'gTribSN', 'Simples que recolhe pelo DAS → informa gTribSN')
  ok(
    grupoIbsCbsDaNota({ crt, optouRegimeRegular: true }) === 'gIBSCBS',
    'Simples optante do regime regular (fora do DAS) → informa gIBSCBS, não gTribSN',
  )
  ok(crtDoRegime(regime, { excedeuSublimite: true }) === 2, 'Simples com excesso de sublimite → CRT 2')
}

// ── CASO 2 · MEI (CRT 4) → NÃO informa grupo IBS/CBS ──
{
  const regime: RegimeCanonico = normalizarRegimeTributario('simples_nacional')
  const crt: CRT = crtDoRegime(regime, { mei: true })
  ok(crt === 4, 'Simples com flag MEI → CRT 4')
  ok(grupoIbsCbsDaNota({ crt }) === 'nenhum', 'MEI (CRT 4) → NÃO informa grupo IBS/CBS (NT 2026.005)')
  ok(
    grupoIbsCbsDaNota({ crt, optouRegimeRegular: true }) === 'nenhum',
    'MEI continua sem grupo mesmo com optouRegimeRegular',
  )
}

// ── CASO 3 · LUCRO PRESUMIDO (CRT 3) → grupo gIBSCBS (regime regular) ──
{
  const regime: RegimeCanonico = normalizarRegimeTributario('lucro_presumido')
  const crt: CRT = crtDoRegime(regime)
  ok(crt === 3, 'Lucro Presumido → CRT 3 (regime normal)')
  ok(grupoIbsCbsDaNota({ crt }) === 'gIBSCBS', 'Regime normal → informa gIBSCBS, nunca gTribSN')
}

// ── Caminhos seguros: Lucro Real e desconhecido também caem no Regime Normal (CRT 3) ──
ok(crtDoRegime(normalizarRegimeTributario('lucro_real')) === 3, 'Lucro Real → CRT 3')
ok(crtDoRegime(normalizarRegimeTributario('')) === 3, 'Regime desconhecido → CRT 3 (não assume Simples sem prova)')
ok(grupoIbsCbsDaNota({ crt: crtDoRegime('desconhecido') }) === 'gIBSCBS', 'Desconhecido → gIBSCBS (seguro)')

if (falhas > 0) {
  console.error(`\n[check-rtc-regime] ${falhas} falha(s).`)
  process.exit(1)
}
console.log('\n[check-rtc-regime] OK')
