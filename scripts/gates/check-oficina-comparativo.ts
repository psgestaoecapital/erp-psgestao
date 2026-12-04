// Gate (Jordana · planilha da Mecânica Gean): tela "Comparativo da OS" (rentabilidade) no módulo oficina.
// Tela nova + RPCs de LEITURA. NÃO toca fn_os_snapshot_custo_lucro. Dado sensível (custo/margem):
// só quem fn_oficina_pode_ver_custo libera. Estático, sem rede.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { analisarMigration } from './_migration-segura-lib'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const conta = (s: string, re: RegExp) => (s.match(re) ?? []).length

const dir = 'supabase/migrations'
const arq = readdirSync(dir).filter((f) => f.endsWith('_oficina_comparativo_os.sql')).sort().pop()
if (!arq) { console.error('✗ migration *_oficina_comparativo_os.sql não encontrada'); process.exit(1) }
const sql = readFileSync(`${dir}/${arq}`, 'utf8')

// parâmetros + tabela de mão de obra
ok(/ADD COLUMN IF NOT EXISTS imposto_produtos_pct/.test(sql), 'coluna imposto_produtos_pct')
ok(/ADD COLUMN IF NOT EXISTS imposto_servicos_pct/.test(sql), 'coluna imposto_servicos_pct')
ok(/ADD COLUMN IF NOT EXISTS reserva_taxa_cartao_pct/.test(sql), 'coluna reserva_taxa_cartao_pct')
ok(/CREATE TABLE IF NOT EXISTS public\.erp_os_comparativo_mo/.test(sql) && /modo[\s\S]*CHECK[\s\S]*'patio'[\s\S]*'manual'[\s\S]*'em_branco'/.test(sql), 'tabela erp_os_comparativo_mo (modo pátio/manual/em_branco)')
ok(/ENABLE ROW LEVEL SECURITY/.test(sql) && /CREATE POLICY p_os_comparativo_mo/.test(sql), 'RLS + policy na tabela de MO')

// módulo + tela
ok(sql.includes("'oficina_comparativo'") && /INSERT INTO public\.module_catalog/.test(sql), 'módulo oficina_comparativo em module_catalog')
ok(/INSERT INTO public\.system_screens[\s\S]*\/dashboard\/oficina\/comparativo/.test(sql), 'tela registrada em system_screens')

// RPCs
for (const fn of ['fn_oficina_comparativo_os', 'fn_oficina_comparativo_geral', 'fn_oficina_comparativo_mo_set', 'fn_oficina_comparativo_mo_excluir', 'fn_oficina_comparativo_params_set']) {
  ok(sql.includes(`CREATE OR REPLACE FUNCTION public.${fn}`), `RPC ${fn}`)
  ok(new RegExp(String.raw`REVOKE ALL ON FUNCTION public\.${fn}\([^)]*\) FROM anon`).test(sql), `REVOKE anon · ${fn}`)
}
// leitura guardada por pode_ver_custo; escrita por fn__guarda_empresa
ok(conta(sql, /fn_oficina_pode_ver_custo/g) >= 5, 'guard de permissão de custo nas RPCs')
ok(conta(sql, /PERFORM public\.fn__guarda_empresa/g) >= 3, 'fn__guarda_empresa nas 3 RPCs de escrita')
// não toca o snapshot existente
ok(!/(CREATE|ALTER|DROP)[\s\S]{0,40}fn_os_snapshot_custo_lucro/.test(sql), 'NÃO redefine fn_os_snapshot_custo_lucro')
// aditiva pelo RD-97
ok(analisarMigration(sql).length === 0, `migration aditiva RD-97 (${JSON.stringify(analisarMigration(sql))})`)
// ajuda RD-95
ok(sql.includes("'oficina.comparativo.modo_mo'") && sql.includes("'oficina.comparativo.imposto_produtos'"), 'ajuda RD-95 dos campos')

// front
const pg = 'src/app/dashboard/oficina/comparativo/page.tsx'
ok(existsSync(pg), 'página do comparativo existe')
if (existsSync(pg)) {
  const t = readFileSync(pg, 'utf8')
  ok(/fn_oficina_pode_ver_custo/.test(t) && /Acesso restrito/.test(t), 'página gate por pode_ver_custo (Acesso restrito)')
  ok(/fn_oficina_comparativo_os/.test(t) && /fn_oficina_comparativo_geral/.test(t), 'página chama as RPCs de leitura')
  ok(/fn_oficina_comparativo_mo_set/.test(t) && /fn_oficina_comparativo_params_set/.test(t), 'página escreve MO e parâmetros')
  ok(/Exportar CSV|comparativo-os\.csv/.test(t), 'exportar CSV')
  ok(/AjudaCampo chave="oficina\.comparativo\./.test(t), 'RD-95: "?" nos campos')
}

// sidebar: esconde o item sem permissão de custo
const sb = 'src/lib/menu/useSidebarModulos.ts'
ok(existsSync(sb) && /oficina_comparativo/.test(readFileSync(sb, 'utf8')) && /podeVerCustoOficina/.test(readFileSync(sb, 'utf8')), 'sidebar esconde oficina_comparativo sem custo')

if (falhas) { console.error(`\ncheck-oficina-comparativo: ${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-comparativo OK')
