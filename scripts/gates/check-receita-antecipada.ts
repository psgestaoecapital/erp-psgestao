// Gate (SPEC Jordana) — Receita "Antecipada": marcar, conciliar SEM baixa, liquidar sem duplicar caixa.
// Núcleo financeiro. Checagem estática (sem rede/banco): garante o modelo (decisão da sócia: o crédito
// conciliado como antecipação é o realizado; a liquidação é baixa sem_caixa) e o front.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }
const raiz = join(__dirname, '..', '..')
const read = (p: string) => readFileSync(join(raiz, p), 'utf8')

// ---------- migration ----------
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_receita_antecipada.sql'))
ok(!!migNome, 'migration receita_antecipada existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// (1) modelo de dados
ok(/ADD COLUMN IF NOT EXISTS antecipado\s+boolean NOT NULL DEFAULT false/.test(mig), 'erp_receber.antecipado aditivo default false')
ok(/ADD COLUMN IF NOT EXISTS antecipado_em date/.test(mig), 'erp_receber.antecipado_em')
ok(/ADD COLUMN IF NOT EXISTS sem_caixa boolean NOT NULL DEFAULT false/.test(mig), 'erp_receber_baixa.sem_caixa aditivo default false')
ok(/'retorno_cnab','conciliacao','manual','permuta','dinheiro','boleto','importacao','liquidacao_antecipada'/.test(mig), 'origem_baixa check +liquidacao_antecipada')
ok(/CREATE TABLE IF NOT EXISTS public\.erp_receber_antecipacao/.test(mig), 'tabela erp_receber_antecipacao')
ok(/status\s+text NOT NULL DEFAULT 'marcada'\s*\n?\s*CHECK \(status IN \('marcada','conciliada','liquidada','cancelada'\)\)/.test(mig), 'status check marcada/conciliada/liquidada/cancelada')
ok(/ENABLE ROW LEVEL SECURITY/.test(mig) && /CREATE POLICY receber_antecipacao_rls/.test(mig), 'RLS por empresa')
ok(/REVOKE ALL ON public\.erp_receber_antecipacao FROM PUBLIC, anon/.test(mig), 'tabela REVOKE anon')

// (2) marcar/desmarcar
ok(/CREATE OR REPLACE FUNCTION public\.fn_receber_antecipar_marcar\(/.test(mig), 'fn_receber_antecipar_marcar')
ok(/v_r\.status NOT IN \('aberto','vencido'\)/.test(mig), 'marcar: só aberto/vencido')
ok(/COALESCE\(v_r\.valor_pago,0\) > 0 OR v_r\.status = 'cancelado'/.test(mig), 'marcar: recusa com baixa/cancelado')
ok(/CREATE OR REPLACE FUNCTION public\.fn_receber_antecipar_desmarcar\(/.test(mig), 'fn_receber_antecipar_desmarcar')
ok(/desmarcar[\s\S]*?v_st <> 'marcada'[\s\S]*?desfaça a conciliação primeiro/.test(mig), 'desmarcar: só enquanto marcada')
for (const fn of ['fn_receber_antecipar_marcar\\(uuid, uuid\\[\\], date, uuid, text\\)', 'fn_receber_antecipar_desmarcar\\(uuid, uuid\\[\\]\\)']) {
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn} FROM PUBLIC, anon`).test(mig), `${fn.replace(/\\\\/g,'')} REVOKE anon`)
}

// (3) conciliar como antecipação — NÃO cria baixa, NÃO toca título
ok(/CREATE OR REPLACE FUNCTION public\.fn_conciliacao_fechar_antecipacao\(/.test(mig), 'fn_conciliacao_fechar_antecipacao')
const fnAntecip = mig.slice(mig.indexOf('fn_conciliacao_fechar_antecipacao'), mig.indexOf('fn_conciliacao_desvincular(') )
ok(!/INSERT INTO (public\.)?erp_receber_baixa/.test(fnAntecip), 'conciliar antecipação NÃO cria baixa')
ok(!/UPDATE (public\.)?erp_receber\b[\s\S]*?valor_pago\s*=/.test(fnAntecip), 'conciliar antecipação NÃO mexe em valor_pago')
ok(/status='conciliada', taxa=v_desc, valor_recebido=round\(a\.valor_titulo - v_desc, 2\)/.test(mig), 'grava taxa + valor_recebido na antecipação')
ok(/match_origem='antecipacao'/.test(mig), "movimento marcado match_origem='antecipacao'")
ok(/REVOKE ALL ON FUNCTION public\.fn_conciliacao_fechar_antecipacao\(uuid, uuid, numeric, jsonb\) FROM PUBLIC, anon/.test(mig), 'fechar_antecipacao REVOKE anon')

// (4) desfazer reverte antecipação
ok(/fn_conciliacao_desvincular\(p_lancamento_id[\s\S]*?erp_receber_antecipacao a\s*\n?\s*SET status='marcada'/.test(mig), 'desvincular reverte antecipação→marcada')
ok(/fn_conciliacao_desvincular_movimento[\s\S]*?erp_receber_antecipacao a\s*\n?\s*SET status='marcada'[\s\S]*?movimento_banco_id = p_movimento_id/.test(mig), 'desvincular_movimento reverte antecipação→marcada')
ok(/NOT EXISTS \(SELECT 1 FROM public\.conciliacao_vinculo v WHERE v\.lancamento_id=r\.id/.test(mig), 'mantém conserto #7392 (reabre título sem vínculo)')

// (5) guarda = ponto único da baixa
ok(/CREATE OR REPLACE FUNCTION public\.fn_receber_valor_pago_guard\(\)/.test(mig), 'recria o guarda de valor_pago')
ok(/v_delta > 0 AND v_antec = 'conciliada' THEN v_sem := true; v_origem := 'liquidacao_antecipada'/.test(mig), 'liquidação de antecipado → sem_caixa + origem liquidacao_antecipada')
ok(/INSERT INTO public\.erp_receber_baixa \(receber_id, company_id, valor, data, origem, sem_caixa/.test(mig), 'baixa gravada com sem_caixa')
ok(/SET status='liquidada'[\s\S]*?WHERE receber_id = NEW\.id AND status='conciliada'/.test(mig), 'antecipação vira liquidada na liquidação')
ok(/v_antec = 'marcada'[\s\S]*?status='cancelada'/.test(mig), 'marcada e cliente paga → antecipação cancelada (aviso)')

// (6) fluxo/saldo
ok(/antecip_real AS \([\s\S]*?match_origem = 'antecipacao'[\s\S]*?GROUP BY m\.data_transacao/.test(mig), 'fluxo_diario: crédito da antecipação é realizado')
ok(/rec_real AS \([\s\S]*?AND NOT COALESCE\(b\.sem_caixa, false\)/.test(mig), 'fluxo_diario: realizado ignora sem_caixa')
ok(/rec_prev AS \([\s\S]*?NOT EXISTS \(SELECT 1 FROM public\.erp_receber_antecipacao a WHERE a\.receber_id = er\.id AND a\.status = 'conciliada'\)/.test(mig), 'fluxo_diario: futuro exclui antecipado-conciliado')
ok(/'total_antecipados_a_vencer'/.test(mig), 'fluxo: linha "Antecipados a vencer"')
ok(/receitas_antecipadas/.test(mig), 'projeção: linha antecipados a vencer')
ok(/antecip AS \([\s\S]*?m\.match_origem = 'antecipacao'[\s\S]*?GROUP BY c\.id/.test(mig), 'saldo_gerencial: crédito da antecipação entra no recebido')
ok(/rtit AS \([\s\S]*?NOT EXISTS \(SELECT 1 FROM erp_receber_baixa b2 WHERE b2\.receber_id = er\.id AND b2\.deleted_at IS NULL AND COALESCE\(b2\.sem_caixa,false\)\)/.test(mig), 'saldo_gerencial: exclui título liquidado por antecipação (sem double)')
ok(/CREATE OR REPLACE FUNCTION public\.fn_relatorio_movimentacao_linhas\([\s\S]*?AND NOT b\.sem_caixa/.test(mig), 'movimentacao: ignora baixa sem_caixa')
ok(/_bsc\.sem_caixa/.test(mig) && /fn_caixa_grupo_dia','fn_caixa_grupo_mes','fn_caixa_grupo_periodo','fn_caixa_grupo_titulos/.test(mig), 'caixa_grupo_*: patch idempotente da guarda sem_caixa')

// ajuda
ok(/'financeiro\.receber\.acao_antecipar'/.test(mig) && /'financeiro\.conciliacao\.antecipacao'/.test(mig), 'ajuda RD-95 semeada')

// ---------- front ----------
const lv = read('src/components/financeiro/ListagemPagarReceberView.tsx')
ok(/antecipado\?: boolean/.test(lv), 'Resultado tem antecipado?')
ok(/\.eq\('antecipado', true\)\.in\('id', ids\)/.test(lv), 'side-fetch de antecipado por id (não altera fn_ge_listagem_v2)')
ok(/fn_receber_antecipar_marcar/.test(lv) && /fn_receber_antecipar_desmarcar/.test(lv), 'receber: chama marcar/desmarcar')
ok(/data-testid="bulk-antecipar"/.test(lv), 'receber: botão Antecipar em massa')
ok(/data-testid="selo-antecipado"/.test(lv), 'receber: selo Antecipado')
ok(/data-testid="status-chip-antecipado"/.test(lv), 'receber: filtro Antecipado')
ok(/data-testid="row-desfazer-antecipacao"/.test(lv), 'receber: Desfazer antecipação por linha')
ok(/chave="financeiro\.receber\.acao_antecipar"/.test(lv), 'receber: "?" no Antecipar (RD-95)')

const vv = read('src/components/conciliacao/VincularVariosModal.tsx')
ok(/fn_conciliacao_fechar_antecipacao/.test(vv), 'conciliação: chama fechar_antecipacao')
ok(/data-testid="conciliar-antecipacao"/.test(vv) && /natureza === 'credito'/.test(vv), 'conciliação: botão só para crédito')
ok(/chave="financeiro\.conciliacao\.antecipacao"/.test(vv), 'conciliação: "?" (RD-95)')
ok(/continua EM ABERTO até o cliente pagar/.test(vv), 'conciliação: texto "continua em aberto"')

const inad = read('src/app/dashboard/financeiro/inadimplentes/page.tsx')
ok(/antecipadoIds/.test(inad) && /data-testid="inad-selo-antecipado"/.test(inad), 'inadimplentes: selo Antecipado')

if (falhas) { console.error(`\n✗ check-receita-antecipada: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-receita-antecipada — marcar/conciliar-sem-baixa/liquidar-sem-duplicar + fluxo/saldo + front.')
