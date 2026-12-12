/**
 * Gate (RD-107 · PR D fatia 3) — tpRegimeIBSCBS (C21a) da NF-e/NFC-e pela NT 2026.005 v1.01 (item 2.1 e
 * tabela 2.3) e o domínio do XSD oficial PL_010i v1.02. Prova também a fiação: montador, provedor,
 * Configuração fiscal com "?" e a migration (RLS, REVOKE anon, guarda da função).
 *
 *   tsx scripts/gates/check-rtc-tpregime-ibscbs.ts   (ou `npm run gates -- rtc-tpregime`)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  campoTpRegimeIbsCbsFocus,
  normalizarOpcaoPendenteSimples,
  tpRegimeIbsCbs,
} from '../../src/lib/fiscal/rtcTpRegimeIbsCbs'
import { deveInformarAtividadeSimples } from '../../src/lib/fiscal/rtcAtividadeSimples'

let falhas = 0
function ok(cond: boolean, msg: string): void {
  if (!cond) {
    falhas++
    console.error(`✘ ${msg}`)
  } else console.log(`✓ ${msg}`)
}
const raiz = join(__dirname, '../..')
const ler = (p: string) => readFileSync(join(raiz, p), 'utf8')

// ── Domínio do XSD ──
const xsd = ler('docs/fiscal/xsd/nfe/PL_010i_v1.02/NFe/leiauteNFe_v4.00.xsd')
const i0 = xsd.indexOf('name="tpRegimeIBSCBS"')
const bloco = xsd.slice(i0, xsd.indexOf('</xs:element>', i0))
const enumXsd = [...bloco.matchAll(/<xs:enumeration value="([^"]+)"/g)].map((m) => m[1]).join(',')
ok(enumXsd === '1,2,3,4', `XSD: tpRegimeIBSCBS enumera 1..4 (${enumXsd})`)
ok(/minOccurs="0"/.test(bloco.slice(0, 80)), 'XSD: tpRegimeIBSCBS é opcional (0-1)')

// ── Tabela 2.3 da NT 2026.005 (linha a linha) ──
ok(tpRegimeIbsCbs({ crt: 1, regimeRegularIbsCbs: true }) === 1, 'Simples com regime regular → 1')
ok(tpRegimeIbsCbs({ crt: 2, regimeRegularIbsCbs: true }) === 1, 'Simples excesso de sublimite com regime regular → 1')
ok(tpRegimeIbsCbs({ crt: 1 }) === undefined, 'Simples sem regime regular → não informa')
ok(tpRegimeIbsCbs({ crt: 2, regimeRegularIbsCbs: false }) === undefined, 'Simples excesso sem regime regular → não informa')
ok(tpRegimeIbsCbs({ crt: 3, opcaoPendenteSimples: 'crt1' }) === 2, 'Normal com opção pendente pelo CRT 1, sem regular → 2')
ok(tpRegimeIbsCbs({ crt: 3, opcaoPendenteSimples: 'crt2' }) === 3, 'Normal com opção pendente pelo CRT 2, sem regular → 3')
ok(tpRegimeIbsCbs({ crt: 3, opcaoPendenteSimples: 'crt1', regimeRegularIbsCbs: true }) === 4, 'Normal pendente (CRT 1) com regular → 4')
ok(tpRegimeIbsCbs({ crt: 3, opcaoPendenteSimples: 'crt2', regimeRegularIbsCbs: true }) === 4, 'Normal pendente (CRT 2) com regular → 4')
ok(tpRegimeIbsCbs({ crt: 3, regimeRegularIbsCbs: true }) === undefined, 'Normal sem opção pendente → não informa ("situações diversas")')
ok(tpRegimeIbsCbs({ crt: 4, regimeRegularIbsCbs: true }) === undefined, 'MEI → não informa')

// ── Encadeamento com o cAtivSN (NT 2.2: CRT 3 com tp 2/3/4 informa) ──
for (const pend of ['crt1', 'crt2'] as const) {
  for (const reg of [false, true]) {
    const tp = tpRegimeIbsCbs({ crt: 3, opcaoPendenteSimples: pend, regimeRegularIbsCbs: reg })
    ok(deveInformarAtividadeSimples({ crt: 3, tpRegimeIBSCBS: tp }), `CRT 3 pendente ${pend}${reg ? ' + regular' : ''} → itens levam cAtivSN`)
  }
}

// ── Normalização e provedor (nome enviado pelo CEO em 08/12) ──
ok(normalizarOpcaoPendenteSimples('crt1') === 'crt1' && normalizarOpcaoPendenteSimples('x') === null && normalizarOpcaoPendenteSimples(null) === null,
  'opção pendente só aceita crt1/crt2')
ok(campoTpRegimeIbsCbsFocus(1).regime_apuracao_ibs_cbs_emitente === 1, 'provedor: regime_apuracao_ibs_cbs_emitente')
ok(Object.keys(campoTpRegimeIbsCbsFocus(undefined)).length === 0, 'provedor: sem tipo não manda nada')

// ── Fiação ──
const focus = ler('src/lib/fiscal/providers/focusnfe.ts')
ok((focus.match(/\.\.\.campoTpRegimeIbsCbsFocus\(req\.regimeApuracaoIbsCbs\)/g) ?? []).length === 2, 'provedor: NF-e e NFC-e mandam o tipo pelo módulo')
const builder = ler('src/lib/fiscal/nfe-builder.ts')
ok(/tpRegimeIbsCbs\(\{/.test(builder) && /from\('erp_fiscal_regime_ibscbs'\)/.test(builder), 'montador lê a declaração da empresa e decide pelo módulo')
ok(/regIbsCbsErr \? null/.test(builder), 'montador tolera a tabela ausente (não quebra a emissão)')
ok(/tpRegimeIBSCBS: regimeApuracaoIbsCbs/.test(builder), 'montador passa o tipo para a regra do cAtivSN')
ok(/mei: \(cfg as/.test(builder), 'montador reconhece MEI pela opção do Simples da Configuração fiscal')
const card = ler('src/components/fiscal/ConfigFiscalEditCard.tsx')
for (const k of ['fiscal.config.regime_regular_ibscbs', 'fiscal.config.opcao_pendente_simples', 'fiscal.config.salvar_regime_ibscbs']) {
  ok(card.includes(`chave="${k}"`) || card.includes(`ajuda="${k}"`), `Configuração fiscal tem o "?" ${k}`)
}
const migs = readdirSync(join(raiz, 'supabase/migrations')).filter((f) => f.endsWith('_fiscal_regime_ibscbs_tpregime.sql'))
ok(migs.length === 1, 'migration da declaração existe (uma só)')
if (migs.length === 1) {
  const sql = ler(`supabase/migrations/${migs[0]}`)
  ok(/ENABLE ROW LEVEL SECURITY/.test(sql), 'migration: RLS ligada')
  ok(/REVOKE ALL ON public\.erp_fiscal_regime_ibscbs FROM PUBLIC, anon/.test(sql), 'migration: REVOKE PUBLIC/anon na tabela')
  ok(/REVOKE ALL ON FUNCTION public\.fn_fiscal_regime_ibscbs_salvar\(uuid, boolean, text\) FROM PUBLIC, anon/.test(sql), 'migration: REVOKE PUBLIC/anon na função')
  ok(/get_user_company_ids\(\)\) OR is_admin\(\)\) THEN/.test(sql), 'migration: função confere a empresa do usuário')
  ok(!/current_setting\('request\.jwt\.claims'/.test(sql), 'migration: sem atalho por ausência de JWT')
  for (const k of ['fiscal.config.regime_regular_ibscbs', 'fiscal.config.opcao_pendente_simples', 'fiscal.config.salvar_regime_ibscbs']) {
    ok(sql.includes(`'${k}'`), `migration grava a ajuda ${k}`)
  }
}

if (falhas) {
  console.error(`\n${falhas} falha(s) no tpRegimeIBSCBS (NT 2026.005).`)
  process.exit(1)
}
console.log('\ntpRegimeIBSCBS (NT 2026.005 · PL_010i v1.02): OK')
