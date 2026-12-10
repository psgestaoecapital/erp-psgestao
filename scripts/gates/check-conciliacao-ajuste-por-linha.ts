// Gate (pedido Jordana) — Conciliação em grupo: desconto E acréscimo em CADA título vinculado (fecha a diferença por
// linha). Função NOVA e aditiva fn_conciliacao_fechar_agrupado_v2; a antiga permanece IGUAL. Checagem estática.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_conciliacao_fechar_agrupado_v2.sql'))
ok(!!migNome, 'migration conciliacao_fechar_agrupado_v2 existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// função nova, assinatura, guarda e grants
ok(/CREATE OR REPLACE FUNCTION public\.fn_conciliacao_fechar_agrupado_v2\(\s*p_movimento_id uuid[\s\S]*?p_ajustes jsonb/i.test(mig), 'define fn_conciliacao_fechar_agrupado_v2(p_movimento_id,...,p_ajustes jsonb)')
ok(/SECURITY DEFINER/.test(mig), 'SECURITY DEFINER')
ok(/REVOKE ALL ON FUNCTION public\.fn_conciliacao_fechar_agrupado_v2\(uuid, uuid, numeric, jsonb\) FROM PUBLIC, anon/.test(mig), 'REVOKE anon')
ok(/GRANT EXECUTE ON FUNCTION public\.fn_conciliacao_fechar_agrupado_v2\(uuid, uuid, numeric, jsonb\) TO authenticated, service_role/.test(mig), 'GRANT authenticated/service_role')
ok(/get_user_company_ids\(\)|is_admin\(\)/.test(mig), 'guarda de empresa')

// a função ANTIGA não é tocada (permanece igual)
ok(!/CREATE OR REPLACE FUNCTION public\.fn_conciliacao_fechar_agrupado\(p_movimento_id uuid, p_operador_id uuid DEFAULT NULL::uuid, p_tolerancia numeric DEFAULT 0\.05, p_juros/.test(mig), 'não altera a fn_conciliacao_fechar_agrupado antiga')
// não altera as funções da NF-e... (n/a) — mas não deve tocar ajustar_valores nem as syncs
ok(!/CREATE OR REPLACE FUNCTION public\.fn_conciliacao_ajustar_valores\(/.test(mig), 'não altera fn_conciliacao_ajustar_valores')
ok(!/CREATE OR REPLACE FUNCTION public\.fn_receber_conciliacao_sync\(/.test(mig) && !/CREATE OR REPLACE FUNCTION public\.fn_pagar_conciliacao_sync\(/.test(mig), 'não altera as syncs')

// regras da função nova
ok(/jsonb_array_elements\(coalesce\(p_ajustes/.test(mig), 'itera p_ajustes (lista por título)')
ok(/v_efetivo := round\(v_soma \+ v_sum_acr - v_sum_desc, 2\)/.test(mig), 'fecha por Σ(vinculado + acréscimo − desconto)')
ok(/desconto_maior_que_titulo/.test(mig) && /v_desc > v_vv/.test(mig), 'recusa desconto > valor vinculado do título')
ok(/ajuste_negativo/.test(mig), 'recusa desconto/acréscimo negativos')
ok(/titulo_nao_vinculado/.test(mig), 'recusa ajuste de título não vinculado')
ok(/perform fn_conciliacao_ajustar_valores\(/i.test(mig), 'aplica a regra única por título (reusa ajustar_valores)')
ok(/antes_valor_pago =|antes_juros =|antes_desconto =|antes_status =/.test(mig), 'guarda o estado anterior de CADA título (antes_*)')
ok(/ajuste_juros_antes = v_j_antes, ajuste_desconto_antes = v_d_antes, ajuste_valor_pago_antes = v_p_antes/.test(mig), 'guarda ajuste_*_antes por título ajustado')
ok(/origem = 'conciliacao'[\s\S]*?origem = 'trigger_guarda'/.test(mig), 're-etiqueta a baixa de cada título ajustado (trigger_guarda → conciliacao)')
ok(/erp_pagar/.test(mig) && /erp_receber/.test(mig), 'vale p/ receber e pagar')

// ajuda "?" (RD-95)
for (const k of ['financeiro.conciliacao.linha_desconto', 'financeiro.conciliacao.linha_acrescimo', 'financeiro.conciliacao.linha_aplicar_diferenca', 'financeiro.conciliacao.linha_observacao', 'financeiro.conciliacao.resumo_ajustes'])
  ok(mig.includes(`'${k}'`), `ajuda semeada: ${k}`)

// tela: chama a função nova com p_ajustes; bloco único removido; campos por linha
const tela = readFileSync(join(raiz, 'src', 'components', 'conciliacao', 'VincularVariosModal.tsx'), 'utf8')
ok(/rpc\('fn_conciliacao_fechar_agrupado_v2'/.test(tela), 'tela chama fn_conciliacao_fechar_agrupado_v2')
ok(/p_ajustes:/.test(tela), 'tela envia p_ajustes (por título)')
ok(!tela.includes('Ajuste · fechar a diferença'), 'bloco único "Ajuste · fechar a diferença" removido')
ok(!tela.includes('A qual título pertence este ajuste'), 'pergunta "a qual título pertence" removida')
for (const chave of ['financeiro.conciliacao.linha_desconto', 'financeiro.conciliacao.linha_acrescimo'])
  ok(tela.includes(`chave="${chave}"`), `campo por linha com "?" ${chave}`)
for (const t of ['vv-desconto-', 'vv-acrescimo-', 'vv-aplicar-diferenca-', 'vv-resumo-ajustes'])
  ok(tela.includes(t), `elemento por linha/resumo ${t}`)

if (falhas) { console.error(`\n✗ check-conciliacao-ajuste-por-linha: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-conciliacao-ajuste-por-linha — desconto/acréscimo por título vinculado; função nova aditiva; antiga intacta.')
