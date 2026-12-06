// Gate (CEO 06/12) — Central modo TV: "Publicações por vertical". Prova ESTÁTICA (sem rede/banco) de que:
//  (1) a migration cria fn_dev_vertical_da_pr IMMUTABLE, com REVOKE anon/PUBLIC + GRANT authenticated, e que
//      fn_dev_tv_publicacoes passa a devolver por_vertical/verticais mantendo a guarda fn_dev_painel_pode_ver;
//  (2) a REGRA de classificação (ordem exata do CEO; sem casar → "Outros") classifica os exemplos como esperado
//      — um espelho em TS das MESMAS regras do SQL (mesma ordem, mesmos termos, mesma normalização de acento),
//      com casos de fronteira de palavra (ex.: "os" dentro de "custos" NÃO é Oficina) e de precedência.
//  (3) a tela usa o título "Publicações por vertical" e empilha por vertical (empilharVertical).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const ler = (p: string) => readFileSync(p, 'utf8')

// Espelho em TS das regras do SQL (fonte: a migration). Mesma ordem; o primeiro casamento vence.
const norm = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const REGRAS: { re: RegExp; vertical: string }[] = [
  { re: /(rd-?107|radar|fiscal|nf-?e|nfs-?e|\bibs\b|\bcbs\b|pgdas|cgsn)/, vertical: 'Fiscal e legal' },
  { re: /(\bhub\b|obra|projeto|permuta|cronograma|\brdo\b|quantitativo)/, vertical: 'Hub' },
  { re: /(\bge\b|financeiro|receber|pagar|contabil|conciliacao)/, vertical: 'Gestão Empresarial' },
  { re: /(\bpm\b|agencia|\bjob|\bfee|pauta)/, vertical: 'P&M' },
  { re: /(revenda|renave)/, vertical: 'Revenda' },
  { re: /(oficina|\bos\b)/, vertical: 'Oficina' },
  { re: /(industria|frigorifico|\brh\b|folha|esocial)/, vertical: 'Indústria e RH' },
  { re: /(\behs\b|\bnr\b|\bsst\b)/, vertical: 'EHS' },
  { re: /(fila|merge|esteira|conserto-main|\be2e\b|quarentena|\bci\b)/, vertical: 'Esteira' },
  { re: /(\bdev\b|central|\btv\b|\bagents?\b|blueprint-geral)/, vertical: 'Núcleo' },
]
function vertical(titulo: string): string {
  const t = norm(titulo)
  for (const r of REGRAS) if (r.re.test(t)) return r.vertical
  return 'Outros'
}

// (2) casos rotulados — comportamento esperado da regra
const CASOS: [string, string][] = [
  ['feat(pm · tela 134 · req 06426fda): marcar peça feita com IA', 'P&M'],
  ['feat(agência/job): o fee vira pauta', 'P&M'],
  ['feat(fiscal/NF-e · RD-107): radar da NT CGSN', 'Fiscal e legal'],
  ['fix(nfs-e): emissão municipal', 'Fiscal e legal'],
  ['feat(hub · obras): cronograma e RDO do quantitativo', 'Hub'],
  ['feat(projetos/permuta): medição', 'Hub'],
  ['fix(ge/financeiro): a receber e a pagar; conciliação contábil', 'Gestão Empresarial'],
  ['feat(revenda · RENAVE): entrada do veículo', 'Revenda'],
  ['fix(oficina/os): ordem de serviço', 'Oficina'],
  ['feat(indústria/frigorífico · RH/folha): eSocial', 'Indústria e RH'],
  ['fix(ehs · NR-36 · SST): APR', 'EHS'],
  ['chore(fila/merge · conserto-main): e2e de quarentena do CI', 'Esteira'],
  ['feat(dev/central · modo TV): agents e blueprint-geral', 'Núcleo'],
  ['fix(contratos): erro cru do banco → frase amigável', 'Outros'],
  ['feat(crm/pipeline): origem do dado', 'Outros'],
  // fronteira: "os" dentro de "custos" NÃO classifica como Oficina
  ['fix(produtividade/custos): vírgula no valor', 'Outros'],
  // precedência: GE (regra 3) vence P&M (regra 4) quando o título tem os dois
  ['fix(pm · menu): tira os grupos da GE do menu', 'Gestão Empresarial'],
  // precedência: Fiscal (regra 1) vence qualquer outra
  ['feat(pm · fiscal): nota do job', 'Fiscal e legal'],
]
for (const [titulo, esperado] of CASOS) {
  const got = vertical(titulo)
  ok(got === esperado, `classifica "${titulo.slice(0, 48)}…" → ${esperado}${got === esperado ? '' : ` (veio "${got}")`}`)
}
ok(vertical('') === 'Outros' && vertical('título sem palavra-chave nenhuma') === 'Outros', 'sem casar → "Outros"')

// (1) migration
const dir = 'supabase/migrations'
const arq = readdirSync(dir).find((f) => f.endsWith('_dev_tv_publicacoes_por_vertical.sql'))
ok(!!arq, `migration presente (${arq ?? '—'})`)
const sql = (arq ? ler(join(dir, arq)) : '').replace(/--[^\n]*/g, '')
ok(/CREATE OR REPLACE FUNCTION public\.fn_dev_vertical_da_pr\(p_titulo text\)/.test(sql) && /\bIMMUTABLE\b/.test(sql), 'fn_dev_vertical_da_pr IMMUTABLE')
ok(/REVOKE ALL ON FUNCTION public\.fn_dev_vertical_da_pr\(text\) FROM anon, PUBLIC/.test(sql)
  && /GRANT EXECUTE ON FUNCTION public\.fn_dev_vertical_da_pr\(text\) TO authenticated/.test(sql), 'classificador: REVOKE anon/PUBLIC + GRANT authenticated')
for (const v of REGRAS.map((r) => r.vertical).concat('Outros')) ok(sql.includes(`'${v}'`), `SQL cobre a vertical "${v}"`)
ok(/CREATE OR REPLACE FUNCTION public\.fn_dev_tv_publicacoes/.test(sql)
  && /fn_dev_painel_pode_ver\(\)/.test(sql)
  && /'verticais'/.test(sql) && /'por_vertical'/.test(sql)
  && /public\.fn_dev_vertical_da_pr\(titulo\)/.test(sql), 'fn_dev_tv_publicacoes: por_vertical/verticais + guarda mantida + usa o classificador')

// (3) tela
const centralTv = ler('src/lib/dev/centralTv.ts')
ok(/export function empilharVertical\(/.test(centralTv) && /verticais:\s*string\[\]/.test(centralTv) && /por_vertical:\s*Record<string, number>/.test(centralTv), 'centralTv: empilharVertical + tipos por_vertical/verticais')
const grafico = ler('src/components/dev/tv/GraficoPublicacoes.tsx')
ok(/titulo="Publicações por vertical"/.test(grafico) && /empilharVertical/.test(grafico), 'gráfico: título "por vertical" + empilharVertical')

if (falhas) { console.error(`\ncheck-dev-vertical-classificador: ${falhas} falha(s)`); process.exit(1) }
console.log('\ncheck-dev-vertical-classificador: ok')
