'use client'

// P&M · Contexto do cliente no briefing (tela 128 · req 4934fb45 — painel lateral, SÓ LEITURA, sem IA).
// Ao abrir/criar um briefing, mostra para o cliente escolhido:
//  1) o kit da marca, lido da RPC canônica fn_pm_briefing_contexto (#7361): FONTE ÚNICA — ela delega o kit a
//     fn_agency_marca_ler e ainda traz as entregas aprovadas/publicadas numa chamada só (padrão BI);
//  2) os últimos jobs aprovados e reprovados (com o motivo da reprovação) — agency_jobs, RLS por empresa;
//  3) as datas comemorativas do segmento no próximo trimestre (fn_agency_datas_segmento, #6617).
// Tokens --ps-* (RD-106). Degrada com elegância se uma fonte ainda não existir em produção.

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Kit = { tom_de_voz?: string; cores?: { nome?: string; hex?: string }[]; termos_proibidos?: string[]; termos_obrigatorios?: string[] }
type Job = { id: string; titulo: string | null; aprovado_em_cliente: string | null; aprovacao_ajustes_em: string | null; aprovacao_ajustes_texto: string | null }
// fn_pm_datas_comemorativas (tela 128 · req 4934fb45 · #7428): catálogo curado por SEGMENTO do cliente,
// já com uma sugestão de pauta para cada data — a equipe vê "o que vem aí" sem montar do zero.
type DataCom = { data: string; nome: string; dias_ate?: number; sugestao_pauta?: string | null; geral?: boolean }

