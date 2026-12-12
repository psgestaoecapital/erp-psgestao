'use client'
// Seletor de cores do topo (UP-B1, CEO 07/12 · estilo ultra premium, CEO 12/12/2026 08:07). Um toque no ícone abre
// as 3 escolhas do estilo — cor da BARRA LATERAL, tom do OURO e PALETA INTERNA — com a PRÉVIA da tela na hora (fundo
// branco, contornos ouro, item ativo marcado e sublista aberta com linha de ouro). Aplica AO VIVO e salva na MESMA
// preferência do usuário (erp_usuario_preferencia.cores.estilo, RLS do próprio usuário). Padrão da casa (CEO 12/12 08:29):
// Verde petróleo · Mel · Pastel premium. "Mais opções" leva à tela Aparência (fundo, contraste, gráficos). Semáforo e marca fixos.
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Palette, Check, RotateCcw } from 'lucide-react'
import { useUsuario } from '@/lib/AuthProvider'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { type CoresTela, carregarPreferenciaCores, salvarPreferenciaCores } from '@/theme/preferencias'
import {
  type EstiloPremium, BARRAS, OUROS, PALETAS_INTERNAS, ESTILO_PADRAO,
  sanitizarEstilo, coresDoEstilo, aplicarEstiloPremium, textoSobre, misturar,
} from '@/theme/estilo-premium'

