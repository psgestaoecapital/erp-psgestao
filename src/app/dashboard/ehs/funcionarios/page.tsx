'use client'

import Link from 'next/link'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { authFetch } from '@/lib/authFetch'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import NovoFuncionarioModal from '../_components/NovoFuncionarioModal'
import { JornadaEsocialLote } from '@/components/rh/JornadaEsocialLote'

const ROTA = '/dashboard/ehs/funcionarios'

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
}

type Funcionario = {
  id: string
  company_id: string
  nome_completo: string
  cpf: string | null
  cargo: string | null
  funcao: string | null
  cbo: string | null
  setor: string | null
  empresa_tomadora_nome: string | null
  obra_nome: string | null
  ativo: boolean
  vinculo_tipo: 'direto' | 'terceirizado' | null
  prestador_id: string | null
  prestador_nome: string | null
  compliance_resumo: { total: number; em_dia: number; pct: number }
}

// EC 141/2026 (fim da escala 6x1) — RD-107. Lê fn_rh_vinculos_ajustar_resumo/_listar (já na main).
type Ec141Resumo = {
  company_id: string
  razao_social: string | null
  nome_fantasia: string | null
  qtd_precisa_ajuste: number
  qtd_sem_tp_jornada: number
  prazo_s2206: string | null
}
type Ec141Item = {
  funcionario_id: string
  company_id?: string
  nome_completo: string
  data_admissao: string | null
  tp_jornada: string | null
  descricao: string | null
  vigencia_fim: string | null
  prazo_s2206: string | null
}

