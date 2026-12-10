// Gate (req 4968ba7f · P&M-100 rodada 61/62) — META DE CARGA RÁPIDA da P&M.
//
// Fecha a 2ª metade do requisito "estado vazio + carga rápida": o estado vazio já está nas telas
// (apontamento-horas, calendario, planejamento e as de leitura); falta o alvo MENSURÁVEL de carga.
//
// A opção escolhida (rodada 61, proposta B do Eng. Chefe): "gate que reprova tela P&M com mais de N
// chamadas no carregamento". Mede, por tela da P&M, o número de IDAS AO BANCO que a página pode disparar
// (supabase.from(...) e .rpc(...)): quanto mais chamadas uma tela faz, mais lento o carregamento e mais
// round-trips o usuário espera. O número é estático (sem rede, sem Chrome), medido pela própria régua, e
// vira um TETO de NÃO-REGRESSÃO: nenhuma tela da P&M pode passar do pior caso de hoje.
//
// Medição de hoje (09/12, mesma regex desta régua), 49 telas da P&M:
//   leads 33 · propostas 30 · pauta 27 · planejamento 25 · contratos 21 · configuracoes 20 · eventos 20 · ...
//   (as 3 do estado vazio: planejamento 25, apontamento-horas 14, calendario 7)
// META INICIAL: TETO = 33 (o pior caso atual, leads). Congela a regressão hoje; a meta desce à medida que as
// telas pesadas forem batidas (batelar queries em Promise.all, remover ida redundante). Baixar o teto é
// trabalho das próximas rodadas — este é o 1º catraca.
//
// Por que TOTAL de chamadas (e não só as do 1º load): é conservador (conta tudo, inclusive handler) e à prova
// de drift — não depende de adivinhar qual useEffect roda no mount. Para a meta (não deixar a tela inchar) o
// teto no total já segura. Sem rede, sem banco: só lê os arquivos .tsx.
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const RAIZ = 'src/app/dashboard/pm'
// Teto de chamadas de dados por tela da P&M. Baixe conforme as telas forem otimizadas (nunca suba).
const TETO = 33

// supabase.from( ...  e  .rpc(  — tolera espaços/quebras de linha entre os tokens.
const RE_CHAMADA = /(?:supabase\s*\.\s*from|\.\s*rpc)\s*\(/g

function paginas(dir: string): string[] {
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...paginas(p))
    else if (e.name === 'page.tsx') out.push(p)
  }
  return out
}

if (!existsSync(RAIZ)) {
  console.log(`· aviso: ${RAIZ} não existe neste checkout — gate de carga rápida não rodou`)
  process.exit(0)
}

const telas = paginas(RAIZ)
  .map((f) => ({ f, n: (readFileSync(f, 'utf8').match(RE_CHAMADA) || []).length }))
  .sort((a, b) => b.n - a.n)

console.log(`· carga rápida P&M: ${telas.length} tela(s) medidas; teto = ${TETO} chamadas de dados`)

let falhas = 0
for (const { f, n } of telas) {
  const rel = f.replace(`${RAIZ}/`, '')
  if (n > TETO) {
    falhas++
    console.error(`✗ ${rel}: ${n} chamadas de dados (> ${TETO}) — carregamento lento; batele em Promise.all ou remova ida redundante`)
  }
}

if (falhas) {
  console.error(`\n${falhas} tela(s) da P&M acima do teto de ${TETO} chamadas de dados (meta de carga rápida, req 4968ba7f).`)
  console.error('Reduza as idas ao banco (Promise.all no carregamento, sem consulta redundante) — ou, com justificativa do Eng. Chefe, reveja o teto.')
  process.exit(1)
}
console.log(`✓ carga rápida P&M: nenhuma tela acima de ${TETO} chamadas de dados (pior caso hoje: ${telas[0]?.n ?? 0})`)
