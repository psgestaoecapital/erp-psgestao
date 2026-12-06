// Gate · GE Permutas · LEITOR DE CONTRATO COM IA (PR-B).
// Testa o parser (normalizarLeitura), as validações (espelho de fn_permuta_leitura_validar), o diff de aditivo, a leitura
// de demonstração (contrato sintético da DEMO) e as travas da rota (feature própria, modelo por finalidade, sem log de
// prompt/contrato, erro com POR QUÊ + O QUE FAZER). Casos de calibração reproduzem os PADRÕES vistos em contratos reais
// (data impossível, soma que não fecha, índice × cotação) com números inventados — nenhum dado de cliente aqui.
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  numeroBR, dataISO, mesISO, recorrencia, rotuloRecorrencia, partesRecorrencia, codigoRecorrencia, extrairJson, expandirSeries, juntarPartes, lerEventosStream, normalizarLeitura, leituraParaPayload, validarPayload, temBloqueio, pendencias, erros,
  diffAditivo, custoUsd, VERSAO_LEITURA, type PayloadAplicar,
} from '../../src/lib/permutas/leituraContrato'
import { LEITURA_DEMO, SHA256_CONTRATO_DEMO } from '../../src/lib/permutas/leituraDemo'
import { PROMPT_SISTEMA_LEITURA, ESQUELETO_LEITURA } from '../../src/lib/permutas/promptLeituraContrato'

let falhas = 0
const ok = (cond: unknown, msg: string) => { if (cond) console.log('✓ ' + msg); else { falhas++; console.log('✗ ' + msg) } }
const tem = (ps: { codigo: string }[], c: string) => ps.some((p) => p.codigo === c)

// ── conversores BR ──
ok(numeroBR('R$ 1.234.567,89') === 1234567.89, 'numeroBR: R$ 1.234.567,89')
ok(numeroBR('636,3866') === 636.3866, 'numeroBR: índice com 4 casas (636,3866)')
ok(numeroBR(60000) === 60000 && numeroBR('') === null && numeroBR('abc') === null, 'numeroBR: número, vazio e texto')
ok(dataISO('10/02/2027') === '2027-02-10', 'dataISO: dd/mm/aaaa')
ok(dataISO('39.09.2031') === null, 'dataISO: dia 39 não existe → null (padrão de contrato real com data impossível)')
ok(dataISO('31/02/2027') === null, 'dataISO: 31/02 não existe → null')
ok(dataISO('dez/2029') === '2029-12-31', 'dataISO: "dez/2029" → último dia do mês')
ok(mesISO('novembro/2026') === '2026-11-01', 'mesISO: novembro/2026 → 2026-11-01')
ok(recorrencia('todo dia 25') === 'mensal:25' && recorrencia(null) === null, 'recorrência: "todo dia 25" → mensal:25')
ok(rotuloRecorrencia('mensal:25') === 'Todo mês, dia 25' && rotuloRecorrencia(null) === 'Uma vez' && rotuloRecorrencia('semanal:1') === 'Toda semana, segunda' && rotuloRecorrencia('anual:03-15') === 'Todo ano, 15 de mar', 'recorrência: rótulo em português (nunca o código)')
ok(codigoRecorrencia('mensal', 5, null) === 'mensal:5' && codigoRecorrencia('anual', 15, 3) === 'anual:03-15' && codigoRecorrencia('uma_vez', 5, null) === null && codigoRecorrencia('mensal', null, null) === null, 'recorrência: seletor → código válido')
ok(JSON.stringify(partesRecorrencia('anual:03-15')) === JSON.stringify({ tipo: 'anual', dia: 15, mes: 3 }) && partesRecorrencia('lixo').tipo === 'uma_vez', 'recorrência: código → partes do seletor')
ok((extrairJson('```json\n{"a":1}\n```') as { a: number }).a === 1, 'extrairJson: tira a cerca ```json')
ok((extrairJson('Segue: {"a":2} fim') as { a: number }).a === 2, 'extrairJson: acha o objeto no meio do texto')

