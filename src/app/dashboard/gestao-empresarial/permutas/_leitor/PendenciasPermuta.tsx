'use client'
// Selo "Incompleta · faltam X" + painel "Completar dados faltando" da ficha da permuta (CEO/Eng. Chefe 05/12, Tryo).
// Mostra só o que FALTA (não erro). Cada falta tem um campo para preencher aqui mesmo; parcela sem data recebe o
// vencimento e passa a gerar o título. Quando tudo é preenchido, o selo some sozinho (fn__permuta_situacao_sync).
import { useCallback, useEffect, useState } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { supabase } from '@/lib/supabase'
import { T, cartao, selo, tom, campo as campoStyle, btnPrimario } from './tokens'
import { ROTA } from './PainelContrato'
import { preencherPendencia, definirVencimentoParcela, type Pendencia } from './api'

type ParcelaSemData = { id: string; numero: number | null; valor: number | null }
type Entrada = { situacao: string; pendencias: Pendencia[]; parcelas_sem_data: ParcelaSemData[] }

// quais pendências se preenchem com qual tipo de campo aqui no painel
const CAMPOS: Record<string, { tipo: 'text' | 'date' | 'month' | 'numero'; chaveCampo: 'numero_contrato' | 'valor_total' | 'prazo_execucao_inicio' | 'prazo_execucao_fim' | 'entrega_imovel_prevista' | 'indice_base_valor' } | undefined> = {
  numero_contrato: { tipo: 'text', chaveCampo: 'numero_contrato' },
  valor_total: { tipo: 'numero', chaveCampo: 'valor_total' },
  prazo_execucao_inicio: { tipo: 'date', chaveCampo: 'prazo_execucao_inicio' },
  prazo_execucao_fim: { tipo: 'date', chaveCampo: 'prazo_execucao_fim' },
  entrega_imovel_prevista: { tipo: 'date', chaveCampo: 'entrega_imovel_prevista' },
  indice_incompleto: { tipo: 'numero', chaveCampo: 'indice_base_valor' },
}

