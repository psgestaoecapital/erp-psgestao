/**
 * Gate (Frioeste PR2, CEO 02/12) — árvore de rendimento por origem + conciliação diária. Estático:
 *   1) RPCs fn_prod_arvore_sugerir_cortes / _salvar_lote / fn_prod_saidas_fora_arvore / fn_prod_rendimento_teste_salvar (SD + assert_planta + REVOKE anon);
 *   2) tabela prod_rendimento_teste (RLS + REVOKE anon); conciliação lê F621/F630 do producao_frigorifico (nunca desossa_rendimento);
 *   3) tela Rendimentos: montar árvore em lote, saídas fora da árvore, teste de rendimento, fechamento 97–102%.
 *   npm run gates -- prod-arvore-rendimento
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8')

const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('CREATE OR REPLACE FUNCTION public.fn_prod_arvore_sugerir_cortes'))
ok(!!arq, `migration da árvore/conciliação encontrada (${arq ?? '—'})`)
const s = arq ? readFileSync(join(dir, arq), 'utf8') : ''
for (const fn of ['fn_prod_arvore_sugerir_cortes', 'fn_prod_arvore_salvar_lote', 'fn_prod_saidas_fora_arvore', 'fn_prod_rendimento_teste_salvar']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\([\\s\\S]*?SECURITY DEFINER`).test(s), `${fn}: SECURITY DEFINER`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(`).test(s), `${fn}: REVOKE anon`)
}
ok(/PERFORM public\.fn_prod_assert_planta\(/.test(s), 'funções com fn_prod_assert_planta')
ok(/CREATE TABLE IF NOT EXISTS public\.prod_rendimento_teste/.test(s) && /ENABLE ROW LEVEL SECURITY/.test(s) && /REVOKE ALL ON public\.prod_rendimento_teste FROM PUBLIC, anon/.test(s), 'prod_rendimento_teste: RLS + REVOKE anon')
ok(/'F621'/.test(s) && /'F630'/.test(s) && /producao_frigorifico/.test(s), 'conciliação lê F621/F630 do producao_frigorifico')
ok(/fn_prod_estrutura_pct\(/.test(s), 'teste grava o % via fn_prod_estrutura_pct (fonte teste, preserva o tipo)')

// tela
const tela = ler('src/app/dashboard/produtividade/rendimento/page.tsx')
ok(/data-testid="rend-montar-arvore"/.test(tela) && /fn_prod_arvore_sugerir_cortes/.test(tela) && /fn_prod_arvore_salvar_lote/.test(tela), 'tela: montar a árvore em lote (sugerir + gravar)')
ok(/data-testid="rend-arvore-nao-mapeados"/.test(tela), 'tela: avisa códigos sem produto (não entram na árvore)')
ok(/data-testid="rend-conciliacao-extra"/.test(tela) && /fn_prod_saidas_fora_arvore/.test(tela), 'tela: saídas do ATAK fora da árvore')
ok(/data-testid="rend-fora-vazio"/.test(tela) && /nada some em silêncio/.test(tela), 'tela: "nada some em silêncio" (lista vazia explicada)')
ok(/data-testid="rend-tolerancia"/.test(tela), 'tela: tolerância configurável (semáforo de desempenho)')
ok(/fn_prod_rendimento_teste_salvar/.test(tela) && /data-testid="rend-teste-gravar"/.test(tela), 'tela: teste de rendimento (pesagem)')
ok(/data-testid=\{`rend-fechamento-\$\{o\.codigo\}`\}/.test(tela) && /somam \{pct\(o\.soma_padrao_pct\)\}/.test(tela) && /< 97 \|\| o\.soma_padrao_pct > 102/.test(tela), 'tela: fechamento 97–102% com o texto do corte faltando')

if (falhas > 0) { console.error(`\n[check-prod-arvore-rendimento] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-prod-arvore-rendimento] OK')
