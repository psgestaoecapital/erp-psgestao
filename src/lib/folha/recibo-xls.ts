// RH · Folha do Domínio — leitor do "Recibo de Pagamento" (.xls BIFF) por BLOCO.
// O recibo do Domínio NÃO é a planilha "Encargos da Empresa" (colunas fixas, 1 linha
// por pessoa): é um documento EMPILHADO — cada funcionário ocupa ~20 linhas, com
// cabeçalho da pessoa, rubricas (uma por linha), totais, líquido e rodapé de bases,
// e a página repete a MESMA via 2x (às vezes mais). Aqui só se transforma as linhas
// (array-de-arrays do SheetJS, após repararWorkbookDominio) em ReciboFuncionario[],
// reaproveitando o NÚCLEO puro (conferência aritmética, dedup da 2ª via, referência
// de horas) de ./recibo-pdf. Sem rede, sem banco, sem PII bancária (LGPD): a linha de
// banco/agência/conta é usada só para achar o líquido (col 40) e NUNCA é guardada.
//
// Layout provado no arquivo real (Frioeste 11/2026) e no fixture sintético do gate.
// Âncoras (colunas 0-based), por bloco:
//   • cabeçalho da pessoa: col3="Código" e col9~="Nome do Funcionário";
//   • linha de dados   (seguinte): matrícula col1 · nome col9 · CBO col28 · depto col37 · filial col46;
//   • linha do cargo   (seguinte): cargo col9 · "Admissão:" col31 · data (serial) col42;
//   • cabeçalho rubricas: col1="Código" e col6="Descrição" (col28 "Vencimentos", col40 "Descontos");
//   • rubricas: código col1 · descrição col6 · referência col22 · vencimento col28 · desconto col40,
//     até a linha-rótulo que contém "Total de Vencimentos";
//   • totais: 1ª linha após o rótulo com número/máscara em col28/col40 → venc col28 · desc col40;
//   • líquido: col40 da linha imediatamente anterior ao rótulo "Valor Líquido" (linha "conta salário");
//   • rodapé: linha após "Salário Base" → base col1 · sal.contr.INSS col11 · base FGTS col15 ·
//     FGTS do mês col23 · base IRRF col30 · faixa IRRF col44.
// Totais mascarados ("*********") → sem valor (null); as rubricas ainda são lidas e o
// recibo não quebra (a conferência apenas não fecha e ele cai em "para revisar").
import { type ReciboFuncionario, type ReciboVerba, dedupVias, parseReferenciaHoras } from './recibo-pdf'

const MESES: Record<string, number> = {
  janeiro: 1, fevereiro: 2, marco: 3, 'março': 3, abril: 4, maio: 5, junho: 6,
  julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
}

const norm = (v: unknown): string =>
  String(v ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const cell = (r: unknown[], c: number): unknown => (Array.isArray(r) ? r[c] : undefined)
const stxt = (v: unknown): string => String(v ?? '').trim()

function ehMascarado(v: unknown): boolean {
  const s = String(v ?? '').trim()
  return s.length > 0 && /^\*+$/.test(s)
}

// Converte célula em número; máscara "*****" / vazio / não-numérico → null.
function num(v: unknown): number | null {
  if (typeof v === 'number') return isFinite(v) ? v : null
  const s = String(v ?? '').trim()
  if (!s || s === '-' || ehMascarado(s)) return null
  let x = s.replace(/[R$\s]/g, '')
  if (x.includes(',') && x.includes('.')) x = x.replace(/\./g, '').replace(',', '.')
  else if (x.includes(',')) x = x.replace(',', '.')
  const n = parseFloat(x)
  return isNaN(n) ? null : n
}

// Serial de data do Excel (base 1899-12-30) → ISO YYYY-MM-DD. Texto ISO passa direto.
function serialParaISO(v: unknown): string | null {
  if (v == null || v === '') return null
  if (typeof v === 'number' && isFinite(v) && v > 0) {
    const ms = Math.round((v - 25569) * 86400000) // 25569 = dias entre 1899-12-30 e 1970-01-01
    const d = new Date(ms)
    if (isNaN(d.getTime())) return null
    return d.toISOString().slice(0, 10)
  }
  const s = String(v).trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (m) return s
  m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s) // dd/mm/yyyy
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  return null
}

function ehCabecalhoPessoa(r: unknown[]): boolean {
  return norm(cell(r, 3)) === 'codigo' && norm(cell(r, 9)).includes('nome do funcionario')
}
function ehCabecalhoRubricas(r: unknown[]): boolean {
  return norm(cell(r, 1)) === 'codigo' && norm(cell(r, 6)) === 'descricao'
}
function ehMatricula(v: unknown): boolean {
  if (typeof v === 'number') return Number.isInteger(v) && v > 0
  return /^\d+$/.test(String(v ?? '').trim())
}
const contem = (r: unknown[], re: RegExp): boolean =>
  Array.isArray(r) && r.some((c) => re.test(norm(c)))