// ── parser: data impossível vira alerta crítico; papel desconhecido vira "outro"; campo sem valor = null ──
const bruta = {
  versao: VERSAO_LEITURA, documento: { data_assinatura: { valor: '39.09.2031', clausula: '12', trecho: 'em 39.09.2031', confianca: 'alta' } },
  partes: [{ papel: 'Promitente Vendedora', nome: { valor: 'Empresa X', confianca: 'alta' } }, { papel: 'contratante', nome: { valor: '' } }],
  valores: { total: { valor: '1.000.000,00', confianca: 'alta' } }, parcelas: [], obrigacoes: [], alertas: [],
}
const n1 = normalizarLeitura(bruta)
ok(n1.versao === VERSAO_LEITURA, 'parser: versão permuta_leitura_v1')
ok(n1.documento.data_assinatura.valor === null && n1.alertas.some((a) => a.severidade === 'critico' && a.descricao.includes('39.09.2031')), 'parser: "39.09.2031" → null + alerta crítico citando a data')
ok(n1.partes.length === 1 && n1.partes[0].papel === 'outro', 'parser: parte sem nome sai; papel fora da lista → "outro"')
ok(n1.valores.total.valor === 1000000, 'parser: valor em texto BR vira número')
ok(n1.foro.valor === null && n1.foro.confianca === 'baixa', 'parser: campo ausente = null com confiança baixa (nunca inventa)')
const longo = normalizarLeitura({ foro: { valor: 'x', trecho: Array(60).fill('palavra').join(' ') } })
ok((longo.foro.trecho ?? '').split(/\s+/).length <= 25, 'parser: trecho cortado em até 25 palavras')

// ── leitura da DEMO (contrato sintético) → payload sem bloqueio, soma fecha ──
const demo = normalizarLeitura(LEITURA_DEMO)
const pd = leituraParaPayload(demo)
const pbs = validarPayload(pd)
ok(pd.permuta.valor_total === 1000000 && pd.permuta.valor_permuta === 400000 && pd.permuta.valor_dinheiro === 600000, 'DEMO: 1.000.000 = 400.000 permuta + 600.000 dinheiro')
ok(pd.parcelas.length === 10 && pd.parcelas.reduce((s, p) => s + (p.valor_dinheiro ?? 0), 0) === 600000, 'DEMO: 10 parcelas somam 600.000')
ok(pd.permuta.indice_reajuste === 'INCC-M' && pd.permuta.indice_base_mes === '2026-11-01' && pd.permuta.so_variacao_positiva === true, 'DEMO: INCC-M base 2026-11, só variação positiva')
ok(pd.permuta.multa_mora_pct === 2 && pd.permuta.juros_mora_pct_am === 1, 'DEMO: multa 2% + juros 1% a.m.')
ok(pd.obrigacoes.some((o) => o.tipo === 'medicao' && o.recorrencia === 'mensal:25' && o.lado === 'nossa'), 'DEMO: medição até o dia 25 (nossa, mensal:25)')
ok(pd.obrigacoes.some((o) => o.tipo === 'nota_fiscal' && o.lado === 'nossa'), 'DEMO: NF 5 dias antes do vencimento (nossa)')
ok(!temBloqueio(pbs), 'DEMO: nenhuma validação bloqueia (' + pbs.map((p) => p.codigo).join(',') + ')')
ok(pd.permuta.ativo_descr === 'Apto 801 · Torre A', 'DEMO: ativo = "Apto 801 · Torre A"')

// ── validações: padrões de contratos reais (números inventados) ──
const base = (): PayloadAplicar => JSON.parse(JSON.stringify(pd))
let p = base(); p.permuta.valor_permuta = 410000
ok(tem(validarPayload(p), 'soma_partes') && temBloqueio(validarPayload(p)), 'soma das partes ≠ total → bloqueia')
p = base(); p.parcelas[9].valor_dinheiro = 57960   // diferença de R$ 2.040 entre parcelas e parte em dinheiro
const ps2 = validarPayload(p)
ok(tem(ps2, 'soma_parcelas_dinheiro') && ps2.find((x) => x.codigo === 'soma_parcelas_dinheiro')!.porque.includes('2.040,00'), 'parcelas ≠ parte em dinheiro (dif. R$ 2.040,00) → bloqueia e mostra a diferença')
p = base(); p.parcelas[3].vencimento = null
{ const pv = validarPayload(p); ok(tem(pv, 'parcela_sem_vencimento') && pv.find((x) => x.codigo === 'parcela_sem_vencimento')!.severidade === 'pendencia' && !temBloqueio(pv), 'parcela sem vencimento → PENDÊNCIA (não trava): fica aguardando data') }
p = base(); p.permuta.valor_total = null
{ const pt = validarPayload(p); ok(tem(pt, 'valor_total_ausente') && pt.find((x) => x.codigo === 'valor_total_ausente')!.severidade === 'pendencia' && !temBloqueio(pt), 'sem valor total → PENDÊNCIA (não trava)') }
p = base(); p.permuta.prazo_execucao_inicio = '2028-01-01'
ok(tem(validarPayload(p), 'datas_execucao'), 'início da execução depois do fim → bloqueia')
p = base(); p.permuta.valor_total_em_indice = 1000; p.permuta.indice_base_valor = 900   // 1000 × 900 = 900.000 ≠ 1.000.000
ok(tem(validarPayload(p), 'indice_x_cotacao'), 'valor em índice × cotação do mês-base ≠ valor em R$ → bloqueia')
p = base(); p.permuta.valor_total_em_indice = 1000; p.permuta.indice_base_valor = 1000
ok(!tem(validarPayload(p), 'indice_x_cotacao'), 'valor em índice × cotação = valor em R$ → passa')
p = base(); p.permuta.pct_permuta_por_nota = 40; p.permuta.pct_dinheiro_por_nota = 50
ok(tem(validarPayload(p), 'pct_por_nota'), '% permuta + % dinheiro por nota ≠ 100 → bloqueia')
p = base(); p.parcelas.reverse()
ok(tem(validarPayload(p), 'parcelas_fora_de_ordem') && !temBloqueio(validarPayload(p).filter((x) => x.codigo === 'parcelas_fora_de_ordem')), 'parcelas fora de ordem → só atenção')
ok(validarPayload(base()).concat(validarPayload(p)).every((x) => x.porque.length > 10 && x.o_que_fazer.length > 10), 'todo problema traz POR QUÊ + O QUE FAZER')

// ── FALTA de dado = pendência (não trava); ERRO = bloqueio (CEO/Eng. Chefe 05/12, "salvar com dados faltando") ──
p = base()
p.permuta.numero_contrato = null; p.permuta.prazo_execucao_inicio = null; p.permuta.prazo_execucao_fim = null; p.permuta.entrega_imovel_prevista = null
p.parcelas[2].vencimento = null
p.unidades = [{ edificio: null, endereco: null, unidade: 'Sala 1', vagas: null, area_privativa_m2: null, valor: null, valor_em_indice: null, entrega_prevista: null }]
const pf = validarPayload(p)
ok(!temBloqueio(pf), 'faltas NÃO travam: nenhum bloqueio sem número, datas de execução/entrega, vencimento e valor do imóvel')
ok(['numero_contrato', 'prazo_execucao_inicio', 'prazo_execucao_fim', 'entrega_imovel_prevista', 'parcela_sem_vencimento', 'unidade_sem_valor'].every((c) => tem(pendencias(pf), c)), 'faltas viram pendências com os códigos certos')
ok(pendencias(pf).every((x) => !!x.campo && x.severidade === 'pendencia'), 'cada pendência aponta o campo a preencher (campo preenchido)')
ok(pendencias(pf).every((x) => !temBloqueio([x])) && pf.filter((x) => x.severidade === 'bloqueio').length === 0, 'pendência nunca é bloqueio')
// ERRO continua travando, mesmo junto de faltas: soma que não fecha
p = base(); p.permuta.numero_contrato = null; p.permuta.valor_permuta = 410000
{ const pm = validarPayload(p); ok(temBloqueio(pm) && erros(pm).some((x) => x.codigo === 'soma_partes') && tem(pendencias(pm), 'numero_contrato'), 'ERRO (soma ≠ total) trava mesmo com falta de número junto') }

