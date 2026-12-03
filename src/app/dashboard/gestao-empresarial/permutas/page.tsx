'use client'
// Hub > Financeiro > Permutas (CEO 12/11, ctx 74dfdb57). Cada permuta é uma CONTA-CORRENTE DE IMÓVEL:
// valor do contrato + reajuste CUB = valor atualizado; quita por material/serviço/dinheiro/imóvel; saldo = atualizado − quitado.
// Multi-CNPJ (chips Todas/empresa/Consolidado) reusando useCompanyIds + expansão do grupo (padrão caixa-grupo, RD-26).
// Fonte única no banco: RPCs fn_permuta_* (guarda 'lider'/empresa, fail-closed). Tela só chama RPC.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { parseNumBR } from '@/lib/num'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { LeitorContrato } from './_leitor/LeitorContrato'
import { FichaContrato, SeloObrigacoes } from './_leitor/FichaContrato'
import { listarObrigacoes, type SeloPermuta } from './_leitor/api'

const ROTA = '/dashboard/gestao-empresarial/permutas'
const C = { bg: '#FAF7F2', bg2: '#F0ECE3', card: '#fff', tx: '#3D2314', txm: '#6B5D4F', txd: '#9C8E80', bd: '#E7DED3', gold: '#C8941A', verde: '#3f7d4e', verm: '#A32D2D', azul: '#2F6F9F' }
const brl = (v: number | null | undefined) => v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 }).format(v)
const brl0 = (v: number | null | undefined) => v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(v)
const mesPt = (iso: string | null) => { if (!iso) return '—'; const d = new Date(iso + 'T00:00:00'); return ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'][d.getMonth()] + '/' + d.getFullYear() }
const TIPO_MOV = [{ v: 'material', l: 'Material' }, { v: 'servico', l: 'Serviço / medição' }, { v: 'dinheiro', l: 'Dinheiro' }, { v: 'imovel', l: 'Imóvel' }]

type Permuta = { id: string; empresa: string; obra: string; ativo_descr: string; valor_atualizado: number; quitado: number; saldo: number; pct: number; status: string }
type Kpis = { permuta_a_receber: number; produzido_quitado: number; saldo: number; reajuste_acum: number; quitadas: number; em_aberto: number }
type Resp = { ok: boolean; erro?: string; kpis?: Kpis; permutas?: Permuta[] }
type Empresa = { id: string; nome: string }
type Parte = { id?: string; papel: string; nome: string; documento: string | null }
const UNIDADE_TIPOS = [{ v: 'apto', l: 'Apartamento' }, { v: 'box', l: 'Box / garagem' }, { v: 'sala', l: 'Sala' }, { v: 'loja', l: 'Loja' }, { v: 'casa', l: 'Casa' }, { v: 'terreno', l: 'Terreno' }, { v: 'outro', l: 'Outro' }]
const PAPEIS = [{ v: 'proprietario', l: 'Proprietário' }, { v: 'contratante', l: 'Contratante' }, { v: 'interveniente', l: 'Interveniente' }, { v: 'procurador', l: 'Procurador' }, { v: 'outro', l: 'Outro' }]
const papelL = (v: string) => PAPEIS.find(p => p.v === v)?.l ?? v
const un6 = (v: number | null | undefined) => v == null ? '—' : new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(v)

const statusInfo: Record<string, { l: string; cor: string }> = {
  a_iniciar: { l: 'A iniciar', cor: C.txd }, em_andamento: { l: 'Em andamento', cor: C.azul },
  quitado: { l: 'Quitado', cor: C.verde }, pagou_a_mais: { l: 'Pagou a mais', cor: C.verm },
}

export default function PermutasPage() {
  const { companyIds, companies } = useCompanyIds()
  const effectiveIds = useMemo(() => {
    const ids = new Set(companyIds); const grupos = new Set<string>()
    companies.forEach(c => { if (companyIds.includes(c.id) && c.group_id) grupos.add(c.group_id) })
    companies.forEach(c => { if (c.group_id && grupos.has(c.group_id)) ids.add(c.id) })
    return [...ids]
  }, [companyIds, companies])
  const empresasGrupo: Empresa[] = useMemo(() => effectiveIds.map(id => {
    const c = companies.find(x => x.id === id)
    return { id, nome: c ? (c.nome_fantasia || c.razao_social || id) : id }
  }), [effectiveIds, companies])
  const idsKey = useMemo(() => [...effectiveIds].sort().join(','), [effectiveIds])

  const [filtro, setFiltro] = useState<string>('todas') // 'todas' | companyId | 'consolidado'
  const [resp, setResp] = useState<Resp | null>(null)
  const [cons, setCons] = useState<{ permuta_a_receber: number; saldo: number; intragrupo: number } | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [cadastro, setCadastro] = useState<boolean>(false)
  const [indices, setIndices] = useState<boolean>(false)             // V2 fatia 1: gestão das séries de índice
  const [editarId, setEditarId] = useState<string | null>(null)      // RD-98 p2: editar permuta na UI
  const [excluir, setExcluir] = useState<Permuta | null>(null)        // RD-98 p2: excluir permuta na UI
  const [extratoId, setExtratoId] = useState<string | null>(null)
  const [movDe, setMovDe] = useState<string | null>(null)
  const [leitor, setLeitor] = useState<boolean>(false)                // leitor de contrato com IA
  const [selos, setSelos] = useState<SeloPermuta>({})                  // obrigações atrasadas/vencendo por permuta

  const idsAtivos = useMemo(() => filtro === 'todas' || filtro === 'consolidado'
    ? idsKey.split(',').filter(Boolean) : [filtro], [filtro, idsKey])

  const carregar = useCallback(async () => {
    const ids = idsKey.split(',').filter(Boolean)
    if (ids.length === 0) { setResp(null); return }
    setCarregando(true); setErro(null)
    const alvo = filtro === 'todas' || filtro === 'consolidado' ? ids : [filtro]
    const { data, error } = await supabase.rpc('fn_permuta_listar', { p_company_ids: alvo })
    if (error) { setErro(erroAmigavel(error)); setResp(null) }
    else { const d = data as Resp; setResp(d); if (!d?.ok) setErro(d?.erro === 'sem_acesso_empresa' ? 'Sem acesso às empresas selecionadas.' : (d?.erro ?? null)) }
    if (filtro === 'consolidado') {
      const { data: dc } = await supabase.rpc('fn_permuta_consolidado_grupo', { p_company_ids: ids })
      const c = dc as { ok: boolean; consolidado?: { permuta_a_receber: number; saldo: number }; intragrupo_eliminado?: { permutas: number } } | null
      setCons(c?.ok ? { permuta_a_receber: c.consolidado?.permuta_a_receber ?? 0, saldo: c.consolidado?.saldo ?? 0, intragrupo: c.intragrupo_eliminado?.permutas ?? 0 } : null)
    } else setCons(null)
    const ob = await listarObrigacoes(alvo)
    setSelos(ob.porPermuta)
    setCarregando(false)
  }, [idsKey, filtro])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const kpis = resp?.kpis
  const permutas = resp?.permutas ?? []

  return (
    <div style={{ background: C.bg, minHeight: '100vh', padding: '16px 16px 48px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 12 }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, color: C.tx, margin: 0 }}>Permutas</h1>
        <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 12, color: C.txm }}>Como funciona<AjudaCampo chave="hub.permutas.como" rota={ROTA} /></span>
        <span style={{ flex: 1 }} />
        <button type="button" onClick={() => setIndices(true)} style={btnGhostHdr}>Índices<AjudaCampo chave="ge.permutas.indices.abrir" rota={ROTA} /></button>
        <button type="button" onClick={() => setCadastro(true)} style={btnGhostHdr}>+ Incluir permuta<AjudaCampo chave="hub.permutas.incluir" rota={ROTA} /></button>
        <button type="button" onClick={() => setLeitor(true)} style={btnGold}>+ Nova permuta pelo contrato<AjudaCampo chave="ge.permutas.leitor.abrir" rota={ROTA} /></button>
      </div>

      {/* chips multi-CNPJ */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: C.txm, marginRight: 2 }}>Empresa<AjudaCampo chave="hub.permutas.empresa" rota={ROTA} /></span>
        <button type="button" onClick={() => setFiltro('todas')} style={chip(filtro === 'todas')}>Todas</button>
        {empresasGrupo.map(e => <button key={e.id} type="button" onClick={() => setFiltro(e.id)} style={chip(filtro === e.id)}>{e.nome}</button>)}
        {empresasGrupo.length > 1 && <button type="button" onClick={() => setFiltro('consolidado')} style={chip(filtro === 'consolidado', true)}>Consolidado</button>}
      </div>

      {erro && <div style={{ background: '#fff', border: `1px dashed ${C.bd}`, borderRadius: 12, padding: 16, color: C.txm, marginBottom: 12 }}>{erro}</div>}

      {/* cartões */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10, marginBottom: 16 }}>
        <Cartao rot="Permuta a receber" chave="hub.permutas.a_receber" valor={brl0(filtro === 'consolidado' ? cons?.permuta_a_receber : kpis?.permuta_a_receber)} />
        <Cartao rot="Produzido / Quitado" chave="hub.permutas.produzido" valor={brl0(kpis?.produzido_quitado)} cor={C.verde} />
        <Cartao rot="Saldo" chave="hub.permutas.saldo" valor={brl0(filtro === 'consolidado' ? cons?.saldo : kpis?.saldo)} cor={(filtro === 'consolidado' ? cons?.saldo : kpis?.saldo) != null && (filtro === 'consolidado' ? cons!.saldo : kpis!.saldo) < 0 ? C.verm : C.tx} />
        <Cartao rot="Reajuste CUB acum." chave="hub.permutas.reajuste" valor={brl0(kpis?.reajuste_acum)} cor={C.gold} />
        <Cartao rot="Quitadas × Em aberto" chave="hub.permutas.status_resumo" valor={`${kpis?.quitadas ?? 0} × ${kpis?.em_aberto ?? 0}`} />
      </div>
      {filtro === 'consolidado' && cons && cons.intragrupo > 0 && (
        <div style={{ fontSize: 11.5, color: C.txm, marginTop: -6, marginBottom: 12 }}>
          Consolidado dos {empresasGrupo.length} CNPJs · <strong>{cons.intragrupo}</strong> permuta(s) intragrupo eliminada(s)<AjudaCampo chave="hub.permutas.consolidado" rota={ROTA} />
        </div>
      )}

      {/* lista */}
      <div style={{ background: C.card, border: `0.5px solid ${C.bd}`, borderRadius: 14, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '11px 14px', borderBottom: `0.5px solid ${C.bd}` }}>
          <strong style={{ fontSize: 13.5, color: C.tx }}>Permutas</strong><AjudaCampo chave="hub.permutas.lista" rota={ROTA} />
          <span style={{ fontSize: 11, color: C.txm }}>· clique para ver o extrato</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
            <thead><tr style={{ background: C.bg }}>
              <th style={thL}>Ativo / Obra</th><th style={thL}>Empresa</th>
              <th style={thR}>Valor atualizado</th><th style={thR}>Quitado</th><th style={thR}>Saldo</th>
              <th style={{ ...thL, width: 160 }}>Progresso</th>
              <th style={thL}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Status<AjudaCampo chave="hub.permutas.status_col" rota={ROTA} /></span></th>
              <th style={{ ...thR, width: 150 }}>Ações</th>
            </tr></thead>
            <tbody>
              {permutas.map(p => {
                const st = statusInfo[p.status] ?? statusInfo.em_andamento
                return (
                  <tr key={p.id} onClick={() => setExtratoId(p.id)} style={{ borderTop: `0.5px solid ${C.bd}`, cursor: 'pointer' }}>
                    <td style={tdL}><div style={{ fontWeight: 700, color: C.tx }}>{p.ativo_descr}</div>{p.obra && <div style={{ fontSize: 11, color: C.txm }}>{p.obra}</div>}<SeloObrigacoes s={selos[p.id]} /></td>
                    <td style={{ ...tdL, color: C.txm }}>{p.empresa}</td>
                    <td style={tdR}>{brl(p.valor_atualizado)}</td>
                    <td style={{ ...tdR, color: C.verde }}>{brl(p.quitado)}</td>
                    <td style={{ ...tdR, color: p.saldo < 0 ? C.verm : C.tx, fontWeight: 700 }}>{brl(p.saldo)}</td>
                    <td style={tdL}>
                      <div style={{ height: 7, background: C.bg2, borderRadius: 999 }}><div style={{ width: `${Math.max(0, Math.min(100, p.pct))}%`, height: '100%', background: p.status === 'quitado' ? C.verde : C.gold, borderRadius: 999 }} /></div>
                      <span style={{ fontSize: 10.5, color: C.txd }}>{p.pct}%</span>
                    </td>
                    <td style={tdL}><span style={{ fontSize: 11, fontWeight: 700, color: st.cor, border: `1px solid ${st.cor}`, borderRadius: 999, padding: '2px 10px', whiteSpace: 'nowrap' }}>{st.l}</span></td>
                    <td style={{ ...tdR, whiteSpace: 'nowrap' }} onClick={e => e.stopPropagation()}>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button type="button" onClick={() => setEditarId(p.id)} style={btnMini(C.tx)}>Editar</button>
                        <AjudaCampo chave="hub.permutas.editar" rota={ROTA} />
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button type="button" onClick={() => setExcluir(p)} style={btnMini(C.verm)}>Excluir</button>
                        <AjudaCampo chave="hub.permutas.excluir" rota={ROTA} />
                      </span>
                    </td>
                  </tr>
                )
              })}
              {!carregando && permutas.length === 0 && <tr><td colSpan={8} style={{ padding: 22, textAlign: 'center', color: C.txm }}>Nenhuma permuta ainda. Use <strong>+ Incluir permuta</strong> para cadastrar a primeira.</td></tr>}
              {carregando && <tr><td colSpan={8} style={{ padding: 18, textAlign: 'center', color: C.txm }}>Carregando…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {indices && <IndicesModal empresas={empresasGrupo} empresaInicial={filtro !== 'todas' && filtro !== 'consolidado' ? filtro : (empresasGrupo[0]?.id ?? '')} onClose={() => setIndices(false)} />}
      {cadastro && <CadastroModal empresas={empresasGrupo} onClose={() => setCadastro(false)} onSalvo={() => { setCadastro(false); void carregar() }} />}
      {editarId && <CadastroModal permutaId={editarId} empresas={empresasGrupo} onClose={() => setEditarId(null)} onSalvo={() => { setEditarId(null); void carregar() }} />}
      {excluir && <ExcluirModal permuta={excluir} onClose={() => setExcluir(null)} onExcluido={() => { setExcluir(null); void carregar() }} />}
      {extratoId && <ExtratoModal id={extratoId} onClose={() => setExtratoId(null)} onMovimento={() => { setMovDe(extratoId); }} onMudou={() => void carregar()} />}
      {leitor && <LeitorContrato empresas={empresasGrupo} empresaInicial={filtro !== 'todas' && filtro !== 'consolidado' ? filtro : (empresasGrupo[0]?.id ?? '')}
        onFechar={() => setLeitor(false)} onAbrirPermuta={(pid) => { setLeitor(false); void carregar(); setExtratoId(pid) }} />}
      {movDe && <MovimentoModal permutaId={movDe} empresas={empresasGrupo} onClose={() => setMovDe(null)} onSalvo={() => { setMovDe(null); void carregar() }} />}
    </div>
  )
}

