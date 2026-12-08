'use client'
// P&M · Carga da equipe em horas × capacidade (onda 3 da P&M da Pdois). Regra única em src/lib/pm/cargaEquipe.ts.
// Só leitura e só horas (nunca custo). Escopo por empresa (RLS + company_id).
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { COLUNAS_EQUIPE } from '@/lib/pm/equipeCustos'
import { SITUACOES_FIM } from '@/lib/pm/painel'
import { cargaEquipe, JORNADA_PADRAO, type AusenciaCarga, type FeeCarga, type JobCarga, type MembroCarga, type PropostaCarga, type Situacao, type TarefaCarga, type VagaCarga } from '@/lib/pm/cargaEquipe'

const ESPRESSO = 'var(--ps-estrutura)'; const DOURADO = 'var(--ps-destaque)'; const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'; const RED = 'var(--ps-vermelho)'; const VERDE = 'var(--ps-verde)'
const JANELAS = [{ d: 7, l: 'Esta semana' }, { d: 14, l: '2 semanas' }, { d: 28, l: '4 semanas' }]
// semáforo pelos tokens de semáforo. 'folga' usa um azul calmo sem token PS equivalente (decisão de token azul pendente, igual à da tela de leads).
const COR: Record<Situacao, string> = { sobrecarga: RED, atencao: 'var(--ps-amarelo)', ok: VERDE, folga: 'var(--ps-grafico-4, #A8865A)' }
const ROTULO: Record<Situacao, string> = { sobrecarga: 'acima da capacidade', atencao: 'perto do limite', ok: 'equilibrado', folga: 'com folga' }
const h = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`
const fimISO = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')

type Dados = { membros: MembroCarga[]; jobs: JobCarga[]; tarefas: TarefaCarga[]; usuarios: Record<string, string>; propostas: PropostaCarga[]; fees: FeeCarga[]; ausencias: AusenciaCarga[]; vagas: VagaCarga[] }

export function CargaEquipe({ empresa, versao = 0 }: { empresa: string; versao?: number }) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [dias, setDias] = useState(7)

  useEffect(() => {
    let vivo = true
    void (async () => {
      const [eq, j, t, u, p, c, aus, vg] = await Promise.all([
        // excluido_em IS NULL: membro removido (soft-delete, fn_agency_equipe_excluir) não conta na capacidade
        // nem aparece como "na equipe" — unifica a fonte com os KPIs e o estado-vazio da tela Equipe, que já
        // filtram excluido_em. Sem isso, empresa só com membros removidos mostrava carga de "4 pessoas" enquanto
        // os KPIs diziam 0 e o estado-vazio aparecia junto (divergência vista no PDCA aud8 de /dashboard/pm/equipe).
        supabase.from('agency_equipe').select(COLUNAS_EQUIPE).eq('company_id', empresa).is('excluido_em', null),
        supabase.from('agency_jobs').select('id, status, responsavel_id, responsavel_nome, data_prazo, horas_estimadas, horas_realizadas, proposta_id, fee_id, contrato_id, created_at, updated_at')
          .eq('company_id', empresa).is('excluido_em', null).not('status', 'in', `(${SITUACOES_FIM.join(',')})`).limit(5000),
        supabase.from('agency_tarefas').select('job_id, status, responsavel_id, data_prazo, horas_estimadas, horas_realizadas')
          .eq('company_id', empresa).neq('status', 'concluida').gt('horas_estimadas', 0).limit(20000),
        supabase.rpc('fn_usuarios_da_empresa', { p_company_id: empresa }),
        supabase.from('agency_propostas').select('id, status').eq('company_id', empresa).in('status', ['enviada', 'aprovada']).is('deleted_at', null).limit(2000),
        supabase.from('agency_contratos').select('id, status, tipo, proposta_id').eq('company_id', empresa).eq('status', 'ativo').limit(2000),
        // ausências/feriados em curso ou futuros: os dias úteis que caírem na janela descontam a capacidade
        supabase.from('agency_ausencia').select('equipe_id, data_inicio, data_fim').eq('company_id', empresa).is('excluido_em', null)
          .gte('data_fim', new Date().toISOString().slice(0, 10)).limit(5000),
        // vagas futuras com alocação provisória (job_id): planejamento à parte, não mexe nos KPIs da equipe atual
        supabase.rpc('fn_agency_vaga_listar', { p_company_id: empresa, p_status: null }),
      ])
      if (!vivo) return
      // RD-74/critério e (PDCA aud8): nunca mostrar o erro cru do banco (ex.: "permission denied for table
      // agency_equipe"). erroAmigavel traduz para linguagem do usuário (permissão → frase de acesso).
      const falha = eq.error ?? j.error ?? t.error
      if (falha) { setErro(erroAmigavel(falha, 'Não foi possível carregar a carga da equipe. Tente de novo.')); return }
      setErro(null)
      // horas estimadas das propostas (as abertas e as que deram origem a um fee ativo), numa consulta só
      const contratos = (c.data ?? []) as { id: string; status: string; tipo: string | null; proposta_id: string | null }[]
      const propIds = [...new Set([...((p.data ?? []) as { id: string }[]).map((x) => x.id), ...contratos.map((x) => x.proposta_id).filter(Boolean) as string[]])]
      const horasProp = new Map<string, number>()
      if (propIds.length) {
        const it = await supabase.from('agency_proposta_itens').select('proposta_id, horas_estimadas').in('proposta_id', propIds).is('excluido_em', null).limit(20000)
        if (!vivo) return
        for (const r of (it.data ?? []) as { proposta_id: string; horas_estimadas: number | null }[]) horasProp.set(r.proposta_id, (horasProp.get(r.proposta_id) ?? 0) + Number(r.horas_estimadas ?? 0))
      }
      const usuarios: Record<string, string> = {}
      for (const x of (u.data ?? []) as { id: string; full_name: string | null; email: string | null }[]) usuarios[x.id] = x.full_name || x.email || 'Usuário'
      setDados({
        membros: (eq.data ?? []) as MembroCarga[], jobs: (j.data ?? []) as JobCarga[], tarefas: (t.data ?? []) as TarefaCarga[], usuarios,
        propostas: ((p.data ?? []) as { id: string; status: string }[]).map((x) => ({ ...x, horas: horasProp.get(x.id) ?? 0 })),
        fees: contratos.map((x) => ({ id: x.id, status: x.status, tipo: x.tipo, horas_mes: x.proposta_id ? horasProp.get(x.proposta_id) ?? 0 : 0 })),
        ausencias: (aus.data ?? []) as AusenciaCarga[],
        vagas: ((vg.data as { ok?: boolean; vagas?: VagaCarga[] } | null)?.vagas ?? []) as VagaCarga[],
      })
    })()
    return () => { vivo = false }
  }, [empresa, versao])

  const r = useMemo(() => (dados ? cargaEquipe({ ...dados, dias }) : null), [dados, dias])

  return (
    <section data-testid="carga-equipe" style={{ background: 'var(--ps-superficie)', border: `1px solid ${BORDA}`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <h2 style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center' }}>Carga × capacidade<AjudaCampo chave="pm.equipe.carga" /></h2>
        <div role="group" aria-label="Período" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {JANELAS.map((w) => (
            <button key={w.d} type="button" onClick={() => setDias(w.d)} aria-pressed={dias === w.d}
              style={{ ...chip, ...(dias === w.d ? { background: ESPRESSO, color: 'var(--ps-contraste)', borderColor: ESPRESSO } : {}) }}>{w.l}</button>
          ))}
          <AjudaCampo chave="pm.equipe.carga_periodo" />
        </div>
      </div>
      {erro ? <p role="alert" style={{ color: RED, fontSize: 'var(--ps-fs-sm)' }}>{erro}</p>
        : !r ? <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</p> : (
          <>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '0 0 10px' }}>De {fimISO(r.de)} a {fimISO(r.ate)} · {r.diasUteis} dia(s) útil(eis)</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px,1fr))', gap: 8, marginBottom: 12 }}>
              <Indicador l="Capacidade" v={h(r.capacidade)} ajuda="pm.equipe.carga_capacidade" />
              <Indicador l="Comprometido" v={h(r.comprometido)} ajuda="pm.equipe.carga_comprometido" />
              <Indicador l="Previsão" v={h(r.previsao.propostas + r.previsao.fees)} sub={`propostas ${h(r.previsao.propostas)} · fees ${h(r.previsao.fees)}`} ajuda="pm.equipe.carga_previsao" />
              <Indicador l="Livre" v={h(r.livre)} cor={r.livre < 0 ? RED : VERDE} ajuda="pm.equipe.carga_livre" />
            </div>
            {r.linhas.length === 0 ? <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Cadastre a equipe com a jornada (h/dia) para ver a capacidade.</p> : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                {r.linhas.map((l) => {
                  const pct = l.pct == null ? null : Math.round(l.pct * 100)
                  return (
                    <li key={l.chave} data-situacao={l.situacao} style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm)' }}>
                        <span style={{ fontWeight: 700 }}>{l.nome}{!l.naEquipe && <span style={{ color: RED, fontWeight: 400, fontSize: 'var(--ps-fs-xs)' }}> · fora da equipe (sem jornada)</span>}{l.jornadaPadrao && <span style={{ color: TEXTM, fontWeight: 400, fontSize: 'var(--ps-fs-xs)' }}> · jornada padrão 8 h</span>}</span>
                        <span style={{ color: COR[l.situacao], fontWeight: 700 }}>{h(l.comprometido)} de {h(l.capacidade)}{pct != null ? ` · ${pct}%` : ''} · {ROTULO[l.situacao]}</span>
                      </div>
                      <div aria-hidden style={{ height: 8, background: 'color-mix(in srgb, var(--ps-borda) 55%, var(--ps-superficie))', borderRadius: 99, marginTop: 6, overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, pct ?? 100)}%`, height: '100%', background: COR[l.situacao] }} />
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
            {r.semDono > 0 && <p style={{ fontSize: 'var(--ps-fs-xs)', color: RED, margin: '10px 0 0' }}>{h(r.semDono)} de trabalho aberto sem responsável — defina quem faz para entrar na carga de alguém.</p>}
            {r.vagas.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: `1px dashed ${BORDA}` }}>
                <h3 style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, margin: '0 0 2px', display: 'inline-flex', alignItems: 'center', color: ESPRESSO }}>
                  Vagas a contratar (planejamento)<AjudaCampo chave="pm.equipe.vaga_alocacao_provisoria" />
                </h3>
                <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '0 0 8px' }}>
                  Reservas provisórias: a carga do trabalho reservado à vaga, comparada à jornada padrão ({JORNADA_PADRAO} h/dia). Não entra na capacidade da equipe atual — a pessoa ainda será contratada.
                </p>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                  {r.vagas.map((l) => {
                    const pct = l.pct == null ? null : Math.round(l.pct * 100)
                    return (
                      <li key={l.chave} data-situacao={l.situacao} data-provisoria="1" style={{ border: `1px dashed ${BORDA}`, borderRadius: 10, padding: '10px 12px', background: 'color-mix(in srgb, var(--ps-superficie) 92%, var(--ps-destaque))' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 'var(--ps-fs-sm)' }}>
                          <span style={{ fontWeight: 700 }}>{l.nome}<span style={{ color: TEXTM, fontWeight: 400, fontSize: 'var(--ps-fs-xs)' }}> · vaga a contratar{l.detalhe ? ` · reservada em “${l.detalhe}”` : ''}</span></span>
                          <span style={{ color: COR[l.situacao], fontWeight: 700 }}>{h(l.comprometido)} de {h(l.capacidade)}{pct != null ? ` · ${pct}%` : ''} · {ROTULO[l.situacao]}</span>
                        </div>
                        <div aria-hidden style={{ height: 8, background: 'color-mix(in srgb, var(--ps-borda) 55%, var(--ps-superficie))', borderRadius: 99, marginTop: 6, overflow: 'hidden' }}>
                          <div style={{ width: `${Math.min(100, pct ?? 100)}%`, height: '100%', background: COR[l.situacao] }} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </>
        )}
    </section>
  )
}

function Indicador({ l, v, sub, cor, ajuda }: { l: string; v: string; sub?: string; cor?: string; ajuda: string }) {
  return (
    <div style={{ border: `1px solid ${BORDA}`, borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, display: 'flex', alignItems: 'center' }}>{l}<AjudaCampo chave={ajuda} /></div>
      <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: cor ?? ESPRESSO, marginTop: 2 }}>{v}</div>
      {sub && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{sub}</div>}
    </div>
  )
}
const chip: CSSProperties = { border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', color: ESPRESSO, borderRadius: 8, padding: '6px 10px', fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', minHeight: 40 }
