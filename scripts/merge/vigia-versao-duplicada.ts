// Vigia de versão de migration repetida na main (Eng. Chefe 11/12, aprovado pelo CEO às 09:01).
//
// Incidente 11/12: a #8587 (NR-15) foi publicada pelo botão do GitHub, desatualizada com a main, 17 min depois de a #8599
// (indústria) entrar com a MESMA versão 20261213074545. O `db push` aplicou só a da indústria e pulou a NR-15 em silêncio;
// o check_migrations de TODA PR aberta ficou vermelho por ~1 h até o conserto manual (#8637).
//
// Este vigia roda depois de cada deploy-migrations da main. Se achar versão repetida nos arquivos, decide QUAL arquivo
// fica pelo ledger de produção (fn_migrations_ledger: o arquivo cujo nome bate com o `name` registrado é o que JÁ RODOU e
// não pode mudar de nome) e renumera os outros para uma versão nova acima da última da main, mantendo os 2 dígitos finais
// (faixa do agente). Conteúdo idêntico: só o nome muda. Nunca decide no escuro — recusa e alerta quando:
//   - o ledger tem a versão com um nome que não bate com nenhum dos arquivos;
//   - outro arquivo do repositório cita o nome do arquivo que seria renumerado (gate/spec que lê a migration pelo nome);
//   - não cabe versão nova até o teto RD-52 (agora + 2 dias).
// Sem nada aplicado (deploy falhou antes), fica o primeiro em ordem de nome e os demais são renumerados (nenhum rodou).
//
// Saída (stdout, JSON): { acoes: [{ versao, manter, de, para }], recusas: [string] }
import { readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

export interface Acao { versao: string; manter: string; de: string; para: string }
export interface Plano { acoes: Acao[]; recusas: string[] }

const RE = /^(\d{14})_(.+)\.sql$/

const fmt = (d: Date) =>
  d.toISOString().replace(/[-:T]/g, '').slice(0, 12) // YYYYMMDDHHMM (UTC)

export function proximaVersao(piso: string, ss: string, agora: Date): string | null {
  const limite = fmt(new Date(agora.getTime() + 2 * 86400_000)) + '59'
  const pisoDate = new Date(Date.UTC(+piso.slice(0, 4), +piso.slice(4, 6) - 1, +piso.slice(6, 8), +piso.slice(8, 10), +piso.slice(10, 12)))
  let t = Math.max(agora.getTime(), pisoDate.getTime())
  t -= t % 60_000
  for (let i = 0; i < 4000; i++) {
    const cand = fmt(new Date(t)) + ss
    if (cand > limite) return null
    if (cand > piso) return cand
    t += 60_000
  }
  return null
}

/**
 * Plano PURO. `arquivos` = nomes em supabase/migrations; `ledger` = versão → name em produção;
 * `citado(arquivo)` = true se outro arquivo do repositório cita esse nome.
 */
export function planejar(arquivos: string[], ledger: Map<string, string>, agora: Date, citado: (arq: string) => boolean = () => false): Plano {
  const porVersao = new Map<string, string[]>()
  let piso = '0'
  for (const a of arquivos) {
    const m = RE.exec(a)
    if (!m) continue
    if (m[1] > piso) piso = m[1]
    porVersao.set(m[1], [...(porVersao.get(m[1]) ?? []), a])
  }
  const plano: Plano = { acoes: [], recusas: [] }
  for (const [versao, grupo] of [...porVersao.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (grupo.length < 2) continue
    const ordenado = [...grupo].sort()
    let manter: string
    const nome = ledger.get(versao)
    if (nome !== undefined) {
      const aplicado = ordenado.find((a) => RE.exec(a)![2] === nome)
      if (!aplicado) {
        plano.recusas.push(`${versao}: o ledger registra "${nome}", que não bate com nenhum arquivo (${ordenado.join(', ')}) — conserto manual`)
        continue
      }
      manter = aplicado
    } else {
      manter = ordenado[0] // nada rodou ainda: qualquer um pode ficar; o primeiro em ordem de nome é estável
    }
    for (const de of ordenado.filter((a) => a !== manter)) {
      if (citado(de)) {
        plano.recusas.push(`${versao}: outro arquivo cita ${de} pelo nome — não renumero sozinho`)
        continue
      }
      const para = proximaVersao(piso, versao.slice(12, 14), agora)
      if (!para) {
        plano.recusas.push(`${versao}: não cabe versão nova até o teto RD-52 (agora + 2 dias) acima de ${piso}`)
        continue
      }
      const novo = `${para}_${RE.exec(de)![2]}.sql`
      plano.acoes.push({ versao, manter, de, para: novo })
      piso = para
    }
  }
  return plano
}

async function main() {
  const dir = 'supabase/migrations'
  const arquivos = readdirSync(dir).filter((a) => RE.test(a))
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) { console.error('vigia: SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes'); process.exit(2) }
  const contagem = new Map<string, number>()
  for (const a of arquivos) { const v = RE.exec(a)![1]; contagem.set(v, (contagem.get(v) ?? 0) + 1) }
  const repetidas = [...contagem].filter(([, n]) => n > 1).map(([v]) => v)
  if (!repetidas.length) { process.stdout.write(JSON.stringify({ acoes: [], recusas: [] })); return }
  // Filtra no servidor só as versões repetidas: o ledger inteiro passa do teto de linhas do PostgREST (max-rows).
  const r = await fetch(`${url}/rest/v1/rpc/fn_migrations_ledger?version=in.(${repetidas.join(',')})`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: '{}',
  })
  if (!r.ok) { console.error(`vigia: ledger indisponível (${r.status})`); process.exit(2) }
  const linhas = (await r.json()) as { version: string; name: string }[]
  const ledger = new Map(linhas.map((l) => [l.version, l.name]))
  const citado = (arq: string) => {
    const base = arq.replace(/\.sql$/, '')
    try {
      const out = execFileSync('git', ['grep', '-l', '-F', base, '--', '.', `:!${dir}/${arq}`], { encoding: 'utf8' })
      return out.trim().length > 0
    } catch { return false } // git grep sem achado sai com 1
  }
  process.stdout.write(JSON.stringify(planejar(arquivos, ledger, new Date(), citado)))
}

if (process.argv[1] && /\/vigia-versao-duplicada\.ts$/.test(process.argv[1])) void main()