function Cartao({ rot, chave, valor, cor }: { rot: string; chave: string; valor: string; cor?: string }) {
  return <div style={{ background: C.card, border: `0.5px solid ${C.bd}`, borderRadius: 12, padding: '12px 14px' }}>
    <div style={{ fontSize: 11, color: C.txm, display: 'inline-flex', alignItems: 'center', textTransform: 'uppercase', letterSpacing: 0.3 }}>{rot}<AjudaCampo chave={chave} rota={ROTA} /></div>
    <div style={{ fontSize: 19, fontWeight: 800, color: cor ?? C.tx, marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>{valor}</div>
  </div>
}

function CadastroModal({ empresas, permutaId, onClose, onSalvo }: { empresas: Empresa[]; permutaId?: string | null; onClose: () => void; onSalvo: () => void }) {
  const edit = !!permutaId
  const [f, setF] = useState({ company_id: empresas[0]?.id ?? '', obra_id: '', contratante: '', ativo_descr: '', tipo_contrato: 'misto', pct_permuta: '', valor_permuta: '', valor_dinheiro: '', indice_reajuste: 'CUB-SC', data_base: '', contrato_anexo: '', intragrupo: false, unidade_edificio: '', unidade_tipo: '', unidade_numero: '', data_prevista_chaves: '' })
  const [statusAtual, setStatusAtual] = useState<string | null>(null)
  // Fatia 2 — contrato indexado: partes (vários nomes) + valor em unidades calculado pelo sistema.
  const [partes, setPartes] = useState<Parte[]>([])
  const [novaParte, setNovaParte] = useState<{ papel: string; nome: string; documento: string }>({ papel: 'proprietario', nome: '', documento: '' })
  const [indexado, setIndexado] = useState<{ numero_indice_base: number | null; competencia_base_usada: string | null; valor_em_unidades: number | null } | null>(null)
  const [carregandoEdit, setCarregandoEdit] = useState<boolean>(edit)
  const [obras, setObras] = useState<{ id: string; nome: string }[]>([])
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  // Edição: pré-preenche o formulário com os dados crus da permuta (fn_permuta_obter, RPC guardada).
  useEffect(() => {
    if (!permutaId) return
    let vivo = true
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    supabase.rpc('fn_permuta_obter', { p_id: permutaId }).then(({ data, error }) => {
      if (!vivo) return
      const d = data as { ok: boolean; erro?: string; permuta?: Record<string, unknown> } | null
      if (error || !d?.ok || !d.permuta) { setErro(error ? erroAmigavel(error) : (d?.erro ?? 'Não consegui carregar a permuta.')); setCarregandoEdit(false); return }
      const p = d.permuta
      const s = (k: string) => p[k] == null ? '' : String(p[k])
      const m = (k: string) => p[k] == null ? '' : numeroParaMoeda(Number(p[k]))
      setF({ company_id: s('company_id'), obra_id: s('obra_id'), contratante: s('contratante'), ativo_descr: s('ativo_descr'), tipo_contrato: s('tipo_contrato') || 'misto', pct_permuta: s('pct_permuta'), valor_permuta: m('valor_permuta'), valor_dinheiro: m('valor_dinheiro'), indice_reajuste: s('indice_reajuste') || 'CUB-SC', data_base: s('data_base'), contrato_anexo: s('contrato_anexo'), intragrupo: p.intragrupo === true, unidade_edificio: s('unidade_edificio'), unidade_tipo: s('unidade_tipo'), unidade_numero: s('unidade_numero'), data_prevista_chaves: s('data_prevista_chaves') })
      setStatusAtual((p.status as string) ?? null)
      setPartes(Array.isArray(p.partes) ? (p.partes as Parte[]) : [])
      setIndexado({ numero_indice_base: p.numero_indice_base == null ? null : Number(p.numero_indice_base), competencia_base_usada: (p.competencia_base_usada as string) ?? null, valor_em_unidades: p.valor_em_unidades == null ? null : Number(p.valor_em_unidades) })
      setCarregandoEdit(false)
    })
    return () => { vivo = false }
  }, [permutaId])
  useEffect(() => { if (!f.company_id) { setObras([]); return }
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    supabase.from('projetos_obras').select('id,nome').eq('company_id', f.company_id).is('deleted_at', null).order('nome').then(({ data }) => setObras((data as { id: string; nome: string }[]) ?? []))
  }, [f.company_id])
  const set = (k: string, v: string | boolean) => setF(p => ({ ...p, [k]: v }))
  // Edição: inclui/exclui a parte na hora (a permuta já existe). Novo cadastro: guarda localmente e grava após salvar.
  const addParte = async () => {
    const nome = novaParte.nome.trim()
    if (!nome) { setErro('Informe o nome da parte.'); return }
    if (permutaId) {
      const { data, error } = await supabase.rpc('fn_permuta_parte_add', { p_permuta_id: permutaId, p_papel: novaParte.papel, p_nome: nome, p_documento: novaParte.documento || null, p_obs: null })
      const d = data as { ok: boolean; id?: string; erro?: string } | null
      if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : (d?.erro ?? 'Não consegui incluir a parte.')); return }
      setPartes(ps => [...ps, { id: d!.id!, papel: novaParte.papel, nome, documento: novaParte.documento || null }])
    } else {
      setPartes(ps => [...ps, { papel: novaParte.papel, nome, documento: novaParte.documento || null }])
    }
    setNovaParte({ papel: novaParte.papel, nome: '', documento: '' }); setErro(null)
  }
  const removerParte = async (idx: number) => {
    const p = partes[idx]
    if (p.id) {
      const { data, error } = await supabase.rpc('fn_permuta_parte_excluir', { p_id: p.id, p_motivo: null })
      const d = data as { ok: boolean; erro?: string } | null
      if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui excluir a parte.'); return }
    }
    setPartes(ps => ps.filter((_, i) => i !== idx))
  }
  const salvar = async () => {
    if (!f.ativo_descr.trim()) { setErro('Informe o ativo (imóvel).'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_salvar', {
      p_id: permutaId ?? null, p_company_id: f.company_id, p_obra_id: f.obra_id || null, p_contratante: f.contratante || null,
      p_ativo_descr: f.ativo_descr, p_tipo_contrato: f.tipo_contrato, p_pct_permuta: f.pct_permuta ? parseNumBR(f.pct_permuta) : null,
      p_valor_permuta: moedaParaNumero(f.valor_permuta) ?? 0, p_valor_dinheiro: moedaParaNumero(f.valor_dinheiro) ?? 0,
      p_indice_reajuste: f.indice_reajuste || null, p_data_base: f.data_base || null, p_contrato_anexo: f.contrato_anexo || null,
      p_status: statusAtual, p_intragrupo: f.intragrupo,
    })
    const d = data as { ok: boolean; erro?: string; id?: string } | null
    if (error) { setSalvando(false); setErro(erroAmigavel(error)); return }
    if (!d?.ok || !d.id) { setSalvando(false); setErro(d?.erro ?? 'Erro'); return }
    const pid = d.id
    // fatia 2: grava a unidade estruturada + data prevista das chaves no mesmo "salvar".
    const { error: eC } = await supabase.rpc('fn_permuta_contrato_salvar', {
      p_permuta_id: pid, p_unidade_edificio: f.unidade_edificio || null, p_unidade_tipo: f.unidade_tipo || null,
      p_unidade_numero: f.unidade_numero || null, p_data_prevista_chaves: f.data_prevista_chaves || null,
    })
    if (eC) { setSalvando(false); setErro(erroAmigavel(eC)); return }
    // novo cadastro: grava as partes acumuladas localmente (as sem id).
    if (!permutaId) {
      for (const p of partes.filter(x => !x.id)) {
        await supabase.rpc('fn_permuta_parte_add', { p_permuta_id: pid, p_papel: p.papel, p_nome: p.nome, p_documento: p.documento || null, p_obs: null })
      }
    }
    setSalvando(false); onSalvo()
  }
  return <Modal titulo={edit ? 'Editar permuta' : 'Incluir permuta'} onClose={onClose}>
    {carregandoEdit && <div style={{ color: C.txm, fontSize: 13, padding: '4px 0 10px' }}>Carregando dados da permuta…</div>}
    <Grid>
      <Campo data-ajuda="hub.permutas.empresa" chave="hub.permutas.empresa" rot="Empresa"><select style={inp} value={f.company_id} onChange={e => set('company_id', e.target.value)}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></Campo>
      <Campo data-ajuda="hub.permutas.obra" chave="hub.permutas.obra" rot="Obra (opcional)"><select style={inp} value={f.obra_id} onChange={e => set('obra_id', e.target.value)}><option value="">—</option>{obras.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}</select></Campo>
      <Campo data-ajuda="hub.permutas.ativo_descr" chave="hub.permutas.ativo_descr" rot="Ativo (imóvel) *"><input style={inp} value={f.ativo_descr} onChange={e => set('ativo_descr', e.target.value)} placeholder="Apto 1202 Amazon" /></Campo>
      <Campo data-ajuda="hub.permutas.contratante" chave="hub.permutas.contratante" rot="Contratante"><input style={inp} value={f.contratante} onChange={e => set('contratante', e.target.value)} placeholder="Incorporadora…" /></Campo>
      <Campo data-ajuda="hub.permutas.tipo_contrato" chave="hub.permutas.tipo_contrato" rot="Tipo de contrato"><select style={inp} value={f.tipo_contrato} onChange={e => set('tipo_contrato', e.target.value)}><option value="100_permuta">100% permuta</option><option value="misto">Misto</option><option value="100_dinheiro">100% dinheiro</option></select></Campo>
      <Campo data-ajuda="hub.permutas.pct_permuta" chave="hub.permutas.pct_permuta" rot="% de permuta"><input style={inp} type="text" inputMode="decimal" value={f.pct_permuta} onChange={e => set('pct_permuta', e.target.value)} placeholder="40" /></Campo>
      <Campo data-ajuda="hub.permutas.valor_permuta" chave="hub.permutas.valor_permuta" rot="Valor da permuta (R$)"><CampoMoeda style={inp} value={f.valor_permuta} onChange={v => set('valor_permuta', v)} placeholder="0,00" /></Campo>
      <Campo data-ajuda="hub.permutas.valor_dinheiro" chave="hub.permutas.valor_dinheiro" rot="Valor em dinheiro (R$)"><CampoMoeda style={inp} value={f.valor_dinheiro} onChange={v => set('valor_dinheiro', v)} placeholder="0,00" /></Campo>
      <Campo data-ajuda="hub.permutas.indice_reajuste" chave="hub.permutas.indice_reajuste" rot="Índice de reajuste"><input style={inp} value={f.indice_reajuste} onChange={e => set('indice_reajuste', e.target.value)} placeholder="CUB-SC" /></Campo>
      <Campo data-ajuda="hub.permutas.data_base" chave="hub.permutas.data_base" rot="Data base"><input style={inp} type="date" value={f.data_base} onChange={e => set('data_base', e.target.value)} /></Campo>
      <Campo data-ajuda="hub.permutas.anexo" chave="hub.permutas.anexo" rot="Contrato (link)"><input style={inp} value={f.contrato_anexo} onChange={e => set('contrato_anexo', e.target.value)} placeholder="link do PDF (upload na próxima fatia)" /></Campo>
      <Campo data-ajuda="hub.permutas.intragrupo" chave="hub.permutas.intragrupo" rot="Permuta intragrupo"><span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, color: C.tx }}><input type="checkbox" checked={f.intragrupo} onChange={e => set('intragrupo', e.target.checked)} /> Entre empresas do grupo</span></Campo>
    </Grid>

    {/* Fatia 2 — Contrato indexado: unidade, chaves, partes e o valor em unidades calculado pelo sistema */}
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: C.txm, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3, margin: '16px 0 8px' }}>Contrato indexado<AjudaCampo chave="ge.permutas.valor_em_unidades" rota={ROTA} /></div>
    <Grid>
      <Campo chave="ge.permutas.unidade_edificio" rot="Edifício / empreendimento"><input style={inp} value={f.unidade_edificio} onChange={e => set('unidade_edificio', e.target.value)} placeholder="Residencial Amazon" /></Campo>
      <Campo chave="ge.permutas.unidade_tipo" rot="Tipo de unidade"><select style={inp} value={f.unidade_tipo} onChange={e => set('unidade_tipo', e.target.value)}><option value="">—</option>{UNIDADE_TIPOS.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select></Campo>
      <Campo chave="ge.permutas.unidade_numero" rot="Número da unidade"><input style={inp} value={f.unidade_numero} onChange={e => set('unidade_numero', e.target.value)} placeholder="1202" /></Campo>
      <Campo chave="ge.permutas.data_prevista_chaves" rot="Data prevista das chaves"><input style={inp} type="date" value={f.data_prevista_chaves} onChange={e => set('data_prevista_chaves', e.target.value)} /></Campo>
    </Grid>

    {/* valor em unidades (calculado pelo sistema a partir do índice + data-base) — visível na edição */}
    {edit && (
      <div style={{ background: C.bg, border: `0.5px solid ${C.bd}`, borderRadius: 10, padding: '10px 12px', marginTop: 10, fontSize: 12.5, color: C.tx }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', color: C.txm }}>Valor em unidades do índice<AjudaCampo chave="ge.permutas.valor_em_unidades" rota={ROTA} /></span>{' '}
        {indexado?.valor_em_unidades != null
          ? <><strong>{un6(indexado.valor_em_unidades)}</strong> un. de {f.indice_reajuste || '—'} <span style={{ color: C.txm }}>(número-índice da data-base {un6(indexado.numero_indice_base)}{indexado.competencia_base_usada ? ` · ${mesPt(indexado.competencia_base_usada)}` : ''})</span></>
          : <span style={{ color: C.txm }}>— informe índice + data-base e lance o número-índice daquela competência em <strong>Índices</strong> para o sistema calcular.</span>}
      </div>
    )}

    {/* partes do contrato (vários nomes) */}
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: C.txm, fontWeight: 700, margin: '14px 0 6px' }}>Partes do contrato<AjudaCampo chave="ge.permutas.partes" rota={ROTA} /></div>
    {partes.length > 0 && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
        {partes.map((p, i) => (
          <div key={p.id ?? `n${i}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12.5, background: '#fff', border: `0.5px solid ${C.bd}`, borderRadius: 8, padding: '6px 10px' }}>
            <span><span style={{ fontSize: 11, fontWeight: 700, color: C.azul, border: `1px solid ${C.azul}`, borderRadius: 999, padding: '1px 8px', marginRight: 8 }}>{papelL(p.papel)}</span><strong style={{ color: C.tx }}>{p.nome}</strong>{p.documento ? <span style={{ color: C.txm }}> · {p.documento}</span> : ''}</span>
            <button type="button" title="Remover parte" onClick={() => void removerParte(i)} style={{ border: 'none', background: 'transparent', color: C.verm, cursor: 'pointer', fontSize: 14, fontWeight: 700 }}>×</button>
          </div>
        ))}
      </div>
    )}
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(120px,1fr) minmax(150px,2fr) minmax(120px,1fr) auto', gap: 8, alignItems: 'end' }}>
      <Campo chave="ge.permutas.parte_papel" rot="Papel"><select style={inp} value={novaParte.papel} onChange={e => setNovaParte(p => ({ ...p, papel: e.target.value }))}>{PAPEIS.map(p => <option key={p.v} value={p.v}>{p.l}</option>)}</select></Campo>
      <Campo chave="ge.permutas.parte_nome" rot="Nome"><input style={inp} value={novaParte.nome} onChange={e => setNovaParte(p => ({ ...p, nome: e.target.value }))} placeholder="Nome da parte" /></Campo>
      <Campo chave="ge.permutas.parte_documento" rot="CPF/CNPJ"><input style={inp} value={novaParte.documento} onChange={e => setNovaParte(p => ({ ...p, documento: e.target.value }))} placeholder="opcional" /></Campo>
      <button type="button" onClick={() => void addParte()} style={btnGhostHdr}>+ Incluir parte</button>
    </div>

    {erro && <div style={{ color: C.verm, fontSize: 12, marginTop: 8 }}>{erro}</div>}
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
      <button type="button" onClick={onClose} style={btnGhost}>Cancelar</button>
      <button type="button" onClick={() => void salvar()} disabled={salvando || carregandoEdit} style={btnGold}>{salvando ? 'Salvando…' : edit ? 'Salvar alterações' : 'Salvar permuta'}</button>
    </div>
  </Modal>
}

// RD-98 p2: excluir permuta (soft-delete rastreável via fn_permuta_excluir) com motivo.
function ExcluirModal({ permuta, onClose, onExcluido }: { permuta: Permuta; onClose: () => void; onExcluido: () => void }) {
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const excluir = async () => {
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_excluir', { p_id: permuta.id, p_motivo: motivo.trim() || null })
    setSalvando(false)
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : (d?.erro === 'permuta_nao_encontrada' ? 'Permuta não encontrada.' : (d?.erro ?? 'Não consegui excluir.'))); return }
    onExcluido()
  }
  return <Modal titulo="Excluir permuta" onClose={onClose}>
    <div style={{ fontSize: 13.5, color: C.tx, marginBottom: 10 }}>
      Excluir <strong>{permuta.ativo_descr}</strong>? Ela sai da lista; o histórico fica registrado (exclusão rastreável, não apaga de verdade).
    </div>
    <Campo data-ajuda="hub.permutas.excluir" chave="hub.permutas.excluir" rot="Motivo (opcional)">
      <input style={inp} value={motivo} onChange={e => setMotivo(e.target.value)} placeholder="Ex.: cadastrada em duplicidade" />
    </Campo>
    {erro && <div style={{ color: C.verm, fontSize: 12, marginTop: 8 }}>{erro}</div>}
    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
      <button type="button" onClick={onClose} style={btnGhost}>Cancelar</button>
      <button type="button" onClick={() => void excluir()} disabled={salvando} style={{ ...btnGold, background: C.verm }}>{salvando ? 'Excluindo…' : 'Sim, excluir'}</button>
    </div>
  </Modal>
}

function MovimentoModal({ permutaId, empresas, onClose, onSalvo }: { permutaId: string; empresas: Empresa[]; onClose: () => void; onSalvo: () => void }) {
  const [aba, setAba] = useState<'mov' | 'cub'>('mov')
  const [m, setM] = useState({ tipo: 'material', competencia: '', valor: '', data: '', num_nota: '', cnpj_emissor: '', empresa_emissora_id: '', obs: '', ref_tipo: '', ref_id: '', aditivo_id: '' })
  const [r, setR] = useState({ competencia: '', indice_valor: '', valor_reajuste: '' })
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  // fatia 4: escolher a NF-e/NFS-e emitida na GE (sem digitar; a mesma nota não abate 2x)
  const [notas, setNotas] = useState<NotaDisp[]>([])
  const [buscaNota, setBuscaNota] = useState('')
  const [buscandoNotas, setBuscandoNotas] = useState(false)
  const [notasAberto, setNotasAberto] = useState(false)
  const [abaterPelo, setAbaterPelo] = useState<'bruto' | 'liquido'>('bruto')
  // fatia 4 (revisão): abater um aditivo específico — fixo é pago em R$, não vira unidades
  const [aditivos, setAditivos] = useState<Aditivo[]>([])
  useEffect(() => { (async () => {
    const { data } = await supabase.rpc('fn_permuta_extrato', { p_permuta_id: permutaId })
    const d = data as { ok: boolean; cabecalho?: ExtCab; aditivos?: Aditivo[] } | null
    setAditivos(d?.aditivos ?? [])
    if (d?.cabecalho?.abater_pelo === 'liquido' || d?.cabecalho?.abater_pelo === 'bruto') setAbaterPelo(d.cabecalho.abater_pelo)
  })() }, [permutaId])
  const aditivoSel = aditivos.find(a => a.id === m.aditivo_id)
  const compDate = (yyyymm: string) => yyyymm ? `${yyyymm}-01` : null
  const brNum = (n: number) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
  const buscarNotas = async () => {
    setBuscandoNotas(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_notas_disponiveis', { p_permuta_id: permutaId, p_busca: buscaNota.trim() || null })
    setBuscandoNotas(false)
    const d = data as { ok: boolean; notas?: NotaDisp[]; abater_pelo?: string; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui buscar as notas.'); return }
    if (d.abater_pelo === 'liquido' || d.abater_pelo === 'bruto') setAbaterPelo(d.abater_pelo)
    setNotas(d.notas ?? [])
  }
  // pré-preenche pelo valor que o contrato definiu (bruto/líquido); o outro fica visível na lista com "?"
  const escolherNota = (n: NotaDisp) => {
    setM(p => ({ ...p, tipo: n.ref_tipo === 'nfse_emitida' ? 'servico' : 'material',
      valor: brNum(abaterPelo === 'liquido' ? n.valor_liquido : n.valor_bruto), data: n.data_emissao ?? p.data, num_nota: n.numero ?? '',
      cnpj_emissor: n.documento || '', ref_tipo: n.ref_tipo, ref_id: n.ref_id }))
    setNotasAberto(false)
  }
  const limparNota = () => setM(p => ({ ...p, ref_tipo: '', ref_id: '' }))
  const salvarMov = async () => {
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_movimento_add', {
      p_permuta_id: permutaId, p_tipo: m.tipo, p_competencia: compDate(m.competencia), p_valor: moedaParaNumero(m.valor) ?? 0,
      p_data: m.data || null, p_num_nota: m.num_nota || null, p_cnpj_emissor: m.cnpj_emissor || null,
      p_empresa_emissora_id: m.empresa_emissora_id || null, p_ref_tipo: m.ref_tipo || null, p_ref_id: m.ref_id || null, p_obs: m.obs || null,
      p_aditivo_id: m.aditivo_id || null,
    })
    setSalvando(false); const d = data as { ok: boolean; erro?: string } | null
    if (error) setErro(erroAmigavel(error))
    else if (!d?.ok) setErro(d?.erro === 'nota_ja_lancada' ? 'Essa nota já foi lançada neste contrato — a mesma nota não abate duas vezes.' : d?.erro === 'aditivo_invalido' ? 'O aditivo escolhido não é deste contrato.' : (d?.erro ?? 'Erro'))
    else onSalvo()
  }
  const salvarCub = async () => {
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_reajuste_add', {
      p_permuta_id: permutaId, p_competencia: compDate(r.competencia), p_indice_valor: r.indice_valor ? parseNumBR(r.indice_valor) : null, p_valor_reajuste: moedaParaNumero(r.valor_reajuste) ?? 0,
    })
    setSalvando(false); const d = data as { ok: boolean; erro?: string } | null
    if (error) setErro(erroAmigavel(error)); else if (!d?.ok) setErro(d?.erro ?? 'Erro'); else onSalvo()
  }
  return <Modal titulo="Lançar na permuta" onClose={onClose}>
    <div style={{ display: 'inline-flex', gap: 3, background: C.bg2, borderRadius: 999, padding: 3, marginBottom: 12 }}>
      <button type="button" onClick={() => setAba('mov')} style={pill(aba === 'mov')}>Movimento</button>
      <button type="button" onClick={() => setAba('cub')} style={pill(aba === 'cub')}>Reajuste CUB</button>
    </div>
    {aba === 'mov' ? <>
      <div style={{ background: C.bg, border: `0.5px solid ${C.bd}`, borderRadius: 12, padding: 12, marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm, fontWeight: 700 }}>Vincular nota emitida na GE<AjudaCampo chave="ge.permutas.abatimento_nota" rota={ROTA} /></span>
          <span style={{ flex: 1 }} />
          {m.ref_id ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <span style={{ color: C.verde, fontWeight: 700 }}>Nota vinculada{m.num_nota ? ` · ${m.num_nota}` : ''}</span>
              <button type="button" onClick={limparNota} style={btnMini(C.txm)}>Desvincular</button>
            </span>
          ) : (
            <button type="button" onClick={() => { setNotasAberto(v => !v); if (!notasAberto && notas.length === 0) void buscarNotas() }} style={btnGhostHdr}>{notasAberto ? 'Fechar' : 'Escolher nota'}</button>
          )}
        </div>
        {notasAberto && !m.ref_id && (
          <div style={{ marginTop: 10 }}>
            <div data-ajuda="ge.permutas.abatimento_nota" style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
              <input style={inp} value={buscaNota} onChange={e => setBuscaNota(e.target.value)} placeholder="Buscar por número ou tomador" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void buscarNotas() } }} />
              <button type="button" onClick={() => void buscarNotas()} disabled={buscandoNotas} style={btnGhostHdr}>{buscandoNotas ? '…' : 'Buscar'}</button>
            </div>
            <div style={{ maxHeight: 180, overflowY: 'auto', border: `0.5px solid ${C.bd}`, borderRadius: 8 }}>
              {notas.length === 0 ? <div style={{ padding: 12, fontSize: 12.5, color: C.txm }}>{buscandoNotas ? 'Buscando…' : 'Nenhuma nota emitida disponível (as já lançadas não aparecem).'}</div>
                : notas.map(n => (
                  <button key={n.ref_id} type="button" onClick={() => escolherNota(n)} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderTop: `0.5px solid ${C.bd}`, background: '#fff', cursor: 'pointer', fontSize: 12.5 }}>
                    <strong style={{ color: C.tx }}>{n.modelo} {n.numero ?? ''}</strong> · <strong style={{ color: C.tx }}>{brl(abaterPelo === 'liquido' ? n.valor_liquido : n.valor_bruto)}</strong>
                    {n.valor_bruto !== n.valor_liquido ? <span style={{ color: C.txm }}> ({abaterPelo === 'liquido' ? `líquido · bruto ${brl(n.valor_bruto)}` : `bruto · líquido ${brl(n.valor_liquido)}`})</span> : null}
                    <span style={{ color: C.txm }}> · {n.tomador || '—'}{n.data_emissao ? ` · ${diaPt(n.data_emissao)}` : ''}</span>
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>
      <Grid>
        <Campo data-ajuda="hub.permutas.mov_tipo" chave="hub.permutas.mov_tipo" rot="Tipo"><select style={inp} value={m.tipo} onChange={e => setM(p => ({ ...p, tipo: e.target.value }))}>{TIPO_MOV.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select></Campo>
        <Campo data-ajuda="hub.permutas.mov_competencia" chave="hub.permutas.mov_competencia" rot="Competência (mês)"><input style={inp} type="month" value={m.competencia} onChange={e => setM(p => ({ ...p, competencia: e.target.value }))} /></Campo>
        <Campo data-ajuda="hub.permutas.mov_valor" chave="hub.permutas.mov_valor" rot="Valor (R$)"><CampoMoeda style={inp} value={m.valor} onChange={v => setM(p => ({ ...p, valor: v }))} placeholder="0,00" /></Campo>
        <Campo data-ajuda="hub.permutas.mov_data" chave="hub.permutas.mov_data" rot="Data"><input style={inp} type="date" value={m.data} onChange={e => setM(p => ({ ...p, data: e.target.value }))} /></Campo>
        <Campo data-ajuda="hub.permutas.mov_num_nota" chave="hub.permutas.mov_num_nota" rot="Nº da nota"><input style={inp} value={m.num_nota} onChange={e => setM(p => ({ ...p, num_nota: e.target.value }))} placeholder="NF 123" /></Campo>
        <Campo data-ajuda="hub.permutas.mov_cnpj" chave="hub.permutas.mov_cnpj" rot="CNPJ emissor"><input style={inp} value={m.cnpj_emissor} onChange={e => setM(p => ({ ...p, cnpj_emissor: e.target.value }))} placeholder="00.000.000/0001-00" /></Campo>
        <Campo data-ajuda="hub.permutas.mov_empresa_emissora" chave="hub.permutas.mov_empresa_emissora" rot="Empresa emissora"><select style={inp} value={m.empresa_emissora_id} onChange={e => setM(p => ({ ...p, empresa_emissora_id: e.target.value }))}><option value="">—</option>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></Campo>
        <Campo data-ajuda="hub.permutas.mov_obs" chave="hub.permutas.mov_obs" rot="Observação"><textarea style={{ ...inp, minHeight: 36 }} value={m.obs} onChange={e => setM(p => ({ ...p, obs: e.target.value }))} /></Campo>
        {aditivos.length > 0 && (
          <Campo data-ajuda="ge.permutas.mov_aditivo" chave="ge.permutas.mov_aditivo" rot="Abater aditivo (opcional)">
            <select style={inp} value={m.aditivo_id} onChange={e => setM(p => ({ ...p, aditivo_id: e.target.value }))}>
              <option value="">— Principal (vira unidades)</option>
              {aditivos.map(a => <option key={a.id} value={a.id}>{a.descricao} · {a.tipo === 'fixo' ? `fixo ${brl(a.valor)}` : 'indexado'}</option>)}
            </select>
          </Campo>
        )}
      </Grid>
      {aditivoSel?.tipo === 'fixo' && <div style={{ fontSize: 11.5, color: C.txm, marginTop: 6 }}>Este pagamento baixa a parcela do aditivo fixo <strong>{aditivoSel.descricao}</strong> em R$ — não vira unidades do contrato{(aditivoSel.saldo ?? aditivoSel.valor) != null ? ` (saldo atual ${brl(aditivoSel.saldo ?? aditivoSel.valor)})` : ''}.</div>}
      {erro && <div style={{ color: C.verm, fontSize: 12, marginTop: 8 }}>{erro}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}><button type="button" onClick={onClose} style={btnGhost}>Cancelar</button><button type="button" onClick={() => void salvarMov()} disabled={salvando} style={btnGold}>{salvando ? 'Salvando…' : 'Lançar movimento'}</button></div>
    </> : <>
      <Grid>
        <Campo data-ajuda="hub.permutas.reaj_competencia" chave="hub.permutas.reaj_competencia" rot="Competência do CUB"><input style={inp} type="month" value={r.competencia} onChange={e => setR(p => ({ ...p, competencia: e.target.value }))} /></Campo>
        <Campo data-ajuda="hub.permutas.reaj_indice" chave="hub.permutas.reaj_indice" rot="Valor do índice"><input style={inp} type="text" inputMode="decimal" value={r.indice_valor} onChange={e => setR(p => ({ ...p, indice_valor: e.target.value }))} placeholder="2950,34" /></Campo>
        <Campo data-ajuda="hub.permutas.reaj_valor" chave="hub.permutas.reaj_valor" rot="Reajuste do mês (R$)"><CampoMoeda style={inp} value={r.valor_reajuste} onChange={v => setR(p => ({ ...p, valor_reajuste: v }))} placeholder="0,00" /></Campo>
      </Grid>
      {erro && <div style={{ color: C.verm, fontSize: 12, marginTop: 8 }}>{erro}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}><button type="button" onClick={onClose} style={btnGhost}>Cancelar</button><button type="button" onClick={() => void salvarCub()} disabled={salvando} style={btnGold}>{salvando ? 'Salvando…' : 'Lançar CUB'}</button></div>
    </>}
  </Modal>
}

type ExtCab = { ativo_descr: string; valor_permuta: number; reajuste_acum: number; valor_atualizado: number; quitado: number; saldo: number; status: string
  // fatia 7 — dados do contrato para o fichário impresso
  contratante?: string | null; obra?: string | null; tipo_contrato?: string | null; data_base?: string | null
  // fatia 4 — totais em unidades do índice (sempre calculados pelo sistema)
  indice_reajuste?: string | null; regra_cotacao?: string; abater_pelo?: string; numero_indice_base?: number | null; numero_indice_vigente?: number | null
  unidades_principal?: number | null; unidades_aditivos?: number | null; unidades_contrato?: number | null; unidades_pagas?: number | null
  saldo_unidades?: number | null; saldo_reais_indexado?: number | null; reais_fixos?: number | null
  reais_fixos_pagos?: number | null; reais_fixos_saldo?: number | null }
type ExtMov = { id: string; tipo: string; num_nota: string | null; valor: number
  ref_tipo?: string | null; ref_id?: string | null; cotacao_usada?: number | null; unidades_abatidas?: number | null; competencia_cotacao?: string | null
  aditivo_id?: string | null; aditivo_descr?: string | null; abate_fixo?: boolean | null }
type ExtMes = { competencia: string; total: number; movimentos: ExtMov[] }
// fatia 4 — aditivos (subcontratos ligados)
type Aditivo = { id: string; descricao: string; tipo: string; indice: string | null; data_base: string | null; valor: number; unidades: number | null; obs: string | null
  pago?: number | null; saldo?: number | null }
// fatia 4 — nota emitida na GE disponível para escolher no abatimento (bruto × líquido)
type NotaDisp = { ref_tipo: string; ref_id: string; modelo: string; numero: string | null; serie: string | null; data_emissao: string | null; valor: number; valor_bruto: number; valor_liquido: number; tomador: string; documento: string; descricao: string }
// Fatia 3 — cronograma de parcelas
type Parcela = { id: string; tipo: string; numero: number | null; descricao: string | null; vencimento: string; valor: number; baixada: boolean; data_baixa: string | null; baixa_obs: string | null; em_atraso: boolean }
type CronTotais = { total: number; baixado: number; a_vencer: number; em_atraso_valor: number; em_atraso_qtd: number }
// fatia 8 — saldo das chaves vira título na GE
type ChavesStatus = { ok: boolean; lado: 'a_receber' | 'a_pagar' | null; saldo_chaves: number; parcelas_chaves: number; vencimento: string | null; indexado: boolean; indice_nome: string | null; saldo_unidades: number | null; numero_indice_vigente: number | null; titulo_gerado: boolean; titulo_id: string | null; titulo_status: string | null; titulo_valor: number | null; titulo_aberto: boolean; dias_para_vencer: number | null; alerta: '30' | '15' | '7' | 'vencido' | null }
const PARCELA_TIPOS = [{ v: 'entrada', l: 'Entrada' }, { v: 'mensal', l: 'Mensal' }, { v: 'balao', l: 'Balão' }, { v: 'chaves', l: 'Chaves' }, { v: 'outro', l: 'Outro' }]
const parcelaTipoL = (v: string) => PARCELA_TIPOS.find(t => t.v === v)?.l ?? v
const diaPt = (iso: string | null) => { if (!iso) return '—'; const d = new Date(iso + 'T00:00:00'); return d.toLocaleDateString('pt-BR') }
function ExtratoModal({ id, onClose, onMovimento, onMudou }: { id: string; onClose: () => void; onMovimento: () => void; onMudou: () => void }) {
  const [cab, setCab] = useState<ExtCab | null>(null)
  const [meses, setMeses] = useState<ExtMes[]>([])
  const [carregando, setCarregando] = useState(true)
  const [excluindo, setExcluindo] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  // fatia 3: cronograma de parcelas
  const [parcelas, setParcelas] = useState<Parcela[]>([])
  const [cronTot, setCronTot] = useState<CronTotais | null>(null)
  const [novaP, setNovaP] = useState({ tipo: 'mensal', vencimento: '', valor: '', descricao: '' })
  const [salvandoP, setSalvandoP] = useState(false)
  // fatia 4: aditivos
  const [aditivos, setAditivos] = useState<Aditivo[]>([])
  const [novoA, setNovoA] = useState({ descricao: '', tipo: 'indexado', indice: '', data_base: '', valor: '' })
  const [salvandoA, setSalvandoA] = useState(false)
  // fatia 8: saldo das chaves → título na GE (a receber | a pagar), alerta 30/15/7
  const [chaves, setChaves] = useState<ChavesStatus | null>(null)
  const [gerandoTit, setGerandoTit] = useState(false)
  const [atualizandoTit, setAtualizandoTit] = useState(false)
  const carregar = useCallback(async () => {
    const { data } = await supabase.rpc('fn_permuta_extrato', { p_permuta_id: id })
    const d = data as { ok: boolean; cabecalho?: ExtCab; meses?: ExtMes[]; aditivos?: Aditivo[] } | null
    setCab(d?.cabecalho ?? null); setMeses(d?.meses ?? []); setAditivos(d?.aditivos ?? []); setCarregando(false)
  }, [id])
  // fatia 4 — regra de cotação do abatimento (mês do pagamento × mês anterior)
  const salvarRegra = async (regra: string) => {
    setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_regra_cotacao_salvar', { p_permuta_id: id, p_regra: regra })
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui salvar a regra de cotação.'); return }
    await carregar()
  }
  // fatia 4 (revisão) — abater pelo valor bruto × líquido da nota
  const salvarAbaterPelo = async (modo: string) => {
    setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_abater_pelo_salvar', { p_permuta_id: id, p_modo: modo })
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui salvar a base de valor da nota.'); return }
    await carregar()
  }
  const addAditivo = async () => {
    if (!novoA.descricao.trim()) { setErro('Descreva o aditivo.'); return }
    if (novoA.tipo === 'indexado' && !novoA.data_base) { setErro('Aditivo indexado precisa da data-base.'); return }
    setSalvandoA(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_aditivo_add', {
      p_permuta_id: id, p_descricao: novoA.descricao.trim(), p_tipo: novoA.tipo,
      p_valor: moedaParaNumero(novoA.valor) ?? 0,
      p_indice: novoA.tipo === 'indexado' ? (novoA.indice.trim() || null) : null,
      p_data_base: novoA.tipo === 'indexado' ? (novoA.data_base || null) : null, p_obs: null,
    })
    setSalvandoA(false)
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : (d?.erro === 'data_base_obrigatoria_indexado' ? 'Aditivo indexado precisa da data-base.' : (d?.erro ?? 'Não consegui incluir o aditivo.'))); return }
    setNovoA({ descricao: '', tipo: novoA.tipo, indice: '', data_base: '', valor: '' }); await carregar()
  }
  const excluirAditivo = async (aid: string) => {
    setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_aditivo_excluir', { p_id: aid, p_motivo: null })
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui excluir o aditivo.'); return }
    await carregar()
  }
  const carregarCron = useCallback(async () => {
    const { data } = await supabase.rpc('fn_permuta_cronograma_listar', { p_permuta_id: id })
    const d = data as { ok: boolean; parcelas?: Parcela[]; totais?: CronTotais } | null
    setParcelas(d?.ok ? (d.parcelas ?? []) : []); setCronTot(d?.ok ? (d.totais ?? null) : null)
  }, [id])
  const carregarChaves = useCallback(async () => {
    const { data } = await supabase.rpc('fn_permuta_chaves_status', { p_permuta_id: id })
    const d = data as ChavesStatus | null
    setChaves(d?.ok ? d : null)
  }, [id])
  const salvarLadoChaves = async (lado: string) => {
    setErro(null)
    if (!lado) return
    const { data, error } = await supabase.rpc('fn_permuta_chaves_lado_salvar', { p_permuta_id: id, p_lado: lado })
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui salvar o lado do saldo das chaves.'); return }
    await carregarChaves()
  }
  const gerarTituloChaves = async () => {
    setGerandoTit(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_chaves_gerar_titulo', { p_permuta_id: id })
    setGerandoTit(false)
    const d = data as { ok: boolean; erro?: string; mensagem?: string; idempotente?: boolean } | null
    if (error || (!d?.ok && !d?.idempotente)) {
      setErro(error ? erroAmigavel(error)
        : d?.erro === 'lado_nao_definido' ? (d?.mensagem ?? 'Escolha se o saldo das chaves é a pagar ou a receber antes de gerar o título.')
        : d?.erro === 'sem_saldo_chaves' ? 'Não há saldo das chaves em aberto para gerar o título.'
        : d?.erro === 'sem_indice_vigente' ? (d?.mensagem ?? 'Não há número-índice vigente para calcular o saldo das chaves. Lance o índice do mês antes de gerar.')
        : d?.erro === 'sem_vencimento_chaves' ? 'Defina a data das chaves (ou o vencimento da parcela das chaves) antes de gerar o título.'
        : 'Não consegui gerar o título das chaves.')
      return
    }
    await carregarChaves(); onMudou()
  }
  const atualizarTituloChaves = async () => {
    setAtualizandoTit(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_chaves_atualizar_titulo', { p_permuta_id: id })
    setAtualizandoTit(false)
    const d = data as { ok: boolean; erro?: string; mensagem?: string } | null
    if (error || !d?.ok) {
      setErro(error ? erroAmigavel(error)
        : d?.erro === 'titulo_baixado' ? (d?.mensagem ?? 'O título já foi baixado/pago e não pode ser alterado.')
        : d?.erro === 'sem_titulo' ? (d?.mensagem ?? 'Gere o título das chaves antes de atualizá-lo pelo índice.')
        : d?.erro === 'sem_indice_vigente' ? (d?.mensagem ?? 'Não há número-índice vigente para recalcular o saldo das chaves.')
        : 'Não consegui atualizar o valor do título pelo índice.')
      return
    }
    await carregarChaves(); onMudou()
  }
  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { void carregarCron() }, [carregarCron])
  useEffect(() => { void carregarChaves() }, [carregarChaves])
  const addParcela = async () => {
    if (!novaP.vencimento) { setErro('Informe o vencimento da parcela.'); return }
    setSalvandoP(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_parcela_add', {
      p_permuta_id: id, p_tipo: novaP.tipo, p_vencimento: novaP.vencimento,
      p_valor: moedaParaNumero(novaP.valor) ?? 0, p_numero: null, p_descricao: novaP.descricao || null,
    })
    setSalvandoP(false)
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : (d?.erro ?? 'Não consegui incluir a parcela.')); return }
    setNovaP({ tipo: novaP.tipo, vencimento: '', valor: '', descricao: '' }); await carregarCron()
  }
  const baixarParcela = async (p: Parcela) => {
    setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_parcela_baixar', { p_id: p.id, p_baixada: !p.baixada, p_data_baixa: null, p_obs: null })
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui baixar a parcela.'); return }
    await carregarCron()
  }
  const excluirParcela = async (pid: string) => {
    setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_parcela_excluir', { p_id: pid, p_motivo: null })
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui excluir a parcela.'); return }
    await carregarCron()
  }
  // RD-98 p2: excluir movimento lançado errado (soft-delete via fn_permuta_movimento_excluir); recalcula o saldo.
  const excluirMov = async (movId: string) => {
    setExcluindo(movId); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_movimento_excluir', { p_id: movId, p_motivo: null })
    setExcluindo(null)
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : (d?.erro ?? 'Não consegui excluir o movimento.')); return }
    await carregar(); onMudou()
  }
  const tipoL = (t: string) => TIPO_MOV.find(x => x.v === t)?.l ?? t
  // Fatia 7 — PDF do fichário no layout da construtora: abre uma janela pronta para imprimir/salvar em PDF
  // (padrão do repo: window.print, sem dependência nova). Fonte única: o que já está na tela (cab/meses/aditivos).
  const imprimirFichario = () => {
    if (!cab) return
    const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
    const un = (v: number | null | undefined, d = 6) => v == null ? '—' : v.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
    const tipoContratoL = cab.tipo_contrato === '100_permuta' ? 'Permuta 100%' : cab.tipo_contrato === 'permuta_dinheiro' ? 'Permuta + dinheiro' : (cab.tipo_contrato ?? '—')
    const linhasUn = cab.numero_indice_base != null ? `
      <table class="t"><tbody>
        <tr><td>Número-índice base (${esc(cab.indice_reajuste)})</td><td class="r">${un(cab.numero_indice_base, 3)}</td><td>Número-índice vigente</td><td class="r">${un(cab.numero_indice_vigente, 3)}</td></tr>
        <tr><td>Unidades do principal</td><td class="r">${un(cab.unidades_principal)}</td><td>Unidades de aditivos</td><td class="r">${un(cab.unidades_aditivos)}</td></tr>
        <tr><td>Unidades do contrato</td><td class="r">${un(cab.unidades_contrato)}</td><td>Unidades pagas</td><td class="r">${un(cab.unidades_pagas)}</td></tr>
        <tr class="b"><td>Saldo em unidades</td><td class="r">${un(cab.saldo_unidades)}</td><td>Saldo indexado (R$)</td><td class="r">${esc(brl(cab.saldo_reais_indexado))}</td></tr>
        ${cab.reais_fixos_saldo ? `<tr><td>Aditivos fixos — saldo (R$)</td><td class="r">${esc(brl(cab.reais_fixos_saldo))}</td><td></td><td></td></tr>` : ''}
      </tbody></table>` : ''
    const linhasAdit = (aditivos.length ? `<h3>Aditivos</h3><table class="t"><thead><tr><th>Descrição</th><th>Tipo</th><th class="r">Valor</th><th class="r">Unidades</th><th class="r">Saldo</th></tr></thead><tbody>${aditivos.map(a => `<tr><td>${esc(a.descricao)}</td><td>${esc(a.tipo)}</td><td class="r">${esc(brl(a.valor))}</td><td class="r">${un(a.unidades)}</td><td class="r">${a.saldo != null ? esc(brl(a.saldo)) : '—'}</td></tr>`).join('')}</tbody></table>` : '')
    const linhasMov = (meses.length ? `<h3>Abatimentos por competência</h3><table class="t"><thead><tr><th>Competência</th><th>Tipo</th><th>Nota</th><th class="r">Valor</th><th class="r">Unid. abatidas</th></tr></thead><tbody>${meses.flatMap(m => m.movimentos.map(mv => `<tr><td>${esc(diaPt(mv.competencia_cotacao ?? m.competencia))}</td><td>${esc(tipoL(mv.tipo))}</td><td>${esc(mv.num_nota ?? '—')}</td><td class="r">${esc(brl(mv.valor))}</td><td class="r">${mv.unidades_abatidas != null ? un(mv.unidades_abatidas) : '—'}</td></tr>`)).join('')}</tbody></table>` : '')
    const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Fichário de permuta — ${esc(cab.ativo_descr)}</title>
      <style>
        @page { size: A4; margin: 16mm; }
        * { box-sizing: border-box; }
        body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #3D2314; font-size: 12px; line-height: 1.45; margin: 0; }
        h1 { font-size: 18px; margin: 0 0 2px; } h2 { font-size: 13px; color: #6B5D4F; font-weight: 600; margin: 0 0 14px; }
        h3 { font-size: 12.5px; text-transform: uppercase; letter-spacing: .4px; color: #6B5D4F; margin: 16px 0 6px; border-bottom: 1px solid #E7DED3; padding-bottom: 3px; }
        .head { border-bottom: 2px solid #C8941A; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-end; }
        table.t { width: 100%; border-collapse: collapse; }
        table.t th, table.t td { text-align: left; padding: 5px 8px; border-bottom: 1px solid #EFE9E0; vertical-align: top; }
        table.t th { font-size: 10.5px; text-transform: uppercase; letter-spacing: .3px; color: #9C8E80; }
        .r { text-align: right; } .b td { font-weight: 700; background: #FAF7F2; }
        .foot { margin-top: 22px; font-size: 10px; color: #9C8E80; border-top: 1px solid #E7DED3; padding-top: 6px; }
        @media print { .noprint { display: none; } }
        .noprint { text-align: right; margin-bottom: 10px; }
        .noprint button { font: inherit; font-weight: 700; padding: 8px 16px; border-radius: 8px; border: none; background: #C8941A; color: #fff; cursor: pointer; }
      </style></head><body>
      <div class="noprint"><button onclick="window.print()">Imprimir / Salvar PDF</button></div>
      <div class="head"><div><h1>Fichário de permuta</h1><h2>${esc(cab.ativo_descr)}${cab.contratante ? ' · ' + esc(cab.contratante) : ''}</h2></div><div style="text-align:right;font-size:11px;color:#6B5D4F">${esc(tipoContratoL)}<br>${cab.indice_reajuste ? esc(cab.indice_reajuste) + (cab.data_base ? ' · base ' + esc(diaPt(cab.data_base)) : '') : 'sem índice'}</div></div>
      <h3>Contrato</h3>
      <table class="t"><tbody>
        <tr><td>Valor do contrato</td><td class="r">${esc(brl(cab.valor_permuta))}</td><td>Reajuste acumulado</td><td class="r">${esc(brl(cab.reajuste_acum))}</td></tr>
        <tr><td>Valor atualizado</td><td class="r">${esc(brl(cab.valor_atualizado))}</td><td>Quitado</td><td class="r">${esc(brl(cab.quitado))}</td></tr>
        <tr class="b"><td>Saldo</td><td class="r">${esc(brl(cab.saldo))}</td><td>Situação</td><td class="r">${esc(cab.status)}</td></tr>
      </tbody></table>
      ${cab.numero_indice_base != null ? '<h3>Conta-corrente em unidades do índice</h3>' + linhasUn : ''}
      ${linhasAdit}
      ${linhasMov}
      <div class="foot">Gerado em ${esc(new Date().toLocaleString('pt-BR'))} · PS Gestão · Gestão Empresarial › Permutas. Valores conferidos pela conta-corrente em unidades do índice do contrato.</div>
      </body></html>`
    const w = window.open('', '_blank', 'width=900,height=1000')
    if (!w) { setErro('O navegador bloqueou a janela de impressão. Permita pop-ups para gerar o PDF do fichário.'); return }
    w.document.open(); w.document.write(html); w.document.close()
  }
  return <Modal titulo={cab?.ativo_descr ?? 'Extrato'} onClose={onClose} larga>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: C.txm }}>Extrato<AjudaCampo chave="hub.permutas.extrato" rota={ROTA} /></span>
      {cab && <button type="button" onClick={imprimirFichario} style={{ ...btnGhostHdr, fontSize: 12 }}>Imprimir / PDF do fichário<AjudaCampo chave="ge.permutas.fichario.imprimir" rota={ROTA} /></button>}
    </div>
    <FichaContrato permutaId={id} onMudou={() => { void carregar(); onMudou() }} />
    {carregando ? <div style={{ color: C.txm, padding: 12 }}>Carregando…</div> : cab && <>
      <div style={{ background: C.bg, border: `0.5px solid ${C.bd}`, borderRadius: 12, padding: '12px 14px', marginBottom: 12, fontSize: 13.5 }}>
        <span>Valor do contrato <strong>{brl(cab.valor_permuta)}</strong></span>
        <span style={{ color: C.gold }}> + Reajuste CUB <strong>{brl(cab.reajuste_acum)}</strong></span>
        <span> = Valor atualizado <strong style={{ color: C.tx }}>{brl(cab.valor_atualizado)}</strong></span>
      </div>
      {/* Fatia 4 — conta-corrente em UNIDADES do índice (sempre calculada; é como o fichário real fecha centavo a centavo) */}
      {cab.numero_indice_base != null && (
        <div style={{ background: '#F6FAF7', border: `0.5px solid ${C.bd}`, borderRadius: 12, padding: '12px 14px', marginBottom: 12 }}>
          <div data-ajuda="ge.permutas.regra_cotacao" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>Conta-corrente em unidades de {cab.indice_reajuste}<AjudaCampo chave="ge.permutas.saldo_unidades" rota={ROTA} /></span>
            <span style={{ flex: 1 }} />
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm }}>Cotação<AjudaCampo chave="ge.permutas.regra_cotacao" rota={ROTA} /></span>
            <select value={cab.regra_cotacao ?? 'mes_pagamento'} onChange={e => void salvarRegra(e.target.value)} style={{ ...inp, width: 'auto', fontSize: 12, padding: '4px 8px' }}>
              <option value="mes_pagamento">Mês do pagamento</option>
              <option value="mes_anterior">Mês anterior</option>
            </select>
            <span data-ajuda="ge.permutas.abater_pelo" style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm }}>Abater pelo<AjudaCampo chave="ge.permutas.abater_pelo" rota={ROTA} /></span>
            <select value={cab.abater_pelo ?? 'bruto'} onChange={e => void salvarAbaterPelo(e.target.value)} style={{ ...inp, width: 'auto', fontSize: 12, padding: '4px 8px' }}>
              <option value="bruto">Valor bruto</option>
              <option value="liquido">Valor líquido</option>
            </select>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 22px', fontSize: 13 }}>
            <span>Contrato <strong style={{ color: C.tx, fontVariantNumeric: 'tabular-nums' }}>{num3(cab.unidades_contrato)}</strong> un.{(cab.unidades_aditivos ?? 0) > 0 ? <span style={{ color: C.txm }}> (principal {num3(cab.unidades_principal)} + aditivos {num3(cab.unidades_aditivos)})</span> : null}</span>
            <span>Pagas <strong style={{ color: C.verde, fontVariantNumeric: 'tabular-nums' }}>{num3(cab.unidades_pagas)}</strong> un.</span>
            <span>Saldo <strong style={{ color: (cab.saldo_unidades ?? 0) < 0 ? C.verm : C.tx, fontVariantNumeric: 'tabular-nums' }}>{num3(cab.saldo_unidades)}</strong> un.{cab.saldo_reais_indexado != null ? <> = <strong style={{ color: C.tx }}>{brl(cab.saldo_reais_indexado)}</strong> <span style={{ color: C.txm, fontSize: 11.5 }}>ao índice {num3(cab.numero_indice_vigente)}</span></> : null}</span>
            {(cab.reais_fixos ?? 0) > 0 ? <span style={{ color: C.txm }}>+ aditivos fixos {brl(cab.reais_fixos)}{(cab.reais_fixos_pagos ?? 0) > 0 ? <> · pago {brl(cab.reais_fixos_pagos)} · saldo <strong style={{ color: C.tx }}>{brl(cab.reais_fixos_saldo)}</strong></> : null}</span> : null}
          </div>
        </div>
      )}
      {meses.length === 0 && <div style={{ color: C.txm, fontSize: 13, padding: '4px 0 10px' }}>Nenhum movimento ainda.</div>}
      {meses.map(mes => (
        <div key={mes.competencia} style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: C.tx, textTransform: 'capitalize', borderBottom: `0.5px solid ${C.bd}`, paddingBottom: 3, marginBottom: 4 }}>{mesPt(mes.competencia)} · total {brl(mes.total)}</div>
          {mes.movimentos.map((mv, i) => (
            <div key={mv.id ?? i} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12.5, padding: '2px 0', color: C.txm }}>
              <span>{tipoL(mv.tipo)}{mv.num_nota ? ` · ${mv.num_nota}` : ''}{mv.ref_id ? ' · nota da GE' : ''}
                {mv.abate_fixo ? <span style={{ color: C.txd, fontSize: 11.5 }}> · abate aditivo fixo{mv.aditivo_descr ? ` (${mv.aditivo_descr})` : ''} em R$</span>
                  : (mv.unidades_abatidas != null && <span style={{ color: C.txd, fontSize: 11.5 }}> · {num3(mv.unidades_abatidas)} un. (cotação {num3(mv.cotacao_usada)})</span>)}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span style={{ color: C.verde, fontVariantNumeric: 'tabular-nums' }}>− {brl(mv.valor)}</span>
                <button type="button" title="Excluir movimento" onClick={() => void excluirMov(mv.id)} disabled={excluindo === mv.id} style={{ border: 'none', background: 'transparent', color: C.verm, cursor: excluindo === mv.id ? 'wait' : 'pointer', fontSize: 12, fontWeight: 700, padding: '0 2px' }}>{excluindo === mv.id ? '…' : '×'}</button>
                <AjudaCampo chave="hub.permutas.mov_excluir" rota={ROTA} />
              </span>
            </div>
          ))}
        </div>
      ))}
      {erro && <div style={{ color: C.verm, fontSize: 12, margin: '4px 0 8px' }}>{erro}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: `1px solid ${C.bd}`, paddingTop: 10, marginTop: 6 }}>
        <span style={{ fontSize: 13 }}>Quitado <strong style={{ color: C.verde }}>{brl(cab.quitado)}</strong> · Saldo <strong style={{ color: cab.saldo < 0 ? C.verm : C.tx }}>{brl(cab.saldo)}</strong>{cab.saldo < 0 && <span style={{ color: C.verm }}> (pagou a mais)</span>}</span>
        <button type="button" onClick={() => { onMovimento(); }} style={btnGold}>+ Lançar na permuta</button>
      </div>

      {/* Fatia 4 — Aditivos (subcontratos: índice próprio ou valor fixo), somados ao total da unidade */}
      <div style={{ marginTop: 18 }}>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: C.txm, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 8 }}>Aditivos<AjudaCampo chave="ge.permutas.aditivo_tipo" rota={ROTA} /></div>
        {aditivos.length > 0 ? (
          <div style={{ overflowX: 'auto', marginBottom: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead><tr style={{ background: C.bg }}>
                <th style={thL}>Descrição</th><th style={thL}>Tipo</th><th style={thR}>Valor</th><th style={thR}>Unidades</th><th style={{ ...thR, width: 44 }}>Ações</th>
              </tr></thead>
              <tbody>
                {aditivos.map(a => (
                  <tr key={a.id} style={{ borderTop: `0.5px solid ${C.bd}` }}>
                    <td style={tdL}><strong style={{ color: C.tx }}>{a.descricao}</strong>{a.indice ? <div style={{ fontSize: 11, color: C.txm }}>{a.indice}{a.data_base ? ` · base ${diaPt(a.data_base)}` : ''}</div> : null}</td>
                    <td style={tdL}>{a.tipo === 'indexado' ? 'Indexado' : 'Fixo'}</td>
                    <td style={tdR}>{brl(a.valor)}</td>
                    <td style={tdR}>{a.tipo === 'fixo' ? (a.pago != null && a.pago > 0 ? <span>pago {brl(a.pago)} · saldo <strong style={{ color: C.tx }}>{brl(a.saldo)}</strong></span> : 'em R$') : (a.unidades != null ? `${num3(a.unidades)} un.` : '—')}</td>
                    <td style={tdR}>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button type="button" title="Excluir aditivo" onClick={() => void excluirAditivo(a.id)} style={{ border: 'none', background: 'transparent', color: C.verm, cursor: 'pointer', fontSize: 13, fontWeight: 700, padding: '0 2px' }}>×</button>
                        <AjudaCampo chave="ge.permutas.aditivo_valor" rota={ROTA} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <div style={{ fontSize: 12.5, color: C.txm, padding: '4px 0 8px' }}>Nenhum aditivo. Inclua abaixo se o contrato teve acréscimos (área, reforço de estrutura, acerto).</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(140px,1.6fr) minmax(100px,1fr) minmax(110px,1fr) minmax(120px,1fr) minmax(120px,1fr) auto', gap: 8, alignItems: 'end' }}>
          <Campo chave="ge.permutas.aditivo_tipo" rot="Descrição"><input style={inp} value={novoA.descricao} onChange={e => setNovoA(p => ({ ...p, descricao: e.target.value }))} placeholder="ex.: 3º aditivo" /></Campo>
          <Campo chave="ge.permutas.aditivo_tipo" rot="Tipo"><select style={inp} value={novoA.tipo} onChange={e => setNovoA(p => ({ ...p, tipo: e.target.value }))}><option value="indexado">Indexado</option><option value="fixo">Fixo</option></select></Campo>
          <Campo chave="ge.permutas.aditivo_valor" rot="Valor (R$)"><CampoMoeda style={inp} value={novoA.valor} onChange={v => setNovoA(p => ({ ...p, valor: v }))} placeholder="0,00" /></Campo>
          <Campo chave="ge.permutas.aditivo_tipo" rot="Índice (opcional)"><input style={inp} list="indices-preset-adit" value={novoA.indice} disabled={novoA.tipo !== 'indexado'} onChange={e => setNovoA(p => ({ ...p, indice: e.target.value }))} placeholder={cab.indice_reajuste ?? 'INCC-M'} /><datalist id="indices-preset-adit">{INDICES_PRESET.map(i => <option key={i} value={i} />)}</datalist></Campo>
          <Campo chave="ge.permutas.aditivo_valor" rot="Data-base"><input style={inp} type="date" value={novoA.data_base} disabled={novoA.tipo !== 'indexado'} onChange={e => setNovoA(p => ({ ...p, data_base: e.target.value }))} /></Campo>
          <button type="button" onClick={() => void addAditivo()} disabled={salvandoA} style={btnGhostHdr}>{salvandoA ? '…' : '+ Aditivo'}</button>
        </div>
      </div>

      {/* Fatia 3 — Cronograma de parcelas (entrada, mensais, balão, chaves) com vencimento e atraso em destaque */}
      <div style={{ marginTop: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>Cronograma<AjudaCampo chave="ge.permutas.cronograma.abrir" rota={ROTA} /></span>
          <span style={{ flex: 1 }} />
          {cronTot && (
            <span style={{ fontSize: 11.5, color: C.txm }}>
              Total <strong style={{ color: C.tx }}>{brl(cronTot.total)}</strong> · Pago <strong style={{ color: C.verde }}>{brl(cronTot.baixado)}</strong> · A vencer <strong>{brl(cronTot.a_vencer)}</strong>
              {cronTot.em_atraso_qtd > 0 && <span style={{ color: C.verm }}> · <span style={{ display: 'inline-flex', alignItems: 'center' }}>Em atraso<AjudaCampo chave="ge.permutas.cronograma.atraso" rota={ROTA} /></span> <strong>{cronTot.em_atraso_qtd}</strong> ({brl(cronTot.em_atraso_valor)})</span>}
            </span>
          )}
        </div>
        {parcelas.length > 0 && (
          <div style={{ overflowX: 'auto', marginBottom: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead><tr style={{ background: C.bg }}>
                <th style={thL}>Tipo</th><th style={thL}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Vencimento<AjudaCampo chave="ge.permutas.cronograma.vencimento" rota={ROTA} /></span></th>
                <th style={thR}>Valor</th><th style={thL}>Situação</th><th style={{ ...thR, width: 120 }}>Ações</th>
              </tr></thead>
              <tbody>
                {parcelas.map(p => (
                  <tr key={p.id} style={{ borderTop: `0.5px solid ${C.bd}`, background: p.em_atraso ? '#FDF2F2' : undefined }}>
                    <td style={tdL}><strong style={{ color: C.tx }}>{parcelaTipoL(p.tipo)}</strong>{p.numero != null ? ` ${p.numero}` : ''}{p.descricao ? <div style={{ fontSize: 11, color: C.txm }}>{p.descricao}</div> : null}</td>
                    <td style={{ ...tdL, color: p.em_atraso ? C.verm : C.tx }}>{diaPt(p.vencimento)}</td>
                    <td style={tdR}>{brl(p.valor)}</td>
                    <td style={tdL}>{p.baixada
                      ? <span style={{ fontSize: 11, fontWeight: 700, color: C.verde, border: `1px solid ${C.verde}`, borderRadius: 999, padding: '2px 10px' }}>Paga{p.data_baixa ? ` · ${diaPt(p.data_baixa)}` : ''}</span>
                      : p.em_atraso
                        ? <span style={{ fontSize: 11, fontWeight: 700, color: C.verm, border: `1px solid ${C.verm}`, borderRadius: 999, padding: '2px 10px' }}>Em atraso</span>
                        : <span style={{ fontSize: 11, fontWeight: 700, color: C.txm, border: `1px solid ${C.bd}`, borderRadius: 999, padding: '2px 10px' }}>A vencer</span>}</td>
                    <td style={{ ...tdR, whiteSpace: 'nowrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button type="button" onClick={() => void baixarParcela(p)} style={btnMini(p.baixada ? C.txm : C.verde)}>{p.baixada ? 'Reabrir' : 'Baixar'}</button>
                        <AjudaCampo chave="ge.permutas.cronograma.baixar" rota={ROTA} />
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <button type="button" title="Excluir parcela" onClick={() => void excluirParcela(p.id)} style={{ border: 'none', background: 'transparent', color: C.verm, cursor: 'pointer', fontSize: 13, fontWeight: 700, padding: '0 2px' }}>×</button>
                        <AjudaCampo chave="ge.permutas.cronograma.excluir" rota={ROTA} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {parcelas.length === 0 && <div style={{ fontSize: 12.5, color: C.txm, padding: '4px 0 8px' }}>Nenhuma parcela no cronograma ainda. Inclua a entrada, as mensais e a parcela das chaves abaixo.</div>}
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(100px,1fr) minmax(130px,1fr) minmax(110px,1fr) minmax(130px,1.4fr) auto', gap: 8, alignItems: 'end' }}>
          <Campo chave="ge.permutas.cronograma.tipo" rot="Tipo"><select style={inp} value={novaP.tipo} onChange={e => setNovaP(p => ({ ...p, tipo: e.target.value }))}>{PARCELA_TIPOS.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select></Campo>
          <Campo chave="ge.permutas.cronograma.vencimento" rot="Vencimento"><input style={inp} type="date" value={novaP.vencimento} onChange={e => setNovaP(p => ({ ...p, vencimento: e.target.value }))} /></Campo>
          <Campo chave="ge.permutas.cronograma.valor" rot="Valor (R$)"><CampoMoeda style={inp} value={novaP.valor} onChange={v => setNovaP(p => ({ ...p, valor: v }))} placeholder="0,00" /></Campo>
          <Campo chave="ge.permutas.cronograma.descricao" rot="Descrição (opcional)"><input style={inp} value={novaP.descricao} onChange={e => setNovaP(p => ({ ...p, descricao: e.target.value }))} placeholder="ex.: 1ª mensal" /></Campo>
          <button type="button" onClick={() => void addParcela()} disabled={salvandoP} style={btnGhostHdr}>{salvandoP ? '…' : '+ Parcela'}</button>
        </div>
      </div>
      {/* Fatia 7 (parte 2) — conferir / importar a planilha atual do fichário (prévia + divergências) */}
      <ConferirPlanilha permutaId={id} cab={cab} onImportado={() => { void carregar(); onMudou() }} />

      {/* Fatia 8 — Saldo das chaves vira título na GE (a receber | a pagar), com alerta 30/15/7 dias antes */}
      <div style={{ marginTop: 14, padding: 14, border: `0.5px solid ${C.bd}`, borderRadius: 12, background: C.bg }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>Chaves → título na GE<AjudaCampo chave="ge.permutas.chaves.gerar" rota={ROTA} /></span>
          {chaves?.alerta && (() => {
            const cor = (chaves.alerta === 'vencido' || chaves.alerta === '7') ? C.verm : chaves.alerta === '15' ? C.gold : C.azul
            const txt = chaves.alerta === 'vencido' ? 'Chaves vencidas' : `Faltam ${chaves.dias_para_vencer} dias para as chaves`
            return <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, fontWeight: 700, color: cor, background: '#fff', border: `0.5px solid ${cor}`, borderRadius: 999, padding: '3px 10px' }}>⚠ {txt}<AjudaCampo chave="ge.permutas.chaves.alerta" rota={ROTA} /></span>
          })()}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'flex-end' }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: C.txd }}>Saldo das chaves<AjudaCampo chave="ge.permutas.chaves.saldo" rota={ROTA} /></div>
            <div style={{ fontSize: 20, fontWeight: 800, color: C.tx }}>{brl(chaves?.saldo_chaves ?? 0)}</div>
            {/* De onde veio o número: indexado = unidades × índice vigente; sem índice = parcelas das chaves */}
            <div style={{ fontSize: 11, color: C.txd }}>
              {chaves?.indexado
                ? `${(chaves.saldo_unidades ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} un × ${(chaves.numero_indice_vigente ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })}${chaves.indice_nome ? ` (${chaves.indice_nome} vigente)` : ''}${chaves.vencimento ? ` · vence ${new Date(chaves.vencimento + 'T00:00:00').toLocaleDateString('pt-BR')}` : ''}`
                : chaves?.parcelas_chaves
                  ? `${chaves.parcelas_chaves} parcela(s) de chaves em aberto · vence ${chaves.vencimento ? new Date(chaves.vencimento + 'T00:00:00').toLocaleDateString('pt-BR') : '—'}`
                  : 'Sem parcela de chaves em aberto'}
            </div>
          </div>
          <div>
            <Campo chave="ge.permutas.chaves.lado" rot="Lado do saldo">
              <select style={inp} value={chaves?.lado ?? ''} onChange={e => void salvarLadoChaves(e.target.value)} disabled={!!chaves?.titulo_gerado}>
                <option value="">— Escolha o lado —</option>
                <option value="a_receber">A receber (a empresa recebe)</option>
                <option value="a_pagar">A pagar (a empresa deve)</option>
              </select>
            </Campo>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
            {chaves?.titulo_gerado
              ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700, color: C.verde }}>✓ Título gerado na GE ({chaves.lado === 'a_pagar' ? 'contas a pagar' : 'contas a receber'})</span>
              : <button type="button" onClick={() => void gerarTituloChaves()} disabled={gerandoTit || !chaves?.saldo_chaves || !chaves?.lado} style={{ ...btnGold, opacity: (gerandoTit || !chaves?.saldo_chaves || !chaves?.lado) ? 0.5 : 1 }}>{gerandoTit ? 'Gerando…' : 'Gerar título na GE'}</button>}
            {!chaves?.titulo_gerado && !chaves?.lado && <span style={{ fontSize: 11, color: C.txd }}>Escolha o lado para liberar</span>}
            {chaves?.titulo_gerado && chaves?.titulo_aberto && chaves?.indexado && (
              <button type="button" onClick={() => void atualizarTituloChaves()} disabled={atualizandoTit} style={{ ...btnGhostHdr, opacity: atualizandoTit ? 0.5 : 1, display: 'inline-flex', alignItems: 'center' }}>
                {atualizandoTit ? 'Atualizando…' : '↻ Atualizar valor pelo índice'}<AjudaCampo chave="ge.permutas.chaves.atualizar" rota={ROTA} />
              </button>
            )}
          </div>
        </div>
        {chaves?.titulo_gerado && <div style={{ fontSize: 11.5, color: C.txm, marginTop: 8 }}>O saldo das chaves já está em {chaves.lado === 'a_pagar' ? 'Contas a pagar' : 'Contas a receber'} da GE, com vencimento na data das chaves.{chaves.indexado ? ' Enquanto o título estiver em aberto, use “Atualizar valor pelo índice” para acompanhar o índice do contrato; título baixado nunca muda.' : ''} O mesmo saldo nunca gera dois títulos.</div>}
      </div>
    </>}
  </Modal>
}

// V2 fatia 1 (CEO 28/11): SÉRIE DE ÍNDICES. Carrega o número-índice de cada mês (INCC-M/CUB-SC/IGP-M/IPCA) que corrige
// as permutas indexadas. Trava de sanidade no banco bloqueia variação mensal fora da faixa (mata o "19697,482"); o usuário
// confere e pode lançar mesmo assim. Fonte única: RPCs fn_indice_serie_* (guarda por empresa, fail-closed).
const INDICES_PRESET = ['INCC-M', 'CUB-SC', 'IGP-M', 'IPCA']
const num3 = (v: number | null | undefined) => v == null ? '—' : new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }).format(v)
const pct = (v: number | null | undefined) => v == null ? '' : (v >= 0 ? '+' : '') + new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 2 }).format(v * 100) + '%'
type SerieItem = { id: string; competencia: string; numero_indice: number; fonte: string | null; obs: string | null; variacao: number | null }
type IndiceResumo = { indice: string; lancamentos: number; ultima_competencia: string | null; ultimo_numero: number | null }

function IndicesModal({ empresas, empresaInicial, onClose }: { empresas: Empresa[]; empresaInicial: string; onClose: () => void }) {
  const [companyId, setCompanyId] = useState(empresaInicial || empresas[0]?.id || '')
  const [resumo, setResumo] = useState<IndiceResumo[]>([])
  const [indice, setIndice] = useState('CUB-SC')
  const [serie, setSerie] = useState<SerieItem[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [f, setF] = useState({ competencia: '', numero: '', fonte: '', obs: '' })
  const [salvando, setSalvando] = useState(false)
  const [confirmar, setConfirmar] = useState<string | null>(null) // msg da variação fora da faixa → confirmar lançamento
  const [excluindo, setExcluindo] = useState<string | null>(null)

  const carregarResumo = useCallback(async () => {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_indice_serie_indices', { p_company_id: companyId })
    const d = data as { ok: boolean; indices?: IndiceResumo[] } | null
    setResumo(d?.ok ? (d.indices ?? []) : [])
  }, [companyId])
  const carregarSerie = useCallback(async () => {
    if (!companyId || !indice.trim()) { setSerie([]); return }
    setCarregando(true)
    const { data, error } = await supabase.rpc('fn_indice_serie_listar', { p_company_id: companyId, p_indice: indice })
    if (error) setErro(erroAmigavel(error))
    const d = data as { ok: boolean; serie?: SerieItem[] } | null
    setSerie(d?.ok ? (d.serie ?? []) : [])
    setCarregando(false)
  }, [companyId, indice])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregarResumo() }, [carregarResumo])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregarSerie() }, [carregarSerie])

  const lancar = async (forcar: boolean) => {
    if (!f.competencia) { setErro('Informe a competência (mês).'); return }
    const n = parseNumBR(f.numero)
    if (n == null || n <= 0) { setErro('Informe o número-índice (maior que zero).'); return }
    setSalvando(true); setErro(null); setConfirmar(null)
    const { data, error } = await supabase.rpc('fn_indice_serie_add', {
      p_company_id: companyId, p_indice: indice.trim(), p_competencia: `${f.competencia}-01`,
      p_numero_indice: n, p_fonte: f.fonte || null, p_obs: f.obs || null, p_forcar: forcar,
    })
    setSalvando(false)
    const d = data as { ok: boolean; erro?: string; msg?: string } | null
    if (error) { setErro(erroAmigavel(error)); return }
    if (!d?.ok) {
      if (d?.erro === 'variacao_fora_da_faixa') { setConfirmar(d.msg ?? 'Variação fora da faixa — confira o número.'); return }
      setErro(d?.erro === 'competencia_ja_lancada' ? 'Essa competência já tem número lançado. Exclua o lançamento antigo para refazer.'
        : d?.erro === 'numero_invalido' ? 'O número-índice precisa ser maior que zero.'
        : d?.erro === 'indice_obrigatorio' ? 'Escolha o índice.' : (d?.erro ?? 'Não consegui lançar.'))
      return
    }
    setF({ competencia: '', numero: '', fonte: f.fonte, obs: '' })
    await carregarSerie(); await carregarResumo()
  }
  const excluir = async (id: string) => {
    setExcluindo(id); setErro(null)
    const { data, error } = await supabase.rpc('fn_indice_serie_excluir', { p_id: id, p_motivo: null })
    setExcluindo(null)
    const d = data as { ok: boolean; erro?: string } | null
    if (error || !d?.ok) { setErro(error ? erroAmigavel(error) : 'Não consegui excluir o lançamento.'); return }
    await carregarSerie(); await carregarResumo()
  }

  return <Modal titulo="Séries de índice" onClose={onClose} larga>
    <div style={{ fontSize: 12.5, color: C.txm, marginBottom: 12 }}>
      Carregue o número-índice de cada mês (INCC-M, CUB-SC, IGP-M, IPCA). As permutas indexadas usam esses números para converter o contrato em unidades do índice.
    </div>
    <Grid>
      {empresas.length > 1 && (
        <Campo chave="hub.permutas.empresa" rot="Empresa">
          <select style={inp} value={companyId} onChange={e => setCompanyId(e.target.value)}>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select>
        </Campo>
      )}
      <Campo chave="ge.permutas.indices.indice" rot="Índice">
        <input style={inp} list="indices-preset" value={indice} onChange={e => setIndice(e.target.value)} placeholder="CUB-SC" />
        <datalist id="indices-preset">{INDICES_PRESET.map(i => <option key={i} value={i} />)}</datalist>
      </Campo>
    </Grid>

    {/* chips dos índices já carregados nesta empresa */}
    {resumo.length > 0 && (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '10px 0 4px' }}>
        {resumo.map(r => (
          <button key={r.indice} type="button" onClick={() => setIndice(r.indice)}
            style={chip(indice.trim().toUpperCase() === r.indice.toUpperCase())}>
            {r.indice} · {r.lancamentos}
          </button>
        ))}
      </div>
    )}

    {/* formulário de lançamento do mês */}
    <div style={{ background: C.bg, border: `0.5px solid ${C.bd}`, borderRadius: 12, padding: 12, margin: '12px 0' }}>
      <Grid>
        <Campo chave="ge.permutas.indices.competencia" rot="Competência (mês)"><input style={inp} type="month" value={f.competencia} onChange={e => setF(p => ({ ...p, competencia: e.target.value }))} /></Campo>
        <Campo chave="ge.permutas.indices.numero" rot="Número-índice"><input style={inp} type="text" inputMode="decimal" value={f.numero} onChange={e => setF(p => ({ ...p, numero: e.target.value }))} placeholder="2.950,34" /></Campo>
        <Campo chave="ge.permutas.indices.fonte" rot="Fonte"><input style={inp} value={f.fonte} onChange={e => setF(p => ({ ...p, fonte: e.target.value }))} placeholder="Sinduscon-SC" /></Campo>
        <Campo chave="ge.permutas.indices.obs" rot="Observação"><input style={inp} value={f.obs} onChange={e => setF(p => ({ ...p, obs: e.target.value }))} placeholder="opcional" /></Campo>
      </Grid>
      {confirmar && (
        <div style={{ background: '#FFF7E8', border: `1px solid ${C.gold}`, borderRadius: 10, padding: '8px 10px', fontSize: 12.5, color: C.tx, marginTop: 10 }}>
          {confirmar}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button type="button" onClick={() => setConfirmar(null)} style={btnGhost}>Revisar</button>
            <button type="button" onClick={() => void lancar(true)} disabled={salvando} style={{ ...btnGold, background: C.verm }}>Lançar mesmo assim</button>
          </div>
        </div>
      )}
      {erro && <div style={{ color: C.verm, fontSize: 12, marginTop: 8 }}>{erro}</div>}
      {!confirmar && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button type="button" onClick={() => void lancar(false)} disabled={salvando} style={btnGold}>{salvando ? 'Lançando…' : 'Lançar índice do mês'}</button>
            <AjudaCampo chave="ge.permutas.indices.lancar" rota={ROTA} />
          </span>
        </div>
      )}
    </div>

    {/* série do índice selecionado */}
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: C.txm, marginBottom: 6 }}>Série de {indice || '—'}<AjudaCampo chave="ge.permutas.indices.lista" rota={ROTA} /></div>
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
        <thead><tr style={{ background: C.bg }}>
          <th style={thL}>Competência</th><th style={thR}>Número-índice</th>
          <th style={thR}><span style={{ display: 'inline-flex', alignItems: 'center' }}>Variação<AjudaCampo chave="ge.permutas.indices.variacao" rota={ROTA} /></span></th>
          <th style={thL}>Fonte</th><th style={{ ...thR, width: 60 }}>Ações</th>
        </tr></thead>
        <tbody>
          {serie.map(s => (
            <tr key={s.id} style={{ borderTop: `0.5px solid ${C.bd}` }}>
              <td style={{ ...tdL, textTransform: 'capitalize' }}>{mesPt(s.competencia)}</td>
              <td style={tdR}>{num3(s.numero_indice)}</td>
              <td style={{ ...tdR, color: s.variacao == null ? C.txd : s.variacao >= 0 ? C.verde : C.verm }}>{s.variacao == null ? '—' : pct(s.variacao)}</td>
              <td style={{ ...tdL, color: C.txm }}>{s.fonte ?? '—'}</td>
              <td style={{ ...tdR }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                  <button type="button" title="Excluir lançamento" onClick={() => void excluir(s.id)} disabled={excluindo === s.id} style={{ border: 'none', background: 'transparent', color: C.verm, cursor: excluindo === s.id ? 'wait' : 'pointer', fontSize: 13, fontWeight: 700, padding: '0 2px' }}>{excluindo === s.id ? '…' : '×'}</button>
                  <AjudaCampo chave="ge.permutas.indices.excluir" rota={ROTA} />
                </span>
              </td>
            </tr>
          ))}
          {!carregando && serie.length === 0 && <tr><td colSpan={5} style={{ padding: 18, textAlign: 'center', color: C.txm }}>Nenhum número lançado para {indice || 'este índice'} ainda.</td></tr>}
          {carregando && <tr><td colSpan={5} style={{ padding: 14, textAlign: 'center', color: C.txm }}>Carregando…</td></tr>}
        </tbody>
      </table>
    </div>
  </Modal>
}

