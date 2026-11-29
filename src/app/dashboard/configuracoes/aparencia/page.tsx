'use client'
// Configurações › Aparência (CEO 28/11, RD-106) — cada usuário escolhe as cores da tela e salva uma vez (edita depois).
// FATIA 2a: 4 conjuntos prontos (Branco PS padrão, Areia, Grafite claro, Escuro), prévia AO VIVO (mini BI com KPI,
// gráfico e tabela) e os botões Salvar / Voltar ao padrão. Grava em erp_usuario_preferencia.cores (RLS: só do próprio
// usuário). A cor livre por item e a checagem de contraste 4,5:1 entram na fatia 2b; a paleta de gráficos e o modo
// escuro completo (superfície/borda/texto) na fatia 3. O ThemeApplier (fatia 1) aplica estas cores no painel inteiro.
// Semáforo (verde/amarelo/vermelho) e documentos da marca NÃO mudam — ficam fixos.
import { useEffect, useMemo, useState } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useUsuario } from '@/lib/AuthProvider'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { UI_PADRAO_DEFAULT } from '@/theme/ui-padrao'

// Cada conjunto preenche as cores que o usuário pode trocar. Os conjuntos claros deixam texto/borda no padrão do banco;
// o Escuro traz também texto/superfície/borda para a prévia ficar legível (o swap completo do modo escuro é a fatia 3).
type CoresTela = {
  fundo: string
  superficie: string
  icone: string
  destaque: string
  texto?: string
  texto_suave?: string
  borda?: string
  estrutura?: string
}

type Conjunto = { id: string; nome: string; descricao: string; cores: CoresTela }

const BRANCO: CoresTela = { fundo: '#FFFFFF', superficie: '#FFFFFF', icone: '#C8941A', destaque: '#C8941A' }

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

// Chaves de cor que a Aparência governa (as que o ThemeApplier publica como --ps-*). Mantém o semáforo/marca fora.
const CHAVES: (keyof CoresTela)[] = ['fundo', 'superficie', 'icone', 'destaque', 'texto', 'texto_suave', 'borda', 'estrutura']
const VAR: Record<keyof CoresTela, string> = {
  fundo: '--ps-fundo', superficie: '--ps-superficie', icone: '--ps-icone', destaque: '--ps-destaque',
  texto: '--ps-texto', texto_suave: '--ps-texto-suave', borda: '--ps-borda', estrutura: '--ps-estrutura',
}

// Publica as cores escolhidas no documento (prévia ao vivo no painel). Chave ausente volta ao padrão do seed.
function aplicarCoresLocais(c: CoresTela | null) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const k of CHAVES) {
    const seed = k in UI_PADRAO_DEFAULT.cores ? (UI_PADRAO_DEFAULT.cores as unknown as Record<string, string>)[k] : undefined
    const v = c?.[k] ?? seed
    if (v) root.style.setProperty(VAR[k], v)
  }
}

function mesmoConjunto(a: CoresTela | null, b: CoresTela): boolean {
  if (!a) return false
  return a.fundo === b.fundo && a.superficie === b.superficie && a.icone === b.icone && a.destaque === b.destaque
}

