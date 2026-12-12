/**
 * Gate (teste unitário) — composição do IBS/CBS do Simples Nacional (grupo gTribSN) na NF-e/NFC-e.
 * Prova src/lib/fiscal/rtcSimplesNacionalComposicao.ts contra a NT 2026.005 v1.01 (produção SEFAZ
 * 14/12/2026): tabela 2.3 (quais componentes do gTribSN por regime) e as rejeições 1275/1276/1277/1284.
 *
 *   tsx scripts/gates/check-rtc-gtribsn-composicao.ts   (ou `npm run gates -- gtribsn`)
 *
 * Qualquer falha sai com código 1 e QUEBRA O BUILD.
 */
import {
  componentesGTribSN,
  totaisGTribSN,
  validarConsistenciaGTribSN,
  CST_IBSCBS_MONOFASICO,
} from '../../src/lib/fiscal/rtcSimplesNacionalComposicao'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) { falhas++; console.error(`✘ ${msg}`) } else { console.log(`✓ ${msg}`) }
}

// ── Tabela 2.3 · quais componentes do gTribSN por regime ──
{
  const c1 = componentesGTribSN({ crt: 1 })
  ok(c1.informaGTribSN && c1.gIBSSN && c1.gCBSSN, 'Simples CRT 1 sem regime regular → gTribSN com gIBSSN + gCBSSN')

  const c2 = componentesGTribSN({ crt: 2, excedeuSublimite: true })
  ok(c2.informaGTribSN && !c2.gIBSSN && c2.gCBSSN, 'Simples CRT 2 (sublimite) sem regime regular → gTribSN só gCBSSN')

  const c1reg = componentesGTribSN({ crt: 1, optouRegimeRegular: true })
  ok(!c1reg.informaGTribSN, 'Simples CRT 1 com regime regular → NÃO informa gTribSN (usa gIBSCBS)')

  const cmei = componentesGTribSN({ crt: 4 })
  ok(!cmei.informaGTribSN && !cmei.gIBSSN && !cmei.gCBSSN, 'MEI (CRT 4) → não informa grupo IBSCBS')

  const c3tp2 = componentesGTribSN({ crt: 3, tpRegimeIBSCBS: 2 })
  ok(c3tp2.informaGTribSN && c3tp2.gIBSSN && c3tp2.gCBSSN, 'Regime Normal pendente tpRegimeIBSCBS=2 → gIBSSN + gCBSSN')

  const c3tp3 = componentesGTribSN({ crt: 3, tpRegimeIBSCBS: 3 })
  ok(c3tp3.informaGTribSN && !c3tp3.gIBSSN && c3tp3.gCBSSN, 'Regime Normal pendente tpRegimeIBSCBS=3 → só gCBSSN')

  const c3tp4 = componentesGTribSN({ crt: 3, tpRegimeIBSCBS: 4 })
  ok(!c3tp4.informaGTribSN, 'Regime Normal pendente com regime regular (tpRegimeIBSCBS=4) → sem gTribSN')

  const c3tp1 = componentesGTribSN({ crt: 3, tpRegimeIBSCBS: 1 })
  ok(!c3tp1.informaGTribSN, 'Regime Normal regime regular (tpRegimeIBSCBS=1) → sem gTribSN')

  // Exceção: CST 620 (monofásico de combustível) → gIBSCBSMono, nunca gTribSN.
  const cmono = componentesGTribSN({ crt: 1, cstItem: CST_IBSCBS_MONOFASICO })
  ok(!cmono.informaGTribSN, 'CST 620 (monofásico) → não informa gTribSN mesmo no Simples')
}

// ── Totais (W59h/W59i/W59j) somam só os itens com gTribSN ──
{
  const t = totaisGTribSN([
    { informaGTribSN: true, vIBSSN: 10.005, vCBSSN: 20.004 },
    { informaGTribSN: true, vIBSSN: 5, vCBSSN: 5 },
    { informaGTribSN: false, vIBSSN: 999, vCBSSN: 999 }, // ignorado
  ])
  ok(t.temItemComGTribSN, 'totais: detecta item com gTribSN')
  ok(t.vIBSSN === 15.01 && t.vCBSSN === 25.0, 'totais: soma só itens com gTribSN e arredonda a centavo')
  ok(!t.temItemAConfirmar, 'totais: sem item a confirmar quando todos têm valor')

  const tac = totaisGTribSN([{ informaGTribSN: true, vIBSSN: null, vCBSSN: 3 }])
  ok(tac.temItemAConfirmar, 'totais: item com gTribSN sem valor → a confirmar (não emitir)')
}

// ── Rejeições 1275/1276/1277/1284 ──
{
  const comItem = totaisGTribSN([{ informaGTribSN: true, vIBSSN: 10, vCBSSN: 20 }])
  const semItem = totaisGTribSN([{ informaGTribSN: false, vIBSSN: 0, vCBSSN: 0 }])

  // 1275 · item tem gTribSN mas totais não informados
  ok(validarConsistenciaGTribSN(comItem, null).some(r => r.codigo === '1275'), 'rej. 1275 quando falta o grupo de totais')
  // 1276 · totais informados sem nenhum item com gTribSN
  ok(validarConsistenciaGTribSN(semItem, { vIBSSN: 0, vCBSSN: 0 }).some(r => r.codigo === '1276'), 'rej. 1276 quando totais informados indevidamente')
  // 1277 · total IBS difere da soma
  ok(validarConsistenciaGTribSN(comItem, { vIBSSN: 9, vCBSSN: 20 }).some(r => r.codigo === '1277'), 'rej. 1277 quando total IBS difere da soma')
  // 1284 · total CBS difere da soma
  ok(validarConsistenciaGTribSN(comItem, { vIBSSN: 10, vCBSSN: 19 }).some(r => r.codigo === '1284'), 'rej. 1284 quando total CBS difere da soma')
  // consistente
  ok(validarConsistenciaGTribSN(comItem, { vIBSSN: 10, vCBSSN: 20 }).length === 0, 'consistente quando totais = soma dos itens')
  // nota sem gTribSN e sem totais → nada a rejeitar
  ok(validarConsistenciaGTribSN(semItem, null).length === 0, 'nota sem gTribSN e sem totais → consistente')
}

if (falhas > 0) {
  console.error(`\n[check-rtc-gtribsn-composicao] ${falhas} falha(s).`)
  process.exit(1)
}
console.log('\n[check-rtc-gtribsn-composicao] OK')
