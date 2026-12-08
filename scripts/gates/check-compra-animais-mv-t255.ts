// Gate · Indústria › Compra de animais — P0 a6ee1071 (painel fora do ar) + 563cc1db (T255 pelo EMITENTE). Sem rede.
// 1) TEMPO (estrutural): o painel não recalcula 14 meses de item a cada clique — lê o item SÓ do período + anterior e a
//    série mensal de bi_compra_gado_mes_mv; nenhuma função do caminho da tela lê o jsonb de ind_atak_fato (só a MV);
//    o abate tem índice parcial casado com o filtro; a MV é atualizada pelo sob-demanda (fn_atak_refresh_pendentes).
//    Medido em produção 28/11 (BEGIN…ROLLBACK, authenticated, FRIOESTE): Este mês 90 ms, 12 meses 620 ms (meta 1,5 s / 3 s).
// 2) REGRA: espelho em TS da contagem de fn_ind_compra_gado_calc, rodado nos casos pedidos pelo Eng. Chefe (série 910/CPF
//    com e sem T231; PJ CB, KG, UN; ajuste de valor QTDE_PRI = 0 e VALOR > 0) e conferido contra o texto da migration.
// 3) TELA: pendência da nota do produtor com "?" (chave cadastrada na migration).
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const arq = readdirSync('supabase/migrations').filter((f) => f.endsWith('_compra_gado_item_mv_t255_emitente.sql'))
if (arq.length !== 1) { console.error(`✗ esperava 1 migration *_compra_gado_item_mv_t255_emitente.sql, achei ${arq.length}`); process.exit(1) }
// CEO 28/11 (a435c002): a linha PJ em unidade 'UN' saiu da compra de animais. A regra do calc passou a ser redefinida
// numa migration posterior (*_compra_animais_un_fora.sql); lemos o corpo VIVO (última definição) ao conferir o texto.
const un = readdirSync('supabase/migrations').filter((f) => f.endsWith('_compra_animais_un_fora.sql'))
if (un.length !== 1) { console.error(`✗ esperava 1 migration *_compra_animais_un_fora.sql, achei ${un.length}`); process.exit(1) }
const migOrig = readFileSync(`supabase/migrations/${arq[0]}`, 'utf8')
const migNova = readFileSync(`supabase/migrations/${un[0]}`, 'utf8')
const mig = `${migOrig}\n${migNova}`
const sql = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
const tela = readFileSync('src/app/dashboard/inteligencia/recepcao/page.tsx', 'utf8')
// corpo da ÚLTIMA definição da função (lastIndexOf) — pega o calc/painel já com o ajuste do UN.
const corpo = (fn: string) => {
  const i = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${fn}(`)
  if (i < 0) return ''
  const j = sql.indexOf('$function$', sql.indexOf('$function$', i) + 10)
  return sql.slice(i, j)
}

// ---------- 1) tempo / estrutura ----------
ok(/CREATE MATERIALIZED VIEW IF NOT EXISTS public\.bi_compra_gado_item_mv/.test(sql), 'MV tipada bi_compra_gado_item_mv')
for (const c of ['dia', 'tmv', 'documento', 'cf', 'produtor', 'cidade', 'uf', 'produto', 'cod_unidade', 'serie', 'doc_len', 'qpri', 'qaux', 'qund', 'valor', 'prazo', 'transportador', 'status'])
  ok(new RegExp(`AS ${c}\\b`).test(sql), `MV tem a coluna ${c}`)
ok(/ON public\.bi_compra_gado_item_mv \(company_id, dia\)/.test(sql), 'índice (company_id, dia) na MV')
ok(/UNIQUE INDEX IF NOT EXISTS ux_bi_compra_gado_item_mv ON public\.bi_compra_gado_item_mv \(company_id, chave_fato\)/.test(sql), 'chave única para REFRESH CONCURRENTLY')
ok(/CREATE MATERIALIZED VIEW IF NOT EXISTS public\.bi_compra_gado_mes_mv/.test(sql) && /fn_ind_compra_gado_calc\(m\.company_id, m\.mes,/.test(sql), 'série mensal pré-agregada com a MESMA regra (calc)')
ok(/ANALYZE public\.bi_compra_gado_item_mv;/.test(sql), 'estatística da MV na criação e no refresh')
const painel = corpo('fn_bi_compra_gado_painel')
ok(/fn_ind_compra_gado_item\(p_company_id, v_de - v_dias, v_ate\)/.test(painel), 'painel lê o item só do período + anterior')
ok(!/least\(v_de - v_dias, v_ini_mes\)/.test(painel), 'painel NÃO pede mais 14 meses de item')
ok(/FROM public\.bi_compra_gado_mes_mv s/.test(painel), 'série de 14 meses vem da MV mensal')
for (const fn of ['fn_ind_compra_gado_calc', 'fn_ind_compra_gado_item', 'fn_ind_compra_gado_pendencia', 'fn_ind_compra_gado_cancelada', 'fn_bi_compra_gado_painel'])
  ok(corpo(fn) !== '' && !/ind_atak_fato/.test(corpo(fn)), `${fn} não lê o jsonb de ind_atak_fato`)
ok(/idx_ind_atak_abate_animal_data[\s\S]*\(company_id, \(raw->>'DATA_ABATE'\)\)[\s\S]*dominio = 'miudos_5quarto'[\s\S]*IN \('RAA', 'RAT'\)/.test(sql), 'abate do painel com índice parcial casado com o filtro')
const ref = corpo('fn_atak_refresh_pendentes')
ok(/dominio = 'compra_gado' AND atualizado_em > v_cg_ult/.test(ref) && /PERFORM public\.fn_bi_compra_gado_refresh\(\)/.test(ref), 'refresh no fim do ciclo do compra_gado (sob-demanda)')
ok(/'financeiro_pagar','financeiro_receber'/.test(ref) && /fn_bi_comercial_item_refresh/.test(ref) && /fn_ind_atak_resumo_refresh_all/.test(ref), 'sob-demanda mantém financeiro, comercial e o rebuild diário')
ok(/REFRESH MATERIALIZED VIEW CONCURRENTLY public\.bi_compra_gado_item_mv;[\s\S]*REFRESH MATERIALIZED VIEW CONCURRENTLY public\.bi_compra_gado_mes_mv;/.test(corpo('fn_bi_compra_gado_refresh')), 'refresh: item antes da série')

// ---------- segurança ----------
for (const o of ['bi_compra_gado_item_mv', 'bi_compra_gado_mes_mv', 'bi_compra_gado_mv_meta'])
  ok(new RegExp(`REVOKE ALL ON public\\.${o} FROM PUBLIC, anon, authenticated`).test(sql), `${o} sem acesso direto`)
ok(/ALTER TABLE public\.bi_compra_gado_mv_meta ENABLE ROW LEVEL SECURITY/.test(sql), 'meta com RLS ligada')
for (const f of ['fn_ind_compra_gado_calc', 'fn_ind_compra_gado_item', 'fn_ind_compra_gado_pendencia'])
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${f}\\(uuid, date, date\\) FROM PUBLIC, anon, authenticated`).test(sql), `tradutor fora do alcance da tela: ${f}`)
ok(/REVOKE ALL ON FUNCTION public\.fn_bi_compra_gado_refresh\(\) FROM PUBLIC, anon, authenticated/.test(sql), 'refresh só service_role')
for (const f of ['fn_ind_compra_gado_item', 'fn_ind_compra_gado_pendencia', 'fn_ind_compra_gado_cancelada'])
  ok(/\(p_company_id IN \(SELECT public\.get_user_company_ids\(\)\) OR public\.is_admin\(\)\)/.test(corpo(f)), `guarda de empresa: ${f}`)
