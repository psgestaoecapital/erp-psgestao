/**
 * Gate (Frioeste B parte 1, CEO 02/12) — BI industrial: tem_dado real por tema (nenhum card "aguarda dados" com fonte ativa).
 * Estático (sem rede/banco): confere que fn_bi_temas_industrial mapeia os temas que tinham dado e caíam no "aguarda dados"
 * para a sua fonte de verdade, e que a tela mostra o rodapé "dado até".
 *   recepcao → ATAK compra_gado/abate_pesagem · desossa → desossa_rendimento · miudos → miudos_5quarto ·
 *   inspecao_sif → sif_condenacao · manutencao → manut_ordem (Produttivo) · logistica → frota_rastreio_posicao (BrasilSat).
 *   npm run gates -- bi-tem-dado
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('CREATE OR REPLACE FUNCTION public.fn_bi_temas_industrial') && readFileSync(join(dir, f), 'utf8').includes("t.codigo = 'desossa'"))
ok(!!arq, `migration do tem_dado por tema encontrada (${arq ?? '—'})`)
const s = arq ? readFileSync(join(dir, arq), 'utf8') : ''
ok(/REVOKE ALL ON FUNCTION public\.fn_bi_temas_industrial\(uuid\) FROM PUBLIC, anon/.test(s), 'fn_bi_temas_industrial: REVOKE anon (check_fn_guards)')
// cada tema mapeado para a fonte real, dentro do tem_dado
ok(/when t\.codigo = 'recepcao' then[\s\S]*?(compra_gado|abate_pesagem)/.test(s), 'recepcao → ATAK compra_gado/abate_pesagem')
ok(/when t\.codigo = 'desossa' then[\s\S]*?desossa_rendimento/.test(s), 'desossa → ATAK desossa_rendimento')
ok(/when t\.codigo = 'miudos' then[\s\S]*?miudos_5quarto/.test(s), 'miudos → ATAK miudos_5quarto')
ok(/when t\.codigo = 'inspecao_sif' then[\s\S]*?sif_condenacao/.test(s), 'inspecao_sif → ATAK sif_condenacao')
ok(/when t\.codigo = 'manutencao' then \(v_manut > 0\)/.test(s) && /from manut_ordem where company_id/.test(s), 'manutencao → manut_ordem (Produttivo)')
ok(/when t\.codigo = 'logistica' then v_logist_td/.test(s) && /from frota_rastreio_posicao where company_id/.test(s), 'logistica → frota_rastreio_posicao (BrasilSat)')
// rodapé "dado até" (ultimo_import do domínio ATAK)
ok(/'dado_ate', case/.test(s) && /ultimo_import/.test(s), 'rodapé "dado até" vem do ultimo_import do ATAK')
// não regride os temas que já funcionavam
for (const c of ['producao', 'rh', 'embalagens', 'camaras', 'comercial', 'financeiro', 'produtividade'])
  ok(new RegExp(`t\\.codigo (= '${c}'|in \\([^)]*'${c}')`).test(s), `tema já existente preservado: ${c}`)

// tela mostra o "dado até"
const tela = ler('src/app/dashboard/inteligencia/page.tsx')
ok(/dado_ate/.test(tela) && /dado até/.test(tela), 'tela: rodapé mostra "dado até dd/mm"')

if (falhas > 0) { console.error(`\n[check-bi-tem-dado] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-bi-tem-dado] OK')