// Detecta se o arquivo é o RECIBO DE PAGAMENTO (empilhado, por bloco) e não a
// planilha "Encargos da Empresa" (colunas fixas): basta achar o cabeçalho da pessoa.
export function pareceRecibo(rows: unknown[][]): boolean {
  for (let i = 0; i < rows.length; i++) if (Array.isArray(rows[i]) && ehCabecalhoPessoa(rows[i])) return true
  return false
}

export type RecibosXls = {
  competencia: string | null // YYYY-MM-01
  cnpj: string | null
  empresa: string | null
  recibos: ReciboMes[]         // já dedup (2ª via removida) e somado entre seções
  brutos: number               // nº de blocos lidos antes do dedup
  secoes: string[]             // seções encontradas no arquivo (Folha Mensal, 13º Salário…)
}

function metadados(rows: unknown[][]): { competencia: string | null; cnpj: string | null; empresa: string | null } {
  let competencia: string | null = null, cnpj: string | null = null, empresa: string | null = null
  for (const r of rows.slice(0, 6)) {
    if (!Array.isArray(r)) continue
    if (!empresa) { const e = stxt(cell(r, 2)); if (e && !/cnpj/i.test(e) && !/mensalista/i.test(e)) empresa = e }
    for (const c of r) {
      const s = stxt(c)
      if (!cnpj) { const d = s.replace(/\D/g, ''); if (d.length === 14) cnpj = d }
      if (!competencia) {
        const m = /^([a-zç]+)\s+de\s+(\d{4})$/i.exec(norm(s).replace(/\s+/g, ' '))
        if (m && MESES[m[1]]) competencia = `${m[2]}-${String(MESES[m[1]]).padStart(2, '0')}-01`
      }
    }
  }
  return { competencia, cnpj, empresa }
}

// Lê UM bloco a partir do índice do cabeçalho da pessoa; devolve o recibo e o índice
// após o rodapé (de onde seguir). Tolerante a deslocamentos: procura cada âncora pra
// frente, dentro de uma janela, em vez de usar offsets fixos.
function lerBloco(rows: unknown[][], i0: number): { recibo: ReciboFuncionario; fim: number } | null {
  const n = rows.length
  const dados = rows[i0 + 1]
  if (!dados || !ehMatricula(cell(dados, 1))) return null
  const matricula = String(num(cell(dados, 1)) ?? stxt(cell(dados, 1)))
  const nome = stxt(cell(dados, 9))
  const cbo = stxt(cell(dados, 28)) || null
  const departamento_cod = cell(dados, 37) != null ? String(stxt(cell(dados, 37))) : null
  const filial_cod = cell(dados, 46) != null ? String(stxt(cell(dados, 46))) : null

  let cargo: string | null = null, admissao: string | null = null
  const cargoRow = rows[i0 + 2]
  if (cargoRow) {
    cargo = stxt(cell(cargoRow, 9)) || null
    if (contem(cargoRow, /admiss/)) admissao = serialParaISO(cell(cargoRow, 42))
  }

  // cabeçalho das rubricas
  let j = i0 + 2
  while (j < n && !ehCabecalhoRubricas(rows[j])) {
    if (ehCabecalhoPessoa(rows[j])) return null // nunca atravessa o próximo bloco
    j++
  }
  if (j >= n) return null
  const verbas: ReciboVerba[] = []
  let k = j + 1
  for (; k < n; k++) {
    const r = rows[k]
    if (contem(r, /total de vencimentos/)) break
    if (ehCabecalhoPessoa(r)) break
    const cod = cell(r, 1)
    if (cod == null || stxt(cod) === '') continue
    if (!ehMatricula(cod)) continue // ignora linhas de texto (nome da empresa etc.)
    const descricao = stxt(cell(r, 6)).replace(/\s{2,}/g, ' ')
    const referencia = stxt(cell(r, 22))
    const vencimento = num(cell(r, 28)) ?? 0
    const desconto = num(cell(r, 40)) ?? 0
    if (!descricao && vencimento === 0 && desconto === 0) continue
    verbas.push({ codigo: String(cod), descricao, referencia, referencia_horas: parseReferenciaHoras(referencia), vencimento, desconto })
  }

  // totais: 1ª linha após o rótulo "Total de Vencimentos" com número/máscara em 28/40
  let total_vencimentos: number | null = null, total_descontos: number | null = null
  let t = k + 1
  for (; t < n && t < k + 6; t++) {
    const r = rows[t]
    if (ehCabecalhoPessoa(r)) break
    const v28 = cell(r, 28), v40 = cell(r, 40)
    const has = (x: unknown) => typeof x === 'number' || ehMascarado(x)
    if (has(v28) || has(v40)) { total_vencimentos = num(v28); total_descontos = num(v40); break }
  }

  // líquido: col40 da linha anterior ao rótulo "Valor Líquido" (linha conta-salário).
  let liquido: number | null = null
  let fimBusca = Math.min(n, (t > 0 ? t : k) + 12)
  for (let u = (t > 0 ? t : k); u < fimBusca; u++) {
    if (ehCabecalhoPessoa(rows[u])) break
    if (contem(rows[u], /valor liquido/)) {
      for (let p = u - 1; p > (t > 0 ? t : k) - 2 && p >= 0; p--) {
        const c40 = cell(rows[p], 40)
        if (typeof c40 === 'number' || ehMascarado(c40)) { liquido = num(c40); break }
      }
      break
    }
  }

  // rodapé: linha após "Salário Base"
  let salario_base: number | null = null, base_inss: number | null = null
  let base_fgts: number | null = null, fgts_mes: number | null = null, base_irrf: number | null = null
  let fim = fimBusca
  for (let u = (t > 0 ? t : k); u < Math.min(n, fimBusca + 6); u++) {
    if (ehCabecalhoPessoa(rows[u])) { fim = u; break }
    if (norm(cell(rows[u], 1)) === 'salario base') {
      const r = rows[u + 1]
      if (r) {
        salario_base = num(cell(r, 1)); base_inss = num(cell(r, 11)); base_fgts = num(cell(r, 15))
        fgts_mes = num(cell(r, 23)); base_irrf = num(cell(r, 30))
      }
      fim = u + 2
      break
    }
  }

  const recibo: ReciboFuncionario = {
    matricula, nome, cbo, cargo, departamento_cod, filial_cod, admissao, tipo: 'Mensalista',
    salario_base, total_vencimentos: total_vencimentos ?? 0, total_descontos: total_descontos ?? 0,
    liquido: liquido ?? 0, base_inss, base_fgts, base_irrf, fgts_mes, verbas,
  }
  // marca quando os totais vieram mascarados (para a prévia/conferência tratar "sem valor")
  if (total_vencimentos == null && total_descontos == null) {
    ;(recibo as ReciboFuncionario & { totais_mascarados?: boolean }).totais_mascarados = true
  }
  return { recibo, fim }
}

