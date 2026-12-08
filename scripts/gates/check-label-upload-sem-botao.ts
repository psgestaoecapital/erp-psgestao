// Gate · campo de upload dentro de <label> não pode ter outro controle ANTES dele (CEO 03/12, P&M › Importar pauta).
// O navegador repassa o clique num <label> ao 1º controle rotulável de dentro (button, input, select, textarea). Na tela
// de importar a pauta, o bloco todo era um <label> e o 1º controle era o botão "Baixar planilha padrão": clicar em
// "Escolher arquivo" BAIXAVA a planilha em vez de abrir o seletor. Regra: num <label> que contém <input type="file">,
// nada rotulável vem antes desse input. Sem rede, só leitura de src/**/*.tsx.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

/** Devolve as linhas (1-based) de <label> que têm um controle rotulável antes do <input type="file"> de dentro. */
export function labelsComControleAntesDoArquivo(fonte: string): number[] {
  const achados: number[] = []
  const abre = /<label\b/g
  let m: RegExpExecArray | null
  while ((m = abre.exec(fonte))) {
    const inicio = m.index + m[0].length
    const tags = /<label\b|<\/label>/g
    tags.lastIndex = inicio
    let prof = 1
    let fim = -1
    let t: RegExpExecArray | null
    while ((t = tags.exec(fonte))) {
      prof += t[0] === '<label' ? 1 : -1
      if (prof === 0) { fim = t.index; break }
    }
    if (fim < 0) continue
    const corpo = fonte.slice(inicio, fim)
    const posTipo = corpo.indexOf('type="file"')
    if (posTipo < 0) continue
    const antes = corpo.slice(0, corpo.lastIndexOf('<input', posTipo))
    if (/<button\b|<select\b|<textarea\b|<input\b/.test(antes)) achados.push(fonte.slice(0, m.index).split('\n').length)
  }
  return achados
}

// Casos puros: o defeito original, a correção e um rótulo comum.
ok(labelsComControleAntesDoArquivo('<label className="block"><button type="button">Baixar</button><span><input type="file" /></span></label>').length === 1,
  'bloco <label> com botão antes do arquivo → reprova (era o defeito da pauta)')
ok(labelsComControleAntesDoArquivo('<div><button type="button">Baixar</button><label><input type="file" /></label></div>').length === 0,
  'botão fora do <label> do arquivo → passa')
ok(labelsComControleAntesDoArquivo('<label><Upload /> Escolher<input type="file" className="hidden" /></label>').length === 0,
  '<label> só com o arquivo → passa')

const arquivos: string[] = []
const andar = (d: string) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    if (statSync(p).isDirectory()) andar(p)
    else if (p.endsWith('.tsx')) arquivos.push(p)
  }
}
andar('src')
const ruins: string[] = []
for (const p of arquivos) {
  const s = readFileSync(p, 'utf8')
  if (!s.includes('type="file"')) continue
  for (const l of labelsComControleAntesDoArquivo(s)) ruins.push(`${p}:${l}`)
}
ok(ruins.length === 0, `nenhum <label> de upload com controle antes do arquivo em src/ (${arquivos.length} .tsx)${ruins.length ? ': ' + ruins.join(', ') : ''}`)

const pauta = readFileSync('src/app/dashboard/pm/importar-sistema-anterior/page.tsx', 'utf8')
ok(/<label[^>]*data-testid="siga-area-arquivo"/.test(pauta), 'Importar pauta: a área tracejada é o <label> do seletor de arquivo')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
