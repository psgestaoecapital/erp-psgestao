'use client'

// Hub · Gestão de Obras · Medições (tela 320) — Painel de fluxo (requisito blueprint ead5da04).
// SÓ LEITURA: mostra, por medição em andamento, EM QUE ETAPA está, há quantos dias está parada, COM
// QUEM, e o valor; soma o previsto a pagar por semana; e destaca as medições DEVOLVIDAS com o motivo.
// Complementa o "resumo" por status que já existe na tela (que só separa aprovada × rascunho).
// Fonte única: fn_obra_medicoes_painel (guarda de empresa, REVOKE anon). RD-95: "?" em todo indicador.
// RD-106: só tokens --ps-* (sem hex cravado). RD-100/RD-96: linguagem e layout próprios.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/projetos/obras/[id]/medicoes'

type MedicaoPainel = {
  id: string
  numero: number
  status: string
  valor_total: number | null
  valor_liquido: number | null
  etapa_atual: string | null
  etapa_label: string | null
  prazo_em: string | null
  responsavel_nome: string | null
  dias_parada: number | null
  devolvida: boolean
  motivo_devolucao: string | null
}

const brl = (n: number | null | undefined) =>
  (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// Segunda-feira da semana ISO de uma data (chave de agrupamento do previsto por semana).
function inicioSemana(iso: string): string {
  const d = new Date(iso)
  const diaSemana = (d.getDay() + 6) % 7 // 0 = segunda
  d.setDate(d.getDate() - diaSemana)
  return d.toISOString().slice(0, 10)
}
const fmtSemana = (ymd: string) =>
  new Date(ymd + 'T00:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

const card: React.CSSProperties = {
  background: 'var(--ps-superficie)',
  border: '1px solid var(--ps-borda)',
  borderRadius: 'var(--ps-raio-cartao)',
  padding: 'var(--ps-space-3)',
}
const lbl: React.CSSProperties = { fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)', fontWeight: 600 }

export function MedicaoPainelFluxo({ obraId }: { obraId: string }) {
  const [linhas, setLinhas] = useState<MedicaoPainel[]>([])
  const [carregando, setCarregando] = useState(true)
  const [indisponivel, setIndisponivel] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_obra_medicoes_painel', { p_obra_id: obraId })
    if (error) {
      // A camada de dados pode chegar depois desta tela: degrada para "sendo liberado" (RD-98).
      setIndisponivel(true)
      setLinhas([])
    } else {
      const med = ((data as { medicoes?: MedicaoPainel[] } | null)?.medicoes ?? []) as MedicaoPainel[]
      setLinhas(med)
      setIndisponivel(false)
    }
    setCarregando(false)
  }, [obraId])

  useEffect(() => { void carregar() }, [carregar])

  // Em andamento = tem etapa pendente (ainda não aprovada por completo).
  const emAndamento = useMemo(() => linhas.filter((m) => m.etapa_atual != null), [linhas])
  const devolvidas = useMemo(() => linhas.filter((m) => m.devolvida), [linhas])

  // Previsto a pagar por semana (pela semana do prazo da etapa atual; sem prazo → "a confirmar").
  const porSemana = useMemo(() => {
    const mapa = new Map<string, number>()
    for (const m of emAndamento) {
      const chave = m.prazo_em ? inicioSemana(m.prazo_em) : 'a_confirmar'
      mapa.set(chave, (mapa.get(chave) || 0) + (Number(m.valor_liquido) || Number(m.valor_total) || 0))
    }
    return Array.from(mapa.entries()).sort((a, b) => (a[0] === 'a_confirmar' ? 1 : b[0] === 'a_confirmar' ? -1 : a[0].localeCompare(b[0])))
  }, [emAndamento])

  if (carregando) return null
  if (indisponivel) return null
  if (emAndamento.length === 0 && devolvidas.length === 0) return null

  return (
    <div style={{ marginTop: 'var(--ps-space-4)' }} data-testid="med-painel-fluxo">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-2)' }}>
        <span style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, color: 'var(--ps-texto)' }}>
          Em que etapa cada medição está
        </span>
        <AjudaCampo chave="projetos.medicao.painel_etapa" rota={ROTA} />
      </div>

      {emAndamento.length > 0 ? (
        <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
          {emAndamento.map((m) => (
            <div key={m.id} style={{ ...card, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--ps-space-3)' }}>
              <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', minWidth: 90 }}>
                Medição {m.numero}
              </span>
              <span
                style={{
                  fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: 'var(--ps-estrutura)',
                  border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-botao)',
                  padding: '2px 8px', whiteSpace: 'nowrap',
                }}
              >
                {m.etapa_label ?? m.etapa_atual}
              </span>
              <span style={{ fontSize: 'var(--ps-fs-sm)', color: (m.dias_parada ?? 0) >= 7 ? 'var(--ps-amarelo)' : 'var(--ps-texto-suave)' }}>
                parada há {m.dias_parada ?? 0} dia{(m.dias_parada ?? 0) === 1 ? '' : 's'}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto-suave)' }}>
                com {m.responsavel_nome ?? 'responsável não definido'}
                <AjudaCampo chave="projetos.medicao.painel_responsavel" rota={ROTA} />
              </span>
              <span style={{ flex: 1 }} />
              <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)' }}>
                {brl(m.valor_liquido ?? m.valor_total)}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {porSemana.length > 0 ? (
        <div style={{ ...card, marginTop: 'var(--ps-space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-2)' }}>
            <span style={lbl}>Previsto a pagar por semana</span>
            <AjudaCampo chave="projetos.medicao.painel_semana" rota={ROTA} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-4)' }}>
            {porSemana.map(([semana, total]) => (
              <div key={semana}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>
                  {semana === 'a_confirmar' ? 'A confirmar (sem prazo)' : `Semana de ${fmtSemana(semana)}`}
                </div>
                <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: semana === 'a_confirmar' ? 'var(--ps-amarelo)' : 'var(--ps-texto)' }}>
                  {brl(total)}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {devolvidas.length > 0 ? (
        <div style={{ ...card, marginTop: 'var(--ps-space-3)', borderColor: 'var(--ps-vermelho)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-2)' }}>
            <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-vermelho)' }}>Medições devolvidas</span>
            <AjudaCampo chave="projetos.medicao.painel_devolvida" rota={ROTA} />
          </div>
          <div style={{ display: 'grid', gap: 'var(--ps-space-1)' }}>
            {devolvidas.map((m) => (
              <div key={m.id} style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>
                <strong>Medição {m.numero}</strong>
                {m.etapa_label ? ` · devolvida na etapa ${m.etapa_label}` : ''}
                {m.motivo_devolucao ? ` — ${m.motivo_devolucao}` : ' — sem motivo registrado'}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