// Seção do cálculo (Domínio, linha "CNPJ:" col 34): "Folha Mensal", "13º Salário",
// "Adiantamento 13º". Normalizada para um rótulo canônico.
export function normalizarSecao(v: unknown): string | null {
  const s = norm(v)
  if (!s) return null
  if (/adiant/.test(s) && /13/.test(s)) return 'Adiantamento 13º'
  if (/13/.test(s) || /decimo terceiro/.test(s)) return '13º Salário'
  if (/folha mensal/.test(s)) return 'Folha Mensal'
  if (/complementar/.test(s)) return 'Complementar'
  if (/ferias/.test(s)) return 'Férias'
  return null
}
function secaoDaLinha(r: unknown[]): string | null {
  if (!Array.isArray(r) || !/^cnpj/.test(norm(cell(r, 2)))) return null
  return normalizarSecao(cell(r, 34))
}

export type TotaisSecao = {
  total_vencimentos: number | null; total_descontos: number | null; liquido: number | null
  base_inss: number | null; base_fgts: number | null; base_irrf: number | null; fgts_mes: number | null
  salario_base: number | null
}
/** Recibo do mês por funcionário, já SOMADO entre seções (Folha Mensal + 13º + Adiantamento 13º). */
export type ReciboMes = Omit<ReciboFuncionario, 'verbas'> & {
  secoes: Record<string, TotaisSecao>       // totais por seção (base do merge no banco)
  verbas: (ReciboFuncionario['verbas'][number] & { secao: string })[]
  totais_mascarados?: boolean
}

const soma = (a: number | null, b: number | null): number | null => (a == null && b == null ? null : (a ?? 0) + (b ?? 0))
const r2 = (n: number | null): number | null => (n == null ? null : Math.round(n * 100) / 100)

/**
 * Item 9: dedup por matrícula+SEÇÃO (2ª via) e SOMA no mês entre seções — nunca sobrescreve.
 * O salário base é o da Folha Mensal (o 13º repete a mesma base); se só houver 13º, usa o dela.
 */
