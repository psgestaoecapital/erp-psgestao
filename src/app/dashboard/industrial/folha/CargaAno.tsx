'use client'

// Carga do ano pelo RH (spec #7672, bloco B): vários arquivos de uma vez (Recibo e/ou Encargos,
// meses misturados). Cada arquivo sobe SOZINHO (1 por request — limite de corpo da Vercel), com
// barra de progresso. A competência vem de dentro do arquivo. Prévia por mês (tipo, nº func,
// vencimentos/líquido, total geral, novo/substitui/mescla, conferência Recibo × Encargos, mês
// faltando). Confirmar grava do mês mais antigo para o mais novo e aplica ao cadastro UMA vez, no
// fim, com o mês mais recente do Recibo (o banco recusa voltar o cadastro para um mês antigo).
import { useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { Upload, Check, AlertTriangle } from 'lucide-react'

const ROTA = '/dashboard/industrial/folha'
const ESP = 'var(--ps-estrutura)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)'
const GOLD_D = 'color-mix(in srgb, var(--ps-destaque) 80%, var(--ps-estrutura))'
const LINE = 'var(--ps-borda)', CREAM = 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))'
const MUT = 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)'
const RED = 'var(--ps-vermelho)', RED_BG = 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))'
const GREEN = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))', GREEN_BG = 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))'
const AMB_BG = 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))'

