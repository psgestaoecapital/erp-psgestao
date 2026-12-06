'use client'
// Configurações › Aparência (CEO 28/11, RD-106) — cada usuário escolhe as cores da tela e salva uma vez (edita depois).
// FATIA 2: 4 conjuntos prontos (Branco PS padrão, Areia, Grafite claro, Escuro) + COR LIVRE por item (fundo, ícones,
// destaque) com CHECAGEM DE CONTRASTE (texto sobre o fundo ≥ 4,5:1 — abaixo disso avisa e NÃO deixa salvar), prévia
// AO VIVO (mini BI com KPI, gráfico e tabela) e os botões Salvar / Voltar ao padrão. Grava em
// erp_usuario_preferencia.cores (RLS: só do próprio usuário). A paleta de gráficos e o modo escuro completo
// (superfície/borda/texto) entram na fatia 3. Semáforo (verde/amarelo/vermelho) e documentos da marca NÃO mudam.
import { useEffect, useMemo, useState } from 'react'
import { Check, RotateCcw, AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useUsuario } from '@/lib/AuthProvider'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { UI_PADRAO_DEFAULT } from '@/theme/ui-padrao'

type CoresTela = {
  fundo: string
  superficie: string
  icone: string
  destaque: string
  texto?: string
  texto_suave?: string
  borda?: string
  estrutura?: string
  graficos?: string[]
}

type Conjunto = { id: string; nome: string; descricao: string; cores: CoresTela }

// Paletas de gráfico (8 séries). PS = padrão do banco; Sóbria = tons neutros; Viva = cores fortes para dashboards.
const GRAFICOS_PS = UI_PADRAO_DEFAULT.cores.graficos
type Paleta = { id: string; nome: string; cores: string[] }
const PALETAS: Paleta[] = [
  { id: 'ps', nome: 'PS', cores: GRAFICOS_PS },
  { id: 'sobria', nome: 'Sóbria', cores: ['#4B5563', '#6B7280', '#9CA3AF', '#8B7D6B', '#A8A29E', '#78716C', '#57534E', '#B0A89E'] },
  { id: 'viva', nome: 'Viva', cores: ['#2563EB', '#DB2777', '#16A34A', '#D97706', '#7C3AED', '#0891B2', '#DC2626', '#CA8A04'] },
]
function mesmaPaleta(a: string[] | undefined, b: string[]): boolean {
  if (!a || a.length < 8) return false
  return b.every((c, i) => (a[i] ?? '').toLowerCase() === c.toLowerCase())
}

const BRANCO: CoresTela = { fundo: '#FFFFFF', superficie: '#FFFFFF', icone: '#C8941A', destaque: '#C8941A' }
const TEXTO_PADRAO = UI_PADRAO_DEFAULT.cores.texto // #2A1E16

const CONJUNTOS: Conjunto[] = [
  { id: 'branco', nome: 'Branco PS', descricao: 'O padrão da casa', cores: BRANCO },
  { id: 'areia', nome: 'Areia', descricao: 'Fundo quente e suave', cores: { fundo: '#FAF6EE', superficie: '#FFFFFF', icone: '#A9791A', destaque: '#C8941A' } },
  { id: 'grafite', nome: 'Grafite claro', descricao: 'Cinza frio e sóbrio', cores: { fundo: '#F3F4F6', superficie: '#FFFFFF', icone: '#55606E', destaque: '#3F5E8C' } },
  {
    id: 'escuro',
    nome: 'Escuro',
    descricao: 'Fundo escuro, menos brilho',
    cores: { fundo: '#15110D', superficie: '#211A14', icone: '#E6BE55', destaque: '#E6BE55', texto: '#F4EEE6', texto_suave: '#B9AD9D', borda: '#3A2F26', estrutura: '#E6BE55' },
  },
]

// Chaves de cor escalar (um valor por variável CSS). 'graficos' é um array de séries e não entra aqui.
type ChaveCor = Exclude<keyof CoresTela, 'graficos'>
const CHAVES: ChaveCor[] = ['fundo', 'superficie', 'icone', 'destaque', 'texto', 'texto_suave', 'borda', 'estrutura']
const VAR: Record<ChaveCor, string> = {
  fundo: '--ps-fundo', superficie: '--ps-superficie', icone: '--ps-icone', destaque: '--ps-destaque',
  texto: '--ps-texto', texto_suave: '--ps-texto-suave', borda: '--ps-borda', estrutura: '--ps-estrutura',
}

