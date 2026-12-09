'use client'
// Bloco da ficha da permuta para o que veio do contrato: Obrigações (agenda das duas partes), Alertas, Documentos lidos
// e o botão "Subir aditivo/anexo". Lê por RPC com guarda (obrigações, documentos) e SELECT sob RLS (alertas).
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { T, campo, btnSecundario, selo, tom } from './tokens'
import { ROTA } from './PainelContrato'
import { AditivoLeitor } from './AditivoLeitor'
import { listarObrigacoes, marcarObrigacao, resolverAlerta, type Obrigacao } from './api'

type Alerta = { id: string; severidade: string; descricao: string; clausula_ref: string | null; resolvido: boolean }
type Doc = { id: string; nome_arquivo: string; tipo_doc: string; status: string; criado_em: string; resumo: string | null; erro_msg: string | null }
// HUB-2 fatia 3 (CEO 03/12): desembolso PREVISTO da permuta, mês a mês, pelas parcelas do contrato (hub_permuta_parcela).
// Só LEITURA e projeção — não lança título nem move dinheiro; o realizado (parcela baixada) abate o previsto.
type Desembolso = { mes: string; previsto: number; realizado: number; aDesembolsar: number; n: number }
const SIT: Record<string, { l: string; cor: string }> = {
  atrasada: { l: 'Atrasada', cor: T.vermelho }, vencendo: { l: 'Vence em breve', cor: T.amarelo }, em_dia: { l: 'Em dia', cor: T.suave },
  cumprida: { l: 'Cumprida', cor: T.verde }, dispensada: { l: 'Dispensada', cor: T.suave },
}
const dataBR = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—')
const mesBR = (m: string) => (m === 'sem-data' ? 'Sem vencimento' : `${m.slice(5, 7)}/${m.slice(0, 4)}`)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const aba = (ativa: boolean) => ({ ...btnSecundario, minHeight: 34, background: ativa ? tom(T.destaque, 18) : T.sup, borderColor: ativa ? T.destaque : T.borda })

// HUB-2 (CEO 03/12): mensagem de erro do botão liga/desliga em linguagem do usuário (nunca o código cru do banco).
const ERRO_FLUXO: Record<string, string> = {
  parametros_invalidos: 'Não foi possível salvar a opção do fluxo previsto. Tente de novo.',
  permuta_nao_encontrada: 'Este contrato de permuta não foi encontrado ou não é da sua empresa.',
}

