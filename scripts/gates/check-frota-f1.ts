// Gate (SPEC v2 CEO 28/11 · Parte 1 · PR-F1) — "Frota que se alimenta sozinha". Sem rede e sem banco.
// Prova: (1) UMA fonte de custo por empresa (ATAK ou Gestão Empresarial, nunca as duas); (2) reimportar não duplica
// (upsert por empresa+origem+ref_externa); (3) regra do km: km do rastreador = soma do km/dia depois da última leitura,
// nunca o odômetro do rastreador, e km informado fora do esperado pede confirmação na tela; (4) placa igual pela
// conversão antiga ↔ Mercosul liga sozinha, só a diferença de 1 caractere fica "sugerido"; (5) Hub sem regressão: toda
// chave que o fn_hub_frota_indicadores devolvia continua saindo, e as funções seguem guardadas por empresa.
import { readFileSync, readdirSync } from 'node:fs'
import { avisoKmInformado, KM_SALTO_MAX } from '../../src/components/frota/frota-comum'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const migs = readdirSync('supabase/migrations').sort()
const nomeF1 = migs.find((f) => /_frota_alimenta_sozinha_f1\.sql$/.test(f))
ok(!!nomeF1, 'migration da PR-F1 existe')
const sql = nomeF1 ? readFileSync(`supabase/migrations/${nomeF1}`, 'utf8').replace(/--[^\n]*/g, '') : ''
const corpo = (fn: string) => {
  const i = sql.indexOf(`FUNCTION public.${fn}(`)
  if (i < 0) return ''
  const a = sql.indexOf('$function$', i), b = sql.indexOf('$function$', a + 10)
  return a > 0 && b > a ? sql.slice(a, b) : ''
}

// ── (1) uma fonte só por empresa ──
const fonte = corpo('fn_frota_fonte_financeiro')
ok(/atak_conexao_config/.test(fonte) && /THEN 'atak' ELSE 'ge' END/.test(fonte), 'fonte = ATAK se a conexão está ativa, senão GE (um valor só)')
const trad = corpo('fn_frota_despesas_fonte')
ok(/v_fonte\s*:=\s*public\.fn_frota_fonte_financeiro/.test(trad), 'tradutor lê a fonte da empresa')
ok(/WHERE v_fonte = 'atak'/.test(trad) && /WHERE v_fonte = 'ge'/.test(trad), 'cada ramo do tradutor só roda na sua fonte (nunca as duas)')
ok(/NOT EXISTS \(SELECT 1 FROM public\.erp_hub_frota_custo c WHERE c\.pagar_id = p\.id\)/.test(trad), 'GE: conta a pagar já lançada na frota não entra de novo')
const ind = corpo('fn_hub_frota_indicadores')
ok(/'fonte_custos', v_fonte/.test(ind), 'indicador mostra de onde vêm os custos')

// ── (2) reimportação sem duplicar ──
ok(/CREATE UNIQUE INDEX IF NOT EXISTS ux_hub_frota_custo_ref_externa\s+ON public\.erp_hub_frota_custo \(company_id, origem, ref_externa\) WHERE ref_externa IS NOT NULL/.test(sql), 'índice único por empresa + origem + ref_externa')
const imp = corpo('fn_frota_importar_despesas')
ok(/ON CONFLICT \(company_id, origem, ref_externa\) WHERE ref_externa IS NOT NULL DO UPDATE/.test(imp), 'importador faz upsert (reimportar atualiza, não duplica)')
ok(/veiculo_id = CASE WHEN c\.veiculo_id IS NULL AND NOT c\.sugerido/.test(imp), 'reimportar nunca desfaz o veículo que a pessoa confirmou ou recusou')
ok(!/DELETE FROM public\.erp_hub_frota_custo/i.test(sql), 'importação não apaga custo')

