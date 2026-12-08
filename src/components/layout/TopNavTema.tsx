'use client'
// Acesso rápido às cores no canto superior direito (UP-B1, CEO 07/12). Um toque no ícone abre um popover
// com os 4 conjuntos prontos + as 3 paletas de gráfico; aplica AO VIVO e salva na MESMA preferência da tela
// Aparência (erp_usuario_preferencia, RLS do próprio usuário) — sem duplicar lógica (src/theme/preferencias).
// "Mais opções" leva à tela Aparência (cor livre, contraste, prévia). Só para o usuário; não muda nada para
// a empresa nem para os outros. Semáforo e marca ficam fixos.
import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Palette, Check } from 'lucide-react'
import { useUsuario } from '@/lib/AuthProvider'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import {
  type CoresTela,
  CONJUNTOS, PALETAS, GRAFICOS_PS, BRANCO,
  mesmaPaleta, mesmoConjunto, aplicarCoresLocais,
  carregarPreferenciaCores, salvarPreferenciaCores,
} from '@/theme/preferencias'

export default function TopNavTema() {
  const { userId } = useUsuario()
  const [aberto, setAberto] = useState(false)
  const [cores, setCores] = useState<CoresTela>({ ...BRANCO, graficos: [...GRAFICOS_PS] })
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

  // lê a preferência atual uma vez (para destacar o que está ativo e preservar os gráficos ao trocar o conjunto)
  useEffect(() => {
    if (!aberto || carregado) return
    let vivo = true
    void carregarPreferenciaCores().then((c) => {
      if (!vivo) return
      if (c) setCores({ ...c, graficos: Array.isArray(c.graficos) && c.graficos.length >= 8 ? c.graficos.slice(0, 8) : [...GRAFICOS_PS] })
      setCarregado(true)
    })
    return () => { vivo = false }
  }, [aberto, carregado])

  const conjuntoAtivo = useMemo(() => CONJUNTOS.find((c) => mesmoConjunto(cores, c.cores))?.id ?? null, [cores])
  const paletaAtiva = useMemo(() => PALETAS.find((p) => mesmaPaleta(cores.graficos, p.cores))?.id ?? null, [cores])

  async function aplicar(next: CoresTela) {
    setCores(next)
    aplicarCoresLocais(next)              // prévia imediata
    if (userId) await salvarPreferenciaCores(userId, next)  // salva por usuário (upsert idempotente)
  }

  const escolherConjunto = (id: string) => {
    const c = CONJUNTOS.find((x) => x.id === id)
    if (c) void aplicar({ ...c.cores, graficos: cores.graficos ?? [...GRAFICOS_PS] })
  }
  const escolherPaleta = (id: string) => {
    const p = PALETAS.find((x) => x.id === id)
    if (p) void aplicar({ ...cores, graficos: [...p.cores] })
  }

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label="Cores do painel"
        title="Cores do painel"
        aria-haspopup="menu"
        aria-expanded={aberto}
        data-testid="header-tema"
        onClick={() => setAberto((v) => !v)}
        className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 rounded-lg hover:bg-[#3D2314]/8 flex items-center justify-center transition-colors text-[#3D2314]"
      >
        <Palette size={18} />
      </button>

      {aberto && (
        <div role="menu" className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-1.5rem)] bg-white rounded-xl shadow-lg border border-[#3D2314]/10 p-3 z-30">
          <div className="flex items-center gap-1 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#3D2314]/60">Cores do painel</span>
            <AjudaCampo chave="configuracoes.aparencia.tema" />
          </div>

          {/* Conjuntos prontos */}
          <div className="grid grid-cols-2 gap-2">
            {CONJUNTOS.map((c) => {
              const ativo = c.id === conjuntoAtivo
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => escolherConjunto(c.id)}
                  aria-pressed={ativo}
                  className="flex items-center gap-2 rounded-lg border p-2 text-left transition-colors"
                  style={{ borderColor: ativo ? 'var(--ps-destaque)' : 'rgba(61,35,20,0.14)', outline: ativo ? '1.5px solid var(--ps-destaque)' : 'none', outlineOffset: 1 }}
                >
                  <span className="flex gap-0.5 shrink-0">
                    <span style={{ width: 14, height: 14, borderRadius: 4, background: c.cores.fundo, border: '1px solid rgba(61,35,20,0.14)' }} />
                    <span style={{ width: 14, height: 14, borderRadius: 4, background: c.cores.destaque }} />
                  </span>
                  <span className="text-[12px] font-semibold text-[#3D2314] truncate">{c.nome}</span>
                  {ativo ? <Check size={13} className="ml-auto shrink-0" style={{ color: 'var(--ps-destaque)' }} /> : null}
                </button>
              )
            })}
          </div>

          {/* Paletas de gráfico */}
          <div className="text-[11px] font-bold uppercase tracking-wide text-[#3D2314]/60 mt-3 mb-1.5">Cores dos gráficos</div>
          <div className="flex gap-1.5 flex-wrap">
            {PALETAS.map((p) => {
              const ativo = p.id === paletaAtiva
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => escolherPaleta(p.id)}
                  aria-pressed={ativo}
                  className="flex items-center gap-1.5 rounded-lg border px-2 py-1.5 transition-colors"
                  style={{ borderColor: ativo ? 'var(--ps-destaque)' : 'rgba(61,35,20,0.14)', outline: ativo ? '1.5px solid var(--ps-destaque)' : 'none', outlineOffset: 1 }}
                >
                  <span className="flex gap-0.5">
                    {p.cores.slice(0, 4).map((cor, i) => <span key={i} style={{ width: 9, height: 9, borderRadius: 2, background: cor }} />)}
                  </span>
                  <span className="text-[12px] font-semibold text-[#3D2314]">{p.nome}</span>
                  {ativo ? <Check size={12} style={{ color: 'var(--ps-destaque)' }} /> : null}
                </button>
              )
            })}
          </div>

          <Link
            href="/dashboard/configuracoes/aparencia"
            onClick={() => setAberto(false)}
            className="block mt-3 pt-2.5 border-t border-[#3D2314]/10 text-[12px] font-semibold text-[#3D2314] hover:underline"
          >
            Mais opções (cor livre, contraste, prévia) →
          </Link>
        </div>
      )}
    </div>
  )
}