// Fatia 7 (parte 2) — Conferir / importar a planilha atual do fichário.
// O usuário cola a planilha da construtora (texto das células do Excel/Sheets). O sistema reconhece
// as colunas, mostra a prévia e um relatório de divergências (soma das linhas × total declarado ×
// o que o sistema já tem) e importa os abatimentos reconhecidos pela RPC guardada fn_permuta_movimento_add
// (o sistema recalcula as unidades pela cotação do índice de cada data — é como o fichário fecha).
type LinhaImp = { n: number; dataISO: string | null; competenciaISO: string | null; tipo: string; valor: number | null; nota: string | null; unidades: number | null; ok: boolean; erro: string | null }
const MESES_ABR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
function parseDataBR(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/) // yyyy-mm-dd
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/) // dd/mm/yyyy
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }
  m = s.match(/^(\d{1,2})[/.-](\d{4})$/) // mm/yyyy
  if (m) return `${m[2]}-${m[1].padStart(2, '0')}-01`
  m = s.match(/^([a-zç]{3,})[/.\- ](\d{2,4})$/i) // mmm/yyyy
  if (m) { const idx = MESES_ABR.indexOf(semAcento(m[1]).slice(0, 3)); if (idx >= 0) { const y = m[2].length === 2 ? '20' + m[2] : m[2]; return `${y}-${String(idx + 1).padStart(2, '0')}-01` } }
  return null
}
const primeiroDoMes = (iso: string) => iso.slice(0, 8) + '01'
function parseTipoImp(raw: string): string {
  const s = semAcento(raw)
  if (!s) return 'dinheiro'
  if (/(servic|medic)/.test(s)) return 'servico'
  if (/(material|mercadoria|insumo)/.test(s)) return 'material'
  if (/(imovel|apto|apartamento|unidade|terreno)/.test(s)) return 'imovel'
  return 'dinheiro' // dinheiro, pix, ted, especie, deposito, etc.
}
function parseNumImp(raw: string): number | null {
  const s = (raw ?? '').replace(/r\$/i, '').replace(/[^0-9,.-]/g, '').trim()
  if (!s) return null
  const v = parseNumBR(s)
  return v == null || Number.isNaN(v) ? null : v
}
function parseLinhasFichario(texto: string): LinhaImp[] {
  const linhas = texto.split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim().length > 0)
  if (linhas.length === 0) return []
  const sep = (l: string) => l.includes('\t') ? l.split('\t') : (l.includes(';') ? l.split(';') : l.split('\t'))
  // detecta cabeçalho e mapeia colunas por palavra-chave; senão usa ordem fixa Data, Tipo, Valor, Nota, Unidades
  let idx = { data: 0, tipo: 1, valor: 2, nota: 3, unid: 4 }
  let inicio = 0
  const primeira = sep(linhas[0]).map(semAcento)
  const temCab = primeira.some(c => /(data|compet|mes|venc)/.test(c)) && primeira.some(c => /(valor|r\$|pago)/.test(c))
  if (temCab) {
    inicio = 1
    const achar = (re: RegExp, def: number) => { const i = primeira.findIndex(c => re.test(c)); return i >= 0 ? i : def }
    idx = { data: achar(/(data|compet|mes|venc)/, 0), tipo: achar(/tipo/, 1), valor: achar(/(valor|r\$|pago)/, 2), nota: achar(/(nota|nf|doc)/, 3), unid: achar(/(unidad|un\b|cota)/, 4) }
  }
  const out: LinhaImp[] = []
  for (let i = inicio; i < linhas.length; i++) {
    const cols = sep(linhas[i]).map(c => c.trim())
    const n = i + 1
    const dataISO = parseDataBR(cols[idx.data] ?? '')
    const valor = parseNumImp(cols[idx.valor] ?? '')
    const tipo = parseTipoImp(cols[idx.tipo] ?? '')
    const nota = (cols[idx.nota] ?? '').trim() || null
    const unidades = idx.unid < cols.length ? parseNumImp(cols[idx.unid] ?? '') : null
    let erro: string | null = null
    if (!dataISO) erro = 'data não reconhecida'
    else if (valor == null || valor <= 0) erro = 'valor não reconhecido'
    out.push({ n, dataISO, competenciaISO: dataISO ? primeiroDoMes(dataISO) : null, tipo, valor, nota, unidades, ok: erro == null, erro })
  }
  return out
}
function ConferirPlanilha({ permutaId, cab, onImportado }: { permutaId: string; cab: ExtCab; onImportado: () => void }) {
  const [aberto, setAberto] = useState(false)
  const [texto, setTexto] = useState('')
  const [totalDecl, setTotalDecl] = useState('')
  const [importando, setImportando] = useState(false)
  const [resultado, setResultado] = useState<{ criados: number; falhas: { n: number; erro: string }[] } | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const linhas = useMemo(() => parseLinhasFichario(texto), [texto])
  const reconhecidas = linhas.filter(l => l.ok)
  const comErro = linhas.filter(l => !l.ok)
  const somaValor = reconhecidas.reduce((a, l) => a + (l.valor ?? 0), 0)
  const comUnid = reconhecidas.filter(l => l.unidades != null)
  const somaUnid = comUnid.reduce((a, l) => a + (l.unidades ?? 0), 0)
  const totalDeclNum = parseNumImp(totalDecl)
  const difDecl = totalDeclNum != null && comUnid.length > 0 ? somaUnid - totalDeclNum : null
  const naoFecha = difDecl != null && Math.abs(difDecl) > 0.000001
  const importar = async () => {
    if (reconhecidas.length === 0) return
    setImportando(true); setErro(null); setResultado(null)
    const falhas: { n: number; erro: string }[] = []
    let criados = 0
    for (const l of reconhecidas) {
      const { data, error } = await supabase.rpc('fn_permuta_movimento_add', {
        p_permuta_id: permutaId, p_tipo: l.tipo, p_competencia: l.competenciaISO, p_valor: l.valor,
        p_data: l.dataISO, p_num_nota: l.nota, p_cnpj_emissor: null,
      })
      const d = data as { ok: boolean; erro?: string } | null
      if (error || !d?.ok) falhas.push({ n: l.n, erro: error ? erroAmigavel(error) : (d?.erro ?? 'não lançou') })
      else criados++
    }
    setImportando(false); setResultado({ criados, falhas })
    if (criados > 0) onImportado()
  }
  return <div style={{ marginTop: 18 }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: aberto ? 10 : 0 }}>
      <button type="button" onClick={() => setAberto(a => !a)} style={{ ...btnGhostHdr, fontSize: 12 }}>
        {aberto ? '▾' : '▸'} Conferir / importar planilha<AjudaCampo chave="ge.permutas.importar.abrir" rota={ROTA} />
      </button>
    </div>
    {aberto && <div style={{ background: C.bg, border: `0.5px solid ${C.bd}`, borderRadius: 12, padding: '12px 14px' }}>
      <Campo chave="ge.permutas.importar.colar" rot="Planilha (cole do Excel/Sheets)">
        <textarea value={texto} onChange={e => { setTexto(e.target.value); setResultado(null) }} rows={5}
          placeholder={'Data\tTipo\tValor\tNota\tUnidades\n15/03/2025\tMaterial\t12.500,00\tNF 1234\t9,604231'}
          style={{ ...inp, width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12, resize: 'vertical', whiteSpace: 'pre' }} />
      </Campo>
      <div style={{ fontSize: 11.5, color: C.txm, margin: '2px 0 10px' }}>Colunas reconhecidas: <strong>Data</strong>, Tipo, <strong>Valor</strong>, Nota e (opcional) Unidades. Separe por tabulação (cópia do Excel) ou ponto-e-vírgula. A 1ª linha pode ser o cabeçalho.</div>
      {linhas.length > 0 && <>
        <div style={{ overflowX: 'auto', marginBottom: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead><tr style={{ background: C.card }}>
              <th style={thL}>#</th><th style={thL}>Data</th><th style={thL}>Tipo</th><th style={thR}>Valor</th><th style={thL}>Nota</th><th style={thR}>Un. (planilha)</th><th style={thL}>Situação</th>
            </tr></thead>
            <tbody>
              {linhas.map(l => (
                <tr key={l.n} style={{ borderTop: `0.5px solid ${C.bd}`, background: l.ok ? 'transparent' : '#FBF2F2' }}>
                  <td style={tdL}>{l.n}</td>
                  <td style={tdL}>{l.dataISO ? diaPt(l.dataISO) : '—'}</td>
                  <td style={tdL}>{TIPO_MOV.find(t => t.v === l.tipo)?.l ?? l.tipo}</td>
                  <td style={tdR}>{brl(l.valor)}</td>
                  <td style={tdL}>{l.nota ?? '—'}</td>
                  <td style={tdR}>{l.unidades != null ? num3(l.unidades) : '—'}</td>
                  <td style={tdL}>{l.ok ? <span style={{ color: C.verde }}>reconhecida</span> : <span style={{ color: C.verm }}>{l.erro}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Relatório de divergências */}
        <div data-ajuda="ge.permutas.importar.divergencia" style={{ background: C.card, border: `0.5px solid ${C.bd}`, borderRadius: 10, padding: '10px 12px', marginBottom: 10 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11, color: C.txm, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 6 }}>Relatório de divergências<AjudaCampo chave="ge.permutas.importar.divergencia" rota={ROTA} /></div>
          <div style={{ fontSize: 12.5, display: 'flex', flexWrap: 'wrap', gap: '4px 20px' }}>
            <span>Reconhecidas <strong style={{ color: C.tx }}>{reconhecidas.length}</strong>{comErro.length > 0 ? <span style={{ color: C.verm }}> · com erro {comErro.length}</span> : null}</span>
            <span>Soma dos valores <strong style={{ color: C.tx }}>{brl(somaValor)}</strong></span>
            {comUnid.length > 0 ? <span>Soma das unidades <strong style={{ color: C.tx, fontVariantNumeric: 'tabular-nums' }}>{num3(somaUnid)}</strong> un. <span style={{ color: C.txm }}>({comUnid.length} linha{comUnid.length > 1 ? 's' : ''})</span></span> : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0 4px', flexWrap: 'wrap' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 11.5, color: C.txm }}>Total em unidades declarado na planilha<AjudaCampo chave="ge.permutas.importar.total_declarado" rota={ROTA} /></span>
            <input value={totalDecl} onChange={e => setTotalDecl(e.target.value)} placeholder="opcional, ex.: 293,785013" style={{ ...inp, width: 180, fontSize: 12 }} />
          </div>
          {difDecl != null && (naoFecha
            ? <div style={{ fontSize: 12.5, color: C.verm }}>A soma das linhas ({num3(somaUnid)} un.) <strong>não fecha</strong> com o total declarado ({num3(totalDeclNum)} un.): diferença <strong>{num3(Math.abs(difDecl))}</strong> un.</div>
            : <div style={{ fontSize: 12.5, color: C.verde }}>A soma das unidades das linhas fecha com o total declarado.</div>)}
          {cab.unidades_pagas != null && <div style={{ fontSize: 12, color: C.txm, marginTop: 4 }}>O sistema já tem <strong style={{ color: C.tx }}>{num3(cab.unidades_pagas)}</strong> un. pagas nesta permuta{cab.saldo_unidades != null ? <> · saldo <strong style={{ color: C.tx }}>{num3(cab.saldo_unidades)}</strong> un.</> : null}. Ao importar, as unidades de cada linha são recalculadas pela cotação do índice da data.</div>}
        </div>
        {erro && <div style={{ color: C.verm, fontSize: 12, marginBottom: 8 }}>{erro}</div>}
        {resultado && <div style={{ fontSize: 12.5, marginBottom: 8, color: resultado.falhas.length > 0 ? C.verm : C.verde }}>
          Importados <strong>{resultado.criados}</strong> abatimento{resultado.criados === 1 ? '' : 's'}.{resultado.falhas.length > 0 ? ` ${resultado.falhas.length} não entraram (linhas ${resultado.falhas.map(f => f.n).join(', ')}).` : ' Confira no extrato acima.'}
        </div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={() => void importar()} disabled={importando || reconhecidas.length === 0} style={{ ...btnGold, opacity: (importando || reconhecidas.length === 0) ? 0.5 : 1 }}>
            {importando ? 'Importando…' : `Importar ${reconhecidas.length} abatimento${reconhecidas.length === 1 ? '' : 's'} reconhecido${reconhecidas.length === 1 ? '' : 's'}`}<AjudaCampo chave="ge.permutas.importar.confirmar" rota={ROTA} />
          </button>
        </div>
      </>}
    </div>}
  </div>
}

function Modal({ titulo, onClose, children, larga }: { titulo: string; onClose: () => void; children: React.ReactNode; larga?: boolean }) {
  return <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '5vh 16px', zIndex: 60, overflowY: 'auto' }}>
    <div onClick={e => e.stopPropagation()} style={{ background: C.card, borderRadius: 16, width: larga ? 640 : 560, maxWidth: '100%', padding: 18, boxShadow: '0 12px 40px rgba(0,0,0,0.2)' }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><strong style={{ fontSize: 16, color: C.tx }}>{titulo}</strong><span style={{ flex: 1 }} /><button type="button" onClick={onClose} style={{ border: 'none', background: 'transparent', fontSize: 20, color: C.txm, cursor: 'pointer' }}>×</button></div>
      {children}
    </div>
  </div>
}
function Grid({ children }: { children: React.ReactNode }) { return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>{children}</div> }
function Campo({ chave, rot, children }: { chave: string; rot: string; children: React.ReactNode; 'data-ajuda'?: string }) {
  return <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}><span style={{ fontSize: 11.5, color: C.txm, display: 'inline-flex', alignItems: 'center' }}>{rot}<AjudaCampo chave={chave} rota={ROTA} /></span>{children}</label>
}

const chip = (on: boolean, cons?: boolean): React.CSSProperties => ({ fontSize: 12, fontWeight: 700, padding: '5px 12px', borderRadius: 999, cursor: 'pointer', border: `0.5px solid ${on ? (cons ? C.gold : C.tx) : C.bd}`, background: on ? (cons ? C.gold : C.tx) : '#fff', color: on ? '#fff' : C.txm })
const pill = (on: boolean): React.CSSProperties => ({ fontSize: 12, fontWeight: 700, padding: '5px 12px', borderRadius: 999, cursor: 'pointer', border: 'none', background: on ? C.gold : 'transparent', color: on ? '#fff' : C.txm })
const btnGold: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', fontSize: 13, fontWeight: 700, padding: '7px 14px', borderRadius: 10, border: 'none', background: C.gold, color: '#fff', cursor: 'pointer' }
const btnGhostHdr: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', fontSize: 13, fontWeight: 700, padding: '7px 14px', borderRadius: 10, border: `0.5px solid ${C.bd}`, background: '#fff', color: C.tx, cursor: 'pointer' }
const btnGhost: React.CSSProperties = { fontSize: 13, fontWeight: 600, padding: '7px 14px', borderRadius: 10, border: `0.5px solid ${C.bd}`, background: '#fff', color: C.txm, cursor: 'pointer' }
const btnMini = (cor: string): React.CSSProperties => ({ fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 8, border: `0.5px solid ${cor}`, background: '#fff', color: cor, cursor: 'pointer' })
const inp: React.CSSProperties = { fontSize: 13, padding: '7px 10px', borderRadius: 8, border: `0.5px solid ${C.bd}`, background: '#fff', color: C.tx, width: '100%', boxSizing: 'border-box' }
const thL: React.CSSProperties = { textAlign: 'left', padding: '8px 12px', fontSize: 11, fontWeight: 700, color: C.txm, whiteSpace: 'nowrap' }
const thR: React.CSSProperties = { ...thL, textAlign: 'right' }
const tdL: React.CSSProperties = { textAlign: 'left', padding: '9px 12px', verticalAlign: 'top' }
const tdR: React.CSSProperties = { ...tdL, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }
