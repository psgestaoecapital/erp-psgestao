// Gate · P&M Relatório de Documentos. Sem rede: regras puras + tela só leitura (nada gravado no financeiro).
import { readFileSync } from 'node:fs'
import { COLUNAS, MAX_COLUNAS, alinhamentoColuna, aplicarRealizado, colunasValidas, deContrato, dePropostas, filtrarDocs, indexarRealizado, linhasCsv, totais, valorCelula } from '../../src/lib/pm/relatorioDocumentos'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

ok(MAX_COLUNAS === 27 && COLUNAS.length === MAX_COLUNAS, 'catálogo com 27 colunas (25 do documento + 2 do realizado da GE)')
ok(colunasValidas(['x', 'valor', 'valor']).join() === 'valor' && colunasValidas([]).length === 7, 'colunas: ignora desconhecida/repetida, vazio = padrão')
ok(colunasValidas(COLUNAS.map((c) => c.chave as string).concat(['valor'])).length <= MAX_COLUNAS, 'colunas: no máximo MAX_COLUNAS')
ok(COLUNAS.filter((c) => c.chave === 'realizado_faturado' || c.chave === 'realizado_recebido').every((c) => c.tipo === 'moeda' && !c.padrao), 'realizado: 2 colunas de moeda, opcionais (fatia 2)')
ok(new Set(COLUNAS.map((c) => c.chave)).size === COLUNAS.length, 'colunas: chaves sem repetição')
const fee = deContrato({ id: 'f', tipo: 'fee', fee_mensal: 5000, valor_projeto: null, status: 'ativo', data_inicio: '2026-01-01', data_fim: null, cliente_id: 'c1', responsavel_id: 'u1' })
const orc = dePropostas({ id: 'o', numero: '12', titulo: 'Site', cliente_id: 'c2', valor_total: 1000, desconto: 100, valor_final: 900, status: 'enviada', created_at: '2026-09-10T10:00:00Z', validade_proposta: '2026-10-10', responsavel_id: null })
ok(fee.valor_a_faturar === 5000 && orc.valor_a_faturar === 900, 'valor a faturar: fee mensal; orçamento líquido do desconto')
const docs = [fee, orc]
ok(filtrarDocs(docs, { tipo: 'fee' }).length === 1 && filtrarDocs(docs, { clientes: ['c2'] }).length === 1 && filtrarDocs(docs, { de: '2026-09-01' }).length === 1 && filtrarDocs(docs, {}).length === 2, 'filtros tipo/cliente/período')
const t = totais(docs); ok(t.quantidade === 2 && t.valor === 6000 && t.aFaturar === 5900, 'totais')
const csv = linhasCsv(docs, ['tipo', 'cliente', 'valor_a_faturar'], { clientes: { c1: 'Aurora; Cia' }, responsaveis: {} }).split('\n')
ok(csv[0] === 'Tipo;Cliente;Valor a faturar' && csv[1] === 'Fee;"Aurora; Cia";5000' && csv[2] === 'Orçamento;;900', 'CSV: cabeçalho, escape e decimal (número cru, sem moeda)')
// Formatação da tela/PDF (valorCelula): moeda em BRL, derivadas e datas em pt-BR; '—' onde faltar.
const nomes = { clientes: { c1: 'Aurora' }, responsaveis: {} }
ok(valorCelula(fee, 'valor_a_faturar', nomes) === 'R$ 5.000,00', 'valorCelula: moeda em BRL')
ok(valorCelula(orc, 'desconto_pct', nomes) === '10%', 'valorCelula: desconto % derivado (100/1000)')
ok(valorCelula(orc, 'data_fim', nomes) === '10/10/2026' && valorCelula(fee, 'data_fim', nomes) === '—', 'valorCelula: data dd/mm/aaaa e vazio = —')
ok(valorCelula(orc, 'vigencia', nomes, '2026-09-20') === 'Vigente' && valorCelula(orc, 'vigencia', nomes, '2026-11-01') === 'Vencido', 'valorCelula: vigência pela data de fim')
ok(valorCelula(fee, 'cliente', nomes) === 'Aurora' && valorCelula(orc, 'cliente', nomes) === '—', 'valorCelula: cliente pelo mapa, — quando ausente')
ok(alinhamentoColuna('valor') === 'right' && alinhamentoColuna('realizado_faturado') === 'right' && alinhamentoColuna('cliente') === 'left', 'alinhamento: moeda/num/pct à direita')
// Realizado da GE (fatia 2): helpers puros casam pelo id e formatam como moeda, '—' quando sem título ligado.
{
  const idx = indexarRealizado([{ origem: 'fee', doc_id: 'f', faturado: 10500, recebido: 3500 }])
  ok(idx['f']?.faturado === 10500 && idx['f']?.recebido === 3500, 'indexarRealizado: mapa por doc_id')
  const [feeR, orcR] = aplicarRealizado([fee, orc], idx)
  ok(feeR.realizado_faturado === 10500 && feeR.realizado_recebido === 3500 && orcR.realizado_faturado === null, 'aplicarRealizado: casa pelo id; sem título = null')
  const semNbsp = (s: string) => s.replace(/ /g, ' ')
  ok(semNbsp(valorCelula(feeR, 'realizado_faturado', nomes)) === 'R$ 10.500,00' && valorCelula(orcR, 'realizado_recebido', nomes) === '—', 'valorCelula: realizado em BRL, — quando sem título')
}
const tela = readFileSync('src/app/dashboard/pm/relatorio-documentos/page.tsx', 'utf8')
ok(!/\.(insert|update|delete|upsert)\(/.test(tela), 'tela não grava (nenhum insert/update/delete/upsert no financeiro)')
// RPC só de LEITURA: a única permitida é a do realizado da GE (fn_pm_documentos_realizado).
ok([...tela.matchAll(/\.rpc\(\s*["']([^"']+)["']/g)].every((m) => m[1] === 'fn_pm_documentos_realizado'), 'RPC só a leitura do realizado (nada lançado)')
ok(/company_id/.test(tela), 'consultas por empresa')
if (falhas) process.exit(1)