export default function AparenciaPage() {
  const { userId } = useUsuario()
  const [selId, setSelId] = useState<string>('branco')
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [sujo, setSujo] = useState(false)
  const [salvo, setSalvo] = useState(false)

  const sel = useMemo(() => CONJUNTOS.find((c) => c.id === selId) ?? CONJUNTOS[0], [selId])

  useEffect(() => {
    let vivo = true
    ;(async () => {
      try {
        const { data } = await supabase.from('erp_usuario_preferencia').select('cores').maybeSingle()
        if (vivo && data?.cores) {
          const achado = CONJUNTOS.find((c) => mesmoConjunto(data.cores as CoresTela, c.cores))
          if (achado) setSelId(achado.id)
        }
      } catch { /* sem preferência → Branco PS */ } finally { if (vivo) setCarregando(false) }
    })()
    return () => { vivo = false }
  }, [])

  // prévia ao vivo sempre que a escolha muda (reflete no painel inteiro na hora)
  useEffect(() => { if (!carregando) aplicarCoresLocais(sel.cores) }, [sel, carregando])

  const escolher = (id: string) => { setSelId(id); setSujo(true); setSalvo(false) }

  async function salvar() {
    if (!userId || salvando) return
    setSalvando(true)
    try {
      const { error } = await supabase.from('erp_usuario_preferencia')
        .upsert({ user_id: userId, cores: sel.cores, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
      if (!error) { setSujo(false); setSalvo(true) }
    } finally { setSalvando(false) }
  }

  async function voltarAoPadrao() {
    if (!userId || salvando) return
    setSalvando(true)
    try {
      const { error } = await supabase.from('erp_usuario_preferencia')
        .upsert({ user_id: userId, cores: null, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
      if (!error) { setSelId('branco'); setSujo(false); setSalvo(true); aplicarCoresLocais(BRANCO) }
    } finally { setSalvando(false) }
  }

  const rot: React.CSSProperties = { fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1, color: 'var(--ps-texto-suave)' }
  const cartao: React.CSSProperties = { background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)' }

  return (
    <PaginaPremium
      titulo="Aparência"
      subtitulo="Deixe o painel com a sua cara. É só para você — não muda nada para os outros nem para a empresa."
      ajudaChave="configuracoes.aparencia.tema"
      estreito
    >
      {/* Conjuntos prontos */}
      <section style={{ marginBottom: 'var(--ps-space-5)' }}>
        <div style={rot}>Cores da tela</div>
        <div style={{ marginTop: 'var(--ps-space-3)', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 'var(--ps-space-3)' }}>
          {CONJUNTOS.map((c) => {
            const ativo = c.id === selId
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => escolher(c.id)}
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

      {/* Prévia ao vivo: mini BI */}
      <section style={{ ...cartao, marginBottom: 'var(--ps-space-5)' }}>
        <div style={{ ...rot, marginBottom: 'var(--ps-space-3)' }}>Prévia</div>
        <div style={{ background: 'var(--ps-fundo)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)', color: 'var(--ps-texto)' }}>
          {/* KPIs */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--ps-space-2)' }}>
            {[{ r: 'Receita', v: 'R$ 128k' }, { r: 'Margem', v: '32%' }, { r: 'Clientes', v: '24' }].map((k) => (
              <div key={k.r} style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: 'var(--ps-space-3)' }}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{k.r}</div>
                <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-destaque)' }}>{k.v}</div>
              </div>
            ))}
          </div>
          {/* Gráfico */}
          <div style={{ marginTop: 'var(--ps-space-4)', display: 'flex', alignItems: 'flex-end', gap: 6, height: 72 }}>
            {[42, 68, 54, 90, 63, 78].map((h, i) => (
              <span key={i} style={{ flex: 1, height: `${h}%`, borderRadius: '4px 4px 0 0', background: 'var(--ps-destaque)', opacity: 0.5 + i * 0.08 }} />
            ))}
          </div>
          {/* Tabela */}
          <div style={{ marginTop: 'var(--ps-space-4)' }}>
            {['Cliente A · R$ 42k', 'Cliente B · R$ 31k', 'Cliente C · R$ 18k'].map((l, i) => (
              <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderTop: i === 0 ? 'none' : '1px solid var(--ps-borda)', fontSize: 'var(--ps-fs-sm)' }}>
                <span>{l.split(' · ')[0]}</span><span style={{ color: 'var(--ps-texto-suave)' }}>{l.split(' · ')[1]}</span>
              </div>
            ))}
          </div>
          {/* Semáforo FIXO — não segue a preferência */}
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
          disabled={!sujo || salvando || carregando || !userId}
          style={{ background: 'var(--ps-destaque)', color: '#fff', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, minHeight: 'var(--ps-campo-altura)', cursor: 'pointer', opacity: !sujo || salvando || carregando || !userId ? 0.4 : 1 }}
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
        {sujo && !salvo ? <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)' }}>Prévia aplicada — salve para manter.</span> : null}
      </div>
    </PaginaPremium>
  )
}