// ── (3) regra do km ──
const gps = corpo('fn__frota_km_gps')
ok(/frota_km_dia/.test(gps) && /sum\(k\.km\)/.test(gps) && /fn_frota_rastreio_casamento/.test(gps), 'km do rastreador = soma do km/dia do veículo casado')
ok(!/\bodometro\b|frota_rastreio_ponto/i.test(gps) && !/\bodometro\b|frota_rastreio_ponto/i.test(ind), 'odômetro do rastreador nunca vira km do caminhão')
ok(/g\.dia > l\.dia/.test(ind) && /km \+ gps_depois/.test(ind), 'km atual = leitura + km do rastreador DEPOIS dela')
ok(/v\.km_informado IS NULL OR l\.dia >= coalesce\(v\.km_informado_em/.test(ind), 'km informado vale sobre as leituras anteriores a ele')
ok(/'km_fonte'/.test(ind) && /'km_atualizado_em'/.test(ind), 'indicador devolve a fonte e a data do km')
ok(avisoKmInformado(99_000, 100_000) !== null, 'km informado MENOR que o atual pede confirmação')
ok(avisoKmInformado(100_000 + KM_SALTO_MAX + 1, 100_000) !== null, `km informado mais de ${KM_SALTO_MAX} km acima pede confirmação`)
ok(avisoKmInformado(100_000 + KM_SALTO_MAX, 100_000) === null && avisoKmInformado(100_350, 100_000) === null, 'km informado normal grava direto')
ok(avisoKmInformado(1_284, 0) === null && avisoKmInformado(500, null) === null, 'sem km atual calculado, não pede confirmação')
const tela = readFileSync('src/app/dashboard/projetos/frota/page.tsx', 'utf8')
const tabela = readFileSync('src/components/frota/TabelaFrota.tsx', 'utf8')
ok(/avisoKmInformado\(/.test(tela) && /frota-km-confirmar/.test(tela), 'tela do veículo pede confirmação do km fora do esperado')
ok(/avisoKmInformado\(/.test(tabela) && /tab-km-confirmar-/.test(tabela), 'visão Tabela pede confirmação do km fora do esperado')

// ── (4) conversão antiga ↔ Mercosul automática; 1 caractere = sugerido ──
ok(/coalesce\(s\.veiculo_id, pl\.exata, pl\.aprendida, pl\.conversao, pl\.um_caractere\) AS vid/.test(imp), 'ordem do casamento: lançamento → exata → aprendida → conversão → 1 caractere')
ok(/pl\.conversao IS NULL\s+AND pl\.um_caractere IS NOT NULL\) AS sug/.test(imp), 'só a diferença de 1 caractere fica "sugerido"; a conversão Mercosul liga sozinha')
ok(/count\(\*\) = 1 THEN \(array_agg\(cad\.id\)\)\[1\] END FROM cad\s+WHERE cad\.canon = public\.fn_frota_placa_canonica/.test(imp), 'conversão só liga quando casa com EXATAMENTE 1 veículo')
ok(/"Revisão de garantia"/.test(tela), 'lista de itens de manutenção tem "Revisão de garantia"')

// ── (5) Hub sem regressão ──
const anterior = migs.filter((f) => f < (nomeF1 ?? '') && /fn_hub_frota_indicadores/.test(readFileSync(`supabase/migrations/${f}`, 'utf8')))
  .map((f) => readFileSync(`supabase/migrations/${f}`, 'utf8')).filter((t) => /FUNCTION public\.fn_hub_frota_indicadores\(/.test(t)).pop() ?? ''
const i0 = anterior.indexOf('FUNCTION public.fn_hub_frota_indicadores(')
const corpoAnt = i0 >= 0 ? anterior.slice(anterior.indexOf('$function$', i0), anterior.indexOf('$function$', anterior.indexOf('$function$', i0) + 10)) : ''
const chavesAnt = [...new Set([...corpoAnt.matchAll(/'([a-z_]+)',\s/g)].map((m) => m[1]))]
ok(chavesAnt.length >= 20, `achou a versão anterior do indicador (${chavesAnt.length} chaves)`)
const faltam = chavesAnt.filter((k) => !ind.includes(`'${k}',`))
ok(faltam.length === 0, `indicador novo mantém todas as chaves de antes${faltam.length ? ` (faltam: ${faltam.join(', ')})` : ''}`)
for (const fn of ['fn_hub_frota_indicadores', 'fn_frota_fonte_financeiro', 'fn_frota_despesas_fonte', 'fn_frota_importar_despesas',
  'fn_frota_custo_sugestao_decidir', 'fn_hub_frota_manutencao_registrar', 'fn_hub_frota_veiculo_salvar', 'fn_hub_frota_custo_salvar']) {
  const c = corpo(fn)
  ok(/SECURITY DEFINER/.test(sql.slice(sql.indexOf(`FUNCTION public.${fn}(`), sql.indexOf(`FUNCTION public.${fn}(`) + 400)) &&
     /fn__guarda_empresa|fn__guarda/.test(c), `${fn}: SECURITY DEFINER com guarda de empresa`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(sql), `${fn}: REVOKE anon`)
}
// ── (6) km rodado e consumo pelos TRECHOS entre abastecimentos (correção pós-carga de 28/11) ──
// A versão VIGENTE do indicador (a migration mais nova que o redefine) não pode voltar ao "último − primeiro km".
const vigente = migs.filter((f) => /FUNCTION public\.fn_hub_frota_indicadores\(/.test(readFileSync(`supabase/migrations/${f}`, 'utf8'))).pop() ?? ''
const sqlVig = vigente ? readFileSync(`supabase/migrations/${vigente}`, 'utf8').replace(/--[^\n]*/g, '') : ''
const nomeTr = migs.find((f) => /FUNCTION public\.fn__frota_trechos\(/.test(readFileSync(`supabase/migrations/${f}`, 'utf8')))
const sqlTr = nomeTr ? readFileSync(`supabase/migrations/${nomeTr}`, 'utf8').replace(/--[^\n]*/g, '') : ''
ok(!!nomeTr && /lag\(c\.hodometro\) OVER w/.test(sqlTr) && /r\.h - r\.h0 >= 0 AND r\.h - r\.h0 <= 1500 \+ 1000 \* \(r\.d - r\.d0\)/.test(sqlTr),
  'trechos: entre abastecimentos seguidos, só de 0 a 1.500 km + 1.000 km/dia (leitura errada fica de fora)')
ok(/fn__frota_trechos\(p_company_id\)/.test(sqlVig) && !/max\(h\.hodometro\) - min\(h\.hodometro\)/.test(sqlVig),
  `indicador vigente (${vigente}) usa os trechos, nunca último − primeiro km`)
const relVig = migs.filter((f) => /FUNCTION public\.fn_hub_frota_relatorio_consumo\(/.test(readFileSync(`supabase/migrations/${f}`, 'utf8'))).pop() ?? ''
ok(/fn__frota_trechos\(p_company_id\)/.test(readFileSync(`supabase/migrations/${relVig}`, 'utf8')), `relatório de consumo vigente (${relVig}) usa os trechos`)
ok(/REVOKE ALL ON FUNCTION public\.fn__frota_trechos\(uuid\) FROM PUBLIC, anon/.test(sqlTr), 'fn__frota_trechos: REVOKE anon')

ok(/ADD COLUMN IF NOT EXISTS/.test(sql) && !/DROP (TABLE|COLUMN)/i.test(sql), 'migration aditiva (sem DROP de tabela/coluna)')

if (falhas) { console.error(`\n${falhas} falha(s) — check-frota-f1`); process.exit(1) }
console.log('\ncheck-frota-f1 OK')