export function somarSecoes(porSecao: Map<string, ReciboFuncionario[]>): ReciboMes[] {
  const out = new Map<string, ReciboMes>()
  const ordem = ['Folha Mensal', ...[...porSecao.keys()].filter((k) => k !== 'Folha Mensal')]
  for (const secao of ordem) {
    const lista = porSecao.get(secao)
    if (!lista) continue
    for (const f of dedupVias(lista)) {
      const masc = (f as { totais_mascarados?: boolean }).totais_mascarados === true
      const t: TotaisSecao = {
        total_vencimentos: masc ? null : f.total_vencimentos, total_descontos: masc ? null : f.total_descontos,
        liquido: masc ? null : f.liquido, base_inss: f.base_inss, base_fgts: f.base_fgts, base_irrf: f.base_irrf,
        fgts_mes: f.fgts_mes, salario_base: f.salario_base,
      }
      const vs = f.verbas.map((v) => ({ ...v, secao }))
      const ex = out.get(f.matricula)
      if (!ex) {
        const novo: ReciboMes = { ...f, secoes: { [secao]: t }, verbas: vs }
        if (masc) novo.totais_mascarados = true
        out.set(f.matricula, novo)
        continue
      }
      ex.secoes[secao] = t
      ex.verbas = [...ex.verbas, ...vs]
      if (!masc) {
        ex.total_vencimentos = r2((ex.totais_mascarados ? 0 : ex.total_vencimentos) + f.total_vencimentos)!
        ex.total_descontos = r2((ex.totais_mascarados ? 0 : ex.total_descontos) + f.total_descontos)!
        ex.liquido = r2((ex.totais_mascarados ? 0 : ex.liquido) + f.liquido)!
        delete ex.totais_mascarados
      }
      ex.fgts_mes = r2(soma(ex.fgts_mes, f.fgts_mes)); ex.base_inss = r2(soma(ex.base_inss, f.base_inss))
      ex.base_fgts = r2(soma(ex.base_fgts, f.base_fgts)); ex.base_irrf = r2(soma(ex.base_irrf, f.base_irrf))
      if (ex.salario_base == null) ex.salario_base = f.salario_base
      ex.cbo = ex.cbo || f.cbo; ex.cargo = ex.cargo || f.cargo; ex.admissao = ex.admissao || f.admissao
    }
  }
  return [...out.values()]
}

export function parseRecibosXls(rows: unknown[][]): RecibosXls {
  const { competencia, cnpj, empresa } = metadados(rows)
  const porSecao = new Map<string, ReciboFuncionario[]>()
  let secaoAtual = 'Folha Mensal'
  let brutos = 0
  let i = 0
  const n = rows.length
  while (i < n) {
    const sec = secaoDaLinha(rows[i])
    if (sec) secaoAtual = sec
    if (ehCabecalhoPessoa(rows[i])) {
      const b = lerBloco(rows, i)
      if (b) {
        brutos++
        const l = porSecao.get(secaoAtual) ?? []
        l.push(b.recibo); porSecao.set(secaoAtual, l)
        // a seção pode mudar dentro da janela lida pelo bloco (página nova): reavalia as linhas puladas
        for (let u = i + 1; u < Math.max(b.fim, i + 1) && u < n; u++) { const s2 = secaoDaLinha(rows[u]); if (s2) secaoAtual = s2 }
        i = Math.max(b.fim, i + 1); continue
      }
    }
    i++
  }
  const recibos = somarSecoes(porSecao)
  return { competencia, cnpj, empresa, recibos, brutos, secoes: [...porSecao.keys()] }
}

/** Linha do recibo no formato de fn_rh_folha_recibo_gravar (sem dado bancário — LGPD). */
export type LinhaReciboRpc = {
  matricula: number; nome: string; cbo: string | null; cargo: string | null
  departamento_cod: string | null; filial_cod: string | null; admissao: string | null; tipo: string | null
  salario_base: number | null; secoes: Record<string, TotaisSecao>
  verbas: { codigo: string; descricao: string; valor: number; tipo: 'provento' | 'desconto'; referencia: string | null; referencia_horas: number | null; secao: string }[]
}
export function linhasParaGravar(recibos: ReciboMes[]): LinhaReciboRpc[] {
  return recibos
    .map((f) => ({
      matricula: Number(String(f.matricula).replace(/\D/g, '')), nome: f.nome, cbo: f.cbo, cargo: f.cargo,
      departamento_cod: f.departamento_cod, filial_cod: f.filial_cod, admissao: f.admissao, tipo: f.tipo,
      salario_base: f.salario_base, secoes: f.secoes,
      verbas: f.verbas.map((v) => {
        const prov = (v.vencimento ?? 0) > 0
        return {
          codigo: v.codigo, descricao: v.descricao, valor: prov ? v.vencimento : v.desconto,
          tipo: prov ? 'provento' as const : 'desconto' as const,
          referencia: v.referencia || null, referencia_horas: v.referencia_horas, secao: v.secao,
        }
      }),
    }))
    .filter((x) => Number.isFinite(x.matricula) && x.matricula > 0)
}
