'use client'
// IA PREDITIVA (P&M). Antecipa problemas da operação a partir de DADO REAL (RD-38) — jobs atrasados / em risco de
// atraso (prazo × ritmo), horas estouradas, margem em risco e sobrecarga de equipe. Cada previsão abre o registro real
// (job / painel da pessoa). Leitura pura (fn_pm_previsoes). "?" (RD-95) em cada indicador/filtro/ação. Escopo por
// company_id. RD-106 (CEO 28/11): casco PaginaPremium + kit premium + tokens --ps-* (padrão de tela no banco), sem
// hex/largura/fonte solta e sem emoji como ícone. Code: desenvolvedor_4_g.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Clock, Timer, TrendingDown, Users, ArrowRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

type Categoria = 'atraso' | 'horas' | 'margem' | 'sobrecarga'
type Previsao = { categoria: Categoria; severidade: 'alto' | 'medio'; titulo: string; detalhe: string; ref_tipo: string; ref_id: string; rota: string }
type Resposta = { ok: boolean; gerado_em?: string; resumo: { total: number; alto: number; medio: number }; previsoes: Previsao[] }

const CATS: { v: Categoria | 'todas'; l: string }[] = [
  { v: 'todas', l: 'Todas' },
  { v: 'atraso', l: 'Atraso' },
  { v: 'horas', l: 'Horas' },
  { v: 'margem', l: 'Margem' },
  { v: 'sobrecarga', l: 'Sobrecarga' },
]
const AJUDA_CAT: Record<Categoria, string> = {
  atraso: 'pm.ia_preditiva.atraso', horas: 'pm.ia_preditiva.horas', margem: 'pm.ia_preditiva.margem', sobrecarga: 'pm.ia_preditiva.sobrecarga',
}
const ICONE_CAT: Record<Categoria, ReactNode> = {
  atraso: <Clock size={18} strokeWidth={1.75} aria-hidden />,
  horas: <Timer size={18} strokeWidth={1.75} aria-hidden />,
  margem: <TrendingDown size={18} strokeWidth={1.75} aria-hidden />,
  sobrecarga: <Users size={18} strokeWidth={1.75} aria-hidden />,
}

