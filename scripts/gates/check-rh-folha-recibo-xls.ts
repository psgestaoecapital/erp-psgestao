// Gate (CEO 04/12; ampliado na #7672 · Eng. Chefe 04/12 11h25) — leitor do RECIBO DE PAGAMENTO
// do Domínio em .xls (por BLOCO) + carga do ano (seções somadas, gravação por RPC, lote).
// Prova, sem rede e sem banco, que parseRecibosXls (src/lib/folha/recibo-xls.ts):
//   • detecta blocos empilhados e extrai matrícula/nome/CBO/cargo/admissão/totais/bases;
//   • tira a 2ª via (dedup) mesmo com mais de 2 cópias;
//   • lê as verbas e a referência em horas;
//   • fecha a conferência aritmética (reaproveita o núcleo #7548);
//   • trata totais mascarados ("*********") como SEM VALOR (não quebra);
//   • SEÇÕES (Folha Mensal + 13º Salário) com a mesma matrícula: dedup por matrícula+seção e SOMA;
//   • a linha da RPC (linhasParaGravar) leva totais por seção e verbas com a seção, sem dado bancário;
//   • a migration/rota/tela cumprem os itens 1–9 (custo estimado, sem filtro de origem, mascarado,
//     ficha por pessoa com EXCEPTION, folha_aplicada_em, 1 arquivo por request, aplicar no fim).
// Dados 100% SINTÉTICOS (nomes fictícios, sem CPF) — NUNCA o arquivo real da Frioeste
// (LGPD). Os números do funcionário 9001 espelham o gabarito do bloco real provado
// (mat 28: venc 4.855,77 · desc 460,22 · líq 4.395,55 · base 4.042,13 · FGTS 376,09).
import { readFileSync } from 'fs'
import { linhasParaGravar, parseRecibosXls } from '../../src/lib/folha/recibo-xls'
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
function via(f: Func, primeiro: boolean, secao = 'Folha Mensal'): unknown[][] {
  const L: unknown[][] = []
  const row = (pairs: [number, unknown][]): void => {
    const r: unknown[] = []
    for (const [c, v] of pairs) r[c] = v
    L.push(r)
  }
  // metadados só no 1º bloco do arquivo (como no recibo real)
  if (primeiro) {
    row([[2, 'EMPRESA SINTETICA LTDA']])
    row([[2, 'CNPJ:'], [8, '00000000000191'], [34, secao]])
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

function montar(funcs: Func[], secao = 'Folha Mensal'): unknown[][] {
  const out: unknown[][] = []
  let primeiro = true
  for (const f of funcs) {
    for (let v = 0; v < f.vias; v++) { out.push(...via(f, primeiro, secao)); primeiro = false }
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
// 9002 — espelha o 2º gabarito da spec (2 vias): insalubridade (verba 16) e noturno (verba 26).
const f9002: Func = {
  mat: 9002, nome: 'FUNCIONARIO SINTETICO DOIS', cargo: 'AUXILIAR DE PRODUCAO',
  cbo: '784205', depto: '3', filial: '1', admSerial: 43831, // 2020-01-01
  verbas: [
    { cod: 1, desc: 'HORAS NORMAIS', ref: '220:00', venc: 2827.60, desc_v: 0 },
    { cod: 16, desc: 'INSALUBRIDADE', ref: '20,00', venc: 303.60, desc_v: 0 },
    { cod: 26, desc: 'ADICIONAL NOTURNO', ref: '35:00', venc: 151.69, desc_v: 0 },
    { cod: 900, desc: 'I.N.S.S', ref: '', venc: 0, desc_v: 297.80 },
  ],
  totVenc: 3282.89, totDesc: 297.80, liq: 2985.09,
  base: 2827.60, baseInss: 3282.89, baseFgts: 3265.50, fgtsMes: 261.24, baseIrrf: 2985.09, vias: 2,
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
ok(conferirRecibo(b).ok, 'conferência aritmética fecha para 9002 (4 verbas)')

// 6) masked: 9003 vem sem valor (totais null), não quebra, verbas ainda lidas
const c = r.recibos.find((x) => x.matricula === '9003')!
ok((c as { totais_mascarados?: boolean }).totais_mascarados === true, 'recibo mascarado é sinalizado (totais_mascarados)')
ok(c.verbas.length === 2, 'verbas do recibo mascarado ainda são lidas')
ok(c.salario_base === 2000, 'salário base do recibo mascarado (rodapé não mascarado) é lido')

// 7) somatórios conferem (9003 mascarado entra como 0 nos totais)
const sVenc = brl(r.recibos.reduce((s, x) => s + x.total_vencimentos, 0))
const sBase = brl(r.recibos.reduce((s, x) => s + (x.salario_base || 0), 0))
ok(sVenc === brl(4855.77 + 3282.89), `Σ vencimentos = ${sVenc} (9003 mascarado = 0)`)
ok(sBase === brl(4042.13 + 2827.60 + 2000.00), `Σ salário base = ${sBase}`)
ok(brl(b.total_vencimentos) === 3282.89 && brl(b.total_descontos) === 297.80 && brl(b.liquido) === 2985.09,
  `9002: 3.282,89 / 297,80 / 2.985,09 → ${b.total_vencimentos} / ${b.total_descontos} / ${b.liquido}`)
ok(brl(b.salario_base!) === 2827.60 && brl(b.fgts_mes!) === 261.24, `9002: base 2.827,60 · FGTS 261,24`)
ok(b.verbas.some((v) => v.codigo === '16') && b.verbas.some((v) => v.codigo === '26'), '9002: verbas 16 (insalubridade) e 26 (noturno) lidas')
ok(r.secoes.join(',') === 'Folha Mensal', `seção lida da linha CNPJ col 34 → ${r.secoes.join(',')}`)

// 8) SEÇÕES (item 9): Folha Mensal + 13º Salário no MESMO arquivo, mesmas matrículas → SOMA.
const f9001_13: Func = {
  ...f9001, verbas: [
    { cod: 70, desc: '13 SALARIO INTEGRAL', ref: '12/12', venc: 2000.00, desc_v: 0 },
    { cod: 900, desc: 'I.N.S.S 13', ref: '', venc: 0, desc_v: 150.00 },
  ],
  totVenc: 2000.00, totDesc: 150.00, liq: 1850.00, base: 4042.13, baseInss: 2000.00, baseFgts: 2000.00, fgtsMes: 160.00, baseIrrf: 1850.00, vias: 2,
}
const rowsSec = [...montar([f9001, f9002]), ...montar([f9001_13], '13º Salário')]
const rs = parseRecibosXls(rowsSec)
ok(rs.secoes.join(',') === 'Folha Mensal,13º Salário', `duas seções lidas → ${rs.secoes.join(',')}`)
ok(rs.recibos.length === 2, `dedup por matrícula+seção e soma: 2 pessoas (não 3) → ${rs.recibos.length}`)
const s1 = rs.recibos.find((x) => x.matricula === '9001')!
ok(brl(s1.total_vencimentos) === brl(4855.77 + 2000), `9001 vencimentos SOMADOS (mensal + 13º) → ${s1.total_vencimentos}`)
ok(brl(s1.liquido) === brl(4395.55 + 1850), `9001 líquido SOMADO → ${s1.liquido}`)
ok(brl(s1.fgts_mes!) === brl(376.09 + 160), `9001 FGTS SOMADO → ${s1.fgts_mes}`)
ok(brl(s1.salario_base!) === 4042.13, `9001 salário base NÃO soma (é o da Folha Mensal) → ${s1.salario_base}`)
ok(Object.keys(s1.secoes).join(',') === 'Folha Mensal,13º Salário', '9001 guarda os totais por seção')
ok(s1.verbas.filter((v) => v.secao === '13º Salário').length === 2, '9001 verbas do 13º marcadas com a seção')

// 9) linha da RPC (fn_rh_folha_recibo_gravar): matrícula numérica, seções, verbas com seção; sem banco/conta.
const lr = linhasParaGravar(rs.recibos)
const l1 = lr.find((x) => x.matricula === 9001)!
ok(lr.length === 2 && typeof l1.matricula === 'number', 'linhasParaGravar: 2 linhas, matrícula numérica')
ok(l1.verbas.some((v) => v.secao === '13º Salário' && v.tipo === 'provento' && v.valor === 2000), 'verba do 13º vai com seção/tipo/valor')
ok(!/conta|agencia|agência|banco/i.test(JSON.stringify(lr)), 'LGPD: nenhuma linha da RPC leva banco/agência/conta')
const lm = linhasParaGravar(r.recibos).find((x) => x.matricula === 9003)!
ok(lm.secoes['Folha Mensal'].total_vencimentos === null, '9003 mascarado vai com total null (sem valor), não 0')

// 10) contrato estático da migration/rota/tela (itens 1–9 da spec).
const mig = readFileSync('supabase/migrations/20261206030000_rh_folha_recibo_aplicar.sql', 'utf8')
const fnGravar = mig.slice(mig.indexOf('FUNCTION public.fn_rh_folha_recibo_gravar'), mig.indexOf('FUNCTION public.fn_rh_folha_aplicar'))
const fnAplicar = mig.slice(mig.indexOf('FUNCTION public.fn_rh_folha_aplicar'))
ok(/ADD COLUMN IF NOT EXISTS custo_estimado boolean/.test(mig) && /ADD COLUMN IF NOT EXISTS folha_aplicada_em date/.test(mig), 'colunas novas custo_estimado e folha_aplicada_em (aditivas)')
ok(!/\bDROP\b|\bTRUNCATE\b/i.test(mig), 'migration aditiva: sem DROP/TRUNCATE')
for (const [nome, corpo] of [['fn_rh_folha_recibo_gravar', fnGravar], ['fn_rh_folha_aplicar', fnAplicar]] as const) {
  ok(/SECURITY DEFINER/.test(corpo) && /fn__guarda_empresa\(p_company_id\)/.test(corpo) && /fn__mao_obra_exige_gestor\(p_company_id\)/.test(corpo), `${nome}: SECURITY DEFINER + guarda de empresa + gestor`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${nome}\\([^)]*\\) FROM anon, PUBLIC`).test(mig) && new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${nome}\\([^)]*\\) TO authenticated`).test(mig), `${nome}: REVOKE anon/PUBLIC + GRANT authenticated`)
}
ok(!/DELETE\s+FROM/i.test(fnGravar.replace(/--.*$/gm, '')), 'RD-30: gravar não apaga verba (zera e atualiza em vez de DELETE)')
ok(/ON CONFLICT \(company_id, matricula, competencia\) DO UPDATE SET/.test(fnGravar), 'item 1: INSERT … ON CONFLICT DO UPDATE de colunas explícitas')
ok(/36\.8/.test(fnGravar) && /rh_parametro_custo/.test(fnGravar), 'item 1: INSS patronal estimado por rh_parametro_custo, 36,8% provisório')
ok(/v_pct - 8/.test(fnGravar) && !/v_fgts, 0\) \+ COALESCE\(v_venc, 0\) \* v_pct/.test(fnGravar), 'item 1: FGTS não entra em dobro (encargos_pct já inclui 8% de FGTS)')
ok(/CASE WHEN v_tem_real THEN fc\.total_geral/.test(fnGravar) && /CASE WHEN v_tem_real THEN fc\.remuneracao/.test(fnGravar), 'item 1: linha com Encargos não tem remuneracao/total_geral tocados')
ok(!/origem\s*=\s*'pdf_leitor'/.test(fnAplicar.slice(0, fnAplicar.indexOf('LOOP'))) && /salario_base IS NOT NULL OR total_vencimentos IS NOT NULL/.test(fnAplicar), 'item 2: aplicar não filtra por origem')
ok(/COALESCE\(NULLIF\(l->>'salario_base', ''\)::numeric, ex\.salario_base\)/.test(fnGravar) && /salario_base\s*=\s*COALESCE\(fc\.salario_base, salario_base\)/.test(fnAplicar), 'item 3: salário base = COALESCE(novo, atual)')
ok(/'mascarados', arr_mascarados/.test(fnAplicar), "item 3: retorno traz 'mascarados'")
ok(/BEGIN\s+PERFORM public\.fn_mao_obra_ficha_salvar[\s\S]*?EXCEPTION WHEN OTHERS THEN\s+arr_falhas/.test(fnAplicar), "item 4: ficha por pessoa em BEGIN…EXCEPTION → 'falhas'")
ok(/'subtipo', 'noturno'/.test(fnAplicar) && /'26'/.test(fnAplicar), 'item 4: adicional noturno (verba 26) vira componente {adicional, noturno}')
ok(/p_competencia < v_cf\.folha_aplicada_em/.test(fnAplicar) && /folha_aplicada_em = p_competencia/.test(fnAplicar), 'item 7: cadastro só pelo mês mais recente (folha_aplicada_em)')
ok(/v_cf\.id IS NULL THEN[\s\S]{0,200}IF v_prolabore THEN n_prolabore/.test(fnAplicar), 'pró-labore sem cadastro é pulado (não vira ficha CLT)')
ok(!/inativ|ativo\s*=\s*false/i.test(fnAplicar.replace(/--.*$/gm, '')), 'nunca inativa ninguém')
const rota = readFileSync('src/app/api/industrial/folha/upload/route.ts', 'utf8')
ok(/fn_rh_folha_recibo_gravar/.test(rota) && !/from\('folha_competencia'\)\s*\.upsert\(compRows[^)]*\)[\s\S]{0,40}pdf_leitor/.test(rota), 'rota grava o recibo pela RPC (como o usuário)')
ok(/acao === 'aplicar'/.test(rota) && /form\.get\('aplicar'\)/.test(rota), 'rota: aplicar=false no lote e acao=aplicar no fim')
ok(/custo_estimado: false/.test(rota), 'Encargos desmarca o custo estimado')
const tela = readFileSync('src/app/dashboard/industrial/folha/CargaAno.tsx', 'utf8')
ok(/multiple/.test(tela) && /for \(const it of fila\)/.test(tela) && /localeCompare/.test(tela), 'tela: vários arquivos, 1 por request, do mais antigo ao mais novo')
ok(/repetido/.test(tela) && /faltando/.test(tela) && /Confirmar tudo/.test(tela) && /Confirmar mês/.test(tela), 'tela: repetido, mês faltando, Confirmar tudo e por mês')

if (falhas > 0) { console.error(`\ncheck-rh-folha-recibo-xls: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-rh-folha-recibo-xls: OK')
