// Gate (CEO 07/12, épico de Produção P4) — UTILIDADES no custo do produto.
// Prova estática: (1) o banco faz a conta (tarifa × consumo ou conta do GE ÷ consumo; rateio por sala em R$/kg ou por passos
// em R$/s) e grava o retrato que a cascata lê; (2) cadastro só gestor, leitura qualquer pessoa da empresa, planilha nunca
// troca leitura manual; (3) a tela só usa RPC (nada de select solto) e tem "?" nos campos; (4) a leitura da planilha bate.
import { readFileSync } from 'node:fs'
import { lerCsvLeituras, lerValor, fmtRateio } from '../../src/lib/producao/utilidades'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const mig = readFileSync('supabase/migrations/20261209190945_prod_utilidades.sql', 'utf8')
ok(/v_custo := v_cons_total \* v_tarifa/.test(mig) && /v_tarifa := CASE WHEN v_cons_total > 0 THEN v_custo \/ v_cons_total END/.test(mig), 'custo = tarifa × consumo, ou conta do GE ÷ consumo (tarifa efetiva)')
ok(/FROM erp_pagar p[\s\S]{0,200}p\.fornecedor_id = r\.ge_fornecedor_id/.test(mig), 'a conta vem do contas a pagar do fornecedor ligado')
ok(/'kg', round\(v_base, 3\)/.test(mig) && /'seg', round\(v_base, 1\)/.test(mig), 'rateio por sala (kg) e por passos (segundos)')
ok(/v_cons_total \* k\.pct_fixo \/ 100\.0/.test(mig), 'consumidor sem medidor usa % fixo do total')
ok(/consumo_nao_rateado/.test(mig), 'o que nenhum consumidor explica aparece como não rateado')
ok(/v_uj := public\.fn__prod_util_origem/.test(mig) && /'utilidades_rs_kg', v_util/.test(mig), 'a cascata do custo do produto recebe as utilidades')
ok(!/v_util := NULL;\s+-- P4/.test(mig), 'a cascata não deixa mais utilidades "sem dado" fixo')
ok((mig.match(/NOT public\.fn__prod_eh_gestor\(p_company_id\)/g) ?? []).length >= 6, 'cadastro, importação, exclusão e fornecedores exigem gestor')
ok(/IF v_atual\.origem = 'manual'/.test(mig), 'a planilha nunca troca leitura feita no celular')
ok(/A leitura é menor que a anterior/.test(mig), 'leitura acumulada não volta')
ok(/cron\.schedule\('prod-utilidades-diario', '10 5 \* \* \*'/.test(mig), 'rotina diária 05:10')
for (const fn of ['fn__prod_util_consumo_medidor', 'fn__prod_util_calcular', 'fn__prod_util_rotina', 'fn__prod_util_origem', 'fn__prod_custo_cascata'])
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`).test(mig), `${fn} sem EXECUTE para usuário`)
ok(!/fn_prod_util_fornecedores_ge[\s\S]{0,900}sum\(p\.valor\)/.test(mig), 'a lista de fornecedores não mostra valores')

const tela = readFileSync('src/components/producao/UtilidadesView.tsx', 'utf8')
ok(!/\.from\('prod_util_/.test(tela) && !/\.from\('erp_pagar'\)/.test(tela), 'a tela não lê utilidades nem contas por select solto')
for (const rpc of ['fn_prod_util_painel', 'fn_prod_util_leitura_registrar', 'fn_prod_util_leituras_importar', 'fn_prod_util_recalcular',
  'fn_prod_util_recurso_salvar', 'fn_prod_util_medidor_salvar', 'fn_prod_util_consumidor_salvar', 'fn_prod_util_item_excluir', 'fn_prod_util_leitura_excluir'])
  ok(tela.includes(`'${rpc}'`), `a tela usa ${rpc}`)
for (const k of ['producao.util.leitura_medidor', 'producao.util.leitura_valor', 'producao.util.importar', 'producao.util.tarifa', 'producao.util.fornecedor',
  'producao.util.alocacao', 'producao.util.passos', 'producao.util.geral', 'producao.util.nao_rateado'])
  ok(tela.includes(`"${k}"`) && mig.includes(`'${k}'`), `"?" ${k} na tela e no banco`)

const csv = lerCsvLeituras('﻿medidor;data;valor\nENE-DES;30/11/2026;218.000,5\n\n;;\nAGU-GERAL,2026-11-30,9200\n')
ok(csv.linhas.length === 2 && csv.descartadas === 1, 'CSV: cabeçalho pulado, linha vazia ignorada, linha sem coluna descartada')
ok(csv.linhas[0].valor === '218.000,5' && csv.linhas[1].medidor === 'AGU-GERAL', 'CSV: aceita ; e ,')
ok(lerValor('218.000,5') === 218000.5 && lerValor('9200.25') === 9200.25 && lerValor('abc') === null, 'valor brasileiro e com ponto decimal')
ok(fmtRateio({ consumo: 1, custo: 1, base: 'seg', base_qtd: 1, rs_por_base: 0.0003, pendencia: null }).includes('por hora de passo'), 'passos mostram R$ por hora de passo')

const demo = readFileSync('supabase/migrations/20261209191045_prod_utilidades_demo.sql', 'utf8')
ok(/p_company_id IS DISTINCT FROM c/.test(demo) && /is_demo IS TRUE/.test(demo) && /DELETE FROM prod_util_recurso WHERE company_id = c;/.test(demo), 'seed da DEMO travado em is_demo + 005')

if (falhas) { console.error(`\ncheck-utilidades-producao: ${falhas} falha(s)`); process.exit(1) }
console.log('\nUtilidades (P4): ok')