// --- Contraste WCAG (texto sobre fundo) ---
function canalLinear(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}
function luminancia(hex: string): number | null {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255
  return 0.2126 * canalLinear(r) + 0.7152 * canalLinear(g) + 0.0722 * canalLinear(b)
}
function razaoContraste(a: string, b: string): number | null {
  const la = luminancia(a), lb = luminancia(b)
  if (la == null || lb == null) return null
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

function aplicarCoresLocais(c: CoresTela | null) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const k of CHAVES) {
    const seed = k in UI_PADRAO_DEFAULT.cores ? (UI_PADRAO_DEFAULT.cores as unknown as Record<string, string>)[k] : undefined
    const v = c?.[k] ?? seed
    if (v) root.style.setProperty(VAR[k], v)
  }
  const graficos = c?.graficos && c.graficos.length > 0 ? c.graficos : GRAFICOS_PS
  graficos.slice(0, 8).forEach((cor, i) => root.style.setProperty(`--ps-grafico-${i + 1}`, cor))
}

function mesmoConjunto(a: CoresTela | null, b: CoresTela): boolean {
  if (!a) return false
  return a.fundo === b.fundo && a.superficie === b.superficie && a.icone === b.icone && a.destaque === b.destaque
}

export default function AparenciaPage() {
  const { userId } = useUsuario()
  const [selId, setSelId] = useState<string>('branco')
  const [livre, setLivre] = useState<{ fundo: string; icone: string; destaque: string }>({ fundo: '#FFFFFF', icone: '#C8941A', destaque: '#C8941A' })
  const [graficos, setGraficos] = useState<string[]>([...GRAFICOS_PS])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [sujo, setSujo] = useState(false)
  const [salvo, setSalvo] = useState(false)

  // cores efetivas: conjunto pronto, ou cor livre (fundo/ícones/destaque sobre superfície branca); sempre com os gráficos
  const cores: CoresTela = useMemo(() => {
    const base = selId === 'custom'
      ? { fundo: livre.fundo, superficie: '#FFFFFF', icone: livre.icone, destaque: livre.destaque }
      : (CONJUNTOS.find((c) => c.id === selId) ?? CONJUNTOS[0]).cores
    return { ...base, graficos }
  }, [selId, livre, graficos])

  const textoEf = cores.texto ?? TEXTO_PADRAO
  const razao = razaoContraste(textoEf, cores.fundo)
  const contrasteOk = razao != null && razao >= 4.5

  useEffect(() => {
    let vivo = true
    ;(async () => {
      try {
        const { data } = await supabase.from('erp_usuario_preferencia').select('cores').maybeSingle()
        if (vivo && data?.cores) {
          const c = data.cores as CoresTela
          const achado = CONJUNTOS.find((p) => mesmoConjunto(c, p.cores))
          if (achado) setSelId(achado.id)
          else { setSelId('custom'); setLivre({ fundo: c.fundo ?? '#FFFFFF', icone: c.icone ?? '#C8941A', destaque: c.destaque ?? '#C8941A' }) }
          if (Array.isArray(c.graficos) && c.graficos.length >= 8) setGraficos(c.graficos.slice(0, 8))
        }
      } catch { /* sem preferência → Branco PS */ } finally { if (vivo) setCarregando(false) }
    })()
    return () => { vivo = false }
  }, [])

  // prévia ao vivo sempre que a escolha muda
  useEffect(() => { if (!carregando) aplicarCoresLocais(cores) }, [cores, carregando])

  const escolherConjunto = (id: string) => { setSelId(id); setSujo(true); setSalvo(false) }
  const mudarLivre = (campo: 'fundo' | 'icone' | 'destaque', valor: string) => {
    setLivre((p) => ({ ...p, [campo]: valor })); setSelId('custom'); setSujo(true); setSalvo(false)
  }
  const escolherPaleta = (p: Paleta) => { setGraficos([...p.cores]); setSujo(true); setSalvo(false) }
  const mudarSerie = (i: number, valor: string) => {
    setGraficos((g) => { const n = [...g]; n[i] = valor; return n }); setSujo(true); setSalvo(false)
  }
  const paletaAtual = PALETAS.find((p) => mesmaPaleta(graficos, p.cores))?.id ?? 'custom'

  async function salvar() {
    if (!userId || salvando || !contrasteOk) return
    setSalvando(true)
    try {
      const { error } = await supabase.from('erp_usuario_preferencia')
        .upsert({ user_id: userId, cores, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
      if (!error) { setSujo(false); setSalvo(true) }
    } finally { setSalvando(false) }
  }

  async function voltarAoPadrao() {
    if (!userId || salvando) return
    setSalvando(true)
    try {
      const { error } = await supabase.from('erp_usuario_preferencia')
        .upsert({ user_id: userId, cores: null, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
      if (!error) { setSelId('branco'); setLivre({ fundo: '#FFFFFF', icone: '#C8941A', destaque: '#C8941A' }); setGraficos([...GRAFICOS_PS]); setSujo(false); setSalvo(true); aplicarCoresLocais(BRANCO) }
    } finally { setSalvando(false) }
  }

  const rot: React.CSSProperties = { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--ps-texto-suave)', display: 'flex', alignItems: 'center', gap: 4 }
  const cartao: React.CSSProperties = { background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)' }
  const inputCor: React.CSSProperties = { width: 48, height: 'var(--ps-campo-altura)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', background: 'transparent', cursor: 'pointer', padding: 2 }
  const salvarBloqueado = !sujo || salvando || carregando || !userId || !contrasteOk

  return (
    <PaginaPremium
      titulo="Aparência"
      subtitulo="Deixe o painel com a sua cara. É só para você — não muda nada para os outros nem para a empresa."
      ajudaChave="configuracoes.aparencia.tema"
      estreito
    >
      {/* Conjuntos prontos */}
      <section style={{ marginBottom: 'var(--ps-space-5)' }}>
        <div style={rot}>Conjuntos prontos</div>
        <div style={{ marginTop: 'var(--ps-space-3)', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 'var(--ps-space-3)' }}>
          {CONJUNTOS.map((c) => {
            const ativo = c.id === selId
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => escolherConjunto(c.id)}
                aria-pressed={ativo}
                style={{
                  textAlign: 'left', cursor: 'pointer',
                  border: `1px solid ${ativo ? 'var(--ps-destaque)' : 'var(--ps-borda)'}`,
                  borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-3)',
                  background: 'var(--ps-superficie)', display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2)',
                  outline: ativo ? '2px solid var(--ps-destaque)' : 'none', outlineOffset: 2,
                }}
              >
                <div style={{ display: 'flex', gap: 4 }}>
                  <span style={{ width: 22, height: 22, borderRadius: 6, background: c.cores.fundo, border: '1px solid var(--ps-borda)' }} />
                  <span style={{ width: 22, height: 22, borderRadius: 6, background: c.cores.superficie, border: '1px solid var(--ps-borda)' }} />
                  <span style={{ width: 22, height: 22, borderRadius: 6, background: c.cores.destaque }} />
                  <span style={{ width: 22, height: 22, borderRadius: 6, background: c.cores.icone }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>{c.nome}</span>
                  {ativo ? <Check size={15} style={{ color: 'var(--ps-destaque)' }} /> : null}
                </div>
                <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{c.descricao}</span>
              </button>
            )
          })}
        </div>
      </section>

      {/* Cor livre por item */}
      <section style={{ ...cartao, marginBottom: 'var(--ps-space-5)' }}>
        <div style={rot}>Cor livre</div>
        <div style={{ marginTop: 'var(--ps-space-3)', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 'var(--ps-space-4)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={rot}>Cores da tela<AjudaCampo chave="configuracoes.aparencia.cores" /></span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="color" value={livre.fundo} onChange={(e) => mudarLivre('fundo', e.target.value)} style={inputCor} aria-label="Cor de fundo da tela" />
              <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)', fontFamily: 'monospace' }}>{livre.fundo}</span>
            </span>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={rot}>Cor dos ícones<AjudaCampo chave="configuracoes.aparencia.cores" /></span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="color" value={livre.icone} onChange={(e) => mudarLivre('icone', e.target.value)} style={inputCor} aria-label="Cor dos ícones" />
              <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)', fontFamily: 'monospace' }}>{livre.icone}</span>
            </span>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={rot}>Cor de destaque<AjudaCampo chave="configuracoes.aparencia.tema" /></span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="color" value={livre.destaque} onChange={(e) => mudarLivre('destaque', e.target.value)} style={inputCor} aria-label="Cor de destaque" />
              <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)', fontFamily: 'monospace' }}>{livre.destaque}</span>
            </span>
          </label>
        </div>
        {/* Aviso de contraste */}
        {!contrasteOk ? (
          <div role="alert" style={{ marginTop: 'var(--ps-space-3)', display: 'flex', alignItems: 'center', gap: 8, color: 'var(--ps-vermelho)', fontSize: 'var(--ps-fs-sm)' }}>
            <AlertTriangle size={16} />
            Contraste baixo entre o texto e o fundo{razao != null ? ` (${razao.toFixed(1)}:1, mínimo 4,5:1)` : ''}. Clareie o fundo para poder salvar.
          </div>
        ) : null}
      </section>

      {/* Cores dos gráficos */}
      <section style={{ ...cartao, marginBottom: 'var(--ps-space-5)' }}>
        <div style={rot}>Cores dos gráficos<AjudaCampo chave="configuracoes.aparencia.cores" /></div>
        <div style={{ marginTop: 'var(--ps-space-3)', display: 'flex', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
          {PALETAS.map((p) => {
            const ativo = p.id === paletaAtual
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => escolherPaleta(p)}
                aria-pressed={ativo}
                style={{ cursor: 'pointer', border: `1px solid ${ativo ? 'var(--ps-destaque)' : 'var(--ps-borda)'}`, borderRadius: 'var(--ps-raio-botao)', padding: '8px 10px', background: 'var(--ps-superficie)', display: 'flex', alignItems: 'center', gap: 8, outline: ativo ? '2px solid var(--ps-destaque)' : 'none', outlineOffset: 2 }}
              >
                <span style={{ display: 'flex', gap: 2 }}>{p.cores.slice(0, 5).map((c, i) => <span key={i} style={{ width: 12, height: 12, borderRadius: 3, background: c }} />)}</span>
                <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-texto)' }}>{p.nome}</span>
                {ativo ? <Check size={14} style={{ color: 'var(--ps-destaque)' }} /> : null}
              </button>
            )
          })}
        </div>
        {/* cor livre por série (até 8) — coberto pelo "?" do cabeçalho via data-ajuda */}
        <div data-ajuda="configuracoes.aparencia.cores" style={{ marginTop: 'var(--ps-space-4)', display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
          {graficos.slice(0, 8).map((cor, i) => (
            <span key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
              <input type="color" value={cor} onChange={(e) => mudarSerie(i, e.target.value)} style={inputCor} aria-label={`Cor da série ${i + 1} dos gráficos`} />
              <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>Série {i + 1}</span>
            </span>
          ))}
        </div>
      </section>

      {/* Prévia ao vivo: mini BI */}
      <section style={{ ...cartao, marginBottom: 'var(--ps-space-5)' }}>
        <div style={{ ...rot, marginBottom: 'var(--ps-space-3)' }}>Prévia</div>
        <div style={{ background: 'var(--ps-fundo)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)', color: 'var(--ps-texto)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--ps-space-2)' }}>
            {[{ r: 'Receita', v: 'R$ 128k' }, { r: 'Margem', v: '32%' }, { r: 'Clientes', v: '24' }].map((k) => (
              <div key={k.r} style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: 'var(--ps-space-3)' }}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{k.r}</div>
                <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-destaque)' }}>{k.v}</div>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 'var(--ps-space-4)', display: 'flex', alignItems: 'flex-end', gap: 6, height: 72 }}>
            {[42, 68, 54, 90, 63, 78].map((h, i) => (
              <span key={i} style={{ flex: 1, height: `${h}%`, borderRadius: '4px 4px 0 0', background: `var(--ps-grafico-${i + 1})` }} />
            ))}
          </div>
          <div style={{ marginTop: 'var(--ps-space-4)' }}>
            {['Cliente A · R$ 42k', 'Cliente B · R$ 31k', 'Cliente C · R$ 18k'].map((l, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: i === 0 ? 'none' : '1px solid var(--ps-borda)', fontSize: 'var(--ps-fs-sm)' }}>
                <span>{l.split(' · ')[0]}</span><span style={{ color: 'var(--ps-texto-suave)' }}>{l.split(' · ')[1]}</span>
              </div>
            ))}
          </div>
          <div style={{ marginTop: 'var(--ps-space-4)', display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)' }}>
            <span style={rot}>Status fixo</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)' }}><i style={{ width: 10, height: 10, borderRadius: 999, background: 'var(--ps-verde)' }} /> ok</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)' }}><i style={{ width: 10, height: 10, borderRadius: 999, background: 'var(--ps-amarelo)' }} /> atenção</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)' }}><i style={{ width: 10, height: 10, borderRadius: 999, background: 'var(--ps-vermelho)' }} /> problema</span>
          </div>
        </div>
      </section>

      {/* Ações */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={salvar}
          disabled={salvarBloqueado}
          style={{ background: 'var(--ps-destaque)', color: '#fff', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, minHeight: 'var(--ps-campo-altura)', cursor: salvarBloqueado ? 'not-allowed' : 'pointer', opacity: salvarBloqueado ? 0.4 : 1 }}
        >
          {salvando ? 'Salvando…' : 'Salvar'}
        </button>
        <button
          type="button"
          onClick={voltarAoPadrao}
          disabled={salvando || carregando || !userId}
          style={{ background: 'var(--ps-superficie)', color: 'var(--ps-texto)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, minHeight: 'var(--ps-campo-altura)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, opacity: salvando || carregando || !userId ? 0.4 : 1 }}
        >
          <RotateCcw size={15} /> Voltar ao padrão
        </button>
        {salvo ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-verde)' }}><Check size={15} /> Salvo</span> : null}
        {sujo && !salvo && contrasteOk ? <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)' }}>Prévia aplicada — salve para manter.</span> : null}
      </div>
    </PaginaPremium>
  )
}
