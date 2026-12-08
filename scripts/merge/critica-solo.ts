#!/usr/bin/env tsx
// LOTE DE MIGRATIONS CRÍTICAS (CEO 01/11): a fila passou a publicar até LOTE_MIG_CRIT_MAX (10) migrations CRÍTICAS num
// mesmo @pos-migration, para drenar o backlog. MAS algumas categorias críticas são perigosas demais para batelar: elas
// continuam publicando SOZINHAS (1 por @pos), como antes do lote. Este classificador, PURO e testado, separa a migration
// crítica SOLO (fora do lote) da BATELÁVEL (entra no lote).
//
// SOLO (publica sozinha, 1 por @pos), onde quer que apareça — no CAMINHO do arquivo ou no CONTEÚDO da migration:
//   1. NR-36            2. Fiscal (NF-e/NFS-e/imposto/tributo/SPED)
//   3. Financeiro de cliente (boleto, conciliação, título a receber/pagar, parcela, repasse, cartão, cobrança, fatura,
//      PIX, CNAB, contrato/pedido/comissão do cliente, conta bancária)
//   4. RLS/permissão/LGPD (mexer em RLS/policy/permissão de objeto EXISTENTE; dado pessoal; salário; Wealth/CVM)
// `conserto-main` também é SOLO, mas é tratado pela ETIQUETA na fila (não depende do conteúdo) — não entra aqui.
//
// BATELÁVEL (entra no lote): o resto do crítico — DROP/CREATE de função, CREATE OR REPLACE VIEW não-financeira,
// ALTER em tabela estrutural não-perigosa. Ex.: a #3599 (DROP+CREATE de fn_auditor_matriz_disparar) é batelável.
//
// FALSO POSITIVO (P0 CEO 08/12 — 92 PRs presas por 1-por-@pos): o `temToken` casava por SUBSTRING no CONTEÚDO INTEIRO,
// incluindo COMENTÁRIOS, LITERAIS de string e NOMES de helpers padrão. Resultado: "guarda" casava fn__guarda_empresa
// (TODA função SECURITY DEFINER), "nfe" casava "co-nfe-rência", "rls"/"permiss" casavam RLS de tabela NOVA (aditivo) ou
// comentário. A decisão de SERIALIZAÇÃO (não a etiqueta de revisão) agora:
//   (a) limpa o SQL antes de casar token: tira comentários (-- e /* */), literais de string ('…'), neutraliza os helpers
//       padrão (fn__guarda_empresa, fn_prod_assert_planta, get_user_company_ids, is_admin) e o RLS de tabela NOVA
//       (ENABLE RLS / CREATE POLICY em tabela criada na MESMA migration — aditivo);
//   (b) casa token por SEGMENTO de identificador (não por substring solta): acrônimos curtos (nfe, rls, cvm, cnab…) só
//       casam como SEGMENTO INTEIRO (w===token ou w começa com token+"_"/"-"); stems (fiscal, permiss, tribut…) casam por
//       prefixo de segmento; "título/parcela/receber/pagar" vêm da autoridade real (migracaoCritica cobre DML de dado
//       fiscal/financeiro de cliente em tabela EXISTENTE), não de token solto.
// A migration que ALTERA/DROPA/DML objeto EXISTENTE fiscal/financeiro/RLS/permissão (migracaoCritica já cobre) continua
// SOLO. Viés de SEGURANÇA: migration sem conteúdo → SOLO. Qualquer dúvida → SOLO.
// Entrada: uma linha por arquivo "nome<TAB>conteudo-base64" (conteúdo opcional, só p/ migration/.sql), como o
// exige-via-revisada.ts. Decisão PURA, testada por check-fila-lote-critico.ts.
import { QUARENTENA_CRITICOS } from '../../e2e/quarentena'
import { migracaoCritica, TABELA_CRITICA, type Arq } from './exige-via-revisada'

export type Solo = { solo: boolean; motivo: string }

const nomeDe = (a: Arq): string => (typeof a === 'string' ? a : a.nome)
const conteudoDe = (a: Arq): string | undefined => (typeof a === 'string' ? undefined : a.conteudo)

