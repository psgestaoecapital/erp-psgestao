/**
 * Gate de build (RD-107 · NT SE/CGNFS-e 008 v1.03 · decisão do Eng. Chefe, tarefa fb6066f8, item 1):
 * CONFERÊNCIA do envio da DPS da NFS-e Nacional para o regime do prestador do Simples Nacional.
 * Prova, campo a campo, o JSON que `buildNacionalNFSePayload` manda à Sefin Nacional (via provedor) para
 * empresa do Simples (ME/EPP e MEI) e para empresa do regime normal — para NUNCA deixar o cliente com
 * documento errado (RD-107 item 2). Se alguma regra quebrar, sai com código 1 e QUEBRA O BUILD.
 *
 *   tsx scripts/gates/check-nfse-dps-simples-rtc.ts
 *
 * Estático e puro: `buildNacionalNFSePayload` não toca banco nem rede (só monta o payload). Complementa o
 * check-retencoes-nfse.ts (que cobre retenções federais e o gabarito do NÃO optante): aqui o foco é o
 * grupo regTrib do Simples e os totais por regime (opSimpNac), nos TRÊS regimes.
 *
 * Regras cobertas (tabela de validações da NFS-e Nacional + E0162/E0712/E0713):
 *   opSimpNac               1=Não optante · 2=MEI · 3=ME/EPP (codigo_opcao_simples_nacional)
 *   regApTribSN (E0162)     SÓ para optante (opSimpNac 2/3). Não optante e MEI... — o não optante NUNCA
 *                           preenche regime_tributario_simples_nacional (E0162: rejeita).
 *   totTrib por regime      ME/EPP (3): percentual_total_tributos_simples_nacional, SEM indicador_total_
 *                           tributacao (E0712). MEI (2): indicador_total_tributacao='0'. Não optante (1):
 *                           grupo pTotTrib{Fed,Est,Mun} (E0713), sem os campos exclusivos do SN.
 *   código da atividade     codigo_tributacao_nacional_iss (código nacional de tributação do serviço) vai
 *                           em TODO regime (é o que descreve a atividade tributada no SN e no normal).
 *   bloco IBS/CBS (RTC)     quando o cadastro do serviço traz a reforma: ibs_cbs_situacao_tributaria (CST),
 *                           ibs_cbs_classificacao_tributaria (cClassTrib) e codigo_indicador_operacao (cIndOp).
 *
 * PENDENTE (não é regressão — item 2/3 da decisão fb6066f8): o fragmento esperado da DPS (docs/fiscal/
 * testes/nfse-rtc/esperado/dps-regtrib-simples.xml) lista também regApIBSCBSSN ("Regime de apuração pelo
 * SN para IBS/CBS"). Se e como o provedor deriva/exige esse campo fica para a confirmação com o provedor
 * (ADN) antes de qualquer envio — este gate guarda o que o ERP JÁ monta hoje, para não regredir.
 */
import { buildNacionalNFSePayload } from '../../src/lib/fiscal/providers/focusnfe'
import type { NFSeRequest } from '../../src/lib/fiscal/types'

let falhas = 0
function ok(cond: boolean, msg: string) {
  if (!cond) { falhas++; console.error(`✘ ${msg}`) } else console.log(`✓ ${msg}`)
}

const base: Omit<NFSeRequest, 'opcaoSimplesNacional'> = {
  serie: '1', cnaeServico: '4330405', codigoServico: '070501', descricaoServico: 'Teste', valorServicos: 1000,
  prestador: { cnpj: '00000000000191', razaoSocial: 'X', codigoMunicipio: '4209300' },
  tomador: { cnpj: '00000000000272', razaoSocial: 'Y' },
  padraoNacional: true,
}