ok(/IF v_uid IS NULL THEN RAISE EXCEPTION/.test(painel) && /'sem_acesso_compra_gado'/.test(painel), 'porta: login e direção mantidos')
ok(/v_fech := least\(v_ate, v_hoje - 1\)/.test(painel), 'porta: compra × abate só em dias fechados')

// ---------- 2) regra do T255 pelo emitente ----------
const calc = corpo('fn_ind_compra_gado_calc')
ok(/b\.tmv = 'T255' AND b\.finalidade = 'abate' AND b\.doc_len = 14/.test(calc), 'T255 só entra com emitente PJ (CNPJ, 14 dígitos)')
ok(!/qpri > 10/.test(calc) && !/qpri > 10/.test(sql), 'sem o filtro "QTDE_PRI > 10"')
ok(!/dia - 3|dt - 3/.test(calc), 'sem ±3 dias como critério de compra')
ok(/WHEN it\.cod_unidade = 'CB' THEN it\.qpri/.test(calc), 'CB → QTDE_PRI')
ok(/b\.cod_unidade = 'KG' AND b\.qaux > 0 AND b\.qpri \/ b\.qaux BETWEEN 120 AND 450/.test(calc) && /WHEN it\.cod_unidade = 'KG' AND it\.kg_ok THEN it\.qaux/.test(calc), 'KG → QTDE_AUX quando 120–450 kg/cab')
// CEO 28/11 (a435c002): a linha PJ em 'UN' NÃO é animal — fica fora (não conta cabeça nem valor). Só CB e KG contam.
ok(/b\.cod_unidade <> 'UN'/.test(calc) && !/WHEN it\.cod_unidade = 'UN' THEN it\.qund/.test(calc), 'PJ em UN fora da compra (não conta cabeça nem valor)')
const pend = corpo('fn_ind_compra_gado_pendencia')
ok(/n\.tmv = 'T255'[\s\S]*n\.doc_len <> 14/.test(pend) && /c\.tmv = 'T231' AND c\.cf = n\.cf[\s\S]*c\.dia BETWEEN n\.dia - 3 AND n\.dia \+ 3/.test(pend), 'pendência: nota do produtor sem T231 do mesmo produtor em ±3 dias')
ok(/dia \+ 3 < v_hoje AS vencida/.test(painel), 'pendência só depois de D+3 (antes: aguardando)')

