'use client'
// PS EHS · M19 Cockpit SST · req 4bdd7eb0 — Nota de maturidade (Reativo -> Preventivo).
// Painel READ-ONLY via fn_ehs_nota_maturidade (guarda de empresa). Índice transparente de 0 a 100 construído a partir
// do que o ERP já registra: cobertura da matriz, proteção (EPI/treino), cultura de reporte (quase-acidentes x
// acidentes com lesão) e regularidade dos diálogos de segurança (DDS). Cada pilar mostra os números reais; pilar sem
// base sai do cálculo (RD-38). Kit RD-106: tokens --ps-*, "?" (RD-95) em todo indicador, sem hex solto, sem emoji.
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Pilar = {
  chave: string
  rotulo: string
  peso: number
  base: boolean
  score: number | null
  detalhe: Record<string, number>
}
type Dados = {
  nota: number | null
  nivel: 'reativo' | 'em_formacao' | 'preventivo' | 'proativo' | 'sem_base'
  nivel_rotulo: string
  periodo_meses: number
  pilares: Pilar[]
  reativos: { epis_ca_vencido: number; acidentes_12m: number; acidentes_com_lesao_12m: number }
}

const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR')

// Cor do nível vem do semáforo FIXO do padrão (RD-106), nunca de marca/hex solto.
const corNivel = (nivel: Dados['nivel']): string => {
  switch (nivel) {
    case 'proativo':
    case 'preventivo':
      return 'var(--ps-verde, #34D399)'
    case 'em_formacao':
      return 'var(--ps-amarelo, #FBBF24)'
    case 'reativo':
      return 'var(--ps-vermelho, #F87171)'
    default:
      return 'var(--ps-texto-suave, #6B5D50)'
  }
}

const detalhePilar = (p: Pilar): string => {
  const d = p.detalhe || {}
  switch (p.chave) {
    case 'riscos':
      return `${num(d.setores_com_risco)} de ${num(d.n_setores)} setores com risco mapeado`
    case 'protecao':
      return `${num(d.postos_com_epi)} c/ EPI e ${num(d.postos_com_treino)} c/ treinamento, de ${num(d.n_postos)} postos`
    case 'cultura':
      return `${num(d.quase_acidentes)} quase-acidentes x ${num(d.acidentes_com_lesao)} acidentes com lesão (12 meses)`
    case 'dds':
      return `${num(d.meses_com_dds)} de ${num(d.de_meses)} meses com diálogo de segurança`
    default:
      return ''
  }
}

const cartao: CSSProperties = {
  background: 'var(--ps-superficie, #FFFFFF)',
  border: '1px solid var(--ps-borda, #ECE7E1)',
  borderRadius: 'var(--ps-raio-cartao, 12px)',
  padding: 'var(--ps-space-4, 16px)',
}

export function NotaMaturidadePainel({ empresaId }: { empresaId: string | null }) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresaId) {
      setDados(null)
      setCarregando(false)
      return
    }
    setCarregando(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_nota_maturidade', { p_company_id: empresaId })
    if (error) {
      setErro('Não foi possível calcular a nota de maturidade agora. Tente de novo em instantes.')
      setDados(null)
    } else {
      setDados(data as Dados)
    }
    setCarregando(false)
  }, [empresaId])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const semBase = !dados || dados.nota === null || dados.nivel === 'sem_base'

  return (
    <section
      aria-label="Nota de maturidade"
      style={{ marginTop: 'var(--ps-space-6, 32px)', display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}
    >
      <header>
        <h2
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--ps-space-1, 4px)',
            margin: 0,
            fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
            fontSize: 'var(--ps-fs-lg, 20px)',
            fontWeight: 600,
            color: 'var(--ps-texto, #2A1E16)',
          }}
        >
          Nota de maturidade
          <AjudaCampo chave="ehs.mat.nota" />
        </h2>
        <p style={{ margin: '2px 0 0', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
          Onde a empresa está no caminho de <strong>Reativo</strong> para <strong>Preventivo</strong>, a partir do que já está registrado no sistema.
        </p>
      </header>

      {erro ? (
        <ErroAmigavel titulo="Erro ao calcular" descricao={erro} aoTentar={() => void carregar()} />
      ) : carregando ? (
        <Esqueleto linhas={4} />
      ) : semBase ? (
        <EstadoVazio
          titulo="Ainda não há base para a nota"
          descricao="Cadastre a matriz de risco, os EPIs e treinamentos dos postos e registre incidentes e diálogos de segurança (DDS) para que a nota de maturidade possa ser calculada."
        />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 300px) 1fr', gap: 'var(--ps-space-4, 16px)', alignItems: 'stretch' }}>
          {/* Nota + nível */}
          <div style={{ ...cartao, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', textAlign: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto-suave, #6B5D50)' }}>
              Nota (0 a 100)
              <AjudaCampo chave="ehs.mat.nota" />
            </span>
            <span style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-xl, 32px)', fontWeight: 700, lineHeight: 1, color: corNivel(dados!.nivel) }}>
              {num(dados!.nota)}
            </span>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 'var(--ps-space-1, 4px)',
                padding: '2px 12px',
                borderRadius: 'var(--ps-raio-pilula, 999px)',
                fontSize: 'var(--ps-fs-sm, 14px)',
                fontWeight: 700,
                color: corNivel(dados!.nivel),
                border: `1px solid ${corNivel(dados!.nivel)}`,
              }}
            >
              {dados!.nivel_rotulo}
              <AjudaCampo chave="ehs.mat.nivel" />
            </span>
          </div>

          {/* Pilares */}
          <div style={{ ...cartao, display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-3, 12px)' }}>
            {dados!.pilares.map((p) => (
              <div key={p.chave}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 'var(--ps-space-2, 8px)', fontSize: 'var(--ps-fs-sm, 14px)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', color: 'var(--ps-texto, #2A1E16)', fontWeight: 600 }}>
                    {p.rotulo}
                    <AjudaCampo chave={`ehs.mat.${p.chave}`} />
                  </span>
                  <span style={{ color: 'var(--ps-texto-suave, #6B5D50)', fontWeight: 600 }}>
                    {p.base ? `${num(p.score)} · peso ${num(p.peso)}` : 'sem base'}
                  </span>
                </div>
                <div style={{ height: 6, borderRadius: 'var(--ps-raio-pilula, 999px)', background: 'var(--ps-superficie-2, #F5F1EC)', overflow: 'hidden', margin: '4px 0' }}>
                  <div style={{ width: `${p.base ? Math.max(0, Math.min(100, p.score ?? 0)) : 0}%`, height: '100%', background: p.base ? 'var(--ps-verde, #34D399)' : 'transparent' }} />
                </div>
                <p style={{ margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>{detalhePilar(p)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pontos de atenção (reativos) */}
      {!semBase && dados && (
        <div style={{ ...cartao, display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-5, 24px)' }} data-ajuda="ehs.mat.reativos">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>
            Pontos de atenção
            <AjudaCampo chave="ehs.mat.reativos" />
          </span>
          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: dados.reativos.epis_ca_vencido > 0 ? 'var(--ps-vermelho, #F87171)' : 'var(--ps-texto-suave, #6B5D50)' }}>
            <strong>{num(dados.reativos.epis_ca_vencido)}</strong> EPIs com CA vencido
          </span>
          <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: dados.reativos.acidentes_com_lesao_12m > 0 ? 'var(--ps-vermelho, #F87171)' : 'var(--ps-texto-suave, #6B5D50)' }}>
            <strong>{num(dados.reativos.acidentes_com_lesao_12m)}</strong> acidentes com lesão (12 meses)
          </span>
        </div>
      )}
    </section>
  )
}

export default NotaMaturidadePainel
