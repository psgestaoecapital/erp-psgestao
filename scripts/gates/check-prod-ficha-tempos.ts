/**
 * Gate (Frioeste C, CEO 02/12) — Ficha de tempos do produto. Estático (sem rede/banco):
 *   1) migration: prod_tarefa_tempo.origem_produto_id, prod_tempo_padrao.origem_produto_id, prod_cargo.funcao_mao_obra_id;
 *   2) cronômetro e "tempo padrão do medido" recriados com origem (SD + assert_planta + REVOKE anon); do_medido agrupa por origem;
 *   3) fn_prod_tempo_padrao_aprovar (gestor/MASTER + audit_log_global + REVOKE); fn_prod_ficha_tempos/_produto_buscar (SD + REVOKE);
 *   4) rota no menu (module_catalog) + system_screens + ajuda; tela com cronômetro, origem, aprovar padrão e R$/kg.
 *   npm run gates -- prod-ficha-tempos
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

const dir = join(__dirname, '../..', 'supabase/migrations')
// Marca única da migration da Ficha de tempos (Frioeste C): foi ela que introduziu a origem na medição. Chavear por
// aqui (não por "recria fn_prod_ficha_tempos") para migrations posteriores que recriam a função — ex.: a rota pela
// estrutura (PR3) — não sequestrarem este gate.
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => /ALTER TABLE public\.prod_tarefa_tempo ADD COLUMN IF NOT EXISTS origem_produto_id uuid/.test(readFileSync(join(dir, f), 'utf8')))
ok(!!arq, `migration da ficha de tempos encontrada (${arq ?? '—'})`)
const s = arq ? readFileSync(join(dir, arq), 'utf8') : ''
// 1) colunas
ok(/ALTER TABLE public\.prod_tarefa_tempo ADD COLUMN IF NOT EXISTS origem_produto_id uuid/.test(s), 'prod_tarefa_tempo.origem_produto_id')
ok(/ALTER TABLE public\.prod_tempo_padrao ADD COLUMN IF NOT EXISTS origem_produto_id uuid/.test(s), 'prod_tempo_padrao.origem_produto_id')
ok(/ALTER TABLE public\.prod_cargo ADD COLUMN IF NOT EXISTS funcao_mao_obra_id uuid REFERENCES public\.erp_funcao_mao_obra/.test(s), 'prod_cargo.funcao_mao_obra_id → erp_funcao_mao_obra')
// 2) cronômetro e do_medido com origem
ok(/fn_prod_tarefa_cronometro_salvar\([^)]*p_origem_produto_id uuid/.test(s), 'cronômetro aceita p_origem_produto_id')
ok(/INSERT INTO public\.prod_tarefa_tempo[\s\S]*origem_produto_id/.test(s), 'cronômetro grava origem_produto_id')
ok(/GROUP BY fe\.posto_id, f\.produto_id, tt\.origem_produto_id/.test(s), 'do_medido agrupa por posto × produto × origem')
ok(/origem_produto_id IS NOT DISTINCT FROM r\.origem_produto_id/.test(s), 'do_medido casa o padrão por origem')
// 3) funções SD + REVOKE + guarda
for (const fn of ['fn_prod_tarefa_cronometro_salvar', 'fn_prod_tempo_padrao_do_medido', 'fn_prod_tempo_padrao_aprovar', 'fn_prod_ficha_tempos', 'fn_prod_produto_buscar']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\([\\s\\S]*?SECURITY DEFINER`).test(s), `${fn}: SECURITY DEFINER`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(`).test(s), `${fn}: REVOKE anon`)
}
ok(/fn_prod_tempo_padrao_aprovar[\s\S]*?'supervisor'\)\) THEN[\s\S]*?RAISE EXCEPTION 'Só gestor de produção/.test(s), 'aprovar: trava gestor/supervisor/MASTER (recusa diz por quê)')
ok(/fn_prod_tempo_padrao_aprovar[\s\S]*?INSERT INTO public\.audit_log_global[\s\S]*?'aprovar_padrao_cronometrado'/.test(s), 'aprovar: rastro em audit_log_global')
ok(/PERFORM public\.fn_prod_assert_planta\(/.test(s), 'funções com fn_prod_assert_planta')
// 4) menu + system_screens + ajuda
ok(/module_catalog[\s\S]*'\/dashboard\/produtividade\/ficha-tempos'/.test(s), 'rota no menu (module_catalog)')
ok(/system_screens[\s\S]*'prod_ficha_tempos'/.test(s), 'system_screens registra a tela')
ok(/'produtividade\.ficha_tempos\.aprovar_padrao'/.test(s) && /'produtividade\.ficha_tempos\.peso'/.test(s), 'ajuda semeada (aprovar_padrao, peso, …)')

// tela
const tela = ler('src/app/dashboard/produtividade/ficha-tempos/page.tsx')
ok(/data-testid="ficha-tempos-busca"/.test(tela) && /fn_prod_produto_buscar/.test(tela), 'tela: busca o produto (entra pelo produto)')
ok(/data-testid="ficha-tempos-origens"/.test(tela), 'tela: seletor de origem')
ok(/data-testid="ficha-tempos-cronometro"/.test(tela) && /data-testid="ficha-tempos-iniciar"/.test(tela) && /data-testid="ficha-tempos-parar"/.test(tela), 'tela: cronômetro Iniciar/Parar')
ok(/data-testid="ficha-tempos-pesar-depois"/.test(tela), 'tela: pesar depois')
ok(/fn_prod_tarefa_cronometro_salvar[\s\S]*p_origem_produto_id/.test(tela), 'tela: salva a amostra com origem')
ok(/fn_prod_tarefa_salvar/.test(tela), 'tela: cria a tarefa padrão do posto ao medir (sem tarefa)')
ok(/ficha-tempos-aprovar-/.test(tela) && /fn_prod_tempo_padrao_aprovar/.test(tela), 'tela: aprovar como tempo padrão')
ok(/produtividade\.ficha_tempos\.custo_kg/.test(tela), 'tela: R$/kg de mão de obra com "?"')
ok(/data-testid="ficha-tempos-sem-rota"/.test(tela) && /fn_prod_produto_ligar_fluxo/.test(tela), 'tela: produto sem rota → ligar a rota (pela estrutura)')

if (falhas > 0) { console.error(`\n[check-prod-ficha-tempos] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-prod-ficha-tempos] OK')
