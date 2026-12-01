/**
 * Gate de build (FC Pisos · CEO 01/12) — Consultor IA vê NOTAS FISCAIS. Trava no estático:
 *   1) migration cria consultor.notas_emitidas e consultor.notas_recebidas, filtrando por consultor.empresa_atual(),
 *      com security_barrier, GRANT SELECT só a consultor_leitor e documento mascarado por mask_doc;
 *   2) as visões NUNCA expõem coluna sensível (xml/payload/resumo_raw/e-mail/endereço);
 *   3) o dicionário descreve TODAS as colunas das duas visões + alias "tabela" em dicionario_view;
 *   4) o parser (sqlGuard) libera notas_emitidas/notas_recebidas e a função date;
 *   5) o prompt do analista conhece as notas e a regra de faturamento (só autorizada) e NÃO diz "não tem módulo de NF";
 *   6) a ferramenta listagem não manda mais datas nulas (periodoParaDatas nunca devolve nulo; inicio<=fim).
 *   npm run gates -- consultor-notas
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { RELACOES_CONSULTOR, FUNCOES_PERMITIDAS } from '../../src/lib/consultor/sqlGuard'
import { periodoParaDatas } from '../../src/lib/consultor/tools'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// 1) migration das visões de nota
const dir = join(__dirname, '../..', 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes('CREATE OR REPLACE VIEW consultor.notas_emitidas'))
ok(!!arq, `migration das notas encontrada (${arq ?? '—'})`)
const raw = arq ? readFileSync(join(dir, arq), 'utf8') : ''
const s = raw.replace(/--[^\n]*/g, '')   // tira comentários (o cabeçalho cita nomes sensíveis só para documentar)

for (const v of ['notas_emitidas', 'notas_recebidas']) {
  const re = new RegExp(`CREATE OR REPLACE VIEW consultor\\.${v}\\b[\\s\\S]*?;`)
  const m = s.match(re)
  ok(!!m, `view consultor.${v} existe`)
  ok(!!m && /security_barrier\s*=\s*true/.test(m![0]), `consultor.${v}: security_barrier`)
  ok(!!m && /consultor\.empresa_atual\(\)/.test(m![0]), `consultor.${v}: filtra pela empresa amarrada`)
}
ok(/GRANT SELECT ON consultor\.notas_emitidas\s+TO consultor_leitor/.test(s), 'notas_emitidas: GRANT só a consultor_leitor')
ok(/GRANT SELECT ON consultor\.notas_recebidas\s+TO consultor_leitor/.test(s), 'notas_recebidas: GRANT só a consultor_leitor')
ok(/consultor\.mask_doc\(/.test(s), 'documento mascarado por mask_doc (LGPD)')

// 2) nenhuma coluna sensível exposta (verificado no código, sem os comentários)
for (const col of ['xml_raw', 'xml_url', 'provider_raw', 'payload_enviado', 'resumo_raw',
  'destinatario_email', 'tomador_email', 'destinatario_endereco', 'tomador_endereco']) {
  ok(!new RegExp(`\\b${col}\\b`).test(s), `não expõe coluna sensível: ${col}`)
}

// 3) dicionário cobre todas as colunas + alias tabela
const colsEmit = ['tipo', 'numero', 'serie', 'data_emissao', 'competencia', 'status', 'cliente', 'cliente_documento',
  'valor_total', 'valor_liquido', 'valor_iss', 'valor_icms', 'valor_retencoes', 'obra_id', 'pedido_id',
  'titulo_receber_id', 'motivo_rejeicao', 'link']
const colsReceb = ['tipo', 'numero', 'serie', 'data_emissao', 'fornecedor', 'fornecedor_documento', 'valor_total',
  'status', 'manifestacao', 'lancado_pagar', 'vinculado_pagar_id', 'link']
for (const c of colsEmit) ok(s.includes(`('notas_emitidas','${c}'`), `dicionário: notas_emitidas.${c}`)
for (const c of colsReceb) ok(s.includes(`('notas_recebidas','${c}'`), `dicionário: notas_recebidas.${c}`)
ok(/CREATE OR REPLACE VIEW consultor\.dicionario_view[\s\S]*relacao AS tabela/.test(s), 'dicionario_view: alias "tabela" (conserta a coluna que o modelo buscava)')

// 4) parser libera as relações e a função date
ok(RELACOES_CONSULTOR.has('notas_emitidas') && RELACOES_CONSULTOR.has('notas_recebidas'), 'sqlGuard: notas_emitidas/notas_recebidas na allowlist de relações')
ok(FUNCOES_PERMITIDAS.has('date'), 'sqlGuard: função date na allowlist')

// 5) prompt do analista
const ag = readFileSync(join(__dirname, '../..', 'src/lib/consultor/agente.ts'), 'utf8')
ok(/notas_emitidas/.test(ag) && /notas_recebidas/.test(ag), 'agente.ts: tool conhece notas_emitidas/notas_recebidas')
ok(/status = autorizada|status = 'autorizada'|só as notas com status = autorizada/i.test(ag), 'agente.ts: regra de faturamento = só autorizada')
ok(/não tem módulo|"não tem módulo de nota/i.test(ag), 'agente.ts: proíbe dizer que não há módulo de NF')

// 6) ferramenta listagem: sem datas nulas; periodoParaDatas pura e consistente
const tl = readFileSync(join(__dirname, '../..', 'src/lib/consultor/tools.ts'), 'utf8')
ok(!/p_data_inicio:\s*null/.test(tl), 'tools.ts: listagem não manda mais p_data_inicio nulo')
ok(/periodoParaDatas\(/.test(tl), 'tools.ts: listagem deriva datas por periodoParaDatas')
const ref = new Date(Date.UTC(2026, 10, 15))   // 2026-11-15 (mês nov)
for (const p of ['hoje', 'amanha', 'semana', 'mes', 'vencidos', 'todos', '', 'xpto', null]) {
  const d = periodoParaDatas(p as string | null, ref)
  ok(!!d.inicio && !!d.fim && d.inicio <= d.fim, `periodoParaDatas(${JSON.stringify(p)}) → ${d.inicio}..${d.fim} (não nulo, inicio<=fim)`)
}
const mes = periodoParaDatas('mes', ref)
ok(mes.inicio === '2026-11-01' && mes.fim === '2026-11-30', 'periodoParaDatas("mes") → mês cheio')

if (falhas > 0) { console.error(`\n[check-consultor-notas] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-consultor-notas] OK')