// Tokens de categoria perigosa. Separados por como casam (correção P0 08/12):
//  - SOLO_SEG: acrônimos/palavras curtas propensas a falso positivo por substring (nfe ∈ conferência). Casam SÓ como
//    segmento INTEIRO de identificador: w === token, ou w começa com token + separador ("_" ou "-").
//  - SOLO_STEM: radicais que devem casar por PREFIXO de segmento (permiss→permissao, tribut→tributacao, concilia→…).
// "título/parcela" saíram da lista: DML de dado fiscal/financeiro de cliente em tabela EXISTENTE é coberto por
// migracaoCritica ("dado crítico"); criar tabela nova chamada titulo_demo NÃO deve serializar. Ficam os identificadores
// de dado financeiro de cliente (erp_receber/erp_pagar/titulo_receber/titulo_pagar) como stems.
const SOLO_SEG = [
  'nfe', 'nf-e', 'nfce', 'nfse', 'cte', 'mdfe', 'dfe', 'rtc', 'ibs', 'cbs', 'cclasstrib',
  'rls', 'rbac', 'cvm', 'lgpd', 'nr-36', 'nr36', 'cnab', 'sped', 'pix',
  'acesso', 'guarda', 'wealth', 'boleto', 'cartao', 'cartão', 'fatura',
]
const SOLO_STEM = [
  'financeiro', 'fiscal', 'imposto', 'tribut', 'permiss', 'concilia', 'repasse', 'cobranca', 'cobrança',
  'salario', 'salári', 'folha_pag', 'dados_pessoais', 'conta_bancaria',
  'erp_contrato', 'erp_pedido', 'agency_comiss', 'erp_receber', 'erp_pagar', 'titulo_receber', 'titulo_pagar',
]
// nomes EXATOS de tabela de dado financeiro de cliente: casam SÓ como segmento inteiro idêntico (w === token), nunca por
// prefixo — assim a tabela `titulos`/`parcela` serializa (ALTER/DROP/DML de estrutura ou dado financeiro), mas uma coluna
// `titulo_pagina` ou um rótulo de tela "título" NÃO prendem a fila. DML nessas tabelas também é coberto por migracaoCritica.
const SOLO_SEG_EXATO = ['titulo', 'titulos', 'parcela', 'parcelas']
// os QUARENTENA_CRITICOS que não estão acima (nenhum hoje) entram como SEGMENTO INTEIRO por segurança.
const EXTRA_SEG = QUARENTENA_CRITICOS.filter(
  (t) => !SOLO_SEG.includes(t as string) && !SOLO_STEM.some((s) => t === s || (t as string).startsWith(s)),
)

const HELPERS_PADRAO = /\b(fn__?guarda_empresa|fn_prod_assert_planta|get_user_company_ids|is_admin)\b/g

// Limpa o SQL para a avaliação de TOKEN (correção (a)): comentários, literais de string, helpers padrão, e o RLS de
// tabela NOVA (aditivo). NÃO toca na avaliação de migracaoCritica, que faz a própria limpeza e é a autoridade do que
// MUTA objeto existente.
function limpaParaToken(sql: string): string {
  let s = sql
    .toLowerCase()
    .replace(/\/\*[\s\S]*?\*\//g, ' ') // comentários de bloco
    .replace(/--[^\n]*/g, ' ') // comentários de linha
    .replace(/'[^']*'/g, " '' ") // literais de string
    .replace(HELPERS_PADRAO, ' helper_padrao ')
  // tabelas criadas na PRÓPRIA migration (aditivas)
  const criadas = new Set<string>()
  for (const m of s.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g)) criadas.add(m[1])
  // neutraliza enable/disable RLS e CREATE POLICY em tabela NOVA (aditivo — não serializa). O marcador é uma palavra
  // SEM token (não começa com rls_/policy_/permiss…), senão ele mesmo cairia no casamento por segmento.
  s = s.replace(
    /alter\s+table\s+(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?[^;]*?row\s+level\s+security[^;]*;?/g,
    (full, t) => (criadas.has(t) ? ' aditivonovatabela ' : full),
  )
  s = s.replace(
    /create\s+policy\b[^;]*?\son\s+(?:public\.)?"?([a-z0-9_]+)"?[^;]*;?/g,
    (full, t) => (criadas.has(t) ? ' aditivonovatabela ' : full),
  )
  return s
}

// Casamento por segmento de identificador (correção (b)). Mantém "_" e "-" dentro do segmento (nfe_lote, nr-36,
// folha_pag, erp_receber ficam inteiros); quebra em qualquer outro caractere (inclusive acentos).
function tokenNoConteudo(limpo: string): string | null {
  const segs = limpo.split(/[^a-z0-9_-]+/).filter(Boolean)
  for (const w of segs) {
    for (const t of SOLO_SEG_EXATO) {
      if (w === t) return t
    }
    // SOLO_SEG (só eles — correção P0 08/12 a12dbc42): além do segmento inteiro / prefixo de segmento, casa se ALGUMA
    // sub-parte do identificador (quebrado por "_" e "-") for EXATAMENTE o token. Causa do furo: um nome de função como
    // `fn_nfe_emitir` é UM único segmento (o "_" fica dentro do segmento), então "nfe" não casava (só casava
    // nfe / nfe_* / nfe-*) e a #8153 deixou funções fiscais `fn_*` saírem de SOLO. Agora fn_nfe_emitir → [fn, nfe, emitir]
    // → "nfe" → SOLO; "conferencia" (um segmento, sem "_") não tem parte exatamente igual a "nfe" → continua livre.
    const partes = w.split(/[_-]+/).filter(Boolean)
    for (const t of SOLO_SEG) {
      if (w === t || w.startsWith(`${t}_`) || w.startsWith(`${t}-`) || partes.includes(t)) return t
    }
    // EXTRA_SEG (quarentena crítica): mantém o casamento por segmento inteiro apenas (sem quebra em sub-partes).
    for (const t of EXTRA_SEG) {
      if (w === t || w.startsWith(`${t}_`) || w.startsWith(`${t}-`)) return t
    }
    for (const t of SOLO_STEM) {
      if (w === t || w.startsWith(t)) return t
    }
  }
  return null
}

// migracaoCritica é a autoridade do que MUTA objeto EXISTENTE. Promovemos a SOLO só as razões fiscais/financeiras/RLS/
// permissão/dado-crítico (as demais — DROP/CREATE de função, CREATE OR REPLACE VIEW, ALTER estrutural não-perigoso — são
// BATELÁVEIS). DML em tabela crítica de cliente (TABELA_CRITICA do exige-via-revisada: títulos, parcela, nfe, boleto,
// conciliação, contrato/pedido/comissão…) vem por "dado crítico".
const MC_SOLO = /dado crítico|rls|row level|policy|permiss|tribut|fiscal|imposto|nf-?e|nfse/i

// ALTER/DROP/TRUNCATE/DML em tempo de migration sobre uma tabela EXISTENTE que seja fiscal/financeira de cliente
// (TABELA_CRITICA) → SOLO. ADD COLUMN aditivo numa tabela NÃO-crítica (projetos_obras, compliance_maquina, agency_jobs…)
// NÃO cai aqui — é estrutural aditivo e BATELÁVEL (CEO 29/11 item 1). Mesma limpeza do migracaoCritica (comentários,
// literais, corpos de função) para não casar dentro de string/comentário/lógica de RPC.
function mutaTabelaCriticaExistente(sql: string): string | null {
  const limpo = sql
    .toLowerCase()
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'[^']*'/g, "''")
  const topo = limpo.replace(/\$([a-z0-9_]*)\$[\s\S]*?\$\1\$/g, ' corpo_de_funcao ')
  const criadas = new Set<string>()
  for (const m of topo.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g)) criadas.add(m[1])
  const re = /(?:alter\s+table|drop\s+table|truncate(?:\s+table)?|update|delete\s+from)\s+(?:if\s+exists\s+)?(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g
  for (const m of topo.matchAll(re)) {
    if (!criadas.has(m[1]) && TABELA_CRITICA.test(m[1])) return m[1]
  }
  return null
}