const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtComp = (d: string) => { const [y, m] = d.split('-'); return `${m}/${y}` }
const pct = (n: number) => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`

type Pessoa = { matricula: string | number | null; nome: string | null; prolabore?: boolean }
type Existente = { linhas: number; com_encargos: number; com_recibo: number; estimadas: number; recibo_secoes: string[]; soma_vencimentos: number; soma_remuneracao_real: number }
type Item = {
  id: number; file: File; nomeArquivo: string
  erro?: string; repetido?: boolean
  tipo?: 'recibo' | 'encargos'; competencia?: string; secoes?: string[]; funcionarios?: number
  totais?: { vencimentos: number; descontos: number; liquido: number; salario_base: number; fgts: number }
  total_geral?: number; remuneracao_total?: number
  divergencias?: { matricula: string; nome: string; falhas: string[] }[]
  mascarados?: Pessoa[]; prolabore?: number; nao_casados?: Pessoa[]; nao_casados_total?: number
  ativos_sem_folha?: Pessoa[]; ativos_sem_folha_total?: number
  existente?: Existente; meses_no_banco?: string[]
  gravado?: boolean
}
type Mes = {
  competencia: string; itens: Item[]; recibo?: Item; encargos?: Item
  status: 'novo' | 'substitui' | 'mescla'; difPct: number | null
}
type Resumo = {
  casados?: number; cadastro_atualizados?: number; fichas_criadas?: number; pulados_prolabore?: number
  pulados_mes_antigo?: number; ja_tinham_ficha?: number
  sem_funcao?: Pessoa[]; nao_casados?: Pessoa[]; mascarados?: Pessoa[]; falhas?: (Pessoa & { erro?: string })[]
}

const chaveDup = (i: Item) => `${i.tipo}|${i.competencia}|${[...(i.secoes ?? [])].sort().join('+')}`

function statusItem(i: Item): Mes['status'] {
  const e = i.existente
  if (!e || e.linhas === 0) return 'novo'
  if (i.tipo === 'encargos') return e.com_encargos > 0 ? 'substitui' : 'mescla'
  const sobrepoe = (i.secoes ?? []).some((s) => e.recibo_secoes.includes(s))
  return sobrepoe ? 'substitui' : 'mescla'
}

function mesesEntre(a: string, b: string): string[] {
  const out: string[] = []
  let [y, m] = a.split('-').map(Number)
  const [yb, mb] = b.split('-').map(Number)
  while (y < yb || (y === yb && m <= mb)) {
    out.push(`${y}-${String(m).padStart(2, '0')}-01`)
    m++; if (m > 12) { m = 1; y++ }
  }
  return out
}

// LIMITE DA VERCEL: o corpo da função é limitado (~4,5 MB) e o Recibo real passa disso.
// Arquivo grande é comprimido com gzip aqui no navegador (o .xls do Domínio é OLE não
// comprimido e encolhe ~90%, cabendo no limite); a rota infla com encoding='gzip'.
// Arquivo pequeno vai direto (sem custo de compressão). Navegador sem CompressionStream
// também vai direto (e o 413 avisa, como antes).
const LIMITE_ENVIO_DIRETO = 3.5 * 1024 * 1024
async function anexarArquivo(fd: FormData, f: File): Promise<void> {
  if (f.size <= LIMITE_ENVIO_DIRETO || typeof CompressionStream === 'undefined') { fd.append('file', f); return }
  try {
    const gz = await new Response(f.stream().pipeThrough(new CompressionStream('gzip'))).blob()
    if (gz.size < f.size) {
      fd.append('file', new File([gz], f.name, { type: 'application/gzip' }))
      fd.append('encoding', 'gzip')
      return
    }
  } catch { /* se a compressão falhar, manda direto */ }
  fd.append('file', f)
}

async function postar(fd: FormData): Promise<Record<string, unknown>> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('Sessão expirada. Entre de novo.')
  const r = await fetch('/api/industrial/folha/upload', { method: 'POST', credentials: 'include', headers: { authorization: `Bearer ${session.access_token}` }, body: fd })
  let j: Record<string, unknown> = {}
  try { j = await r.json() } catch { /* corpo vazio (ex.: arquivo acima do limite) */ }
  if (r.status === 413) throw new Error('Arquivo grande demais mesmo compactado. Separe a folha em menos meses por arquivo e tente de novo.')
  if (!r.ok || !j.ok) throw new Error(String(j.erro || `HTTP ${r.status}`))
  return j
}

export function CargaAno({ companyId, onGravado }: { companyId: string; onGravado: (competencia: string | null) => Promise<void> | void }) {
  const [itens, setItens] = useState<Item[]>([])
  const [prog, setProg] = useState<{ fase: string; feito: number; total: number } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [resumo, setResumo] = useState<{ competencia: string; r: Resumo } | null>(null)
  const [detalhe, setDetalhe] = useState<string | null>(null)
  // Depois de "Confirmar", a prévia some: vira um resumo de 1 linha por mês. "Ver detalhe"
  // reabre a tabela completa (CEO 07/12 09:59 — a prévia aberta depois de gravar confundia).
  const [verDetalhe, setVerDetalhe] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const busy = prog !== null

  async function lerArquivos(files: File[]) {
    setErro(null); setOk(null); setResumo(null); setDetalhe(null)
    const lidos: Item[] = []
    setProg({ fase: 'Lendo', feito: 0, total: files.length })
    for (let k = 0; k < files.length; k++) {
      const f = files[k]
      const it: Item = { id: k, file: f, nomeArquivo: f.name }
      try {
        const fd = new FormData()
        fd.append('company_id', companyId); fd.append('confirmar', 'false'); await anexarArquivo(fd, f)
        const j = await postar(fd)
        Object.assign(it, {
          tipo: j.tipo, competencia: j.competencia, secoes: j.secoes, funcionarios: j.funcionarios, totais: j.totais,
          total_geral: j.total_geral, remuneracao_total: j.remuneracao_total, divergencias: j.divergencias,
          mascarados: j.mascarados, prolabore: j.prolabore, nao_casados: j.nao_casados, nao_casados_total: j.nao_casados_total,
          ativos_sem_folha: j.ativos_sem_folha, ativos_sem_folha_total: j.ativos_sem_folha_total,
          existente: j.existente, meses_no_banco: j.meses_no_banco,
        })
      } catch (e) { it.erro = (e as Error).message }
      lidos.push(it)
      setProg({ fase: 'Lendo', feito: k + 1, total: files.length })
    }
    // mesmo tipo + mês (+ seções) repetido → avisa e usa só o primeiro.
    const vistos = new Set<string>()
    for (const it of lidos) {
      if (it.erro || !it.competencia) continue
      const c = chaveDup(it)
      if (vistos.has(c)) it.repetido = true; else vistos.add(c)
    }
    setItens(lidos); setProg(null)
  }

  const validos = useMemo(() => itens.filter((i) => !i.erro && !i.repetido && i.competencia), [itens])

  const meses: Mes[] = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of validos) { const l = m.get(i.competencia!) ?? []; l.push(i); m.set(i.competencia!, l) }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([competencia, lista]) => {
      const recibo = lista.find((x) => x.tipo === 'recibo')
      const encargos = lista.find((x) => x.tipo === 'encargos')
      const sts = lista.map(statusItem)
      const status: Mes['status'] = sts.includes('substitui') ? 'substitui' : sts.includes('mescla') || (recibo && encargos) ? 'mescla' : 'novo'
      // conferência Σ vencimentos (Recibo) × Σ remuneração (Encargos) do mesmo mês — do lote ou do banco.
      const ex = lista[0].existente
      const venc = recibo?.totais?.vencimentos ?? (ex && ex.com_recibo > 0 ? ex.soma_vencimentos : null)
      const rem = encargos?.remuneracao_total ?? (ex && ex.com_encargos > 0 ? ex.soma_remuneracao_real : null)
      const difPct = venc != null && rem != null && rem !== 0 ? ((venc - rem) / rem) * 100 : null
      return { competencia, itens: lista, recibo, encargos, status, difPct }
    })
  }, [validos])

  const faltando = useMemo(() => {
    if (meses.length === 0) return []
    const banco = new Set(validos.flatMap((i) => i.meses_no_banco ?? []))
    const todos = new Set([...banco, ...meses.map((m) => m.competencia)])
    const ord = [...todos].sort()
    return mesesEntre(ord[0], ord[ord.length - 1]).filter((x) => !todos.has(x))
  }, [meses, validos])

  async function confirmar(mesesAlvo: Mes[]) {
    const fila = [...mesesAlvo].sort((a, b) => a.competencia.localeCompare(b.competencia))
      .flatMap((m) => [m.encargos, m.recibo].filter((x): x is Item => !!x && !x.gravado))
    if (fila.length === 0) return
    setErro(null); setOk(null); setResumo(null)
    const total = fila.length + (fila.some((x) => x.tipo === 'recibo') ? 1 : 0)
    setProg({ fase: 'Gravando', feito: 0, total })
    let feitos = 0
    const gravados: Item[] = []
    try {
      for (const it of fila) {
        const fd = new FormData()
        fd.append('company_id', companyId); fd.append('confirmar', 'true'); fd.append('aplicar', 'false'); await anexarArquivo(fd, it.file)
        await postar(fd)
        it.gravado = true; gravados.push(it)
        feitos++; setProg({ fase: `Gravando ${fmtComp(it.competencia!)}`, feito: feitos, total })
      }
      // aplica ao cadastro UMA vez, com o Recibo mais recente gravado agora.
      const ultimoRecibo = gravados.filter((x) => x.tipo === 'recibo').map((x) => x.competencia!).sort().pop()
      if (ultimoRecibo) {
        setProg({ fase: `Atualizando cadastro com ${fmtComp(ultimoRecibo)}`, feito: feitos, total })
        const fd = new FormData()
        fd.append('company_id', companyId); fd.append('acao', 'aplicar'); fd.append('competencia', ultimoRecibo)
        const j = await postar(fd)
        setResumo({ competencia: ultimoRecibo, r: (j.aplicar ?? {}) as Resumo })
        feitos++; setProg({ fase: 'Concluído', feito: feitos, total })
      }
      setOk(`GRAVOU ${gravados.length} arquivo(s): ${[...new Set(gravados.map((x) => fmtComp(x.competencia!)))].join(', ')}.`
        + (ultimoRecibo ? ` Cadastro e fichas pela folha de ${fmtComp(ultimoRecibo)}.` : ''))
      await onGravado(fila[fila.length - 1].competencia ?? null)
      // prévia some depois de gravar: recolhe o detalhe e limpa o campo de arquivo.
      setVerDetalhe(false)
      if (fileRef.current) fileRef.current.value = ''
    } catch (e) {
      setErro(`Parou em ${feitos} de ${total}: ${(e as Error).message}. Os meses já gravados ficaram; confirme de novo para continuar.`)
    } finally {
      setItens((l) => [...l]); setProg(null)
    }
  }

  const mesDetalhe = meses.find((m) => m.competencia === detalhe)?.recibo
  // Tudo gravado → mostra o resumo recolhido no lugar da tabela de prévia.
  const tudoGravado = meses.length > 0 && meses.every((m) => m.itens.every((x) => x.gravado))
  const pendencias = resumo
    ? (resumo.r.sem_funcao?.length ?? 0) + (resumo.r.mascarados?.length ?? 0) + (resumo.r.falhas?.length ?? 0) + (resumo.r.nao_casados?.length ?? 0)
    : 0

  return (
    <section style={card}>
      <div style={{ fontSize: 14, fontWeight: 700, color: ESP, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}><Upload size={15} aria-hidden /> Subir folha de pagamento</div>
      <div style={{ fontSize: 11, color: MUT, marginBottom: 12 }}>Aceita o <b>Recibo de Pagamento</b> e a planilha <b>Encargos da Empresa</b> (.xls ou .xlsx), um ou vários arquivos — o ano inteiro de uma vez. O sistema reconhece o tipo e o mês de cada arquivo.</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <AjudaCampo chave="industrial.folha.lote.arquivos" rota={ROTA} />
        <input ref={fileRef} type="file" multiple accept=".xls,.xlsx" disabled={busy}
          onChange={(e) => { const fs = [...(e.target.files ?? [])]; if (fs.length) void lerArquivos(fs) }} style={{ fontSize: 12 }} />
        <AjudaCampo chave="industrial.folha.upload" rota={ROTA} />
      </div>

      {prog && (
        <div style={{ marginTop: 12 }} role="status" aria-live="polite">
          <div style={{ fontSize: 12, color: ESP, marginBottom: 4 }}>{prog.fase} · {prog.feito} de {prog.total}</div>
          <div style={{ height: 8, background: BG, borderRadius: 6, overflow: 'hidden', border: `0.5px solid ${LINE}` }}>
            <div style={{ height: '100%', width: `${prog.total ? (prog.feito / prog.total) * 100 : 0}%`, background: GOLD, transition: 'width .2s' }} />
          </div>
        </div>
      )}
      {erro && <div style={{ ...aviso(RED, RED_BG), marginTop: 12 }}>{erro}</div>}
      {ok && <div style={{ ...aviso(GREEN, GREEN_BG), marginTop: 12 }}>{ok}</div>}

      {itens.some((i) => i.erro || i.repetido) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 12 }}>
          {itens.filter((i) => i.erro).map((i) => <div key={i.id} style={aviso(RED, RED_BG)}>{i.nomeArquivo}: {i.erro}</div>)}
          {itens.filter((i) => i.repetido).map((i) => (
            <div key={i.id} style={aviso(GOLD_D, AMB_BG)}>{i.nomeArquivo}: {i.tipo === 'recibo' ? 'Recibo' : 'Encargos'} de {fmtComp(i.competencia!)} repetido no lote — vou usar só o primeiro.</div>
          ))}
        </div>
      )}

      {/* Resumo recolhido: tudo gravado e sem "ver detalhe" aberto (a prévia some após Confirmar). */}
      {tudoGravado && !verDetalhe && (
        <div style={{ marginTop: 12, background: CREAM, borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <Check size={15} aria-hidden style={{ color: GREEN }} />
            <span style={{ fontSize: 13, fontWeight: 700, color: ESP }}>Folha gravada</span>
            <AjudaCampo chave="industrial.folha.lote.previa" rota={ROTA} />
          </div>
          {meses.map((m) => (
            <div key={m.competencia} style={{ fontSize: 12, color: ESP }}>
              <b>{fmtComp(m.competencia)}</b> gravado · {Math.max(m.recibo?.funcionarios ?? 0, m.encargos?.funcionarios ?? 0)} func
              {(m.encargos?.total_geral ?? m.recibo?.totais?.vencimentos) != null && <> · custo {brl(m.encargos?.total_geral ?? m.recibo!.totais!.vencimentos)}</>}
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
            {pendencias > 0 && <span style={{ fontSize: 12, fontWeight: 700, color: GOLD_D }}>{pendencias} pendência{pendencias === 1 ? '' : 's'}</span>}
            <button onClick={() => setVerDetalhe(true)} style={{ ...btnOutline, padding: '5px 10px', fontSize: 12 }}>
              {pendencias > 0 ? 'Ver pendências e detalhe' : 'Ver detalhe'}
            </button>
          </div>
        </div>
      )}

      {meses.length > 0 && (!tudoGravado || verDetalhe) && (
        <div style={{ marginTop: 12, background: CREAM, borderRadius: 10, padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: ESP }}>Prévia por mês</span>
            <AjudaCampo chave="industrial.folha.lote.previa" rota={ROTA} />
            {tudoGravado && verDetalhe && (
              <button onClick={() => setVerDetalhe(false)} style={{ ...btnOutline, padding: '4px 10px', fontSize: 12, marginLeft: 'auto' }}>Recolher</button>
            )}
          </div>
          {faltando.length > 0 && (
            <div style={{ ...aviso(GOLD_D, AMB_BG), display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <AlertTriangle size={14} aria-hidden /> Mês faltando (sem arquivo e sem nada gravado): {faltando.map(fmtComp).join(', ')}
            </div>
          )}
          <div style={{ overflowX: 'auto', border: `0.5px solid ${LINE}`, borderRadius: 8, background: 'var(--ps-superficie)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 820 }}>
              <thead style={{ background: BG }}><tr>
                <Th>Mês<AjudaCampo chave="industrial.folha.lote.previa" rota={ROTA} /></Th>
                <Th>Tipo(s)<AjudaCampo chave="industrial.folha.upload" rota={ROTA} /></Th>
                <Th>Func.<AjudaCampo chave="industrial.folha.funcionarios" rota={ROTA} /></Th>
                <Th>Vencimentos / líquido<AjudaCampo chave="industrial.folha.recibo.preview" rota={ROTA} /></Th>
                <Th>Total geral<AjudaCampo chave="industrial.folha.custo_total" rota={ROTA} /></Th>
                <Th>Situação<AjudaCampo chave="industrial.folha.lote.previa" rota={ROTA} /></Th>
                <Th>Recibo × Encargos<AjudaCampo chave="industrial.folha.lote.conferencia" rota={ROTA} /></Th>
                <Th>Ação<AjudaCampo chave="industrial.folha.lote.confirmar" rota={ROTA} /></Th>
              </tr></thead>
              <tbody>
                {meses.map((m) => {
                  const feito = m.itens.every((x) => x.gravado)
                  return (
                    <tr key={m.competencia} style={{ borderTop: `0.5px solid ${LINE}` }}>
                      <Td><b>{fmtComp(m.competencia)}</b></Td>
                      <Td>{[m.recibo && `Recibo${(m.recibo.secoes ?? []).length > 1 || (m.recibo.secoes ?? [])[0] !== 'Folha Mensal' ? ` (${(m.recibo.secoes ?? []).join(' + ')})` : ''}`, m.encargos && 'Encargos'].filter(Boolean).join(' + ')}</Td>
                      <Td>{Math.max(m.recibo?.funcionarios ?? 0, m.encargos?.funcionarios ?? 0)}</Td>
                      <Td>{m.recibo?.totais ? <>{brl(m.recibo.totais.vencimentos)} <span style={{ color: MUT }}>/ {brl(m.recibo.totais.liquido)}</span></> : <span style={{ color: MUT }}>—</span>}</Td>
                      <Td>{m.encargos ? brl(m.encargos.total_geral) : <span style={{ color: MUT }}>—</span>}</Td>
                      <Td><Selo s={m.status} /></Td>
                      <Td>{m.difPct == null ? <span style={{ color: MUT }}>—</span>
                        : <span style={{ fontWeight: 700, color: Math.abs(m.difPct) > 2 ? RED : GREEN }}>{m.difPct > 0 ? '+' : ''}{pct(m.difPct)}</span>}</Td>
                      <Td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {feito ? <span style={{ color: GREEN, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Check size={13} aria-hidden /> gravado</span>
                            : <button onClick={() => void confirmar([m])} disabled={busy} style={{ ...btnOutline, padding: '5px 10px', fontSize: 12, opacity: busy ? 0.5 : 1 }}>Confirmar mês</button>}
                          {m.recibo && <button onClick={() => setDetalhe(detalhe === m.competencia ? null : m.competencia)} style={{ ...btnOutline, padding: '5px 10px', fontSize: 12 }}>{detalhe === m.competencia ? 'Fechar' : 'Detalhes'}</button>}
                        </div>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {mesDetalhe && <DetalheRecibo it={mesDetalhe} />}

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
            <AjudaCampo chave="industrial.folha.recibo.aplicar" rota={ROTA} />
            <button onClick={() => void confirmar(meses)} disabled={busy || meses.every((m) => m.itens.every((x) => x.gravado))}
              style={{ ...btnGold, opacity: busy ? 0.6 : 1, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Check size={15} aria-hidden /> Confirmar tudo ({meses.length} {meses.length === 1 ? 'mês' : 'meses'})
            </button>
            <span style={{ fontSize: 11, color: MUT }}>Grava do mais antigo para o mais novo; o cadastro é atualizado uma vez, com o Recibo mais recente.</span>
          </div>
        </div>
      )}

      {resumo && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: ESP }}>Cadastro atualizado pela folha de {fmtComp(resumo.competencia)}</div>
          <div style={{ fontSize: 12, color: ESP }}>
            {resumo.r.casados ?? 0} casados · {resumo.r.cadastro_atualizados ?? 0} cadastros atualizados · {resumo.r.fichas_criadas ?? 0} fichas de custo criadas
            {resumo.r.ja_tinham_ficha ? ` · ${resumo.r.ja_tinham_ficha} já tinham ficha` : ''}
            {resumo.r.pulados_prolabore ? ` · ${resumo.r.pulados_prolabore} pró-labore sem ficha` : ''}
            {resumo.r.pulados_mes_antigo ? ` · ${resumo.r.pulados_mes_antigo} com folha mais nova já aplicada` : ''}
          </div>
          {!!resumo.r.sem_funcao?.length && <Linha fg={GOLD_D} bg={AMB_BG} t={`${resumo.r.sem_funcao.length} sem função de mão de obra com o nome do cargo — cadastre a função e confirme de novo`} d={lista(resumo.r.sem_funcao)} />}
          {!!resumo.r.mascarados?.length && <Linha fg={GOLD_D} bg={AMB_BG} t={`${resumo.r.mascarados.length} mascarado(s) — sem salário base, sem ficha`} d={lista(resumo.r.mascarados)} />}
          {!!resumo.r.falhas?.length && <Linha fg={RED} bg={RED_BG} t={`${resumo.r.falhas.length} ficha(s) não criada(s) por erro`} d={resumo.r.falhas.map((x) => `${x.matricula} ${x.nome ?? ''}: ${x.erro ?? ''}`).join(' · ')} />}
          {!!resumo.r.nao_casados?.length && <Linha fg={RED} bg={RED_BG} ajuda="industrial.folha.recibo.nao_casados" t={`${resumo.r.nao_casados.length} do recibo sem cadastro`} d={lista(resumo.r.nao_casados)} />}
        </div>
      )}
    </section>
  )
}

const lista = (ps: Pessoa[]) => ps.slice(0, 12).map((x) => `${x.matricula ?? ''} ${x.nome ?? ''}`.trim()).join(' · ') + (ps.length > 12 ? ` · +${ps.length - 12}` : '')

function DetalheRecibo({ it }: { it: Item }) {
  const prolab = (it.nao_casados ?? []).filter((x) => x.prolabore).length
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <AjudaCampo chave="industrial.folha.recibo.preview" rota={ROTA} />
        <span style={{ fontSize: 12, fontWeight: 700, color: ESP }}>Recibo {fmtComp(it.competencia!)} · {it.funcionarios} funcionários · Σ salário base {brl(it.totais?.salario_base)} · FGTS {brl(it.totais?.fgts)}</span>
      </div>
      {!!it.divergencias?.length && <Linha fg={RED} bg={RED_BG} ajuda="industrial.folha.recibo.preview" t={`${it.divergencias.length} recibo(s) com conferência que não fechou`} d={lista(it.divergencias)} />}
      {!!it.mascarados?.length && <Linha fg={GOLD_D} bg={AMB_BG} ajuda="industrial.folha.recibo.preview" t={`${it.mascarados.length} recibo(s) com totais mascarados ("*********") — gravados sem valor`} d={lista(it.mascarados)} />}
      {!!it.nao_casados_total && <Linha fg={RED} bg={RED_BG} ajuda="industrial.folha.recibo.nao_casados" t={`${it.nao_casados_total} do recibo NÃO casaram com o cadastro${prolab ? ` (${prolab} pró-labore)` : ''}`} d={lista(it.nao_casados ?? [])} />}
      {!!it.ativos_sem_folha_total && <Linha fg={MUT} bg={BG} ajuda="industrial.folha.recibo.ativos_sem_folha" t={`${it.ativos_sem_folha_total} ativo(s) no cadastro sem recibo neste mês (não serão inativados)`} d={lista(it.ativos_sem_folha ?? [])} />}
    </div>
  )
}

function Selo({ s }: { s: Mes['status'] }) {
  const cfg = s === 'novo' ? { t: 'novo', fg: GREEN, bg: GREEN_BG } : s === 'substitui' ? { t: 'substitui', fg: RED, bg: RED_BG } : { t: 'mescla', fg: GOLD_D, bg: AMB_BG }
  return <span style={{ fontSize: 11, fontWeight: 700, color: cfg.fg, background: cfg.bg, padding: '2px 8px', borderRadius: 6 }}>{cfg.t}</span>
}
function Linha({ t, d, fg, bg, ajuda }: { t: string; d?: string; fg: string; bg: string; ajuda?: string }) {
  return (
    <div style={{ background: bg, borderRadius: 8, padding: '8px 10px', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
      {ajuda && <AjudaCampo chave={ajuda} rota={ROTA} />}
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: fg }}>{t}</div>
        {d && <div style={{ fontSize: 11, color: MUT, marginTop: 2, wordBreak: 'break-word' }}>{d}</div>}
      </div>
    </div>
  )
}
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ padding: '8px 10px', textAlign: 'left', fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, whiteSpace: 'nowrap' }}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{children}</span></th> }
function Td({ children }: { children?: React.ReactNode }) { return <td style={{ padding: '8px 10px', color: ESP, fontVariantNumeric: 'tabular-nums', verticalAlign: 'top' }}>{children}</td> }
const card: React.CSSProperties = { background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }
const aviso = (fg: string, bg: string): React.CSSProperties => ({ background: bg, color: fg, padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600 })
const btnGold: React.CSSProperties = { padding: '9px 16px', borderRadius: 8, border: 'none', background: GOLD, color: 'var(--ps-superficie)', fontSize: 13, fontWeight: 700, cursor: 'pointer' }
const btnOutline: React.CSSProperties = { padding: '9px 16px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, fontSize: 13, fontWeight: 600, cursor: 'pointer' }