// ── ME/EPP optante (opSimpNac=3), IBS e CBS apurados pelo próprio SN (regApIBSCBSSN=1) + bloco IBS/CBS ──
const meEpp = buildNacionalNFSePayload({
  ...base, opcaoSimplesNacional: 3, regimeApuracaoSN: 1, percentualTribSN: 6,
  reforma: { finalidadeEmissao: 0, consumidorFinal: 0, indicadorDestinatario: 0, ibsCbsCst: '000', ibsCbsClassifTrib: '000001', codigoIndicadorOperacao: '020201' },
})
ok(meEpp.codigo_opcao_simples_nacional === 3, 'ME/EPP: opSimpNac=3')
ok(meEpp.regime_tributario_simples_nacional === 1, 'ME/EPP: regApTribSN=1 (optante informa o regime de apuração)')
ok(meEpp.percentual_total_tributos_simples_nacional === 6, 'ME/EPP: pTotTribSN (percentual_total_tributos_simples_nacional)')
ok(!('indicador_total_tributacao' in meEpp), 'ME/EPP: SEM indicador_total_tributacao (E0712)')
ok(!('percentual_total_tributos_federais' in meEpp) && !('percentual_total_tributos_estaduais' in meEpp) && !('percentual_total_tributos_municipais' in meEpp),
  'ME/EPP: SEM pTotTrib{Fed,Est,Mun} (grupo do não optante)')
ok(meEpp.codigo_tributacao_nacional_iss === '070501', 'ME/EPP: código nacional de tributação do serviço (atividade) na DPS')
ok(meEpp.ibs_cbs_situacao_tributaria === '000' && meEpp.ibs_cbs_classificacao_tributaria === '000001' && meEpp.codigo_indicador_operacao === '020201',
  'ME/EPP: bloco IBS/CBS com CST, cClassTrib e cIndOp quando o cadastro traz a reforma')

// ── MEI (opSimpNac=2): informa regApTribSN e indicador_total_tributacao; sem pTotTribSN ──
const mei = buildNacionalNFSePayload({ ...base, opcaoSimplesNacional: 2, regimeApuracaoSN: 1 })
ok(mei.codigo_opcao_simples_nacional === 2, 'MEI: opSimpNac=2')
ok(mei.regime_tributario_simples_nacional === 1, 'MEI: regApTribSN=1 (optante)')
ok(mei.indicador_total_tributacao === '0', 'MEI: indicador_total_tributacao="0"')
ok(!('percentual_total_tributos_simples_nacional' in mei), 'MEI: SEM pTotTribSN (exclusivo do ME/EPP, E0712)')

// ── Não optante (opSimpNac=1): NUNCA preenche regApTribSN (E0162); manda pTotTrib{Fed,Est,Mun} (E0713) ──
const normal = buildNacionalNFSePayload({ ...base, opcaoSimplesNacional: 1, regimeTributario: 'lucro_presumido', tributosAproxPct: { federal: 13.45, estadual: 0, municipal: 3.15 } })
ok(normal.codigo_opcao_simples_nacional === 1, 'Regime normal: opSimpNac=1')
ok(!('regime_tributario_simples_nacional' in normal), 'Regime normal: SEM regApTribSN (E0162 — não optante não preenche o regime de apuração do SN)')
ok(!('indicador_total_tributacao' in normal) && !('percentual_total_tributos_simples_nacional' in normal), 'Regime normal: SEM campos exclusivos do SN (E0713)')
ok(normal.percentual_total_tributos_federais === 13.45 && normal.percentual_total_tributos_estaduais === 0 && normal.percentual_total_tributos_municipais === 3.15,
  'Regime normal: grupo pTotTrib{Fed,Est,Mun} (Lei 12.741/IBPT)')
ok(normal.codigo_tributacao_nacional_iss === '070501', 'Regime normal: código nacional de tributação do serviço na DPS')

// ── O regime de apuração escolhido (1/2/3) chega fiel ao campo (não é fixado) ──
for (const r of [1, 2, 3]) {
  const p = buildNacionalNFSePayload({ ...base, opcaoSimplesNacional: 3, regimeApuracaoSN: r, percentualTribSN: 6 })
  ok(p.regime_tributario_simples_nacional === r, `ME/EPP: regApTribSN=${r} chega fiel ao payload`)
}

// ── Defesa: regime desconhecido (sem opção e sem regime tributário) → erro honesto, nunca chute ──
let bloqueou = false
try { buildNacionalNFSePayload({ ...base } as NFSeRequest) } catch { bloqueou = true }
ok(bloqueou, 'Sem opção do Simples nem regime tributário → bloqueia (nunca emite com regime chutado)')

if (falhas > 0) { console.error(`\n[check-nfse-dps-simples-rtc] ${falhas} regra(s) quebrada(s) — build bloqueado.`); process.exit(1) }
console.log('\n[check-nfse-dps-simples-rtc] regime do Simples na DPS da NFS-e Nacional conferido (opSimpNac/regApTribSN/totTrib + bloco IBS/CBS).')
