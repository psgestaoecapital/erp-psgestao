// Gates AFETADOS pela PR (Eng. Chefe 11/12, main vermelha ~14 h). Desde 22/10 a suíte `gates` roda só na main
// (pós-merge, informativa), para não saturar os runners. Efeito colateral: uma PR que muda um arquivo que um gate LÊ
// (ex.: a #8620 trocou md→lg na barra do Hub e o check-hub-subnav-sem-corte, que lê esse layout, não rodou na PR)
// publica e deixa a main vermelha — e todo merge seguinte herda o vermelho sem ninguém ver.
//
// Aqui, no build-pr (job que JÁ existe e que a fila exige), rodamos só os gates cujo texto CITA um arquivo que a PR
// alterou (caminho literal, com ou sem extensão — cobre readFileSync e import de ../../src/...), mais o próprio gate
// alterado pela PR. Só gates ESTÁTICOS: gate que abre processo (git, simulação da fila com gh falso) é lento e depende
// de histórico — esse continua só na main. Puro e sem efeitos: recebe a lista de gates (nome + fonte) e os arquivos.

export type Gate = { nome: string; fonte: string }

export const MAX_AFETADOS = 40 // teto de segurança: acima disso a PR é ampla demais; a main cobre o resto

/** gate abre processo filho (git, tsx, bash, gh falso)? então não é "rápido e estático" */
export function abreProcesso(fonte: string): boolean {
  // pelo IMPORT do child_process (texto de teste citando "execSync(" não conta)
  return /from\s+['"](node:)?child_process['"]/.test(fonte) || /require\(\s*['"](node:)?child_process['"]\s*\)/.test(fonte)
}

function semExt(p: string): string {
  return p.replace(/\.(tsx?|jsx?|mjs|cjs|sql|sh|ya?ml|json|md|css)$/, '')
}

/** o gate cita este arquivo? (caminho completo, com ou sem extensão; import relativo ../../src/x) */
export function citaArquivo(fonte: string, arquivo: string): boolean {
  if (!arquivo) return false
  if (fonte.includes(arquivo)) return true
  const base = semExt(arquivo)
  // sem extensão só vale para código importável (src/...), e tem que terminar o caminho (aspas ou / de index)
  if (base !== arquivo && /^src\//.test(arquivo)) {
    const esc = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`${esc}(?:/index)?['"\`]`).test(fonte)) return true
  }
  return false
}

export function gatesAfetados(gates: Gate[], arquivos: string[]): { rodar: string[]; pulados: string[]; motivo: Record<string, string> } {
  const rodar: string[] = []
  const pulados: string[] = []
  const motivo: Record<string, string> = {}
  const alterados = arquivos.filter(Boolean)
  for (const g of gates) {
    const caminho = `scripts/gates/${g.nome}`
    let porque = ''
    if (alterados.includes(caminho)) porque = 'gate alterado pela PR'
    else {
      const a = alterados.find((f) => !f.startsWith('scripts/gates/') && citaArquivo(g.fonte, f))
      if (a) porque = `lê ${a}`
    }
    if (!porque) continue
    if (abreProcesso(g.fonte)) { pulados.push(g.nome); motivo[g.nome] = `${porque} (abre processo — só na main)`; continue }
    rodar.push(g.nome); motivo[g.nome] = porque
  }
  rodar.sort()
  if (rodar.length > MAX_AFETADOS) {
    for (const n of rodar.slice(MAX_AFETADOS)) { pulados.push(n); motivo[n] += ' (acima do teto — só na main)' }
    rodar.length = MAX_AFETADOS
  }
  return { rodar, pulados, motivo }
}