export function FichaContrato({ permutaId, onMudou }: { permutaId: string; onMudou: () => void }) {
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [vista, setVista] = useState<'obrigacoes' | 'alertas' | 'documentos' | 'desembolso' | null>(null)
  const [obr, setObr] = useState<Obrigacao[]>([])
  const [alertas, setAlertas] = useState<Alerta[]>([])
  const [docs, setDocs] = useState<Doc[]>([])
  const [des, setDes] = useState<Desembolso[]>([])
  const [aditivo, setAditivo] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [nota, setNota] = useState<Record<string, string>>({})
  const [incluirFluxo, setIncluirFluxo] = useState<boolean | null>(null) // flag "incluir no fluxo previsto" deste contrato
  const [salvandoFluxo, setSalvandoFluxo] = useState(false)

  const carregar = useCallback(async () => {
    const { data: p } = await supabase.from('hub_permuta').select('company_id, incluir_fluxo_previsto').eq('id', permutaId).maybeSingle()
    const linha = p as { company_id: string; incluir_fluxo_previsto: boolean | null } | null
    const cid = linha?.company_id ?? null
    setCompanyId(cid)
    setIncluirFluxo(linha?.incluir_fluxo_previsto ?? false)
    if (!cid) return
    const [o, a, d, pr] = await Promise.all([
      listarObrigacoes([cid], permutaId),
      supabase.from('hub_permuta_alerta').select('id, severidade, descricao, clausula_ref, resolvido').eq('permuta_id', permutaId).is('deleted_at', null).order('resolvido').order('criado_em', { ascending: false }),
      supabase.rpc('fn_permuta_documento_listar', { p_company_ids: [cid], p_permuta_id: permutaId }),
      supabase.from('hub_permuta_parcela').select('vencimento, valor, baixada').eq('permuta_id', permutaId).is('deleted_at', null),
    ])
    setObr(o.itens); setAlertas((a.data as Alerta[]) ?? []); setDocs(((d.data as { documentos?: Doc[] } | null)?.documentos) ?? [])
    // projeção do desembolso por mês (previsto = todas as parcelas; realizado = parcelas baixadas; a desembolsar = o resto)
    const mapa = new Map<string, Desembolso>()
    for (const row of ((pr.data as { vencimento: string | null; valor: number | string | null; baixada: boolean | null }[] | null) ?? [])) {
      const mes = row.vencimento ? row.vencimento.slice(0, 7) : 'sem-data'
      const v = Number(row.valor) || 0
      const cur = mapa.get(mes) ?? { mes, previsto: 0, realizado: 0, aDesembolsar: 0, n: 0 }
      cur.previsto += v; cur.n += 1
      if (row.baixada) cur.realizado += v; else cur.aDesembolsar += v
      mapa.set(mes, cur)
    }
    setDes([...mapa.values()].sort((x, y) => x.mes.localeCompare(y.mes)))
  }, [permutaId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const pendentes = obr.filter((o) => o.situacao === 'atrasada' || o.situacao === 'vencendo').length
  const abertos = alertas.filter((a) => !a.resolvido).length

  async function marcar(o: Obrigacao, status: 'cumprida' | 'dispensada' | 'aberta') {
    setErro(null)
    const e = await marcarObrigacao(o.id, status, nota[o.id] || null)
    if (e) { setErro(e); return }
    await carregar(); onMudou()
  }
  async function resolver(a: Alerta) {
    setErro(null)
    const e = await resolverAlerta(a.id, nota[a.id] || null)
    if (e) { setErro(e); return }
    await carregar()
  }
  // HUB-2 fatia 2: liga/desliga por contrato "incluir no fluxo de caixa previsto da GE". Só marca a intenção —
  // nunca lança conta a pagar nem move dinheiro (o efeito no fluxo previsto é do núcleo financeiro, RD-35).
  async function alternarFluxoPrevisto() {
    if (incluirFluxo == null || salvandoFluxo) return
    const alvo = !incluirFluxo
    setErro(null); setSalvandoFluxo(true)
    const { data, error } = await supabase.rpc('fn_permuta_fluxo_previsto_set', { p_permuta_id: permutaId, p_incluir: alvo })
    setSalvandoFluxo(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setErro(ERRO_FLUXO[r?.erro ?? ''] ?? 'Não foi possível salvar a opção do fluxo previsto. Tente de novo.'); return }
    setIncluirFluxo(alvo); onMudou()
  }

  return (
    <div style={{ margin: `${T.s2} 0 ${T.s3}`, display: 'grid', gap: T.s2 }}>
      <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" onClick={() => setVista(vista === 'obrigacoes' ? null : 'obrigacoes')} style={aba(vista === 'obrigacoes')}>
          Obrigações{pendentes > 0 && <span style={selo(T.vermelho)}>{pendentes}</span>}<AjudaCampo chave="ge.permutas.obrigacoes.aba" rota={ROTA} />
        </button>
        <button type="button" onClick={() => setVista(vista === 'alertas' ? null : 'alertas')} style={aba(vista === 'alertas')}>
          Alertas{abertos > 0 && <span style={selo(T.amarelo)}>{abertos}</span>}<AjudaCampo chave="ge.permutas.leitor.alertas" rota={ROTA} />
        </button>
        <button type="button" onClick={() => setVista(vista === 'documentos' ? null : 'documentos')} style={aba(vista === 'documentos')}>
          Documentos ({docs.length})<AjudaCampo chave="ge.permutas.leitor.documentos" rota={ROTA} />
        </button>
        <button type="button" onClick={() => setVista(vista === 'desembolso' ? null : 'desembolso')} style={aba(vista === 'desembolso')}>
          Desembolso previsto<AjudaCampo chave="ge.permutas.desembolso.aba" rota={ROTA} />
        </button>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          role="switch"
          aria-checked={incluirFluxo === true}
          disabled={incluirFluxo == null || salvandoFluxo}
          onClick={alternarFluxoPrevisto}
          style={{ ...btnSecundario, minHeight: 34, borderColor: incluirFluxo ? T.destaque : T.borda, background: incluirFluxo ? tom(T.destaque, 18) : T.sup }}
        >
          <span style={selo(incluirFluxo ? T.destaque : T.suave)}>{incluirFluxo ? 'Ligado' : 'Desligado'}</span>
          {salvandoFluxo ? 'Salvando…' : 'Incluir no fluxo previsto'}
          <AjudaCampo chave="permutas.fluxo_previsto.incluir" rota={ROTA} />
        </button>
        <button type="button" disabled={!companyId} onClick={() => setAditivo(true)} style={{ ...btnSecundario, minHeight: 34 }}>Subir aditivo/anexo<AjudaCampo chave="ge.permutas.leitor.aditivo_subir" rota={ROTA} /></button>
      </div>
      {erro && <div role="alert" style={{ fontSize: T.sm, color: T.texto, background: tom(T.vermelho, 12), padding: T.s2, borderRadius: T.raioCampo }}>{erro}</div>}

      {vista === 'obrigacoes' && (
        <div style={{ display: 'grid', gap: T.s2 }}>
          {obr.length === 0 && <div style={{ fontSize: T.sm, color: T.suave }}>Sem obrigações cadastradas. Elas entram quando a permuta é criada pelo contrato.</div>}
          {obr.map((o) => (
            <div key={o.id} style={{ border: `1px solid ${T.borda}`, borderRadius: T.raioCampo, padding: T.s2, display: 'grid', gap: T.s1 }}>
              <div style={{ display: 'flex', gap: T.s2, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={selo(SIT[o.situacao]?.cor ?? T.suave)}>{SIT[o.situacao]?.l ?? o.situacao}<AjudaCampo chave="ge.permutas.obrigacoes.situacao" rota={ROTA} /></span>
                <span style={selo(T.estrutura)}>{o.lado === 'nossa' ? 'Nós' : 'Eles'}</span>
                <span style={{ fontSize: T.sm, color: T.texto, flex: 1, minWidth: 160 }}>{o.descricao}</span>
              </div>
              <div style={{ fontSize: T.xs, color: T.suave }}>{[o.proxima && `próxima: ${dataBR(o.proxima)}`, o.data_limite && `até ${dataBR(o.data_limite)}`, o.clausula_ref && `cláusula ${o.clausula_ref}`, o.evidencia_obs].filter(Boolean).join(' · ')}</div>
              {o.situacao !== 'cumprida' && o.situacao !== 'dispensada' && (
                <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ flex: 1, minWidth: 160, display: 'flex', alignItems: 'center', gap: T.s1 }}>
                    <input placeholder="Observação (obrigatória para dispensar)" value={nota[o.id] ?? ''} onChange={(e) => setNota((n) => ({ ...n, [o.id]: e.target.value }))} style={{ ...campo, minHeight: 34 }} />
                    <AjudaCampo chave="ge.permutas.obrigacoes.marcar" rota={ROTA} />
                  </label>
                  <button type="button" onClick={() => marcar(o, 'cumprida')} style={{ ...btnSecundario, minHeight: 34 }}>Cumprida</button>
                  <button type="button" onClick={() => marcar(o, 'dispensada')} style={{ ...btnSecundario, minHeight: 34 }}>Dispensar</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {vista === 'alertas' && (
        <div style={{ display: 'grid', gap: T.s2 }}>
          {alertas.length === 0 && <div style={{ fontSize: T.sm, color: T.suave }}>Nenhum alerta nesta permuta.</div>}
          {alertas.map((a) => (
            <div key={a.id} style={{ padding: T.s2, borderRadius: T.raioCampo, background: tom(a.resolvido ? T.suave : a.severidade === 'critico' ? T.vermelho : T.amarelo, 10), display: 'grid', gap: T.s1 }}>
              <div style={{ fontSize: T.sm, color: T.texto }}>{a.resolvido && <span style={selo(T.verde)}>Resolvido</span>} {a.descricao}{a.clausula_ref && <span style={{ color: T.suave }}> · cláusula {a.clausula_ref}</span>}</div>
              {!a.resolvido && (
                <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', alignItems: 'center' }}>
                  <label style={{ flex: 1, minWidth: 160, display: 'flex', alignItems: 'center', gap: T.s1 }}>
                    <input placeholder="Como foi resolvido" value={nota[a.id] ?? ''} onChange={(e) => setNota((n) => ({ ...n, [a.id]: e.target.value }))} style={{ ...campo, minHeight: 34 }} />
                    <AjudaCampo chave="ge.permutas.alertas.resolver" rota={ROTA} />
                  </label>
                  <button type="button" onClick={() => resolver(a)} style={{ ...btnSecundario, minHeight: 34 }}>Resolver</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {vista === 'documentos' && (
        <div style={{ display: 'grid', gap: T.s2 }}>
          {docs.length === 0 && <div style={{ fontSize: T.sm, color: T.suave }}>Nenhum documento lido nesta permuta.</div>}
          {docs.map((d) => (
            <div key={d.id} style={{ border: `1px solid ${T.borda}`, borderRadius: T.raioCampo, padding: T.s2 }}>
              <div style={{ display: 'flex', gap: T.s2, alignItems: 'center', flexWrap: 'wrap' }}>
                <strong style={{ fontSize: T.sm }}>{d.nome_arquivo}</strong><span style={selo(T.suave)}>{d.tipo_doc}</span>
                <span style={selo(d.status === 'erro' ? T.vermelho : d.status === 'aplicado' ? T.verde : T.suave)}>{d.status}</span>
                <span style={{ fontSize: T.xs, color: T.suave }}>{dataBR(d.criado_em)}</span>
              </div>
              {(d.resumo || d.erro_msg) && <div style={{ fontSize: T.xs, color: T.suave, marginTop: T.s1 }}>{d.erro_msg ?? d.resumo}</div>}
            </div>
          ))}
        </div>
      )}

      {vista === 'desembolso' && (() => {
        const tPrev = des.reduce((s, m) => s + m.previsto, 0)
        const tReal = des.reduce((s, m) => s + m.realizado, 0)
        const tFalta = des.reduce((s, m) => s + m.aDesembolsar, 0)
        return (
          <div style={{ display: 'grid', gap: T.s2 }}>
            {des.length === 0 ? (
              <div style={{ fontSize: T.sm, color: T.suave }}>Sem parcelas lançadas nesta permuta. O desembolso previsto aparece quando o contrato tem parcelas (dinheiro) com vencimento.</div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: T.sm, color: T.suave }}>Previsto total: <strong style={{ color: T.texto }}>{brl(tPrev)}</strong></span>
                  <span style={{ fontSize: T.sm, color: T.suave }}>Já desembolsado: <strong style={{ color: T.verde }}>{brl(tReal)}</strong></span>
                  <span style={{ fontSize: T.sm, color: T.suave }}>A desembolsar: <strong style={{ color: T.texto }}>{brl(tFalta)}</strong><AjudaCampo chave="ge.permutas.desembolso.a_desembolsar" rota={ROTA} /></span>
                </div>
                <div style={{ display: 'grid', gap: T.s1 }}>
                  {des.map((m) => (
                    <div key={m.mes} style={{ display: 'flex', gap: T.s2, alignItems: 'center', flexWrap: 'wrap', border: `1px solid ${T.borda}`, borderRadius: T.raioCampo, padding: T.s2 }}>
                      <strong style={{ fontSize: T.sm, minWidth: 92 }}>{mesBR(m.mes)}</strong>
                      <span style={{ fontSize: T.xs, color: T.suave }}>{m.n} parcela(s)</span>
                      <span style={{ flex: 1 }} />
                      <span style={{ fontSize: T.sm, color: T.texto }}>{brl(m.previsto)}</span>
                      {m.realizado > 0 && <span style={selo(T.verde)}>pago {brl(m.realizado)}</span>}
                      {m.aDesembolsar > 0 && <span style={selo(T.destaque)}>a pagar {brl(m.aDesembolsar)}</span>}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )
      })()}

      {aditivo && <AditivoLeitor permutaId={permutaId} onFechar={() => setAditivo(false)} onAplicado={() => { void carregar(); onMudou() }} />}
    </div>
  )
}

/** selo da lista: atrasadas / vencendo em 7 dias (fn_permuta_obrigacoes) */
export function SeloObrigacoes({ s }: { s?: { atrasadas: number; vencendo: number } }) {
  if (!s || (!s.atrasadas && !s.vencendo)) return null
  return (
    <span style={{ display: 'inline-flex', gap: T.s1, alignItems: 'center', marginTop: T.s1 }}>
      {s.atrasadas > 0 && <span style={selo(T.vermelho)}>{s.atrasadas} atrasada(s)</span>}
      {s.vencendo > 0 && <span style={selo(T.amarelo)}>{s.vencendo} vence(m) em 7 dias</span>}
      <AjudaCampo chave="ge.permutas.obrigacoes.selo" rota={ROTA} />
    </span>
  )
}