export default function TopNavTema() {
  const { userId } = useUsuario()
  const [aberto, setAberto] = useState(false)
  const [pref, setPref] = useState<CoresTela | null>(null)
  const [estilo, setEstilo] = useState<EstiloPremium>(ESTILO_PADRAO)
  const [carregado, setCarregado] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  // fecha ao clicar fora / Esc
  useEffect(() => {
    if (!aberto) return
    const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false) }
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onEsc)
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc) }
  }, [aberto])

  // lê a preferência atual uma vez (para marcar o que está ativo e preservar o resto da preferência ao salvar)
  useEffect(() => {
    if (!aberto || carregado) return
    let vivo = true
    void carregarPreferenciaCores().then((c) => {
      if (!vivo) return
      setPref(c)
      setEstilo(sanitizarEstilo(c?.estilo))
      setCarregado(true)
    })
    return () => { vivo = false }
  }, [aberto, carregado])

  async function escolher(parcial: Partial<EstiloPremium>) {
    const next = { ...estilo, ...parcial }
    setEstilo(next)
    aplicarEstiloPremium(next) // prévia imediata no sistema inteiro
    if (userId) {
      const base: CoresTela = pref ?? { fundo: '#FFFFFF', superficie: '#FFFFFF', icone: '', destaque: '' }
      const cores: CoresTela = { ...base, estilo: next }
      setPref(cores)
      await salvarPreferenciaCores(userId, cores) // upsert idempotente, só do próprio usuário
    }
  }

  const cores = useMemo(() => coresDoEstilo(estilo), [estilo])
  const padrao = estilo.barra === ESTILO_PADRAO.barra && estilo.ouro === ESTILO_PADRAO.ouro && estilo.paleta === ESTILO_PADRAO.paleta

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label="Cores do painel"
        title="Cores do painel"
        aria-haspopup="dialog"
        aria-expanded={aberto}
        data-testid="header-tema"
        onClick={() => setAberto((v) => !v)}
        className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 rounded-lg hover:bg-[#3D2314]/8 flex items-center justify-center transition-colors text-[#3D2314]"
      >
        <Palette size={18} />
      </button>

      {aberto && (
        <div
          role="dialog"
          aria-label="Cores do painel"
          data-testid="seletor-estilo"
          className="absolute right-0 top-full mt-2 w-[680px] max-w-[calc(100vw-1.5rem)] max-h-[80vh] overflow-y-auto bg-white rounded-xl shadow-lg p-4 z-30"
          style={{ border: '1px solid var(--ps-moldura, #E4D3A3)' }}
        >
          <div className="flex items-center gap-1 mb-3">
            <span className="text-[12px] font-bold uppercase tracking-wide text-[#3D2314]/70">Cores do painel</span>
            <AjudaCampo chave="configuracoes.aparencia.tema" />
            {!padrao && (
              <button
                type="button"
                onClick={() => void escolher(ESTILO_PADRAO)}
                className="ml-auto flex items-center gap-1 text-[12px] font-semibold text-[#3D2314] hover:underline"
              >
                <RotateCcw size={13} /> Voltar ao padrão da casa
              </button>
            )}
          </div>

          {/* PRÉVIA: como fica a tela com a combinação escolhida */}
          <div className="flex items-center gap-1 mb-1.5">
            <span className="text-[12px] font-semibold text-[#3D2314]/80">Como fica a tela</span>
            <AjudaCampo chave="configuracoes.estilo_previa" />
          </div>
          <Previa barra={cores.barra} ouro={cores.ouro} paleta={cores.paleta} />

          <Grupo titulo="Cor da barra lateral" chave="configuracoes.estilo_barra">
            {BARRAS.map((b) => (
              <Amostra key={b.id} nome={b.nome} ativo={b.id === estilo.barra} onClick={() => void escolher({ barra: b.id })}>
                <span style={{ width: 14, height: 14, borderRadius: 4, background: b.cor, display: 'inline-block' }} />
              </Amostra>
            ))}
          </Grupo>

          <Grupo titulo="Tom do ouro" chave="configuracoes.estilo_ouro">
            {OUROS.map((o) => (
              <Amostra key={o.id} nome={o.nome} ativo={o.id === estilo.ouro} onClick={() => void escolher({ ouro: o.id })}>
                <span style={{ width: 14, height: 14, borderRadius: 4, background: o.cor, display: 'inline-block' }} />
              </Amostra>
            ))}
          </Grupo>

          <Grupo titulo="Paleta interna da tela" chave="configuracoes.estilo_paleta">
            {PALETAS_INTERNAS.map((p) => (
              <Amostra key={p.id} nome={p.nome} ativo={p.id === estilo.paleta} onClick={() => void escolher({ paleta: p.id })}>
                <span className="flex gap-px">
                  {p.cores.map((c, i) => <span key={i} style={{ width: 7, height: 14, background: c, display: 'inline-block' }} />)}
                </span>
              </Amostra>
            ))}
          </Grupo>

          <Link
            href="/dashboard/configuracoes/aparencia"
            onClick={() => setAberto(false)}
            className="block mt-3 pt-2.5 border-t border-[#3D2314]/10 text-[12px] font-semibold text-[#3D2314] hover:underline"
          >
            Mais opções (fundo, contraste, cores dos gráficos) →
          </Link>
        </div>
      )}
    </div>
  )
}

function Grupo({ titulo, chave, children }: { titulo: string; chave: string; children: React.ReactNode }) {
  return (
    <div className="mt-3">
      <div className="flex items-center gap-1 mb-1.5">
        <span className="text-[12px] font-semibold text-[#3D2314]/80">{titulo}</span>
        <AjudaCampo chave={chave} />
      </div>
      <div className="flex gap-1.5 flex-wrap">{children}</div>
    </div>
  )
}

function Amostra({ nome, ativo, onClick, children }: { nome: string; ativo: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={ativo}
      className="flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors hover:bg-[#3D2314]/5"
      style={{ borderColor: ativo ? 'var(--ps-ouro, #C8941A)' : 'rgba(61,35,20,0.14)', outline: ativo ? '1.5px solid var(--ps-ouro, #C8941A)' : 'none', outlineOffset: 1 }}
    >
      {children}
      <span className="text-[12px] font-medium text-[#3D2314] whitespace-nowrap">{nome}</span>
      {ativo ? <Check size={12} style={{ color: 'var(--ps-ouro, #C8941A)' }} /> : null}
    </button>
  )
}

