// Gate (Eng. Chefe 08/12 · code-desenvolvedor-3): remessa para CONSERTO no MESMO controle de pendentes — "remessa com
// retorno esperado" (ativo/obra, conserto, comodato, demonstração). Estático (sem rede, banco ou variável).
// Trava: (1) uma lista e uma função de retorno, com filtro por tipo; (2) os nomes antigos seguem como wrappers com a
// mesma assinatura; (3) retorno parcial e casamento pela chave; (4) faturamento do conserto pelo caminho normal de
// NF-e Recebidas / contas a pagar, ou "sem cobrança" com motivo; (5) prazo do ICMS só por parâmetro com base legal
// (RD-107, nunca número cravado); (6) segurança (RLS, REVOKE anon, guarda fail-closed); (7) tela com "?" (RD-95).
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const migs = readdirSync('supabase/migrations').filter((f) => f.endsWith('_fiscal_remessa_retorno_esperado_conserto.sql'))
ok(migs.length === 1, 'migration da remessa com retorno esperado existe (uma só)')
const sql = migs.length ? readFileSync(`supabase/migrations/${migs[0]}`, 'utf8') : ''
const semComent = sql.replace(/--[^\n]*/g, '')

// ── (1) catálogo por tipo + uma lista + uma função de retorno ──
ok(/CREATE TABLE IF NOT EXISTS public\.erp_fiscal_remessa_retorno_tipo/.test(sql), 'catálogo de tipos com retorno esperado')
for (const [tipo, saida, ret] of [['ativo', '5554', '1554'], ['conserto', '5915', '1916'], ['comodato', '5908', '1909'], ['demonstracao', '5912', '1913']]) {
  ok(new RegExp(`\\('${tipo}',[^\\n]*'${saida}'[^\\n]*'${ret}'`).test(sql), `tipo ${tipo}: saída ${saida} → retorno ${ret}`)
}
ok(/\('conserto',[^\n]*ARRAY\['5916','6916'\]/.test(sql), 'conserto reconhece a NF de retorno da oficina 5.916/6.916')
ok(/CREATE OR REPLACE FUNCTION public\.fn_fiscal_remessa_retorno_pendentes\([\s\S]*?p_tipo/.test(sql), 'lista única com filtro por tipo')
ok(/CREATE OR REPLACE FUNCTION public\.fn_fiscal_remessa_retorno_registrar\(/.test(sql), 'função única de retorno')
ok(/'pendente_retorno'[\s\S]*'pendente_faturamento'/.test(sql), 'duas situações: pendente de retorno e pendente de faturamento')

// ── (2) wrappers com os nomes e assinaturas antigos ──
ok(/CREATE OR REPLACE FUNCTION public\.fn_fiscal_remessa_ativo_em_aberto\(\s*p_company_id uuid,\s*p_de date DEFAULT NULL,\s*p_ate date DEFAULT NULL\s*\)/.test(sql), 'wrapper fn_fiscal_remessa_ativo_em_aberto(uuid, date, date) mantido')
ok(/fn_fiscal_remessa_retorno_pendentes\(p_company_id, 'ativo'/.test(sql), 'wrapper de lista delega à lista única (tipo ativo)')
ok(/'em_aberto'[\s\S]*'retornadas'[\s\S]*'retornada'/.test(sql.split('fn_fiscal_remessa_ativo_em_aberto(')[1] ?? ''), 'wrapper devolve o formato antigo (em_aberto, retornadas, retornada)')
ok(/CREATE OR REPLACE FUNCTION public\.fn_fiscal_remessa_ativo_retorno_registrar\(\s*p_company_id\s+uuid,\s*p_remessa_nfe_id uuid,\s*p_retorno_cfop\s+text,\s*p_data_retorno\s+date,/.test(sql), 'wrapper fn_fiscal_remessa_ativo_retorno_registrar mantém a assinatura')
ok(/v := public\.fn_fiscal_remessa_retorno_registrar\(/.test(sql), 'wrapper de retorno delega à função única')

// ── (3) mesma tabela de retorno, generalizada: parcial, origem, motivo; casamento pela chave ──
ok(!/CREATE TABLE[^;]*erp_fiscal_remessa_conserto/i.test(semComent), 'não cria tabela paralela de conserto (RD-26/RD-52)')
for (const col of ['tipo', 'seq', 'itens', 'origem', 'motivo', 'nfe_recebida_id']) {
  ok(new RegExp(`ALTER TABLE public\\.erp_fiscal_remessa_ativo_retorno ADD COLUMN IF NOT EXISTS ${col}\\b`).test(sql), `retorno ganha a coluna ${col}`)
}
ok(/UNIQUE \(company_id, remessa_nfe_id, seq\)/.test(sql), 'retorno parcial: vários retornos por remessa (seq)')
ok(/'1916', '2916'/.test(sql) && /'1554', '2554'/.test(sql), 'CHECK do CFOP de retorno ampliado (mantém 1554/2554)')
ok(/fn__remessa_retorno_casar_por_chave/.test(sql) && /position\(e\.chave IN/.test(sql), 'casamento automático pela chave da remessa')
ok(/'sugestoes_retorno'/.test(sql) && /emitente_cnpj[\s\S]{0,80}dest_doc/.test(sql), 'sem chave: sugestão por fornecedor (+ itens + valor), com confirmação')
ok(/motivo_obrigatorio/.test(sql), 'registro à mão exige motivo')
ok(/maior do que está pendente/.test(sql), 'retorno parcial não passa do que está pendente')

// ── (4) faturamento do conserto ──
ok(/fn_nfe_recebida_gerar_pagar\(v_rec_id\)/.test(sql), 'NF-e da oficina gera o título pelo caminho normal de NF-e Recebidas')
ok(/INSERT INTO public\.erp_nfse_recebidas/.test(sql) && /INSERT INTO public\.erp_pagar/.test(sql) && /import_hash = v_hash/.test(sql), 'NFS-e da oficina entra em erp_nfse_recebidas e gera o título (idempotente por import_hash)')
ok(/nota_de_retorno/.test(sql), 'recusa a NF de retorno como se fosse a cobrança')
ok(/'sem_cobranca'/.test(sql) && /erp_fiscal_remessa_controle_sem_cobranca_chk/.test(sql), '"sem cobrança" exige motivo (função e CHECK)')

// ── (5) RD-107: prazo do ICMS só por parâmetro com base legal ──
ok(/CREATE TABLE IF NOT EXISTS public\.erp_fiscal_parametro_legal/.test(sql), 'parâmetro legal por UF')
ok(/erp_fiscal_parametro_legal_confirmado_chk/.test(sql) && /base_legal/.test(sql) && /fonte_url/.test(sql), '"confirmado" exige valor, base legal e fonte')
ok(/'a_confirmar'/.test(sql), 'sem dispositivo cadastrado → "a confirmar"')
ok(!/INSERT INTO public\.erp_fiscal_parametro_legal/i.test(semComent.replace(/\$function\$[\s\S]*?\$function\$/g, '')), 'migration NÃO crava prazo legal (nenhum valor semeado)')
ok(/pl\.situacao = 'confirmado'/.test(sql), 'o vermelho só usa parâmetro confirmado')

// ── (6) segurança ──
for (const t of ['erp_fiscal_remessa_retorno_tipo', 'erp_fiscal_parametro_legal', 'erp_fiscal_remessa_controle']) {
  ok(new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY`).test(sql), `RLS ligada em ${t}`)
  ok(new RegExp(`REVOKE ALL ON public\\.${t} FROM anon`).test(sql), `REVOKE anon em ${t}`)
}
ok(!/USING\s*\(\s*true\s*\)/i.test(semComent), 'sem policy permissiva (USING true)')
for (const fn of ['fn_fiscal_remessa_retorno_pendentes', 'fn_fiscal_remessa_retorno_registrar', 'fn_fiscal_remessa_controle_salvar',
  'fn_fiscal_remessa_faturamento_registrar', 'fn_fiscal_remessa_desfazer', 'fn_fiscal_remessa_ativo_em_aberto', 'fn_fiscal_remessa_ativo_retorno_registrar']) {
  const m = sql.match(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\([\\s\\S]*?\\$function\\$([\\s\\S]*?)\\$function\\$`))
  ok(!!m, `função ${fn} definida`)
  ok(/auth\.role\(\) <> 'service_role'[\s\S]*user_companies[\s\S]*'sem_acesso'/.test(m?.[1] ?? ''), `${fn} com guarda fail-closed (sem_acesso)`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^;]*anon`).test(sql), `${fn} sem EXECUTE para anon`)
}
for (const fn of ['fn__remessa_tipo_da_nota', 'fn__remessa_retorno_saldo', 'fn__remessa_retorno_casar_por_chave']) {
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^;]*anon, authenticated`).test(sql), `helper interno ${fn} fechado para anon e authenticated`)
}
ok(!/\b(DROP TABLE|TRUNCATE)\b/i.test(semComent), 'sem DROP TABLE/TRUNCATE')
ok(!/INSERT INTO public\.erp_nfe_emitidas/i.test(semComent), 'migration não semeia NF-e emitida (guard fiscal barra DEMO)')
ok(!/\b(custo|margem|preco_custo)\b/i.test((semComent.match(/CREATE TABLE IF NOT EXISTS public\.erp_fiscal_remessa_controle[\s\S]*?\n\);/) ?? [''])[0]), 'complemento sem custo/margem')

// ── (7) tela: lista única em Notas Emitidas, "?" em coluna/filtro/ação nova, chaves publicadas ──
const lista = readFileSync('src/app/dashboard/fiscal/nfe/NFeListClient.tsx', 'utf8')
ok(/<RemessaRetornoControle companyId=\{companyId\} \/>/.test(lista), 'Notas Emitidas monta a lista "Notas pendentes"')
ok(!existsSync('src/app/dashboard/fiscal/nfe/RemessaAtivoControle.tsx'), 'sem componente paralelo do ativo (a lista é uma só)')
const comp = readFileSync('src/app/dashboard/fiscal/nfe/RemessaRetornoControle.tsx', 'utf8')
for (const rpc of ['fn_fiscal_remessa_retorno_pendentes', 'fn_fiscal_remessa_retorno_registrar', 'fn_fiscal_remessa_controle_salvar',
  'fn_fiscal_remessa_faturamento_registrar', 'fn_fiscal_remessa_desfazer']) ok(comp.includes(`'${rpc}'`), `tela chama ${rpc}`)
const chavesTela = [...comp.matchAll(/chave="(fiscal\.remessa_retorno\.[a-z_]+)"/g)].map((m) => m[1])
const chavesTelaVar = [...comp.matchAll(/'(fiscal\.remessa_retorno\.[a-z_]+)'/g)].map((m) => m[1])
const usadas = new Set([...chavesTela, ...chavesTelaVar])
for (const c of usadas) ok(new RegExp(`\\('${c.replace(/\./g, '\\.')}','/dashboard/fiscal/nfe'[^\\n]*'publicado'\\)`).test(sql), `chave ${c} cadastrada e publicada`)
for (const c of ['painel', 'filtro_tipo', 'filtro_situacao', 'oficina', 'dias_fora', 'previsao', 'itens', 'serie', 'defeito', 'alerta', 'prazo_icms',
  'registrar_retorno', 'motivo', 'sugestao', 'faturamento', 'ligar_nfe', 'lancar_nfse', 'sem_cobranca', 'desfazer', 'salvar_itens']) {
  ok(usadas.has(`fiscal.remessa_retorno.${c}`), `"?" de ${c} na tela`)
}
ok(/min-h-\[44px\]/.test(comp) && /items-end sm:items-center/.test(comp), 'celular: alvos de 44px e formulário que sobe de baixo')
ok(/a confirmar/i.test(comp) && !/\b180\b/.test(comp), 'tela mostra "a confirmar" e não crava prazo')

if (falhas) { console.error(`\n${falhas} falha(s) no gate da remessa com retorno esperado`); process.exit(1) }
console.log('\nOK · remessa com retorno esperado (conserto no mesmo controle de pendentes)')
