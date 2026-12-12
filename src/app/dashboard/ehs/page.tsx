'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { authFetch } from '@/lib/authFetch'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { fmtData } from '@/lib/psgc-tokens'
import { EhsCabecalho } from '@/components/ps-ehs/componentes'
import { EhsCockpit, type EhsPapel } from '@/components/ps-ehs/cockpit'
import { EHS } from '@/components/ps-ehs/tokens'
import { tEhs } from '@/components/ps-ehs/i18n'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/ehs'

const C = {
  espresso: '#3D2314',
  offwhite: '#FAF7F2',
  gold: '#C8941A',
  beigeLt: '#f5f0e8',
  borderLt: '#ece3d2',
  ink: '#1a1a1a',
  muted: 'rgba(61, 35, 20, 0.55)',
  green: '#2d6a3e',
  greenBg: '#e8f3ec',
  amber: '#8a6a10',
  amberBg: '#fdf4e0',
  red: '#a02020',
  redBg: '#fce8e8',
  gray: '#6b6b6b',
  grayBg: '#efece6',
}

type Alerta = {
  documento_id: string
  funcionario_id: string
  nome_completo: string
  tipo_nome: string
  data_validade: string | null
  dias_para_vencer: number | null
  status_final: string
}

export default function ComplianceDashboardPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const [loading, setLoading] = useState(true)
  const [zipModalAberto, setZipModalAberto] = useState(false)
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null)
  const empresaUnica = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null
  const empresaNome = selInfo.tipo === 'empresa' ? selInfo.nome : null

  function showToast(msg: string, ok = true) {
    setToast({ msg, ok })
    setTimeout(() => setToast(null), 3500)
  }

  const [papel, setPapel] = useState<EhsPapel>('gestor')
  const [totalFuncionarios, setTotalFuncionarios] = useState(0)
  const [docsVencendo, setDocsVencendo] = useState(0)
  const [docsVencidos, setDocsVencidos] = useState(0)
  const [docsValidos, setDocsValidos] = useState(0)
  const [docsNaoEmitidos, setDocsNaoEmitidos] = useState(0)
  const [docsSemValidade, setDocsSemValidade] = useState(0)
  const [alertas, setAlertas] = useState<Alerta[]>([])

  // useCompanyIds devolve um array novo a cada render — depender da referência
  // direta gera loop de re-render. Estabiliza pelo CSV ordenado.
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])

  useEffect(() => {
    const ids = companyIdsKey ? companyIdsKey.split(',') : []
    if (ids.length === 0) return
    let ignore = false
    // Empregadora (company_id) OU tomadora (empresa_tomadora_id) — terceirização.
    const idsCsv = ids.join(',')
    const orFilter = `company_id.in.(${idsCsv}),empresa_tomadora_id.in.(${idsCsv})`
    ;(async () => {
      setLoading(true)

      // Funcionários ativos
      const { count: qtdFunc } = await supabase
        .from('compliance_funcionarios')
        .select('id', { count: 'exact', head: true })
        .or(orFilter)
        .eq('ativo', true)

      // Matriz — count por status_final
      const { data: matriz } = await supabase
        .from('v_compliance_matriz_funcionarios')
        .select('status_final, funcionario_ativo, obrigatorio')
        .or(orFilter)

      const m = (matriz as any[] | null) ?? []
      const ativosObrig = m.filter((x) => x.funcionario_ativo && x.obrigatorio)
      const vencendo = ativosObrig.filter((x) => x.status_final === 'vencendo').length
      const vencidos = ativosObrig.filter((x) => x.status_final === 'vencido').length
      const validos = ativosObrig.filter((x) => x.status_final === 'valido').length
      // "Não emitido" = obrigação sem nenhum documento — o risco mais grave de SST e o que
      // o painel antigo escondia (ficava fora do % em dia). Entra no total e vira alerta.
      const naoEmitidos = ativosObrig.filter((x) => x.status_final === 'nao_emitido').length
      const semValidade = ativosObrig.filter((x) => x.status_final === 'sem_validade').length

      // Alertas, mais grave primeiro: (1) obrigações não emitidas (em aberto), (2) vencidas/vencendo
      // por menor prazo. Em duas consultas para não deixar os "não emitidos" (sem prazo) afogarem os
      // vencidos no mesmo order/limit.
      const campos = 'documento_id, funcionario_id, nome_completo, tipo_nome, data_validade, dias_para_vencer, status_final'
      const [resNaoEmitido, resPrazo] = await Promise.all([
        supabase.from('v_compliance_matriz_funcionarios').select(campos)
          .or(orFilter).eq('funcionario_ativo', true).eq('obrigatorio', true)
          .eq('status_final', 'nao_emitido').order('nome_completo', { ascending: true }).limit(10),
        supabase.from('v_compliance_matriz_funcionarios').select(campos)
          .or(orFilter).eq('funcionario_ativo', true).eq('obrigatorio', true)
          .in('status_final', ['vencido', 'vencendo'])
          .order('dias_para_vencer', { ascending: true, nullsFirst: true }).limit(10),
      ])
      const listaAlertas = [
        ...(((resNaoEmitido.data as any[] | null) ?? []) as Alerta[]),
        ...(((resPrazo.data as any[] | null) ?? []) as Alerta[]),
      ]

      if (!ignore) {
        setTotalFuncionarios(qtdFunc ?? 0)
        setDocsVencendo(vencendo)
        setDocsVencidos(vencidos)
        setDocsValidos(validos)
        setDocsNaoEmitidos(naoEmitidos)
        setDocsSemValidade(semValidade)
        setAlertas(listaAlertas)
        setLoading(false)
      }
    })()
    return () => {
      ignore = true
    }
  }, [companyIdsKey])

  // % em dia honesto (RD-98 p1): o denominador é o TOTAL de obrigações dos funcionários ativos —
  // inclui vencidos, não emitidos e sem validade. Em dia = documento vigente (válido ou vencendo,
  // que ainda está dentro do prazo). Assim o número bate com o banco e não esconde obrigação em aberto.
  const totalObrig = docsValidos + docsVencendo + docsVencidos + docsNaoEmitidos + docsSemValidade
  const pctEmDia = useMemo(() => {
    return totalObrig > 0 ? Math.round(((docsValidos + docsVencendo) / totalObrig) * 100) : 0
  }, [docsValidos, docsVencendo, totalObrig])

  return (
    <div style={{ backgroundColor: C.offwhite, minHeight: '100vh', color: C.ink }}>
      <div style={{ maxWidth: 1400, margin: '0 auto', padding: '32px 24px' }}>
        <EhsCabecalho
          titulo="Hub PS EHS"
          descricao={tEhs('ehs.painel.descricao')}
          acoes={empresaUnica ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', alignSelf: 'flex-start' }}>
              <button
                onClick={() => setZipModalAberto(true)}
                style={{ padding: '10px 16px', borderRadius: 8, border: 'none', backgroundColor: EHS.marca, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
              >
                📦 Gerar ZIP
              </button>
              <AjudaCampo chave="ehs.painel.gerar_zip" rota={ROTA} />
            </span>
          ) : undefined}
        />

        {/* Cockpit por papel — os quatro indicadores seguem todos visíveis; o papel muda foco e prioridade */}
        <EhsCockpit
          papel={papel}
          onPapel={setPapel}
          rotaAjuda={ROTA}
          indicadores={[
            { id: 'func', rotulo: 'Funcionários ativos', valor: loading ? '…' : totalFuncionarios, status: 'neutro', ajuda: 'ehs.painel.func_ativos' },
            { id: 'naoemit', rotulo: 'Não emitidos', valor: loading ? '…' : docsNaoEmitidos, status: docsNaoEmitidos > 0 ? 'critico' : 'ok', detalhe: docsNaoEmitidos > 0 ? 'obrigação em aberto' : undefined, ajuda: 'ehs.painel.nao_emitidos' },
            { id: 'vencidos', rotulo: 'Vencidos', valor: loading ? '…' : docsVencidos, status: docsVencidos > 0 ? 'critico' : 'ok', ajuda: 'ehs.painel.vencidos' },
            { id: 'vencendo', rotulo: 'Vencendo (10 dias)', valor: loading ? '…' : docsVencendo, status: docsVencendo > 0 ? 'atencao' : 'ok', ajuda: 'ehs.painel.vencendo' },
            { id: 'emdia', rotulo: '% em dia', valor: loading ? '…' : `${pctEmDia}%`, status: pctEmDia >= 90 ? 'ok' : pctEmDia >= 70 ? 'atencao' : 'critico', detalhe: loading ? undefined : `${docsValidos + docsVencendo} de ${totalObrig} obrigações`, ajuda: 'ehs.painel.pct_em_dia' },
          ]}
        />

        {/* Atalhos */}
        <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 24 }}>
          <AtalhoCard href="/dashboard/ehs/funcionarios" titulo="Funcionários" desc="Cadastro e documentos" />
          <AtalhoCard href="/dashboard/ehs/empresa" titulo="Documentos da Empresa" desc="Certidões, alvarás, INSS" />
          <AtalhoCard href="/dashboard/ehs/matriz" titulo="Matriz de Conformidade" desc="Grid funcionários × documentos — subir documento" />
          <AtalhoCard href="/dashboard/ehs/documentos" titulo="Documentos e guarda" desc="Versões e vigência de todos os documentos" />
          <AtalhoCard href="/dashboard/ehs/calendario" titulo="Calendário Legal" desc="Tarefas legais por risco × multa" />
          <AtalhoCard href="/dashboard/ehs/marca-prestador" titulo="Marca do prestador" desc="Logo, cor e responsável técnico dos seus documentos" />
        </section>

        {/* Alertas urgentes */}
        <section
          style={{
            backgroundColor: 'white',
            borderRadius: 12,
            boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '16px 20px', borderBottom: `1px solid ${C.borderLt}` }}>
            <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 400, margin: 0 }}>
              Alertas mais urgentes
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: C.muted }}>
              Mais graves primeiro: obrigações não emitidas (em aberto) e documentos vencidos ou vencendo
            </p>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ backgroundColor: C.beigeLt }}>
                  <Th ajuda="ehs.painel.col_funcionario">Funcionário</Th>
                  <Th ajuda="ehs.painel.col_documento">Documento</Th>
                  <Th ajuda="ehs.painel.col_validade">Validade</Th>
                  <Th ajuda="ehs.painel.col_dias">Dias</Th>
                  <Th ajuda="ehs.painel.col_status">Status</Th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={5} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>
                )}
                {!loading && alertas.length === 0 && (
                  <tr><td colSpan={5} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Nenhum documento vencido ou vencendo. 🎉</td></tr>
                )}
                {alertas.map((a: Alerta, i: number) => (
                  <tr key={a.documento_id || `${a.funcionario_id}-${a.tipo_nome}-${i}`} style={{ borderTop: i === 0 ? 'none' : `1px solid ${C.borderLt}` }}>
                    <Td>
                      <Link href={`/dashboard/ehs/funcionarios/${a.funcionario_id}`} style={{ color: C.espresso, textDecoration: 'none', fontWeight: 600 }}>
                        {a.nome_completo}
                      </Link>
                    </Td>
                    <Td>{a.tipo_nome}</Td>
                    <Td mono>{a.status_final === 'nao_emitido' ? '—' : fmtData(a.data_validade)}</Td>
                    <Td mono>{a.status_final === 'nao_emitido' ? 'Em aberto' : a.dias_para_vencer == null ? '—' : a.dias_para_vencer}</Td>
                    <Td><StatusBadge status={a.status_final} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {zipModalAberto && empresaUnica && (
        <GerarZipModal
          companyId={empresaUnica}
          empresaNome={empresaNome || 'empresa'}
          onClose={() => setZipModalAberto(false)}
          onSucesso={() => { setZipModalAberto(false); showToast('✓ Pacote gerado e baixado') }}
          onErro={(m: string) => showToast(m, false)}
        />
      )}

      {toast && (
        <div
          style={{
            position: 'fixed', bottom: 24, right: 24, zIndex: 200,
            padding: '12px 18px', borderRadius: 8,
            background: toast.ok ? C.espresso : C.red,
            color: 'white', fontSize: 13, fontWeight: 600,
            boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
            maxWidth: 'min(90vw, 420px)',
          }}
        >
          {toast.msg}
        </div>
      )}
    </div>
  )
}

function GerarZipModal({
  companyId, empresaNome, onClose, onSucesso, onErro,
}: {
  companyId: string
  empresaNome: string
  onClose: () => void
  onSucesso: () => void
  onErro: (msg: string) => void
}) {
  const [funcs, setFuncs] = useState<Array<{ id: string; nome_completo: string }>>([])
  const [prestadores, setPrestadores] = useState<Array<{ id: string; razao_social: string }>>([])
  const [funcSelecionados, setFuncSelecionados] = useState<Set<string>>(new Set())
  const [presSelecionados, setPresSelecionados] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [gerando, setGerando] = useState(false)

  useEffect(() => {
    let ignore = false
    ;(async () => {
      try {
        const [resFunc, resPres] = await Promise.all([
          authFetch(`/api/compliance/funcionarios?company_ids=${encodeURIComponent(companyId)}&ativo=true`),
          authFetch(`/api/compliance/prestadores?company_ids=${encodeURIComponent(companyId)}&ativo=true`),
        ])
        const jFunc = await resFunc.json()
        const jPres = await resPres.json()
        if (!jFunc.ok) throw new Error(jFunc.error || 'falha')
        if (!jPres.ok) throw new Error(jPres.error || 'falha')
        if (ignore) return
        const listaFunc = (jFunc.funcionarios as any[] || []).map((f: any) => ({ id: f.id, nome_completo: f.nome_completo }))
        const listaPres = (jPres.prestadores as any[] || []).map((p: any) => ({ id: p.id, razao_social: p.razao_social }))
        setFuncs(listaFunc)
        setPrestadores(listaPres)
        setFuncSelecionados(new Set(listaFunc.map((f) => f.id)))
        setPresSelecionados(new Set(listaPres.map((p) => p.id)))
      } catch (e: any) {
        if (!ignore) onErro(e.message || 'Falha ao carregar')
      } finally {
        if (!ignore) setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [companyId, onErro])

  function toggleAllFunc(checked: boolean) {
    setFuncSelecionados(checked ? new Set(funcs.map((f) => f.id)) : new Set())
  }
  function toggleFunc(id: string) {
    setFuncSelecionados((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  function toggleAllPres(checked: boolean) {
    setPresSelecionados(checked ? new Set(prestadores.map((p) => p.id)) : new Set())
  }
  function togglePres(id: string) {
    setPresSelecionados((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function gerar() {
    setGerando(true)
    try {
      const res = await authFetch('/api/compliance/zip', {
        method: 'POST',
        body: JSON.stringify({
          company_id: companyId,
          funcionario_ids: Array.from(funcSelecionados),
          prestador_ids: Array.from(presSelecionados),
        }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.mensagem_humana || j?.error || `HTTP ${res.status}`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const cd = res.headers.get('content-disposition') || ''
      const m = cd.match(/filename="?([^";]+)"?/)
      a.download = m?.[1] || `compliance_${empresaNome}.zip`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      onSucesso()
    } catch (e: any) {
      onErro(e.message || 'Falha ao gerar ZIP')
    } finally {
      setGerando(false)
    }
  }

  const todosFuncMarcados = funcs.length > 0 && funcSelecionados.size === funcs.length
  const todosPresMarcados = prestadores.length > 0 && presSelecionados.size === prestadores.length

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }}>
      <div onClick={(e: any) => e.stopPropagation()} style={{ background: 'white', borderRadius: 12, padding: 24, width: 'min(560px, 92vw)', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}>
        <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.5, margin: 0 }}>EHS</p>
        <h2 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 22, fontWeight: 400, margin: '4px 0 4px' }}>
          Gerar pacote ZIP
        </h2>
        <p style={{ margin: '0 0 12px', fontSize: 13, color: C.muted }}>
          {empresaNome}
        </p>
        <p style={{ margin: '0 0 12px', fontSize: 12, color: C.muted, padding: '8px 12px', background: C.beigeLt, borderRadius: 6 }}>
          O ZIP incluirá <strong>todos os documentos da empresa</strong> + os documentos dos funcionários e prestadores selecionados abaixo.
        </p>

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16, minHeight: 200, maxHeight: 360 }}>
          <div style={{ border: `1px solid ${C.borderLt}`, borderRadius: 8, overflow: 'hidden' }}>
            <div style={{ padding: '8px 12px', background: C.beigeLt, display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: C.espresso, cursor: 'pointer' }}>
                <input type="checkbox" checked={todosFuncMarcados} onChange={(e: any) => toggleAllFunc(e.target.checked)} />
                Funcionários CLT
              </label>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: C.muted }}>
                {funcSelecionados.size} de {funcs.length}
              </span>
            </div>
            <div style={{ padding: 8, maxHeight: 160, overflowY: 'auto' }}>
              {loading && <div style={{ padding: 8, color: C.muted, fontSize: 13 }}>Carregando…</div>}
              {!loading && funcs.length === 0 && <div style={{ padding: 8, color: C.muted, fontSize: 13 }}>Nenhum funcionário ativo</div>}
              {funcs.map((f) => (
                <label key={f.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', borderRadius: 6, fontSize: 13, color: C.ink, cursor: 'pointer' }}>
                  <input type="checkbox" checked={funcSelecionados.has(f.id)} onChange={() => toggleFunc(f.id)} />
                  {f.nome_completo}
                </label>
              ))}
            </div>
          </div>

          <div style={{ border: `1px solid ${C.borderLt}`, borderRadius: 8, overflow: 'hidden' }}>
            <div style={{ padding: '8px 12px', background: C.beigeLt, display: 'flex', alignItems: 'center', gap: 8 }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: C.espresso, cursor: 'pointer' }}>
                <input type="checkbox" checked={todosPresMarcados} onChange={(e: any) => toggleAllPres(e.target.checked)} />
                Prestadores PJ/MEI
              </label>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: C.muted }}>
                {presSelecionados.size} de {prestadores.length}
              </span>
            </div>
            <div style={{ padding: 8, maxHeight: 160, overflowY: 'auto' }}>
              {loading && <div style={{ padding: 8, color: C.muted, fontSize: 13 }}>Carregando…</div>}
              {!loading && prestadores.length === 0 && <div style={{ padding: 8, color: C.muted, fontSize: 13 }}>Nenhum prestador cadastrado</div>}
              {prestadores.map((p) => (
                <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 8px', borderRadius: 6, fontSize: 13, color: C.ink, cursor: 'pointer' }}>
                  <input type="checkbox" checked={presSelecionados.has(p.id)} onChange={() => togglePres(p.id)} />
                  {p.razao_social}
                </label>
              ))}
            </div>
          </div>
        </div>

        {gerando && (
          <p style={{ margin: '0 0 12px', fontSize: 12, color: C.gold, fontWeight: 600 }}>
            Empacotando documentos… pode levar alguns segundos.
          </p>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            disabled={gerando}
            style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, cursor: gerando ? 'not-allowed' : 'pointer' }}
          >
            Cancelar
          </button>
          <button
            onClick={gerar}
            disabled={gerando || loading}
            style={{ padding: '10px 18px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: gerando || loading ? 'not-allowed' : 'pointer', opacity: gerando || loading ? 0.6 : 1 }}
          >
            {gerando ? 'Gerando…' : 'Gerar e Baixar'}
          </button>
        </div>
      </div>
    </div>
  )
}

function MetricCard({ label, valor, cor, loading }: { label: string; valor: number | string; cor: string; loading: boolean }) {
  return (
    <div style={{ backgroundColor: 'white', borderRadius: 12, padding: '16px 18px', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
      <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.2, textTransform: 'uppercase', opacity: 0.55, margin: 0 }}>{label}</p>
      <p style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 0', color: cor }}>
        {loading ? '…' : valor}
      </p>
    </div>
  )
}

function AtalhoCard({ href, titulo, desc }: { href: string; titulo: string; desc: string }) {
  return (
    <Link href={href} style={{ textDecoration: 'none', color: C.ink }}>
      <div
        style={{
          backgroundColor: 'white',
          borderRadius: 12,
          padding: '18px 20px',
          boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)',
          transition: 'transform 0.15s, box-shadow 0.15s',
          cursor: 'pointer',
        }}
        onMouseEnter={(e: any) => {
          e.currentTarget.style.transform = 'translateY(-2px)'
          e.currentTarget.style.boxShadow = '0 4px 12px rgba(61, 35, 20, 0.1)'
        }}
        onMouseLeave={(e: any) => {
          e.currentTarget.style.transform = 'translateY(0)'
          e.currentTarget.style.boxShadow = '0 1px 3px rgba(61, 35, 20, 0.06)'
        }}
      >
        <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, fontWeight: 500, color: C.espresso }}>{titulo}</div>
        <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>{desc}</div>
      </div>
    </Link>
  )
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; fg: string; label: string; dot: string }> = {
    valido: { bg: C.greenBg, fg: C.green, label: 'Válido', dot: '🟢' },
    vencendo: { bg: C.amberBg, fg: C.amber, label: 'Vencendo', dot: '🟡' },
    vencido: { bg: C.redBg, fg: C.red, label: 'Vencido', dot: '🔴' },
    nao_emitido: { bg: C.redBg, fg: C.red, label: 'Não emitido', dot: '🚫' },
  }
  const s = map[status] || { bg: C.grayBg, fg: C.gray, label: status, dot: '⚫' }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 600, backgroundColor: s.bg, color: s.fg }}>
      {s.dot} {s.label}
    </span>
  )
}

function Th({ children, ajuda }: { children: any; ajuda?: string }) {
  return (
    <th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'rgba(61, 35, 20, 0.65)' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center' }}>{children}{ajuda && <AjudaCampo chave={ajuda} rota={ROTA} />}</span>
    </th>
  )
}

function Td({ children, mono }: { children: any; mono?: boolean }) {
  return (
    <td style={{ padding: '10px 16px', verticalAlign: 'top', fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined }}>
      {children}
    </td>
  )
}