const fmtData = (s: string) => { try { return new Date(s + (s.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) } catch { return s } }

export function BriefingContexto({ clienteId, clienteNome, empresa }: { clienteId: string | null; clienteNome?: string; empresa: string | null }) {
  const [carregando, setCarregando] = useState(false)
  const [segmento, setSegmento] = useState<string | null>(null)
  const [kit, setKit] = useState<Kit | null>(null)
  const [aprovados, setAprovados] = useState<Job[]>([])
  const [reprovados, setReprovados] = useState<Job[]>([])
  const [datas, setDatas] = useState<DataCom[]>([])

  const carregar = useCallback(async () => {
    if (!clienteId || !empresa) { setKit(null); setAprovados([]); setReprovados([]); setDatas([]); setSegmento(null); return }
    setCarregando(true)

    const [cli, ctxResp, jobs] = await Promise.all([
      supabase.from('agency_clientes').select('segmento').eq('id', clienteId).maybeSingle(),
      supabase.rpc('fn_pm_briefing_contexto', { p_cliente_id: clienteId }),
      supabase.from('agency_jobs')
        .select('id, titulo, aprovado_em_cliente, aprovacao_ajustes_em, aprovacao_ajustes_texto')
        .eq('company_id', empresa).eq('cliente_id', clienteId).is('excluido_em', null),
    ])

    const seg = (cli.data as { segmento?: string | null } | null)?.segmento ?? null
    setSegmento(seg)
    // RPC canônica: o kit vem em .kit (idêntico ao fn_agency_marca_ler, que ela delega) e tem_kit diz se existe.
    const ctx = ctxResp.data as { ok?: boolean; kit?: Kit; tem_kit?: boolean } | null
    setKit(ctx?.ok && ctx.tem_kit ? (ctx.kit ?? null) : null)

    const todos = ((jobs.data ?? []) as Job[])
    setAprovados(todos.filter((j) => j.aprovado_em_cliente).sort((a, b) => (b.aprovado_em_cliente! > a.aprovado_em_cliente! ? 1 : -1)).slice(0, 5))
    setReprovados(todos.filter((j) => j.aprovacao_ajustes_em && (j.aprovacao_ajustes_texto || '').trim()).sort((a, b) => (b.aprovacao_ajustes_em! > a.aprovacao_ajustes_em! ? 1 : -1)).slice(0, 5))

    // Datas comemorativas do SEGMENTO do cliente nos próximos 90 dias, já com sugestão de pauta (#7428).
    const dt = await supabase.rpc('fn_pm_datas_comemorativas', { p_cliente_id: clienteId, p_dias: 90 })
    const resp = dt.data as { ok?: boolean; datas?: DataCom[] } | null
    setDatas(dt.error || !resp?.ok ? [] : (resp.datas ?? []).slice(0, 12))
    setCarregando(false)
  }, [clienteId, empresa])

  useEffect(() => { void carregar() }, [carregar])

  if (!clienteId) return (
    <div style={aside}>
      <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', margin: 0 }}>
        Escolha o cliente para ver o contexto: kit da marca, últimos jobs e datas comemorativas do segmento.
      </p>
    </div>
  )

  const temTermos = (kit?.termos_proibidos?.length || 0) + (kit?.termos_obrigatorios?.length || 0) > 0

  return (
    <div style={aside}>
      <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', textTransform: 'uppercase', letterSpacing: 0.8, color: 'var(--ps-destaque)', fontWeight: 700 }}>Contexto do cliente</div>
      {clienteNome ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto)', marginBottom: 2 }}>{clienteNome}{segmento ? <span style={{ fontWeight: 400, color: 'var(--ps-texto-suave)' }}> · {segmento}</span> : null}</div> : null}
      {carregando && <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>Carregando contexto…</div>}

      {/* Kit da marca */}
      <section style={sec}>
        <h4 style={h4}>Kit da marca</h4>
        {!kit ? <p style={vazio}>Sem kit da marca cadastrado para este cliente.</p> : (
          <div style={{ display: 'grid', gap: 6 }}>
            {kit.tom_de_voz ? <p style={{ margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto)' }}><b>Tom de voz:</b> {kit.tom_de_voz}</p> : null}
            {(kit.cores?.length ?? 0) > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {kit.cores!.map((c, i) => (
                  <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
                    <span style={{ width: 12, height: 12, borderRadius: 3, border: '1px solid var(--ps-borda)', background: /^#[0-9a-fA-F]{6}$/.test(c.hex || '') ? c.hex : 'transparent' }} />{c.nome || c.hex}
                  </span>
                ))}
              </div>
            ) : null}
            {temTermos ? (
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>
                {(kit.termos_proibidos?.length ?? 0) > 0 ? <div>Não usar: {kit.termos_proibidos!.join(', ')}</div> : null}
                {(kit.termos_obrigatorios?.length ?? 0) > 0 ? <div>Sempre usar: {kit.termos_obrigatorios!.join(', ')}</div> : null}
              </div>
            ) : null}
            {!kit.tom_de_voz && !(kit.cores?.length) && !temTermos ? <p style={vazio}>Kit ainda vazio.</p> : null}
          </div>
        )}
      </section>

      {/* Últimos jobs */}
      <section style={sec}>
        <h4 style={h4}>Últimos aprovados</h4>
        {aprovados.length === 0 ? <p style={vazio}>Nenhum job aprovado ainda.</p> : (
          <ul style={ul}>{aprovados.map((j) => (
            <li key={j.id} style={li}><span style={{ color: 'var(--ps-verde)' }}>✓</span> {j.titulo || 'Job'} <span style={dim}>· {j.aprovado_em_cliente ? fmtData(j.aprovado_em_cliente) : ''}</span></li>
          ))}</ul>
        )}
      </section>
      <section style={sec}>
        <h4 style={h4}>Reprovados / ajustes</h4>
        {reprovados.length === 0 ? <p style={vazio}>Nenhuma reprovação registrada.</p> : (
          <ul style={ul}>{reprovados.map((j) => (
            <li key={j.id} style={li}>
              <div>{j.titulo || 'Job'} <span style={dim}>· {j.aprovacao_ajustes_em ? fmtData(j.aprovacao_ajustes_em) : ''}</span></div>
              <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>Motivo: {j.aprovacao_ajustes_texto}</div>
            </li>
          ))}</ul>
        )}
      </section>

      {/* Datas comemorativas do segmento (#7428 · sugestão de pauta por data) */}
      <section style={sec}>
        <h4 style={h4}>Datas comemorativas<AjudaCampo chave="pm.briefing.datas_comemorativas" rota="/dashboard/pm/briefings" /></h4>
        {datas.length === 0 ? <p style={vazio}>Nenhuma data comemorativa no período.</p> : (
          <ul style={ul}>{datas.map((d, i) => (
            <li key={i} style={li}>
              <div><b style={{ color: 'var(--ps-texto)' }}>{fmtData(d.data)}</b> <span style={dim}>· {d.nome}</span>{typeof d.dias_ate === 'number' ? <span style={dim}> · em {d.dias_ate} dia{d.dias_ate === 1 ? '' : 's'}</span> : null}</div>
              {d.sugestao_pauta ? <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>{d.sugestao_pauta}</div> : null}
            </li>
          ))}</ul>
        )}
      </section>
    </div>
  )
}

const aside: React.CSSProperties = { display: 'grid', gap: 10, alignContent: 'start', padding: '12px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie, #FCFCFB)' }
const sec: React.CSSProperties = { display: 'grid', gap: 5 }
const h4: React.CSSProperties = { margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 700, color: 'var(--ps-texto)' }
const ul: React.CSSProperties = { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 5 }
const li: React.CSSProperties = { fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto)' }
const dim: React.CSSProperties = { color: 'var(--ps-texto-suave)', fontWeight: 400 }
const vazio: React.CSSProperties = { margin: 0, fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }
