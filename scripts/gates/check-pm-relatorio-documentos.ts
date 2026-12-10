// Gate · P&M Relatório de Documentos. Sem rede: regras puras + tela só leitura (nada gravado no financeiro).
import { readFileSync } from 'node:fs'
import { COLUNAS, MAX_COLUNAS, alinhamentoColuna, colunasValidas, deContrato, dePropostas, filtrarDocs, linhasCsv, totais, valorCelula } from '../../src/lib/pm/relatorioDocumentos'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

ok(MAX_COLUNAS === 25 && COLUNAS.length === MAX_COLUNAS, 'catálogo com 25 colunas (tela × PDF × Excel)')
ok(colunasValidas(['x', 'valor', 'valor']).join() === 'valor' && colunasValidas([]).length === 7, 'colunas: ignora desconhecida/repetida, vazio = padrão')
ok(colunasValidas(COLUNAS.map((c) => c.chave as string).concat(['valor'])).length <= MAX_COLUNAS, 'colunas: no máximo 25')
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
ok(alinhamentoColuna('valor') === 'right' && alinhamentoColuna('desconto_pct') === 'right' && alinhamentoColuna('cliente') === 'left', 'alinhamento: moeda/num/pct à direita')
const tela = readFileSync('src/app/dashboard/pm/relatorio-documentos/page.tsx', 'utf8')
ok(!/\.(insert|update|delete|upsert)\(/.test(tela) && !/rpc\(/.test(tela), 'tela só lê (nada lançado)')
ok(/company_id/.test(tela), 'consultas por empresa')
if (falhas) process.exit(1)
