// Gate (CEO 04/12) — leitor do RECIBO DE PAGAMENTO do Domínio em .xls (por BLOCO).
// Prova, sem rede e sem banco, que parseRecibosXls (src/lib/folha/recibo-xls.ts):
//   • detecta blocos empilhados e extrai matrícula/nome/CBO/cargo/admissão/totais/bases;
//   • tira a 2ª via (dedup) mesmo com mais de 2 cópias;
//   • lê as verbas e a referência em horas;
//   • fecha a conferência aritmética (reaproveita o núcleo #7548);
//   • trata totais mascarados ("*********") como SEM VALOR (não quebra).
// Dados 100% SINTÉTICOS (nomes fictícios, sem CPF) — NUNCA o arquivo real da Frioeste
// (LGPD). Os números do funcionário 9001 espelham o gabarito do bloco real provado
// (mat 28: venc 4.855,77 · desc 460,22 · líq 4.395,55 · base 4.042,13 · FGTS 376,09).
import { parseRecibosXls } from '../../src/lib/folha/recibo-xls'
import { conferirRecibo } from '../../src/lib/folha/recibo-pdf'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const brl = (n: number) => Math.round(n * 100) / 100

type Verba = { cod: number; desc: string; ref: string; venc: number; desc_v: number }
type Func = {
  mat: number; nome: string; cargo: string; cbo: string; depto: string; filial: string
  admSerial: number; verbas: Verba[]
  totVenc: number | string; totDesc: number | string; liq: number | string
  base: number; baseInss: number; baseFgts: number; fgtsMes: number; baseIrrf: number
  vias: number
}

// Emite as linhas (array-de-arrays) de UMA via de um funcionário, no layout provado.
function via(f: Func, primeiro: boolean): unknown[][] {
  const L: unknown[][] = []
  const row = (pairs: [number, unknown][]): void => {
    const r: unknown[] = []
    for (const [c, v] of pairs) r[c] = v
    L.push(r)
  }
  // metadados só no 1º bloco do arquivo (como no recibo real)
  if (primeiro) {
    row([[2, 'EMPRESA SINTETICA LTDA']])
    row([[8, '00000000000191'], [34, 'Folha Mensal']])
    row([[26, 'Mensalista'], [35, 'Novembro de 2026']])
  }
  row([[3, 'Código'], [9, 'Nome do Funcionário'], [28, 'CBO'], [37, 'Departamento'], [46, 'Filial']])
  row([[1, f.mat], [9, f.nome], [28, f.cbo], [37, f.depto], [46, f.filial]])
  row([[9, f.cargo], [31, 'Admissão:'], [42, f.admSerial]])
  row([[1, 'Código'], [6, 'Descrição'], [22, 'Referência'], [28, 'Vencimentos'], [40, 'Descontos']])
  for (const v of f.verbas) row([[1, v.cod], [6, v.desc], [22, v.ref], [28, v.venc], [40, v.desc_v]])
  row([[29, 'Total de Vencimentos'], [41, 'Total de Descontos']])
  row([[47, '____/____/_______']])
  row([[28, f.totVenc], [40, f.totDesc]])
  row([[6, 'conta salário'], [40, f.liq]]) // linha bancária: parser pega só o líquido (col40), descarta o resto
  row([[28, 'Valor Líquido']])
  row([[1, 'Salário Base'], [11, 'Sal. Contr. INSS'], [15, 'Base Cálc. FGTS'], [23, 'F.G.T.S do Mês'], [30, 'Base Cálc. IRRF'], [44, 'Faixa IRRF']])
  row([[1, f.base], [11, f.baseInss], [15, f.baseFgts], [23, f.fgtsMes], [30, f.baseIrrf], [44, 22.5]])
  row([]) // branco entre blocos
  return L
}

function montar(funcs: Func[]): unknown[][] {
  const out: unknown[][] = []
  let primeiro = true
  for (const f of funcs) {
    for (let v = 0; v < f.vias; v++) { out.push(...via(f, primeiro)); primeiro = false }
  }
  return out
}