// Espelho da regra (mesmos ramos do CASE da calc), nos casos do Eng. Chefe.
type L = { tmv: 'T231' | 'T234' | 'T255'; doc: number; un: 'CB' | 'KG' | 'UN'; qpri: number; qaux: number; qund: number; valor: number }
const conta = (l: L, kgCab = 230) => {
  if (l.tmv !== 'T255') return { entra: true, cab: l.qaux, valor: l.valor, est: false }
  if (l.doc !== 14) return { entra: false, cab: 0, valor: 0, est: false }
  // CEO 28/11: PJ em unidade 'UN' (serviço/mercadoria avulsa) não é animal — fica fora do custo e do pagamento.
  if (l.un === 'UN') return { entra: false, cab: 0, valor: 0, est: false }
  const kgOk = l.un === 'KG' && l.qaux > 0 && l.qpri / l.qaux >= 120 && l.qpri / l.qaux <= 450
  const kgEst = Math.round(l.qpri / kgCab)
  // Após o early-return acima, l.un só pode ser 'CB' ou 'KG' (o ramo 'UN' já saiu fora da compra).
  const cab = l.un === 'CB' ? l.qpri : (kgOk ? l.qaux : Math.max(kgEst, 0))
  const est = l.un === 'KG' && !kgOk && kgEst > 0
  return { entra: true, cab, valor: l.valor, est }
}
const casos: [string, L, { entra: boolean; cab: number; valor: number; est: boolean }][] = [
  ['série 910/CPF com T231 (lote contado pela contra-nota)', { tmv: 'T255', doc: 11, un: 'CB', qpri: 10, qaux: 0, qund: 10, valor: 57000 }, { entra: false, cab: 0, valor: 0, est: false }],
  ['série 910/CPF sem T231 (vira pendência, nunca compra)', { tmv: 'T255', doc: 11, un: 'CB', qpri: 900, qaux: 0, qund: 900, valor: 90000 }, { entra: false, cab: 0, valor: 0, est: false }],
  ['série 910/CPF de 5 cabeças (o filtro antigo ≤ 10 descartava por engano)', { tmv: 'T255', doc: 11, un: 'CB', qpri: 5, qaux: 0, qund: 5, valor: 35000 }, { entra: false, cab: 0, valor: 0, est: false }],
  ['PJ em CB (Três Curvas)', { tmv: 'T255', doc: 14, un: 'CB', qpri: 1, qaux: 1, qund: 1, valor: 3590 }, { entra: true, cab: 1, valor: 3590, est: false }],
  ['PJ em KG com cabeças coerentes (NEE 643)', { tmv: 'T255', doc: 14, un: 'KG', qpri: 878.4, qaux: 4, qund: 878.4, valor: 22981 }, { entra: true, cab: 4, valor: 22981, est: false }],
  ['PJ em KG sem cabeças (estima pela carcaça média)', { tmv: 'T255', doc: 14, un: 'KG', qpri: 690, qaux: 0, qund: 690, valor: 18000 }, { entra: true, cab: 3, valor: 18000, est: true }],
  ['PJ em UN (Mercado/Rosani, Samiagro) — fora da compra (CEO 28/11)', { tmv: 'T255', doc: 14, un: 'UN', qpri: 0, qaux: 0, qund: 3, valor: 7000 }, { entra: false, cab: 0, valor: 0, est: false }],
  ['PJ ajuste de valor (QTDE_PRI = 0, VALOR > 0): valor entra, cabeça não', { tmv: 'T255', doc: 14, un: 'CB', qpri: 0, qaux: 0, qund: 0, valor: 450 }, { entra: true, cab: 0, valor: 450, est: false }],
  ['contra-nota T231 conta pelo QTDE_AUX', { tmv: 'T231', doc: 11, un: 'KG', qpri: 2300, qaux: 10, qund: 0, valor: 57000 }, { entra: true, cab: 10, valor: 57000, est: false }],
]
for (const [nome, l, esp] of casos) {
  const r = conta(l)
  ok(r.entra === esp.entra && r.cab === esp.cab && r.valor === esp.valor && r.est === esp.est, `regra: ${nome} → ${JSON.stringify(r)}`)
}
// Prova de nov/26 (FRIOESTE, dado real 28/11, provado no bi_compra_gado_item_mv em BEGIN/ROLLBACK):
// CB 16 cab R$ 53.850,81; KG 16 cab 3.513,6 kg R$ 91.926 → compra PJ = 32 cab, R$ 145.777.
// UN 16 R$ 36.659 + Samiagro 1 R$ 7.000 = 7 linhas / R$ 43.659 → FORA da compra (CEO 28/11).
const nov = [
  conta({ tmv: 'T255', doc: 14, un: 'CB', qpri: 16, qaux: 16, qund: 16, valor: 53850.81 }),
  conta({ tmv: 'T255', doc: 14, un: 'KG', qpri: 3513.6, qaux: 16, qund: 3513.6, valor: 91926 }),
  conta({ tmv: 'T255', doc: 14, un: 'UN', qpri: 0, qaux: 0, qund: 16, valor: 36659 }),
  conta({ tmv: 'T255', doc: 14, un: 'UN', qpri: 0, qaux: 0, qund: 1, valor: 7000 }),
  conta({ tmv: 'T255', doc: 11, un: 'CB', qpri: 3636, qaux: 0, qund: 3636, valor: 3382187 }),
]
ok(nov[0].cab + nov[1].cab === 32 && Math.round(nov[0].valor + nov[1].valor) === 145777, 'nov/26: Três Curvas 32 cab, R$ 145.777')
ok(!nov[2].entra && nov[2].cab === 0 && !nov[3].entra && nov[3].cab === 0 && Math.round(nov[2].valor + 0) === 0, 'nov/26: UN (Mercado/Rosani R$ 36.659 + Samiagro R$ 7.000) FORA da compra')
ok(!nov[4].entra, 'nov/26: nenhuma nota série 910 (CPF) contando cabeça')

// ---------- 3) tela ----------
for (const k of ['compra.pendencia_produtor', 'compra.abate_pj', 'compra.fora_animais']) {
  ok(tela.includes(`"${k}"`) || tela.includes(`'${k}'`), `tela usa o "?" ${k}`)
  ok(mig.includes(`('${k}',`), `chave de ajuda cadastrada: ${k}`)
}
ok(/data-testid="bi-compra-pendencia-produtor"/.test(tela), 'tela mostra a pendência da nota do produtor')

if (falhas) { console.error(`\n${falhas} falha(s) — Compra de animais (MV + T255 pelo emitente)`); process.exit(1) }
console.log('\nCompra de animais (MV + T255 pelo emitente) ok')
