// Gate (CEO 07/12, épico de Produção P2) — MEDIR no celular e tempo padrão.
// Prova estática: (1) a regra do padrão está no banco (média aparada × (1 + folga), folga padrão 12%, 5 medições para
// aprovar, aprovação só de gestor); (2) a tela só chama as RPCs com guarda (nada de select solto em tabela de medição) e
// tem "?" nos campos; (3) as contas puras da tela (cronômetro, situação, prévia) batem.
import { readFileSync, readdirSync } from 'node:fs'
import { fmtCronometro, situacaoTexto, previa, lerNumero, MINIMO_APROVAR } from '../../src/lib/producao/medir'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// Acha a migration pelo nome (sem a versão): a fila renumera a versão sozinha.
const migArq = readdirSync('supabase/migrations').find((f) => f.endsWith('_prod_medir_tempo_padrao.sql'))
if (!migArq) throw new Error('migration *_prod_medir_tempo_padrao.sql não encontrada')
const mig = readFileSync(`supabase/migrations/${migArq}`, 'utf8')
ok(/folga_pct +numeric NOT NULL DEFAULT 12/.test(mig) && /COALESCE\(v_folga, 12\)/.test(mig), 'folga padrão de 12% por sala')
ok(/WHEN v_n >= 10 THEN floor\(v_n \* 0\.1\)/.test(mig) && /WHEN v_n >= 5 THEN 1/.test(mig), 'média aparada: 1 de cada ponta com 5 a 9, 10% com 10+')
ok(/v_aparada \* \(1 \+ v_folga \/ 100\.0\)/.test(mig), 'padrão = média aparada × (1 + folga)')
ok(/\(v_calc->>'n'\)::int < 5/.test(mig), 'aprovar exige 5 medições')
ok((mig.match(/NOT public\.fn__prod_eh_gestor\(p_company_id\)/g) ?? []).length >= 3, 'aprovar, folga e excluir alheia exigem gestor')
ok(/IF v_status IS DISTINCT FROM 'aprovado'/.test(mig), 'medição nova não mexe no padrão já aprovado')
ok(/ENABLE ROW LEVEL SECURITY/.test(mig) && !/GRANT (INSERT|UPDATE|DELETE)[^;]*prod_passo_medicao/i.test(mig), 'medição com RLS e só escrita via RPC')
for (const fn of ['fn__prod_eh_gestor', 'fn__prod_passo_padrao', 'fn__prod_passo_tempo_definir'])
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon, authenticated`).test(mig), `${fn} sem EXECUTE para usuário`)

const tela = readFileSync('src/components/producao/MedirView.tsx', 'utf8')
ok(!/\.from\('prod_passo_medicao'\)/.test(tela) && !/\.from\('prod_passo'\)/.test(tela), 'a tela não lê medição/passo por select solto')
for (const rpc of ['fn_prod_medir_passos', 'fn_prod_medicao_registrar', 'fn_prod_passo_padrao_aprovar', 'fn_prod_medicao_excluir', 'fn_prod_setor_folga_salvar'])
  ok(tela.includes(`'${rpc}'`), `a tela usa ${rpc}`)
for (const k of ['producao.medir.cronometro', 'producao.medir.pecas', 'producao.medir.pessoas', 'producao.medir.salvar', 'producao.medir.aprovar', 'producao.medir.folga', 'producao.medir.excluir'])
  ok(tela.includes(`"${k}"`) && mig.includes(`'${k}'`), `"?" ${k} na tela e no banco`)

ok(fmtCronometro(135_400) === '2:15.4', 'cronômetro 2:15.4')
ok(fmtCronometro(3_725_000) === '1:02:05', 'cronômetro acima de 1 h')
ok(previa(135_000, 3) === 45, 'prévia 135 s / 3 peças = 45 s')
ok(previa(10_000, 0) === null && lerNumero('2,5') === 2.5 && lerNumero('x') === null, 'entradas inválidas não viram número')
ok(MINIMO_APROVAR === 5, 'mínimo de 5 medições')
ok(situacaoTexto({ padrao_status: 'provisorio', calculo: { n: 2, folga_pct: 12, situacao: 'provisorio' } }).texto === 'Provisório · 2 de 5', 'situação provisória')
ok(situacaoTexto({ padrao_status: 'aprovado', calculo: { n: 7, folga_pct: 12, situacao: 'pronto_para_aprovar' } }).tom === 'ok', 'situação aprovada')

if (falhas) { console.error(`\ncheck-medir-tempo-padrao: ${falhas} falha(s)`); process.exit(1) }
console.log('\nMedir e tempo padrão (P2): ok')