// 9001 — espelha o gabarito do bloco real (2 vias). 41661 = 2014-01-22 (serial Excel).
const f9001: Func = {
  mat: 9001, nome: 'FUNCIONARIO SINTETICO UM', cargo: 'OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)',
  cbo: '862150', depto: '2', filial: '1', admSerial: 41661,
  verbas: [
    { cod: 1, desc: 'HORAS NORMAIS', ref: '220:00', venc: 4855.77, desc_v: 0 },
    { cod: 900, desc: 'I.N.S.S', ref: '', venc: 0, desc_v: 460.22 },
  ],
  totVenc: 4855.77, totDesc: 460.22, liq: 4395.55,
  base: 4042.13, baseInss: 4701.23, baseFgts: 4701.23, fgtsMes: 376.09, baseIrrf: 4205.96, vias: 2,
}
// 9002 — segundo funcionário (2 vias), números próprios.
const f9002: Func = {
  mat: 9002, nome: 'FUNCIONARIO SINTETICO DOIS', cargo: 'AUXILIAR ADMINISTRATIVO',
  cbo: '411005', depto: '3', filial: '1', admSerial: 43831, // 2020-01-01
  verbas: [
    { cod: 1, desc: 'SALARIO MENSAL', ref: '30:00', venc: 3000.00, desc_v: 0 },
    { cod: 50, desc: 'HORAS EXTRAS 50%', ref: '10:30', venc: 300.00, desc_v: 0 },
    { cod: 900, desc: 'I.N.S.S', ref: '', venc: 0, desc_v: 300.00 },
  ],
  totVenc: 3300.00, totDesc: 300.00, liq: 3000.00,
  base: 2500.00, baseInss: 3300.00, baseFgts: 3300.00, fgtsMes: 264.00, baseIrrf: 3000.00, vias: 2,
}
// 9003 — totais MASCARADOS "*********", com 4 cópias (dedup precisa cair para 1).
const f9003: Func = {
  mat: 9003, nome: 'FUNCIONARIO SINTETICO TRES', cargo: 'DIRETOR',
  cbo: '252105', depto: '1', filial: '1', admSerial: 40179, // 2009-12-31
  verbas: [
    { cod: 1, desc: 'PRO-LABORE', ref: '30:00', venc: 2000.00, desc_v: 0 },
    { cod: 900, desc: 'I.N.S.S', ref: '', venc: 0, desc_v: 200.00 },
  ],
  totVenc: '*********', totDesc: '*********', liq: '*********',
  base: 2000.00, baseInss: 2000.00, baseFgts: 2000.00, fgtsMes: 160.00, baseIrrf: 2000.00, vias: 4,
}

const rows = montar([f9001, f9002, f9003])
const r = parseRecibosXls(rows)

// 1) metadados
ok(r.competencia === '2026-11-01', `competência lida do cabeçalho (2026-11-01) → ${r.competencia}`)
ok(r.cnpj === '00000000000191', `CNPJ (14 díg) lido do cabeçalho → ${r.cnpj}`)

// 2) dedup: 2+2+4 = 8 blocos brutos → 3 recibos
ok(r.brutos === 8, `8 blocos brutos lidos (2+2+4 vias) → ${r.brutos}`)
ok(r.recibos.length === 3, `dedup da 2ª via: 3 recibos distintos → ${r.recibos.length}`)
ok(r.recibos.map((x) => x.matricula).join(',') === '9001,9002,9003', 'ordem de 1ª aparição preservada')

// 3) campos da pessoa (9001)
const a = r.recibos.find((x) => x.matricula === '9001')!
ok(a.nome === 'FUNCIONARIO SINTETICO UM', 'nome lido')
ok(a.cbo === '862150', 'CBO lido da linha de dados (col 28)')
ok(a.cargo === 'OPERADOR DE MAQUINAS E EQUIPAMENTOS(DESOSSA)', 'cargo lido')
ok(a.admissao === '2014-01-22', `admissão serial→ISO (41661 → 2014-01-22) → ${a.admissao}`)
ok(a.departamento_cod === '2' && a.filial_cod === '1', 'departamento e filial lidos')
ok(a.verbas.length === 2, '2 verbas lidas')
ok(a.verbas[0].referencia_horas === 220, `referência horas 220:00 → 220 (→ ${a.verbas[0].referencia_horas})`)

// 4) totais e bases (9001)
ok(brl(a.total_vencimentos) === 4855.77, `total vencimentos 4.855,77 → ${a.total_vencimentos}`)
ok(brl(a.total_descontos) === 460.22, `total descontos 460,22 → ${a.total_descontos}`)
ok(brl(a.liquido) === 4395.55, `líquido 4.395,55 → ${a.liquido}`)
ok(brl(a.salario_base!) === 4042.13, `salário base 4.042,13 → ${a.salario_base}`)
ok(brl(a.fgts_mes!) === 376.09, `FGTS do mês 376,09 → ${a.fgts_mes}`)

// 5) conferência aritmética fecha para 9001 e 9002
ok(conferirRecibo(a).ok, 'conferência aritmética fecha para 9001 (Σvenc=tot, Σdesc=tot, venc−desc=líq)')
const b = r.recibos.find((x) => x.matricula === '9002')!
ok(conferirRecibo(b).ok, 'conferência aritmética fecha para 9002 (3 verbas)')

// 6) masked: 9003 vem sem valor (totais null), não quebra, verbas ainda lidas
const c = r.recibos.find((x) => x.matricula === '9003')!
ok((c as { totais_mascarados?: boolean }).totais_mascarados === true, 'recibo mascarado é sinalizado (totais_mascarados)')
ok(c.verbas.length === 2, 'verbas do recibo mascarado ainda são lidas')
ok(c.salario_base === 2000, 'salário base do recibo mascarado (rodapé não mascarado) é lido')

// 7) somatórios conferem (9003 mascarado entra como 0 nos totais)
const sVenc = brl(r.recibos.reduce((s, x) => s + x.total_vencimentos, 0))
const sBase = brl(r.recibos.reduce((s, x) => s + (x.salario_base || 0), 0))
ok(sVenc === brl(4855.77 + 3300.00), `Σ vencimentos = ${sVenc} (9003 mascarado = 0)`)
ok(sBase === brl(4042.13 + 2500.00 + 2000.00), `Σ salário base = ${sBase}`)

if (falhas > 0) { console.error(`\ncheck-rh-folha-recibo-xls: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-rh-folha-recibo-xls: OK')
