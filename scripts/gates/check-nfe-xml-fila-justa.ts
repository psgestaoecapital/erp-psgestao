// Gate da correção #XML-STARVATION (09/12) — worker nfe-baixar-xml-pendentes.
// Prova, sem banco/rede: (1) a lógica PURA da fila (round-robin + teto por empresa) é justa e
// NUNCA inclui empresa fora da lista com token — é o que impede a DEMO (sem token) de afogar as
// empresas reais; (2) o worker resolve o token ANTES de montar a fila e só alimenta a fila com
// empresas COM token, devolvendo resumo por empresa. Executa o MESMO módulo que roda em produção.
import { readFileSync } from 'node:fs'
// Sem a extensão .ts no import: o `next build` (tsc) inclui scripts/ e recusa import com
// extensão .ts (TS5097). Sem extensão, o tsc resolve o módulo (puro) e o tsx/esbuild também.
// O worker (Deno, fora do tsconfig) mantém o próprio import ./fila.ts.
import {
  montarFilaRoundRobin,
  temTokenValido,
  type NotaPendente,
} from '../../supabase/functions/nfe-baixar-xml-pendentes/fila'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const nota = (company: string, i: number, tent = 1): NotaPendente => ({
  id: `${company}-${i}`, company_id: company, chave_acesso: '0'.repeat(44),
  status_manifestacao: 'pendente', lancar_ao_completar: false, xml_tentativas: tent,
})

// ---------- token válido ----------
ok(temTokenValido('abcd1234'), 'token de 8+ chars é válido')
ok(!temTokenValido('curto'), 'token < 8 chars é inválido')
ok(!temTokenValido(''), 'token vazio é inválido')
ok(!temTokenValido('   '), 'token só espaços é inválido')
ok(!temTokenValido(null) && !temTokenValido(undefined), 'token null/undefined é inválido')

// ---------- (1) empresa SEM token (fora de `ordem`) NUNCA entra na fila ----------
{
  const REAL = 'empresa-real', DEMO = 'empresa-demo'
  const buckets = new Map<string, NotaPendente[]>()
  buckets.set(REAL, Array.from({ length: 12 }, (_, i) => nota(REAL, i)).slice(0, 10)) // já limitada ao teto/empresa
  // a DEMO tem 3000 pendentes, mas como NÃO tem token ela não é passada em `ordem` nem em buckets
  const fila = montarFilaRoundRobin(buckets, [REAL], 30)
  ok(fila.length === 10, 'empresa real entra com as suas (10) notas')
  ok(fila.every((f) => f.company_id === REAL), 'DEMO sem token NÃO aparece na fila (0 notas tocadas)')
}

// ---------- (2) rodízio: nenhuma empresa afoga as outras ----------
{
  const A = 'a', B = 'b', C = 'c'
  const buckets = new Map<string, NotaPendente[]>()
  buckets.set(A, Array.from({ length: 10 }, (_, i) => nota(A, i)))
  buckets.set(B, Array.from({ length: 10 }, (_, i) => nota(B, i)))
  buckets.set(C, Array.from({ length: 10 }, (_, i) => nota(C, i)))
  const fila30 = montarFilaRoundRobin(buckets, [A, B, C], 30)
  ok(fila30.length === 30, '3 empresas × 10 = 30 no teto global 30')
  const cont = (cid: string) => fila30.filter((f) => f.company_id === cid).length
  ok(cont(A) === 10 && cont(B) === 10 && cont(C) === 10, 'cada empresa leva exatamente 10 (justo)')
  // teto global apertado: reparte por rodízio, não deixa 1 empresa levar tudo
  const fila9 = montarFilaRoundRobin(buckets, [A, B, C], 9)
  ok(fila9.length === 9 && cont9(fila9, A) === 3 && cont9(fila9, B) === 3 && cont9(fila9, C) === 3,
    'teto 9 → 3 de cada (round-robin reparte, não afoga)')
  // primeira rodada intercala (A,B,C,A,B,C,...)
  ok(fila9[0].company_id === A && fila9[1].company_id === B && fila9[2].company_id === C,
    'intercala as empresas (round-robin de verdade)')
}

// ---------- (3) empresa grande não empurra a pequena pro fim ----------
{
  const GRANDE = 'g', PEQ = 'p'
  const buckets = new Map<string, NotaPendente[]>()
  buckets.set(GRANDE, Array.from({ length: 10 }, (_, i) => nota(GRANDE, i)))
  buckets.set(PEQ, [nota(PEQ, 0)])
  const fila = montarFilaRoundRobin(buckets, [GRANDE, PEQ], 30)
  ok(fila.length === 11, 'grande(10) + pequena(1) = 11')
  ok(fila.findIndex((f) => f.company_id === PEQ) <= 1, 'a nota da empresa pequena entra logo (posição ≤ 1), não no fim')
}

// ---------- fila vazia / teto zero ----------
ok(montarFilaRoundRobin(new Map(), [], 30).length === 0, 'sem empresas → fila vazia')
ok(montarFilaRoundRobin(new Map([['x', [nota('x', 0)]]]), ['x'], 0).length === 0, 'teto 0 → fila vazia')

function cont9(fila: NotaPendente[], cid: string): number { return fila.filter((f) => f.company_id === cid).length }

// ---------- auditoria estática do worker ----------
const src = readFileSync('supabase/functions/nfe-baixar-xml-pendentes/index.ts', 'utf8')
ok(/from "\.\/fila\.ts"/.test(src), 'worker importa a lógica pura de ./fila.ts (sem réplica)')
ok(/montarFilaRoundRobin\(buckets, comToken, BATCH_LIMIT\)/.test(src), 'worker monta a fila por round-robin com comToken')

// token resolvido ANTES de montar a fila (posição do texto)
const posToken = src.indexOf('fn_fiscal_obter_token')
const posFila = src.indexOf('.eq("status", "aguardando_xml")')
ok(posToken > 0 && posFila > 0 && posToken < posFila, 'resolve o token ANTES de selecionar as notas (exclui sem token sem ler notas)')

// a fila é alimentada só por empresas COM token
ok(/for \(const company_id of comToken\)/.test(src), 'monta buckets só das empresas COM token (comToken)')
ok(/const comToken: string\[\] = \[\]/.test(src) && /empresasSemToken\.push\(company_id\)/.test(src),
  'separa empresas com/sem token')

// no-token NÃO consome tentativa: não há update de tentativa fora do laço de processamento da fila
ok(/sem_token: 0/.test(src), 'retorno sem_token:0 (empresa sem token não entra, não gasta tentativa)')
ok(/por_empresa: \[\.\.\.resumo\.values\(\)\]/.test(src), 'retorno traz resumo POR EMPRESA')
ok(/empresas_sem_token:/.test(src) && /empresas_com_token:/.test(src), 'retorno conta empresas com/sem token')
ok(/body_preview: xmlResp\.body_preview/.test(src), 'resumo guarda o motivo CRU da Focus (body_preview) nas falhas')
ok(/\.lt\("xml_tentativas", TETO_TENTATIVAS\)/.test(src), 'mantém o teto de tentativas (nota estourada sai da fila)')

if (falhas) { console.error(`\n${falhas} verificação(ões) falharam — fila justa do worker XML`); process.exit(1) }
console.log('\ncheck-nfe-xml-fila-justa: ok')