export function PendenciasPermuta({ permutaId, companyId, recarregar, aoMudou }: {
  permutaId: string; companyId: string; recarregar?: unknown; aoMudou?: () => void
}) {
  const [dados, setDados] = useState<Entrada | null>(null)
  const [vals, setVals] = useState<Record<string, string>>({})      // campos da permuta
  const [pvals, setPvals] = useState<Record<string, string>>({})    // vencimento por parcela aguardando data
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data } = await supabase.rpc('fn_permuta_situacao_mapa', { p_company_ids: [companyId] })
    const mapa = (data as Record<string, Entrada> | null) ?? {}
    setDados(mapa[permutaId] ?? null)
  }, [companyId, permutaId])

  useEffect(() => { void carregar() }, [carregar, recarregar])

  if (!dados || dados.situacao !== 'incompleta' || dados.pendencias.length === 0) return null

  const parcela = dados.pendencias.find((p) => p.codigo === 'parcela_sem_vencimento')
  const unidade = dados.pendencias.find((p) => p.codigo === 'unidade_sem_valor')
  const campos = dados.pendencias.filter((p) => CAMPOS[p.codigo])

  async function salvar() {
    setSalvando(true); setErro(null)
    // 1) campos da permuta preenchidos
    const patch: Record<string, string | number> = {}
    for (const p of campos) {
      const def = CAMPOS[p.codigo]!
      const v = (vals[def.chaveCampo] ?? '').trim()
      if (!v) continue
      patch[def.chaveCampo] = def.tipo === 'numero' ? Number(v.replace(/\./g, '').replace(',', '.')) : v
    }
    if (Object.keys(patch).length > 0) {
      const r = await preencherPendencia(permutaId, patch)
      if (!r.ok) { setErro(r.mensagem); setSalvando(false); return }
    }
    // 2) datas das parcelas que estavam aguardando → o título nasce
    for (const pc of dados!.parcelas_sem_data) {
      const d = (pvals[pc.id] ?? '').trim()
      if (!d) continue
      const r = await definirVencimentoParcela(pc.id, d)
      if (!r.ok) { setErro(r.mensagem); setSalvando(false); return }
    }
    setSalvando(false); setVals({}); setPvals({})
    await carregar()
    aoMudou?.()
  }

  return (
    <section style={{ ...cartao, marginBottom: T.s3, background: tom(T.amarelo, 10), borderColor: tom(T.amarelo, 45) }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: T.s2, flexWrap: 'wrap' }}>
        <span style={selo(T.amarelo)}>Incompleta · faltam {dados.pendencias.length}</span>
        <AjudaCampo chave="ge.permutas.ficha.situacao" rota={ROTA} />
        <span style={{ fontSize: T.sm, color: T.suave }}>Preencha o que faltava; quando tudo estiver completo, o selo some sozinho.</span>
      </div>

      <div style={{ display: 'grid', gap: T.s2, marginTop: T.s3 }}>
        {campos.map((p) => {
          const def = CAMPOS[p.codigo]!
          return (
            <label key={p.codigo} style={{ display: 'grid', gap: T.s1 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: T.xs, color: T.suave }}>
                {p.rotulo}<AjudaCampo chave="ge.permutas.ficha.completar" rota={ROTA} />
              </span>
              <input
                style={campoStyle}
                type={def.tipo === 'date' ? 'date' : def.tipo === 'month' ? 'month' : def.tipo === 'numero' ? 'number' : 'text'}
                inputMode={def.tipo === 'numero' ? 'decimal' : undefined}
                value={vals[def.chaveCampo] ?? ''}
                onChange={(e) => setVals((x) => ({ ...x, [def.chaveCampo]: e.target.value }))}
              />
            </label>
          )
        })}

        {parcela && (
          <div style={{ display: 'grid', gap: T.s1 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: T.xs, color: T.suave }}>
              {parcela.rotulo} — informe o vencimento para gerar o título<AjudaCampo chave="ge.permutas.ficha.completar" rota={ROTA} />
            </span>
            {dados.parcelas_sem_data.map((pc) => (
              <div key={pc.id} style={{ display: 'flex', alignItems: 'center', gap: T.s2, flexWrap: 'wrap' }}>
                <span style={{ fontSize: T.sm, color: T.texto, minWidth: 120 }}>
                  Parcela {pc.numero ?? '—'}{pc.valor != null ? ` · R$ ${pc.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : ''}
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <input style={{ ...campoStyle, maxWidth: 180 }} type="date" value={pvals[pc.id] ?? ''} onChange={(e) => setPvals((x) => ({ ...x, [pc.id]: e.target.value }))} />
                  <AjudaCampo chave="ge.permutas.ficha.completar" rota={ROTA} />
                </span>
              </div>
            ))}
          </div>
        )}

        {unidade && (
          <div style={{ fontSize: T.sm, color: T.texto, display: 'inline-flex', alignItems: 'center' }}>
            {unidade.rotulo} — preencha o valor de cada imóvel pelo botão <strong style={{ margin: '0 4px' }}>Editar</strong> da permuta.
            <AjudaCampo chave="ge.permutas.ficha.completar" rota={ROTA} />
          </div>
        )}
      </div>

      {erro && <div role="alert" style={{ marginTop: T.s2, fontSize: T.sm, color: T.texto, background: tom(T.vermelho, 12), padding: T.s2, borderRadius: T.raioCampo }}>{erro}</div>}
      <div style={{ marginTop: T.s3, display: 'inline-flex', alignItems: 'center' }}>
        <button type="button" disabled={salvando} onClick={salvar} style={{ ...btnPrimario, opacity: salvando ? 0.5 : 1, cursor: salvando ? 'not-allowed' : 'pointer' }}>
          {salvando ? 'Salvando…' : 'Salvar o que preenchi'}
        </button>
        <AjudaCampo chave="ge.permutas.ficha.completar" rota={ROTA} />
      </div>
    </section>
  )
}

/** selo compacto para a lista de permutas (cartão): só aparece quando a permuta está Incompleta. */
export function SeloIncompleta({ pendencias }: { pendencias: Pendencia[] | undefined }) {
  if (!pendencias || pendencias.length === 0) return null
  return <span style={selo(T.amarelo)} title={pendencias.map((p) => p.rotulo).join(' · ')}>Incompleta · faltam {pendencias.length}</span>
}