const SO_DOC_TESTE_CI = /^(docs\/|\.github\/|e2e\/|.*\.md$)/
// no CAMINHO do arquivo mantemos o casamento por substring (caminho é controlado: src/app/dashboard/fiscal/, _nr36.sql…)
const CAMINHO_TOKENS = [...SOLO_SEG, ...SOLO_SEG_EXATO, ...SOLO_STEM, ...EXTRA_SEG]
const PIX_CAMINHO = /\bpix\b/i
function temTokenCaminho(f: string): string | null {
  for (const t of CAMINHO_TOKENS) if (f.includes(t)) return t
  if (PIX_CAMINHO.test(f)) return 'pix'
  return null
}

export function criticaSolo(arquivos: Arq[]): Solo {
  for (const a of arquivos) {
    const nome = nomeDe(a)
    const f = nome.toLowerCase()
    if (SO_DOC_TESTE_CI.test(f)) continue
    // 1) categoria perigosa pelo CAMINHO do arquivo (vale p/ .tsx, .sql, qualquer um) — caminho é controlado, substring ok
    const tCaminho = temTokenCaminho(f)
    if (tCaminho) return { solo: true, motivo: `categoria SOLO pelo caminho (${tCaminho} · ${nome})` }
    // 2) migration/.sql: olha o CONTEÚDO
    if (f.startsWith('supabase/migrations/') || f.endsWith('.sql')) {
      const sql = conteudoDe(a)
      if (sql === undefined) return { solo: true, motivo: `migration sem conteúdo p/ avaliar (${nome}) — na dúvida, SOLO` }
      // 2a) autoridade do que muta objeto EXISTENTE fiscal/financeiro/RLS/permissão/dado-crítico
      const m = migracaoCritica(nome, sql)
      if (m && MC_SOLO.test(m)) return { solo: true, motivo: `objeto existente crítico — ${m}` }
      const tcrit = mutaTabelaCriticaExistente(sql)
      if (tcrit) return { solo: true, motivo: `ALTER/DROP/DML em tabela crítica existente (${tcrit} · ${nome})` }
      // 2b) token de categoria perigosa no conteúdo LIMPO, casando por segmento
      const tConteudo = tokenNoConteudo(limpaParaToken(sql))
      if (tConteudo) return { solo: true, motivo: `categoria SOLO no conteúdo da migration (${tConteudo} · ${nome})` }
    }
  }
  return { solo: false, motivo: 'crítica batelável (função/view/estrutura não-perigosa) — entra no lote de até LOTE_MIG_CRIT_MAX' }
}

async function main(): Promise<void> {
  let txt = ''
  for await (const c of process.stdin) txt += c
  const arquivos: Arq[] = txt
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf('\t')
      if (i < 0) return l
      const nome = l.slice(0, i)
      const b64 = l.slice(i + 1)
      try {
        return { nome, conteudo: Buffer.from(b64, 'base64').toString('utf8') }
      } catch {
        return nome
      }
    })
  process.stdout.write(JSON.stringify(criticaSolo(arquivos)))
}
if (process.argv[1] && /\/critica-solo\.ts$/.test(process.argv[1])) void main()