// ── banco: parcela SEM vencimento não vira título (nem previsto) — fica "aguardando data" (Eng. Chefe 05/12) ──
const migFile = readdirSync('supabase/migrations').find((f) => f.endsWith('_permuta_leitor_salvar_incompleta.sql'))
ok(!!migFile, 'migration do leitor "salvar com dados faltando" existe')
const mig = migFile ? readFileSync('supabase/migrations/' + migFile, 'utf8') : ''
const bloco = (de: string, ate: string) => mig.slice(mig.indexOf(de), mig.indexOf(ate) >= 0 ? mig.indexOf(ate) : undefined)
const sincSql = bloco('fn_permuta_vinculo_sincronizar', 'fn_permuta_vinculo_decidir')
ok(/'parcela',[^;]*AND p\.vencimento IS NOT NULL/.test(sincSql), 'banco/sincronizar: parcela SEM vencimento não cria vínculo (não entra na fila do financeiro)')
const decSql = bloco('fn_permuta_vinculo_decidir', 'fn_permuta_painel')
ok(/IF pc\.vencimento IS NULL THEN[\s\S]*?fn__permuta_erro\('parcela_sem_vencimento'/.test(decSql), "banco/decidir: parcela sem vencimento → 'parcela_sem_vencimento' (não insere título com data nula)")
ok(mig.includes("COALESCE(extract(year FROM p.vencimento)::int::text, 'sem_data')"), 'banco/painel: parcela sem data entra em "sem_data" (não vira chave nula do jsonb_object_agg)')
ok(/'em_atraso', \(NOT baixada AND vencimento IS NOT NULL AND vencimento < CURRENT_DATE\)/.test(mig), 'banco/cronograma: parcela sem data não conta como vencida')

// ── diff do aditivo ──
const adit = normalizarLeitura({ ...LEITURA_DEMO,
  unidades: [{ ...LEITURA_DEMO.unidades[0], unidade: { valor: 'Apto 802', clausula: '1', trecho: 'substitui pelo Apartamento 802', confianca: 'alta' }, entrega_prevista: { valor: '2029-09-30', clausula: '2', trecho: 'até 30/09/2029', confianca: 'alta' } }],
  prazos: { ...LEITURA_DEMO.prazos, entrega_imovel: { valor: '2029-09-30', clausula: '2', trecho: 'até 30/09/2029', confianca: 'alta' } },
})
const vig = { ...pd.permuta, unidades: [{ id: 'u1', unidade: 'Apto 801', edificio: 'Torre A', vagas: '1 vaga', valor: 400000, entrega_prevista: '2029-06-30', area_privativa_m2: 72.5 }] }
const diff = diffAditivo(vig, adit)
ok(diff.some((l) => l.campo === 'entrega_imovel_prevista' && l.antes === '2029-06-30' && l.depois === '2029-09-30'), 'aditivo: entrega 30/06/2029 → 30/09/2029 aparece no diff')
ok(diff.some((l) => l.alvo === 'unidade' && l.unidade_id === 'u1' && l.campo === 'unidade' && l.depois === 'Apto 802'), 'aditivo: Apto 801 → 802 aparece no diff')
ok(!diff.some((l) => l.campo === 'valor_total'), 'aditivo: o que não mudou não entra no diff')
ok(diff.every((l) => l.aceitar === true), 'aditivo: cada linha começa marcada para aceitar (a pessoa desmarca)')

// ── custo ──
ok(custoUsd('claude-sonnet-5', 1_000_000, 100_000) === 3 && custoUsd('claude-haiku-4-5', 1_000_000, 0) === 1, 'custo: Sonnet US$2/US$10, Haiku US$1/US$5 por milhão')

// ── fixture DEMO: sha bate com a leitura pré-gravada ──
const fx = 'tests/fixtures/permuta-demo-contrato.pdf'
ok(existsSync(fx) && createHash('sha256').update(readFileSync(fx)).digest('hex') === SHA256_CONTRATO_DEMO, 'fixture: sha256 do PDF sintético = SHA256_CONTRATO_DEMO')

// ── prompt ──
ok(/NUNCA invente/i.test(PROMPT_SISTEMA_LEITURA) && /25 palavras/.test(PROMPT_SISTEMA_LEITURA) && ESQUELETO_LEITURA.includes(VERSAO_LEITURA), 'prompt: só extrai, trecho ≤ 25 palavras, formato permuta_leitura_v1')

// ── rota: travas ──
const rota = readFileSync('src/app/api/permutas/ler-contrato/route.ts', 'utf8')
ok(rota.includes("feature: FEATURE") && rota.includes("'ia_permuta_contrato'"), 'rota: aiGuardedCall com a feature ia_permuta_contrato')
ok(rota.includes("modeloPara('documento_longo')"), 'rota: modelo por finalidade (documento_longo)')
ok(!/console\.(log|info|debug|warn|error)/.test(rota), 'rota: nenhum console.* (LGPD: não loga prompt nem contrato)')
ok(rota.includes('registrarFalhaIA') && rota.includes("'erro'"), 'rota: falha grava erro_msg no documento e registra no alarme de IA')
ok(rota.includes('createSignedUrl(') && !rota.includes('SERVICE_ROLE'), 'rota: sessão do usuário + signed URL (sem chave de serviço)')
ok((rota.match(/erro\('[a-z_]+', '[^']{10,}', '[^']{10,}'/g) || []).length >= 8, 'rota: erros com POR QUÊ + O QUE FAZER')
ok(!/window\.alert/.test(rota), 'rota: sem window.alert')

// ── hotfix 03/12: contrato real cortado em 16.000 tokens ──
const serie = expandirSeries([{ quantidade: 10, tipo: 'mensal', primeiro_vencimento: '2027-02-10', dia: 10, intervalo_meses: 1, valor_dinheiro: 60000, numero_inicial: 1, total_parcelas: 10 }])
ok(serie.length === 10 && serie[0].vencimento === '2027-02-10' && serie[9].vencimento === '2027-11-10' && serie[9].numero === 10 && serie.every((p) => p.valor_dinheiro === 60000 && p.total_parcelas === 10), 'série: "10 mensais de 60.000, dia 10" vira 10 parcelas de 02/2027 a 11/2027')
const s31 = expandirSeries([{ quantidade: 3, tipo: 'mensal', primeiro_vencimento: '2027-01-31', dia: 31, valor_dinheiro: 1 }])
ok(s31.map((p) => p.vencimento).join(',') === '2027-01-31,2027-02-28,2027-03-31', 'série: dia 31 em mês curto cai no último dia do mês')
ok(expandirSeries([{ quantidade: 5, primeiro_vencimento: null }]).length === 0 && expandirSeries([{ quantidade: 100000, primeiro_vencimento: '2027-01-01' }]).length === 600, 'série: sem data não expande; teto de 600 parcelas')
const misto = normalizarLeitura({ series_parcelas: [{ quantidade: 2, tipo: 'mensal', primeiro_vencimento: '2027-03-10', valor_dinheiro: 5 }], parcelas: [{ numero: 1, tipo: 'entrada', vencimento: '2027-01-10', valor_dinheiro: 9 }] })
ok(misto.parcelas.length === 3 && misto.parcelas[0].tipo === 'entrada' && misto.parcelas[2].vencimento === '2027-04-10', 'normalizar: parcelas avulsas + série expandida, em ordem de vencimento')
const jp = normalizarLeitura(juntarPartes(
  { valores: { total: { valor: 10 }, parte_dinheiro: { valor: { valor: 10 } } }, alertas: [{ severidade: 'info', descricao: 'A' }], parcelas: [] },
  { series_parcelas: [{ quantidade: 2, primeiro_vencimento: '2027-01-05', valor_dinheiro: 5 }], obrigacoes: [{ lado: 'nossa', tipo: 'medicao', descricao: 'medir' }], alertas: [{ severidade: 'info', descricao: 'A' }, { severidade: 'atencao', descricao: 'B' }] }))
ok(jp.valores.total.valor === 10 && jp.parcelas.length === 2 && jp.obrigacoes.length === 1 && jp.alertas.filter((a) => a.descricao === 'A').length === 1 && jp.alertas.some((a) => a.descricao === 'B') && !jp.alertas.some((a) => /parcelas em dinheiro somam/.test(a.descricao)), 'duas partes: junta contrato (parte 1) + parcelas/obrigações (parte 2), confere a soma no contrato inteiro, alertas sem repetir')
const ev = lerEventosStream([
  'data: {"type":"message_start","message":{"usage":{"input_tokens":1000,"output_tokens":1}}}',
  'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"{\\"a\\":"}}', 'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"1}"}}',
  'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":24000}}'], { texto: '', stop: null, entrada: 0, saida: 0 })
ok(ev.texto === '{"a":1}' && ev.stop === 'max_tokens' && ev.entrada === 1000 && ev.saida === 24000, 'streaming: junta o texto, lê o motivo de parada e o uso (custo mesmo quando corta)')
ok(rota.includes('stream: true') && /MAX_TOKENS_SAIDA = 24000/.test(rota), 'rota: streaming e até 24.000 tokens por chamada')
ok(rota.includes("proxima: 'parte1'") && rota.includes("proxima: 'parte2'") && rota.includes('juntarPartes('), 'rota: contrato que corta segue sozinho para a leitura em duas partes')
ok(rota.includes('O contrato é longo demais para ler de uma vez.') && !/cortad[ao][^\n]*Tente de novo/i.test(rota), 'rota: corte explica o motivo (não manda só "tente de novo")')
ok(rota.includes('custoReal: custo') && rota.includes('custo: custoAcum'), 'rota: o gasto da leitura cortada é registrado')
const prompt = readFileSync('src/lib/permutas/promptLeituraContrato.ts', 'utf8')
ok(prompt.includes('series_parcelas') && prompt.includes('MÁXIMO 25 palavras') && prompt.includes('PARTE 2 DE 2'), 'prompt: saída compacta (séries), citação curta e as duas partes')

console.log(falhas ? `\n${falhas} falha(s) — leitor de contrato de permuta` : '\nleitor de contrato de permuta: tudo ok')
process.exit(falhas ? 1 : 0)