export default function FuncionariosPage() {
  const { companyIds, companies } = useCompanyIds()
  const [funcs, setFuncs] = useState<Funcionario[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [fCargo, setFCargo] = useState('')
  const [fSetor, setFSetor] = useState('')
  const [fEmp, setFEmp] = useState('')
  const [fVinculo, setFVinculo] = useState<'' | 'direto' | 'terceirizado'>('')
  const [mostrarDesligados, setMostrarDesligados] = useState(false)
  const [fStatus, setFStatus] = useState<'' | 'ok' | 'pendente' | 'critico'>('')
  const [modalAberto, setModalAberto] = useState(false)
  const [importando, setImportando] = useState(false)
  const [msgImport, setMsgImport] = useState<string | null>(null)
  // id do funcionário cuja ação (desligar/reativar) está em andamento — desabilita o botão da própria linha
  const [acaoBusy, setAcaoBusy] = useState<string | null>(null)
  // EC 141/2026 — aviso de vínculos a ajustar (RD-107)
  const [ec141, setEc141] = useState<Ec141Resumo[]>([])
  const [ec141Open, setEc141Open] = useState(false)
  const [ec141Lista, setEc141Lista] = useState<Ec141Item[] | null>(null)
  const [ec141ListaBusy, setEc141ListaBusy] = useState(false)
  // incrementa quando o lote grava, para o aviso acima recontar
  const [ec141Rev, setEc141Rev] = useState(0)

  // useCompanyIds devolve um array novo a cada render — estabiliza pelo CSV ordenado.
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const multiEmpresa = (companyIds?.length ?? 0) > 1
  // Empresas no escopo (para coluna "Empresa" e seletor do modal)
  const empresasNoEscopo = useMemo(() => {
    const ids = companyIdsKey ? companyIdsKey.split(',') : []
    return ids
      .map((id) => {
        const c = companies.find((x) => x.id === id)
        return { id, nome: c?.nome_fantasia || c?.razao_social || 'Empresa' }
      })
      .sort((a, b) => a.nome.localeCompare(b.nome))
  }, [companyIdsKey, companies])
  const empresaPorId = useMemo(() => {
    const m = new Map<string, string>()
    for (const e of empresasNoEscopo) m.set(e.id, e.nome)
    return m
  }, [empresasNoEscopo])
  // Modal de novo funcionario: se grupo, exige escolher; senao, primeira do escopo.
  const companyAtiva = !multiEmpresa ? (companyIds?.[0] ?? null) : null

  const carregar = useCallback(async () => {
    if (!companyIdsKey) return
    setLoading(true)
    setErro(null)
    try {
      const params = new URLSearchParams({ company_ids: companyIdsKey })
      if (!mostrarDesligados) params.set('ativo', 'true')
      if (busca) params.set('q', busca)
      if (fCargo) params.set('cargo', fCargo)
      if (fSetor) params.set('setor', fSetor)
      if (fEmp) params.set('empresa_tomadora', fEmp)
      if (fVinculo) params.set('vinculo_tipo', fVinculo)
      const res = await authFetch(`/api/compliance/funcionarios?${params.toString()}`)
      const j = await res.json()
      if (!j.ok) throw new Error(j.error || 'falha')
      setFuncs(j.funcionarios || [])
    } catch (e: any) {
      setErro(e.message)
    } finally {
      setLoading(false)
    }
  }, [companyIdsKey, busca, fCargo, fSetor, fEmp, fVinculo, mostrarDesligados])

  useEffect(() => {
    carregar()
  }, [carregar])

  // RD-98 p2/g: desligar/reativar direto na lista. Reusa a API existente (DELETE = soft-delete ativo=false + data_demissao;
  // PATCH ativo=true = reativa), que já valida o acesso à empresa do registro. Soft-delete rastreável e reversível.
  async function desligar(f: Funcionario) {
    if (!window.confirm(`Desligar ${f.nome_completo}?\n\nA ficha e o histórico de compliance ficam guardados e dá para reativar depois. Registra a data de desligamento.`)) return
    setAcaoBusy(f.id)
    setErro(null)
    try {
      const res = await authFetch(`/api/compliance/funcionarios/${f.id}`, { method: 'DELETE' })
      const j = await res.json()
      if (!j.ok) throw new Error(j.error || 'falha')
      await carregar()
    } catch (e: any) {
      setErro(e.message)
    } finally {
      setAcaoBusy(null)
    }
  }
  async function reativar(f: Funcionario) {
    if (!window.confirm(`Reativar ${f.nome_completo}?\n\nEle volta para a lista de ativos e a data de desligamento é limpa.`)) return
    setAcaoBusy(f.id)
    setErro(null)
    try {
      const res = await authFetch(`/api/compliance/funcionarios/${f.id}`, { method: 'PATCH', body: JSON.stringify({ ativo: true, data_demissao: null }) })
      const j = await res.json()
      if (!j.ok) throw new Error(j.error || 'falha')
      await carregar()
    } catch (e: any) {
      setErro(e.message)
    } finally {
      setAcaoBusy(null)
    }
  }

  // EC 141/2026: carrega o resumo de vínculos a ajustar das empresas do usuário (RPC escopada por get_user_company_ids).
  useEffect(() => {
    let vivo = true
    ;(async () => {
      const { data, error } = await supabase.rpc('fn_rh_vinculos_ajustar_resumo')
      if (!vivo) return
      if (error) { setEc141([]); return }
      setEc141((data as Ec141Resumo[]) || [])
    })()
    return () => { vivo = false }
  }, [companyIdsKey, ec141Rev])

  // Agrega só as empresas em tela (o resumo vem de todas as do usuário).
  const ec141Ag = useMemo(() => {
    const scope = new Set(companyIdsKey ? companyIdsKey.split(',') : [])
    const rows = ec141.filter((r) => scope.has(r.company_id))
    const semTp = rows.reduce((s, r) => s + (Number(r.qtd_sem_tp_jornada) || 0), 0)
    const precisa = rows.reduce((s, r) => s + (Number(r.qtd_precisa_ajuste) || 0), 0)
    const prazo = rows.find((r) => r.prazo_s2206)?.prazo_s2206 ?? null
    const comPrecisa = rows.filter((r) => (Number(r.qtd_precisa_ajuste) || 0) > 0)
    return { semTp, precisa, total: semTp + precisa, prazo, comPrecisa }
  }, [ec141, companyIdsKey])

  // "Ver quais": lista só os vínculos em código que encerra (o fn_..._listar não traz os "sem tipo de jornada").
  const abrirLista = useCallback(async () => {
    if (ec141Open) { setEc141Open(false); return }
    setEc141Open(true)
    if (ec141Lista) return
    setEc141ListaBusy(true)
    try {
      const acc: Ec141Item[] = []
      for (const r of ec141Ag.comPrecisa) {
        const { data, error } = await supabase.rpc('fn_rh_vinculos_ajustar_listar', { p_company_id: r.company_id, p_apenas_precisa_ajuste: true })
        if (error) continue
        for (const it of (data as Ec141Item[]) || []) acc.push({ ...it, company_id: r.company_id })
      }
      setEc141Lista(acc)
    } finally {
      setEc141ListaBusy(false)
    }
  }, [ec141Open, ec141Lista, ec141Ag])

  const funcsFiltrados = useMemo(() => {
    return funcs.filter((f: Funcionario) => {
      if (!fStatus) return true
      const p = f.compliance_resumo?.pct ?? 0
      if (fStatus === 'ok') return p === 100
      if (fStatus === 'pendente') return p > 0 && p < 100
      if (fStatus === 'critico') return p === 0
      return true
    })
  }, [funcs, fStatus])

  const temFiltro = Boolean(busca || fCargo || fSetor || fEmp || fVinculo || fStatus || mostrarDesligados)
  const limparFiltros = useCallback(() => {
    setBusca(''); setFCargo(''); setFSetor(''); setFEmp(''); setFVinculo(''); setFStatus(''); setMostrarDesligados(false)
  }, [])

  const cargos = useMemo(() => Array.from(new Set(funcs.map((f: Funcionario) => f.cargo).filter(Boolean) as string[])).sort(), [funcs])
  const setores = useMemo(() => Array.from(new Set(funcs.map((f: Funcionario) => f.setor).filter(Boolean) as string[])).sort(), [funcs])
  const empresas = useMemo(() => Array.from(new Set(funcs.map((f: Funcionario) => f.empresa_tomadora_nome).filter(Boolean) as string[])).sort(), [funcs])

  return (
    <div style={{ backgroundColor: C.offwhite, minHeight: '100vh', color: C.ink }}>
      <div style={{ maxWidth: 1400, margin: '0 auto', padding: '32px 24px' }}>
        <header style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', marginBottom: 24 }}>
          <div>
            <p style={{ fontSize: 11, fontWeight: 600, letterSpacing: 1.5, textTransform: 'uppercase', opacity: 0.5, margin: 0 }}>EHS</p>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 32, fontWeight: 400, margin: '4px 0 6px' }}>Funcionários</h1>
            <p style={{ margin: 0, fontSize: 14, color: C.muted }}>{funcsFiltrados.length} de {funcs.length}</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link
              href="/dashboard/ehs"
              style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}
            >
              ← Voltar
            </Link>
            {/* FIX-IRRIGAR-PONTO-COMPLIANCE (07/07): botao pra importar
                colaboradores do ponto eletronico (provider ativo)
                pra ficha de compliance. So aparece se empresa unica selecionada.
                Preserva metadados manuais via COALESCE (Pilar 1 LGPD).
                RD-100: rotulo visivel sem nome de terceiro. */}
            {companyAtiva && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button
                onClick={async () => {
                  if (!window.confirm('Importar colaboradores do ponto eletrônico pra ficha do EHS?\n\nO que já foi preenchido à mão (RG, endereço, salário, ASO, observações) NÃO será sobrescrito — só completa os campos vazios.')) return
                  setImportando(true); setMsgImport(null); setErro(null)
                  const { data, error } = await supabase.rpc('fn_compliance_projetar_de_ind_ponto', { p_company_id: companyAtiva })
                  setImportando(false)
                  if (error) { setErro(erroAmigavel(error, 'Não foi possível importar do ponto eletrônico. Verifique a conexão e tente de novo.')); return }
                  const j = data as { criados?: number; atualizados?: number; ignorados_sem_cpf?: number; total_processados?: number } | null
                  setMsgImport(`IMPORTOU ${j?.total_processados ?? 0} colaboradores · ${j?.criados ?? 0} novos · ${j?.atualizados ?? 0} atualizados${j?.ignorados_sem_cpf ? ` · ${j.ignorados_sem_cpf} sem CPF (ignorados)` : ''}`)
                  await carregar()
                  setTimeout(() => setMsgImport(null), 8000)
                }}
                disabled={importando}
                style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.gold}`, backgroundColor: 'transparent', color: C.gold, fontSize: 13, fontWeight: 600, cursor: importando ? 'not-allowed' : 'pointer', opacity: importando ? 0.6 : 1 }}
                title="Importa/atualiza a partir do ponto eletrônico. Preserva os dados preenchidos à mão."
              >
                {importando ? 'Importando…' : '⬇ Importar do ponto eletrônico'}
              </button>
              <AjudaCampo chave="compliance.funcionarios.acao_importar_ponto" rota={ROTA} />
              </span>
            )}
            <Link
              href="/dashboard/ehs/funcionarios/importar"
              style={{ padding: '10px 14px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, textDecoration: 'none' }}
            >
              Importar relação de ativos
            </Link>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button
              onClick={() => setModalAberto(true)}
              style={{ padding: '10px 14px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
            >
              + Novo funcionário
            </button>
            <AjudaCampo chave="compliance.funcionarios.acao_novo" rota={ROTA} />
            </span>
          </div>
        </header>

        {msgImport && (
          <div style={{ backgroundColor: C.greenBg, color: C.green, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>
            ✓ {msgImport}
          </div>
        )}

        {erro && (
          <div style={{ backgroundColor: C.redBg, color: C.red, padding: '12px 16px', borderRadius: 8, marginBottom: 16, fontSize: 14 }}>
            {erro}
          </div>
        )}

        {ec141Ag.total > 0 && (
          <section style={{ backgroundColor: C.amberBg, border: `1px solid ${C.amber}33`, borderRadius: 12, padding: '14px 16px', marginBottom: 16 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ color: C.amber, fontSize: 14 }}>Vínculos a ajustar — EC 141/2026 (fim da escala 6x1)</strong>
              <AjudaCampo chave="compliance.funcionarios.ec141_aviso" rota={ROTA} />
            </div>
            <ul style={{ margin: '8px 0 0', paddingLeft: 18, color: C.espresso, fontSize: 13, lineHeight: 1.6 }}>
              {ec141Ag.semTp > 0 && (
                <li>
                  {ec141Ag.semTp} funcionário(s) ativo(s) ainda <strong>sem Tipo de jornada (eSocial)</strong> definido — use <strong>Definir em lote</strong> logo abaixo (com a sugestão pelo ponto) ou o cadastro de cada um, antes de 16/12/2026.
                </li>
              )}
              {ec141Ag.precisa > 0 && (
                <li>
                  {ec141Ag.precisa} em um código que <strong>deixa de ser aceito a partir de 16/12/2026</strong>{ec141Ag.prazo ? ` — gere o S-2206 até ${fmtData(ec141Ag.prazo)}` : ''}.{' '}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <button
                      onClick={abrirLista}
                      style={{ padding: 0, border: 'none', background: 'none', color: C.amber, fontSize: 13, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}
                    >
                      {ec141Open ? 'Ocultar' : 'Ver quais'}
                    </button>
                    <AjudaCampo chave="compliance.funcionarios.ec141_ver_lista" rota={ROTA} />
                  </span>
                </li>
              )}
            </ul>
            {ec141Open && ec141Ag.precisa > 0 && (
              <div style={{ marginTop: 10 }}>
                {ec141ListaBusy ? (
                  <div style={{ fontSize: 13, color: C.muted }}>Carregando…</div>
                ) : ec141Lista && ec141Lista.length > 0 ? (
                  <div style={{ overflowX: 'auto', backgroundColor: 'white', borderRadius: 8, border: `1px solid ${C.borderLt}` }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
                      <thead>
                        <tr style={{ backgroundColor: C.beigeLt }}>
                          <Th>Funcionário</Th>
                          <Th>Admissão</Th>
                          <Th>Tipo de jornada atual</Th>
                          <Th>Prazo S-2206</Th>
                          <Th>Ação</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {ec141Lista.map((it: Ec141Item, i: number) => (
                          <tr key={it.funcionario_id} style={{ borderTop: i === 0 ? 'none' : `1px solid ${C.borderLt}` }}>
                            <Td>
                              <Link href={`/dashboard/ehs/funcionarios/${it.funcionario_id}`} style={{ color: C.espresso, textDecoration: 'none', fontWeight: 600 }}>{it.nome_completo}</Link>
                            </Td>
                            <Td>{fmtData(it.data_admissao)}</Td>
                            <Td>
                              <div>{it.tp_jornada || '—'}</div>
                              {it.descricao && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{it.descricao}</div>}
                            </Td>
                            <Td>{fmtData(it.prazo_s2206)}</Td>
                            <Td>
                              <Link href={`/dashboard/ehs/funcionarios/${it.funcionario_id}`} style={{ padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.amber}`, backgroundColor: 'white', color: C.amber, fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>
                                Ajustar
                              </Link>
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: C.muted }}>Nenhum vínculo em código a encerrar no momento.</div>
                )}
              </div>
            )}
          </section>
        )}

        {/* RD-107 · EC 141/2026: tipo de jornada em lote + sugestão pelo ponto (mesmo componente do Quadro de pessoal) */}
        {empresasNoEscopo.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <JornadaEsocialLote
              empresas={empresasNoEscopo}
              rota={ROTA}
              prefixoAjuda="compliance.funcionarios.jornada_lote"
              onAlterou={() => { setEc141Rev((n) => n + 1); setEc141Lista(null); setEc141Open(false) }}
            />
          </div>
        )}

        <section style={{ backgroundColor: 'white', borderRadius: 12, padding: 16, boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)', display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16, alignItems: 'flex-end' }}>
          <label style={{ flex: '1 1 240px', ...filtroLbl }}>
            <span style={filtroCap}>Buscar <AjudaCampo chave="compliance.funcionarios.busca" rota={ROTA} /></span>
            <input
              type="text"
              placeholder="Buscar por nome, CPF, matrícula…"
              value={busca}
              onChange={(e: any) => setBusca(e.target.value)}
              style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: C.offwhite }}
            />
          </label>
          <label style={filtroLbl}>
            <span style={filtroCap}>Tomadora <AjudaCampo chave="compliance.funcionarios.filtro_tomadora" rota={ROTA} /></span>
            <select value={fEmp} onChange={(e: any) => setFEmp(e.target.value)} style={selectStyle()}>
              <option value="">Todas as tomadoras</option>
              {empresas.map((s: string) => (<option key={s} value={s}>{s}</option>))}
            </select>
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: C.muted }}>
            <input type="checkbox" checked={mostrarDesligados} onChange={(e: any) => setMostrarDesligados(e.target.checked)} />
            Mostrar desligados
            <AjudaCampo chave="compliance.funcionarios.mostrar_desligados" rota={ROTA} />
          </label>
          <label style={filtroLbl}>
            <span style={filtroCap}>Vínculo <AjudaCampo chave="compliance.funcionarios.filtro_vinculo" rota={ROTA} /></span>
            <select value={fVinculo} onChange={(e: any) => setFVinculo(e.target.value as any)} style={selectStyle()}>
              <option value="">Todos os vínculos</option>
              <option value="direto">Diretos</option>
              <option value="terceirizado">Terceirizados</option>
            </select>
          </label>
          <label style={filtroLbl}>
            <span style={filtroCap}>Cargo <AjudaCampo chave="compliance.funcionarios.filtro_cargo" rota={ROTA} /></span>
            <select value={fCargo} onChange={(e: any) => setFCargo(e.target.value)} style={selectStyle()}>
              <option value="">Todos os cargos</option>
              {cargos.map((s: string) => (<option key={s} value={s}>{s}</option>))}
            </select>
          </label>
          <label style={filtroLbl}>
            <span style={filtroCap}>Setor <AjudaCampo chave="compliance.funcionarios.filtro_setor" rota={ROTA} /></span>
            <select value={fSetor} onChange={(e: any) => setFSetor(e.target.value)} style={selectStyle()}>
              <option value="">Todos os setores</option>
              {setores.map((s: string) => (<option key={s} value={s}>{s}</option>))}
            </select>
          </label>
          <label style={filtroLbl}>
            <span style={filtroCap}>Status <AjudaCampo chave="compliance.funcionarios.filtro_status" rota={ROTA} /></span>
            <select value={fStatus} onChange={(e: any) => setFStatus(e.target.value as any)} style={selectStyle()}>
              <option value="">Todos os status</option>
              <option value="ok">100% em dia</option>
              <option value="pendente">Pendências</option>
              <option value="critico">0% em dia</option>
            </select>
          </label>
        </section>

        <section style={{ backgroundColor: 'white', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 3px rgba(61, 35, 20, 0.06)' }}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ backgroundColor: C.beigeLt }}>
                  <Th>Nome <AjudaCampo chave="compliance.funcionarios.col_nome" rota={ROTA} /></Th>
                  <Th>CPF <AjudaCampo chave="compliance.funcionarios.col_cpf" rota={ROTA} /></Th>
                  <Th>Vínculo <AjudaCampo chave="compliance.funcionarios.col_vinculo" rota={ROTA} /></Th>
                  <Th>Cargo / Função / Setor <AjudaCampo chave="compliance.funcionarios.col_cargo_setor" rota={ROTA} /></Th>
                  {multiEmpresa && <Th>Empresa <AjudaCampo chave="compliance.funcionarios.col_empresa" rota={ROTA} /></Th>}
                  <Th>Tomadora <AjudaCampo chave="compliance.funcionarios.col_tomadora" rota={ROTA} /></Th>
                  <Th>EHS <AjudaCampo chave="compliance.funcionarios.col_compliance" rota={ROTA} /></Th>
                  <Th>Ações <AjudaCampo chave="compliance.funcionarios.col_acoes" rota={ROTA} /></Th>
                </tr>
              </thead>
              <tbody>
                {loading && (<tr><td colSpan={multiEmpresa ? 8 : 7} style={{ padding: 24, textAlign: 'center', color: C.muted }}>Carregando…</td></tr>)}
                {!loading && funcsFiltrados.length === 0 && (
                  <tr><td colSpan={multiEmpresa ? 8 : 7} style={{ padding: '40px 24px', textAlign: 'center' }}>
                    {temFiltro ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                        <div style={{ fontSize: 15, fontWeight: 600, color: C.espresso }}>Nenhum funcionário com esses filtros</div>
                        <div style={{ fontSize: 13, color: C.muted, maxWidth: 420 }}>Ajuste ou limpe os filtros para ver os demais funcionários desta empresa.</div>
                        <button
                          onClick={limparFiltros}
                          style={{ padding: '9px 16px', borderRadius: 8, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                        >
                          Limpar filtros
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                        <div style={{ fontSize: 15, fontWeight: 600, color: C.espresso }}>Nenhum funcionário cadastrado ainda</div>
                        <div style={{ fontSize: 13, color: C.muted, maxWidth: 460 }}>
                          Cadastre o primeiro funcionário para começar o acompanhamento de compliance (documentos, ASO e vínculos){companyAtiva ? ' — ou use “Importar do ponto eletrônico” acima para trazer quem já bate ponto' : ''}.
                        </div>
                        <button
                          onClick={() => setModalAberto(true)}
                          style={{ padding: '10px 18px', borderRadius: 8, border: 'none', backgroundColor: C.espresso, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                        >
                          + Novo funcionário
                        </button>
                      </div>
                    )}
                  </td></tr>
                )}
                {funcsFiltrados.map((f: Funcionario, i: number) => {
                  const pct = f.compliance_resumo?.pct ?? 0
                  const barColor = pct === 100 ? C.green : pct >= 50 ? C.amber : C.red
                  return (
                    <tr key={f.id} style={{ borderTop: i === 0 ? 'none' : `1px solid ${C.borderLt}` }}>
                      <Td>
                        <Link href={`/dashboard/ehs/funcionarios/${f.id}`} style={{ color: C.espresso, textDecoration: 'none', fontWeight: 600 }}>{f.nome_completo}</Link>
                      </Td>
                      <Td mono>{f.cpf || '—'}</Td>
                      <Td>
                        <VinculoBadge vinculo={f.vinculo_tipo} prestadorNome={f.prestador_nome} />
                      </Td>
                      <Td>
                        <div>{f.cargo || '—'}</div>
                        {f.funcao && (
                          <div style={{ fontSize: 12, color: C.espresso, marginTop: 2 }}>
                            {f.funcao}{f.cbo ? ` · CBO ${f.cbo}` : ''}
                          </div>
                        )}
                        <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{f.setor || '—'}</div>
                      </Td>
                      {multiEmpresa && (
                        <Td>
                          <span style={{ fontSize: 12, color: C.espresso }}>{empresaPorId.get(f.company_id) || '—'}</span>
                        </Td>
                      )}
                      <Td>
                        <div>{f.empresa_tomadora_nome || '—'}</div>
                        {f.obra_nome && <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{f.obra_nome}</div>}
                      </Td>
                      <Td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ width: 80, height: 6, background: C.beigeLt, borderRadius: 3, overflow: 'hidden' }}>
                            <div style={{ width: `${pct}%`, height: '100%', background: barColor }} />
                          </div>
                          <span style={{ fontWeight: 600, color: barColor, minWidth: 36 }}>{pct}%</span>
                        </div>
                        <div style={{ fontSize: 11, color: C.muted, marginTop: 2 }}>{f.compliance_resumo?.em_dia ?? 0} / {f.compliance_resumo?.total ?? 0} em dia</div>
                      </Td>
                      <Td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <Link href={`/dashboard/ehs/funcionarios/${f.id}`} style={{ padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.borderLt}`, backgroundColor: 'white', color: C.espresso, fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>
                            Abrir
                          </Link>
                          {f.ativo ? (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                              <button
                                onClick={() => desligar(f)}
                                disabled={acaoBusy === f.id}
                                style={{ padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.red}`, backgroundColor: 'white', color: C.red, fontSize: 12, fontWeight: 600, cursor: acaoBusy === f.id ? 'not-allowed' : 'pointer', opacity: acaoBusy === f.id ? 0.6 : 1 }}
                              >
                                {acaoBusy === f.id ? '…' : 'Desligar'}
                              </button>
                              <AjudaCampo chave="compliance.funcionarios.acao_desligar" rota={ROTA} />
                            </span>
                          ) : (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                              <button
                                onClick={() => reativar(f)}
                                disabled={acaoBusy === f.id}
                                style={{ padding: '6px 12px', borderRadius: 6, border: `1px solid ${C.green}`, backgroundColor: 'white', color: C.green, fontSize: 12, fontWeight: 600, cursor: acaoBusy === f.id ? 'not-allowed' : 'pointer', opacity: acaoBusy === f.id ? 0.6 : 1 }}
                              >
                                {acaoBusy === f.id ? '…' : 'Reativar'}
                              </button>
                              <AjudaCampo chave="compliance.funcionarios.acao_reativar" rota={ROTA} />
                            </span>
                          )}
                        </div>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {modalAberto && empresasNoEscopo.length > 0 && (
        <NovoFuncionarioModal
          empresas={empresasNoEscopo}
          companyIdInicial={companyAtiva ?? empresasNoEscopo[0].id}
          onClose={() => setModalAberto(false)}
          onCreated={() => {
            setModalAberto(false)
            carregar()
          }}
        />
      )}
    </div>
  )
}

function VinculoBadge({ vinculo, prestadorNome }: { vinculo: 'direto' | 'terceirizado' | null; prestadorNome: string | null }) {
  const terceiro = vinculo === 'terceirizado'
  return (
    <div>
      <span style={{
        display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700,
        color: terceiro ? C.amber : C.green, background: terceiro ? C.amberBg : C.greenBg,
        border: `1px solid ${terceiro ? C.amber : C.green}22`,
      }}>
        {terceiro ? 'Terceirizado' : 'Direto'}
      </span>
      {terceiro && prestadorNome && (
        <div style={{ fontSize: 11, color: C.muted, marginTop: 3 }}>{prestadorNome}</div>
      )}
    </div>
  )
}

function selectStyle() {
  return { padding: '8px 12px', borderRadius: 8, border: `1px solid ${C.borderLt}`, fontSize: 13, backgroundColor: 'white', minWidth: 140 } as any
}

const filtroLbl: CSSProperties = { display: 'inline-flex', flexDirection: 'column', gap: 3 }
const filtroCap: CSSProperties = { fontSize: 11, fontWeight: 700, color: 'rgba(61, 35, 20, 0.6)', textTransform: 'uppercase', letterSpacing: 1, display: 'inline-flex', alignItems: 'center', gap: 3 }

function Th({ children }: { children: any }) {
  return (<th style={{ padding: '10px 16px', textAlign: 'left', fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: 'rgba(61, 35, 20, 0.65)' }}>{children}</th>)
}

function Td({ children, mono }: { children: any; mono?: boolean }) {
  return (<td style={{ padding: '10px 16px', verticalAlign: 'top', fontFamily: mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined }}>{children}</td>)
}

function fmtData(d: string | null): string {
  if (!d) return '—'
  const dt = new Date(d.length <= 10 ? `${d}T00:00:00` : d)
  return isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('pt-BR')
}