// Mini-tela (só ilustração, sem dado de cliente): barra lateral com o módulo ativo em ouro e a sublista aberta marcada;
// tela branca com contorno ouro, indicadores e etapas na paleta interna.
function Previa({ barra, ouro, paleta }: { barra: string; ouro: string; paleta: string[] }) {
  const moldura = misturar(ouro, '#FFFFFF', 0.3)
  const sobreOuro = textoSobre(ouro)
  const textoBarra = '#F4F1EA'
  const kpis = [['Em aberto', '71'], ['Ganhas', '40'], ['Perdidas', '5'], ['No funil', '116']]
  const etapas = ['Prospecção', 'Visita', 'Orçado', 'Proposta', 'Negociação']
  return (
    <div className="flex rounded-xl overflow-hidden bg-white" style={{ border: `1px solid ${ouro}`, height: 210 }} aria-hidden>
      <div className="shrink-0 py-2.5" style={{ width: 132, background: barra, borderRight: `1px solid ${ouro}` }}>
        <div className="px-3 text-[12px] font-semibold" style={{ color: '#FFFFFF' }}>PS Gestão</div>
        <div className="px-3 pb-2 text-[11px] tracking-wide" style={{ color: ouro }}>CAPITAL · ERP</div>
        <div className="px-3 py-1 text-[11px]" style={{ color: textoBarra }}>Painel</div>
        <div className="mx-1.5 px-2 py-1 text-[11px] font-semibold rounded-md" style={{ background: ouro, color: sobreOuro }}>Comercial</div>
        <div className="ml-4 my-1" style={{ borderLeft: `2px solid ${ouro}` }}>
          <div className="mx-1 px-1.5 py-0.5 text-[11px] font-semibold rounded flex items-center gap-1" style={{ color: '#FFFFFF', background: 'rgba(255,255,255,0.10)' }}>
            <span style={{ width: 5, height: 5, borderRadius: 9, background: ouro, display: 'inline-block' }} />Oportunidades
          </div>
          <div className="px-2.5 py-0.5 text-[11px]" style={{ color: textoBarra, opacity: 0.75 }}>Orçamentos</div>
        </div>
        <div className="px-3 py-1 text-[11px]" style={{ color: textoBarra }}>Obras</div>
        <div className="px-3 py-1 text-[11px]" style={{ color: textoBarra }}>Financeiro</div>
      </div>
      <div className="flex-1 min-w-0 p-2.5">
        <div className="flex items-center justify-between pb-1.5 mb-2" style={{ borderBottom: `1px solid ${moldura}` }}>
          <span className="text-[14px] font-semibold text-[#2A1E16]">Oportunidades</span>
          <span className="text-[11px] font-semibold rounded-md px-2 py-1" style={{ background: ouro, color: sobreOuro }}>+ Nova</span>
        </div>
        <div className="grid grid-cols-4 gap-1.5 mb-2">
          {kpis.map(([r, v], i) => (
            <div key={r} className="rounded-lg p-1.5 bg-white" style={{ border: `1px solid ${moldura}` }}>
              <div className="text-[11px] text-[#6B5D50] truncate">{r}</div>
              <div className="text-[13px] font-semibold" style={{ color: paleta[i % paleta.length] }}>{v}</div>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {etapas.map((e, i) => (
            <div key={e} className="rounded-lg p-1.5 bg-white min-w-0" style={{ border: `1px solid ${moldura}`, borderTop: `3px solid ${paleta[i]}` }}>
              <div className="text-[11px] font-semibold truncate" style={{ color: paleta[i] }}>{e}</div>
              <div className="mt-1 h-3 rounded" style={{ background: misturar(paleta[i], '#FFFFFF', 0.85) }} />
              <div className="mt-1 h-3 rounded" style={{ background: misturar(paleta[i], '#FFFFFF', 0.9) }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
