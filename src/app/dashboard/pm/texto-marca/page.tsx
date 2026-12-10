'use client'
// P&M · Tela 125 · Assistente de IA operacional · "Texto no tom da marca" (req 2d88b98a)
//   "ref. mercado: Geração e reescrita de texto no tom da marca, com verificação de palavras bloqueadas."
// Escolhe o cliente (carrega o kit da marca), gera a partir de um assunto ou reescreve um texto, no tom de voz e
// sem as palavras bloqueadas do cliente. Chama a rota /api/pm/texto-marca (fn_agency_marca_ler + aiGuardedCall +
// conferePeca), que GARANTE que termo proibido não sai e avisa se faltou termo obrigatório. A pessoa revisa e copia.
// RD-106: casco PaginaPremium + kit + tokens --ps-* (sem hex/fonte solta e sem emoji como ícone).
// RD-95: "?" em todo campo/ação (chaves pm.texto_marca.* semeadas na PR de banco #7481).
// RD-42: custo de IA pela guarda da empresa; sem IA/kit, o estado é honesto. Code: auditor_pdca_2.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Sparkles, ClipboardCopy, Check } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { CampoFormulario } from '@/components/comum/FormularioLateral'
import { EstadoVazio } from '@/components/comum/EstadosTela'

const BORDA = 'var(--ps-borda)'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const SUPERF = 'var(--ps-superficie)'

const inp: CSSProperties = {
  width: '100%', height: 'var(--ps-campo-altura, 40px)', padding: '0 10px',
  border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)',
  background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)',
}
const area: CSSProperties = { ...inp, height: 'auto', minHeight: 140, padding: '10px', lineHeight: 1.5, resize: 'vertical' }
const botaoBase: CSSProperties = {
  height: 'var(--ps-campo-altura, 40px)', padding: '0 16px', borderRadius: 'var(--ps-raio-botao, 8px)',
  fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer',
}
const botaoPrimario: CSSProperties = { ...botaoBase, background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)', border: 'none' }
const botaoSecundario: CSSProperties = { ...botaoBase, background: SUPERF, color: TEXTO, border: `1px solid ${BORDA}` }
const cartao: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao, 12px)', background: SUPERF, padding: 'var(--ps-space-4, 16px)' }

function Campo({ rotulo, chave, obrigatorio, children }: { rotulo: string; chave: string; obrigatorio?: boolean; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio}>{children}</CampoFormulario>
}

type Cliente = { id: string; nome: string }
type Modo = 'gerar' | 'reescrever'
type Resultado = { texto: string; termos_removidos: boolean; obrigatorios_faltando: string[] }

