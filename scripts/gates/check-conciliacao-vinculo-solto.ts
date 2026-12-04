// Gate (spec Jordana) — conciliação da Gean travada por vínculo solto de R$ 1.940,00.
// Prova estática (sem rede/banco) que a migration:
//  (1) corrige o DADO filtrando pelos 3 campos exatos (movimento + lancamento_id + valor), nunca por faixa;
//  (2) corrige a CAUSA: fn_conciliacao_desvincular limpa TODOS os vínculos dos movimentos que reseta
//      (não só o do lancamento_id principal) e reabre apenas o título irmão que ficou sem vínculo;
//  (3) o aviso da tela mostra a frase clara (erroAmigavel) em vez da genérica "fora do permitido".
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_conciliacao_vinculo_solto_gean.sql'))
ok(!!migNome, 'migration conciliacao_vinculo_solto_gean existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// (1) DADO — DELETE pelos 3 campos exatos (+ empresa), nunca por faixa
ok(/DELETE FROM public\.conciliacao_vinculo/.test(mig), 'data-fix: DELETE em conciliacao_vinculo')
ok(/movimento_id\s*=\s*'06ab663d-e47b-486a-a90c-b0ca154026fb'/.test(mig), 'data-fix: filtra o movimento 06ab663d')
ok(/lancamento_id\s*=\s*'095cae89-7fed-499f-84c1-93ccbb6eac98'/.test(mig), 'data-fix: filtra o lancamento 095cae89')
ok(/valor_vinculado\s*=\s*1940\.00/.test(mig), 'data-fix: filtra o valor exato 1940.00')
ok(/company_id\s*=\s*'a462e13f-0f51-4c54-abe8-4474b591633b'/.test(mig), 'data-fix: preso à empresa Gean')
// nunca por faixa: o DELETE de dado não usa BETWEEN nem >/< em valor/data
ok(!/conciliacao_vinculo[\s\S]*?(BETWEEN|valor_vinculado\s*[<>])/i.test(mig.split('CREATE OR REPLACE')[0]), 'data-fix: não apaga por faixa (BETWEEN/>/<)')
// não toca o vínculo próprio 033b28e8 nem exclui por movimento inteiro
ok(!/DELETE FROM public\.conciliacao_vinculo[\s\S]*?033b28e8/.test(mig.split('CREATE OR REPLACE')[0]), 'data-fix: não apaga o vínculo próprio 033b28e8')

// (2) CAUSA — fn_conciliacao_desvincular limpa TODOS os vínculos dos movimentos resetados
ok(/CREATE OR REPLACE FUNCTION public\.fn_conciliacao_desvincular\(p_lancamento_id uuid, p_tipo text\)/.test(mig), 'recria fn_conciliacao_desvincular')
ok(/RETURNING id\s*\)\s*SELECT count\(\*\), COALESCE\(array_agg\(id\), '\{\}'\) INTO v_mov_count, v_movs_1x1/.test(mig),
   'captura os ids dos movimentos 1:1 resetados (v_movs_1x1)')
ok(/DELETE FROM public\.conciliacao_vinculo\s*WHERE movimento_id = ANY \(v_movs_1x1\)/.test(mig),
   'apaga TODOS os vínculos dos movimentos resetados (não só o do lancamento_id)')
// reabre o título irmão só se ficou sem vínculo (não desfaz conciliação legítima por outro movimento)
ok(/v_tit_pagar/.test(mig) && /v_tit_receber/.test(mig), 'guarda os títulos afetados por tabela')
ok(/erp_pagar p[\s\S]*?NOT EXISTS \(SELECT 1 FROM public\.conciliacao_vinculo v[\s\S]*?v\.lancamento_id = p\.id/.test(mig),
   'reabre título pagar só quando não sobra nenhum vínculo')
ok(/erp_receber r[\s\S]*?NOT EXISTS \(SELECT 1 FROM public\.conciliacao_vinculo v[\s\S]*?v\.lancamento_id = r\.id/.test(mig),
   'reabre título receber só quando não sobra nenhum vínculo')
// mantém o caminho agrupado existente
ok(/WITH apagados AS \(\s*DELETE FROM public\.conciliacao_vinculo\s*WHERE lancamento_id = p_lancamento_id/.test(mig),
   'mantém o caminho agrupado (delete por lancamento_id)')
// guard multi-tenant preservado em toda escrita nova
const trechoFn = mig.slice(mig.indexOf('CREATE OR REPLACE FUNCTION public.fn_conciliacao_desvincular'))
ok((trechoFn.match(/company_id IN \(SELECT get_user_company_ids\(\)\)/g) || []).length >= 6,
   'guard get_user_company_ids em todas as escritas da função')
ok(/REVOKE ALL ON FUNCTION public\.fn_conciliacao_desvincular\(uuid, text\) FROM PUBLIC, anon/.test(mig), 'REVOKE anon reaplicado')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_conciliacao_desvincular\(uuid, text\) TO authenticated, service_role/.test(mig), 'GRANT authenticated/service_role')
// SECURITY DEFINER + search_path fixo
ok(/SECURITY DEFINER\n\s*SET search_path TO 'public'/.test(mig), 'SECURITY DEFINER com search_path fixo')

// (3) TELA — erroAmigavel mostra a frase clara em vez da genérica
const ea = readFileSync(join(raiz, 'src', 'lib', 'erroAmigavel.ts'), 'utf8')
ok(/excede o valor do t\[íi\]tulo\|Desvincule um antes/.test(ea), 'erroAmigavel intercepta a mensagem do sync de conciliação')
ok(/Este título já está coberto por outro pagamento\. Desfaça o outro pagamento desse título antes de conciliar este\./.test(ea),
   'erroAmigavel devolve a frase clara e acionável')
// não derruba o tratamento genérico de 23514 (check constraints seguem com frase padrão)
ok(/Algum valor está fora do permitido \(regra \$\{regra\}\)/.test(ea), 'mantém a frase padrão de 23514 para demais constraints')

if (falhas) { console.error(`\n✗ check-conciliacao-vinculo-solto: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-conciliacao-vinculo-solto — dado corrigido pelos 3 campos + causa (todos os vínculos do movimento) + aviso claro na tela.')