export default function IaPreditivaPage() {
  const router = useRouter()
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [resp, setResp] = useState<Resposta | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<Categoria | 'todas'>('todas')

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_previsoes', { p_company_id: empresa })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as previsões. Tente de novo.')); setResp(null) } else { setResp(data as Resposta) }
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const lista = useMemo(() => (resp?.previsoes ?? []).filter((p) => filtro === 'todas' || p.categoria === filtro), [resp, filtro])

  const abrir = useCallback((p: Previsao) => {
    const chave = p.ref_tipo === 'pessoa' ? 'pessoa' : 'job'
    router.push(`${p.rota}?${chave}=${p.ref_id}`)
  }, [router])

  if (!empresa) {
    return (
      <PaginaPremium titulo="Previsões" subtitulo="Alertas ANTES do problema, do dado real dos jobs." ajudaChave="pm.ia_preditiva.tela">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as previsões da operação." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Previsões"
      subtitulo="Alertas ANTES do problema: atraso, horas estouradas, margem em risco e sobrecarga — do dado real dos jobs. Clique para abrir o registro."
      ajudaChave="pm.ia_preditiva.tela"
    >
      <FaixaKpi
        carregando={loading}
        itens={[
          { rotulo: 'Previsões', valor: String(resp?.resumo.total ?? 0), ajudaChave: 'pm.ia_preditiva.resumo' },
          { rotulo: 'Severidade alta', valor: String(resp?.resumo.alto ?? 0), ajudaChave: 'pm.ia_preditiva.severidade' },
          { rotulo: 'Severidade média', valor: String(resp?.resumo.medio ?? 0), ajudaChave: 'pm.ia_preditiva.severidade' },
        ]}
      />

      {/* Filtro por tipo */}
      <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', fontWeight: 600 }}>
          Filtrar por tipo<AjudaCampo chave="pm.ia_preditiva.filtro" />
        </span>
        {CATS.map((c) => {
          const ativo = filtro === c.v
          return (
            <button
              key={c.v}
              type="button"
              onClick={() => setFiltro(c.v)}
              data-testid={`iapred-filtro-${c.v}`}
              aria-pressed={ativo}
              style={{
                border: `1px solid ${ativo ? 'var(--ps-estrutura)' : 'var(--ps-borda)'}`,
                background: ativo ? 'var(--ps-estrutura)' : 'var(--ps-superficie)',
                color: ativo ? 'var(--ps-contraste, var(--ps-fundo))' : 'var(--ps-texto)',
                borderRadius: 999,
                padding: '6px 14px',
                fontSize: 'var(--ps-fs-sm, 14px)',
                fontWeight: 600,
                cursor: 'pointer',
                minHeight: 36,
              }}
            >
              {c.l}
            </button>
          )
        })}
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: 'var(--ps-texto-suave)' }}>Analisando os jobs…</div>
      ) : erro ? (
        <ErroAmigavel titulo="Não foi possível gerar as previsões" descricao={erro} aoTentar={() => void carregar()} />
      ) : lista.length === 0 ? (
        <div data-testid="iapred-vazio">
          <EstadoVazio
            titulo={resp && resp.resumo.total > 0 ? 'Nenhuma previsão deste tipo' : 'Operação no ritmo'}
            descricao={resp && resp.resumo.total > 0 ? 'Troque o filtro para ver as previsões de outras categorias.' : 'Nenhum risco previsto agora. Confira se os jobs têm prazo e horas estimadas para as previsões ficarem mais precisas.'}
          />
        </div>
      ) : (
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
          {lista.map((p, i) => {
            const cor = p.severidade === 'alto' ? 'var(--ps-vermelho)' : 'var(--ps-amarelo)'
            return (
              <div
                key={`${p.ref_id}-${i}`}
                data-testid={`iapred-item-${p.categoria}`}
                className="flex items-start flex-wrap"
                style={{
                  background: 'var(--ps-superficie)',
                  border: '1px solid var(--ps-borda)',
                  borderLeft: `4px solid ${cor}`,
                  borderRadius: 'var(--ps-raio-cartao, 12px)',
                  padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)',
                  gap: 'var(--ps-space-3, 12px)',
                }}
              >
                <span style={{ color: 'var(--ps-icone)', marginTop: 2 }} aria-hidden>{ICONE_CAT[p.categoria]}</span>
                <div style={{ flex: '1 1 260px', minWidth: 220 }}>
                  <div className="inline-flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2, 8px)' }}>
                    <span style={{ fontWeight: 700 }}>{p.titulo}</span>
                    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--ps-contraste, var(--ps-fundo))', background: cor, borderRadius: 999, padding: '2px 8px' }}>{p.severidade}</span>
                    <AjudaCampo chave={AJUDA_CAT[p.categoria]} />
                  </div>
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', marginTop: 3 }}>{p.detalhe}</div>
                </div>
                <button
                  type="button"
                  onClick={() => abrir(p)}
                  data-testid={`iapred-abrir-${p.ref_id}`}
                  className="inline-flex items-center"
                  style={{
                    gap: 'var(--ps-space-1, 4px)',
                    background: 'transparent',
                    border: '1px solid var(--ps-estrutura)',
                    color: 'var(--ps-estrutura)',
                    borderRadius: 'var(--ps-raio-botao, 8px)',
                    padding: '6px 14px',
                    fontSize: 'var(--ps-fs-sm, 14px)',
                    fontWeight: 700,
                    cursor: 'pointer',
                    minHeight: 38,
                    alignSelf: 'center',
                  }}
                >
                  Abrir<ArrowRight size={16} strokeWidth={2} aria-hidden /><AjudaCampo chave="pm.ia_preditiva.abrir" />
                </button>
              </div>
            )
          })}
        </div>
      )}
    </PaginaPremium>
  )
}