export default function TextoMarcaPage() {
  const { companyIds } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null
  const key = useMemo(() => companyId ?? '', [companyId])

  const [clientes, setClientes] = useState<Cliente[]>([])
  const [clienteId, setClienteId] = useState('')
  const [modo, setModo] = useState<Modo>('gerar')
  const [assunto, setAssunto] = useState('')
  const [texto, setTexto] = useState('')

  const [busy, setBusy] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [copiado, setCopiado] = useState(false)

  useEffect(() => {
    if (!companyId) { setClientes([]); return }
    void (async () => {
      const { data } = await supabase.from('agency_clientes').select('id,nome').eq('company_id', companyId).is('excluido_em', null).order('nome')
      setClientes(((data ?? []) as Cliente[]))
    })()
  }, [key, companyId])

  async function escrever() {
    if (!companyId) return
    if (!clienteId) { setAviso('Escolha o cliente para usar o tom da marca dele.'); return }
    if (modo === 'gerar' && !assunto.trim()) { setAviso('Diga o assunto do texto a gerar.'); return }
    if (modo === 'reescrever' && !texto.trim()) { setAviso('Cole o texto que quer reescrever.'); return }
    setBusy(true); setAviso(null); setResultado(null); setCopiado(false)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess.session?.access_token
      if (!token) { setAviso('Sessão expirada — entre de novo para usar o assistente.'); return }
      const res = await fetch('/api/pm/texto-marca', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ companyId, clienteId, modo, assunto: assunto.trim(), texto: texto.trim() }),
      })
      const j = await res.json().catch(() => ({ ok: false }))
      if (!j?.ok) { setAviso(j?.aviso || j?.erro || 'Não consegui escrever o texto agora. Tente de novo.'); return }
      setResultado({ texto: String(j.texto ?? ''), termos_removidos: !!j.termos_removidos, obrigatorios_faltando: (j.obrigatorios_faltando ?? []) as string[] })
    } catch {
      setAviso('Não consegui escrever o texto agora. Tente de novo.')
    } finally {
      setBusy(false)
    }
  }

  async function copiar() {
    if (!resultado?.texto) return
    try { await navigator.clipboard.writeText(resultado.texto); setCopiado(true); setTimeout(() => setCopiado(false), 2000) } catch { /* sem clipboard */ }
  }

  return (
    <PaginaPremium
      titulo="Texto no tom da marca"
      subtitulo="P&M · gere ou reescreva textos no tom de voz do cliente, sem as palavras bloqueadas"
      ajudaChave="pm.texto_marca.tela"
    >
      {!companyId ? (
        <EstadoVazio
          icone={<Sparkles size={28} strokeWidth={1.5} />}
          titulo="Escolha uma empresa"
          descricao="Selecione uma única agência no topo para usar o assistente de texto no tom da marca."
        />
      ) : (
        <div style={{ display: 'grid', gap: 'var(--ps-space-4, 16px)', maxWidth: 820 }}>
          <div style={cartao}>
            <div style={{ display: 'grid', gap: 'var(--ps-space-3, 12px)' }}>
              <Campo rotulo="Cliente" chave="pm.texto_marca.cliente" obrigatorio>
                <select style={inp} value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
                  <option value="">— escolha o cliente —</option>
                  {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </Campo>

              <Campo rotulo="O que fazer" chave="pm.texto_marca.modo">
                <div style={{ display: 'inline-flex', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)', overflow: 'hidden' }}>
                  {(['gerar', 'reescrever'] as Modo[]).map((m) => {
                    const ativo = modo === m
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setModo(m)}
                        style={{
                          height: 'var(--ps-campo-altura, 40px)', padding: '0 16px', border: 'none', cursor: 'pointer',
                          fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600,
                          background: ativo ? 'var(--ps-destaque)' : SUPERF,
                          color: ativo ? 'var(--ps-destaque-contraste)' : TEXTO,
                        }}
                      >
                        {m === 'gerar' ? 'Gerar texto novo' : 'Reescrever texto'}
                      </button>
                    )
                  })}
                </div>
              </Campo>

              {modo === 'gerar' ? (
                <Campo rotulo="Assunto" chave="pm.texto_marca.assunto" obrigatorio>
                  <textarea style={area} value={assunto} onChange={(e) => setAssunto(e.target.value)} placeholder="Sobre o que é o texto: objetivo, público e o que não pode faltar." />
                </Campo>
              ) : (
                <Campo rotulo="Texto a reescrever" chave="pm.texto_marca.texto" obrigatorio>
                  <textarea style={area} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Cole aqui o texto que quer deixar no tom da marca." />
                </Campo>
              )}

              {aviso ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{aviso}</div> : null}

              <div>
                <button type="button" style={botaoPrimario} onClick={() => void escrever()} disabled={busy}>
                  <Sparkles size={16} strokeWidth={2} /> {busy ? 'Escrevendo…' : (modo === 'gerar' ? 'Gerar' : 'Reescrever')}
                </button>
              </div>
            </div>
          </div>

          {resultado ? (
            <div style={cartao}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--ps-space-3, 12px)' }}>
                <span style={{ fontSize: 'var(--ps-fs-md, 16px)', fontWeight: 700, color: TEXTO }}>Resultado</span>
                <button type="button" style={botaoSecundario} onClick={() => void copiar()}>
                  {copiado ? <Check size={15} strokeWidth={2} /> : <ClipboardCopy size={15} strokeWidth={1.75} />} {copiado ? 'Copiado' : 'Copiar'}
                </button>
              </div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, lineHeight: 1.6 }}>{resultado.texto}</div>
              {(resultado.termos_removidos || resultado.obrigatorios_faltando.length > 0) ? (
                <div style={{ marginTop: 'var(--ps-space-3, 12px)', paddingTop: 'var(--ps-space-3, 12px)', borderTop: `1px solid ${BORDA}`, fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, display: 'grid', gap: 4 }}>
                  {resultado.termos_removidos ? <div>Uma palavra bloqueada do cliente foi removida automaticamente. Revise antes de usar.</div> : null}
                  {resultado.obrigatorios_faltando.length > 0 ? <div>Termos obrigatórios que não entraram: {resultado.obrigatorios_faltando.join(', ')}.</div> : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </PaginaPremium>
  )
}
