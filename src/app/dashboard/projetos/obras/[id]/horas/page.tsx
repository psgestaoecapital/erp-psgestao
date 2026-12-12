'use client'

// HB1 · Lançar horas na obra — grava pelas funções da #2687 (fn_obra_mao_obra_apontar / _excluir), fonte única do custo de MO por obra.
// Incluir e excluir (exclusão lógica, com confirmação); o custo entra sozinho no Resultado por obra.
import { use, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { parseNumBR } from '@/lib/num'
import { ehUuid, erroAmigavel } from '@/lib/erroAmigavel'
import { comPrazo, MSG_CARREGAMENTO_FALHOU } from '@/lib/comPrazo'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'

const ESP = '#3D2314', BG = '#FAF7F2', GOLD = '#C8941A', LINE = '#E7DECF', MUT = 'rgba(61,35,20,0.55)', VERM = '#B91C1C'
// RD-95: a ajuda "?" é carregada por rota (fn_ajuda_campo_listar filtra rota exata). Esta tela é rota dinâmica
// (/obras/[id]/horas); usePathname() traria o UUID real, que nunca casa com a linha de ajuda. Fixamos a rota no
// padrão [id] (igual às telas irmãs subempreiteiros/revisões), onde as 9 chaves projetos.horas_obra.* estão gravadas.
const ROTA = '/dashboard/projetos/obras/[id]/horas'
// Moeda com centavos (padrão das telas irmãs de obra: Obras lista e Resultado) — R$ 100,00
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

type Funcao = { id: string; nome: string; custo_hora_manual: number | null }
type Membro = { id: string; nome_pessoa: string; funcao_mao_obra_id: string | null; custo_hora: number | null }
type Apont = { id: string; data: string; funcao_id: string | null; membro_id: string | null; descricao: string | null; horas: number; custo_hora: number; valor: number }

const hoje = () => new Date().toISOString().slice(0, 10)

export default function LancarHorasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { companyIds } = useCompanyIds()
  const [funcoes, setFuncoes] = useState<Funcao[]>([])
  const [membros, setMembros] = useState<Membro[]>([])
  const [itens, setItens] = useState<Apont[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [f, setF] = useState({ data: hoje(), funcao_id: '', membro_id: '', descricao: '', horas: '', custo_hora: '' })
  // RD-98 p2 · editar um lançamento sem excluir e relançar. `ed` = lançamento em edição; `ef` = o form.
  const [ed, setEd] = useState<Apont | null>(null)
  const [ef, setEf] = useState({ data: hoje(), funcao_id: '', membro_id: '', descricao: '', horas: '', custo_hora: '' })
  const [salvandoEd, setSalvandoEd] = useState(false)
  // RD-106: confirmação de exclusão sempre em modal do padrão PS (nunca window.confirm do navegador).
  const [confirmar, setConfirmar] = useState<Apont | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  const carregar = useCallback(async () => {
    if (!companyIds?.length) { setLoading(false); return }
    if (!ehUuid(id)) { setLoading(false); setErro('Obra não encontrada. Abra pela lista de obras.'); return }
    setLoading(true); setErro('')
    try {
      const [a, b, c] = await Promise.all([
        comPrazo(async () => await supabase.from('projetos_obra_mao_obra_apontamento')
          .select('id,data,funcao_id,membro_id,descricao,horas,custo_hora,valor').eq('obra_id', id).is('excluido_em', null).order('data', { ascending: false }),
          { ms: 8000, tentativas: 1, label: 'apontamentos' }),
        comPrazo(async () => await supabase.from('erp_funcao_mao_obra').select('id,nome,custo_hora_manual').in('company_id', companyIds).eq('ativo', true).order('nome'),
          { ms: 8000, tentativas: 1, label: 'funcoes' }),
        comPrazo(async () => await supabase.from('projetos_equipe_membro').select('id,nome_pessoa,funcao_mao_obra_id,custo_hora').in('company_id', companyIds).order('nome_pessoa'),
          { ms: 8000, tentativas: 1, label: 'membros' }),
      ])
      if (a.error) { setErro(erroAmigavel(a.error, 'Não foi possível carregar os lançamentos. Tente de novo.')); return }
      setItens((a.data ?? []) as Apont[]); setFuncoes((b.data ?? []) as Funcao[]); setMembros((c.data ?? []) as Membro[])
    } catch { setErro(MSG_CARREGAMENTO_FALHOU) } finally { setLoading(false) }
  }, [companyIds, id])
  useEffect(() => { carregar() }, [carregar])

  const escolherFuncao = (fid: string) => {
    const fn = funcoes.find(x => x.id === fid)
    setF(p => ({ ...p, funcao_id: fid, custo_hora: fn?.custo_hora_manual != null && !p.custo_hora ? numeroParaMoeda(fn.custo_hora_manual) : p.custo_hora }))
  }
  // Ponto por pessoa: ao escolher o colaborador, traz a função e o custo da hora dele (só preenche o que ainda está vazio).
  const escolherMembro = (mid: string) => {
    const m = membros.find(x => x.id === mid)
    setF(p => ({
      ...p,
      membro_id: mid,
      funcao_id: m?.funcao_mao_obra_id && !p.funcao_id ? m.funcao_mao_obra_id : p.funcao_id,
      custo_hora: m?.custo_hora != null && !p.custo_hora ? numeroParaMoeda(m.custo_hora) : p.custo_hora,
    }))
  }

  const lancar = async (e: React.FormEvent) => {
    e.preventDefault(); setErro('')
    const horas = (parseNumBR(f.horas) ?? NaN), custo = moedaParaNumero(f.custo_hora) // #6874: custo/hora mascarado (R$)
    if (!(horas > 0)) { setErro('Informe as horas trabalhadas (maior que zero).'); return }
    if (custo == null || custo < 0) { setErro('Informe o custo da hora.'); return }
    setSalvando(true)
    const { error } = await supabase.rpc('fn_obra_mao_obra_apontar', { p_obra_id: id, p_dados: { data: f.data, funcao_id: f.funcao_id, membro_id: f.membro_id, descricao: f.descricao || null, horas, custo_hora: custo } })
    setSalvando(false)
    if (error) { setErro(erroAmigavel(error)); return }
    setF({ data: f.data, funcao_id: f.funcao_id, membro_id: f.membro_id, descricao: '', horas: '', custo_hora: f.custo_hora })
    carregar()
  }

  const excluir = async () => {
    const a = confirmar
    if (!a) return
    setExcluindo(true); setErro('')
    const { error } = await supabase.rpc('fn_obra_mao_obra_excluir', { p_id: a.id })
    setExcluindo(false)
    if (error) { setErro(erroAmigavel(error)); return }
    setConfirmar(null)
    carregar()
  }

  // RD-98 p2 · abre o editor pré-preenchido com o lançamento (horas/custo em número simples).
  const abrirEditar = (a: Apont) => {
    setErro('')
    setEf({
      data: (a.data ?? hoje()).slice(0, 10),
      funcao_id: a.funcao_id ?? '',
      membro_id: a.membro_id ?? '',
      descricao: a.descricao ?? '',
      horas: String(a.horas ?? ''),
      custo_hora: numeroParaMoeda(a.custo_hora),
    })
    setEd(a)
  }
  const salvarEditar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ed) return
    setErro('')
    const horas = (parseNumBR(ef.horas) ?? NaN), custo = moedaParaNumero(ef.custo_hora) // #6874: custo/hora mascarado (R$)
    if (!(horas > 0)) { setErro('Informe as horas trabalhadas (maior que zero).'); return }
    if (custo == null || custo < 0) { setErro('Informe o custo da hora.'); return }
    setSalvandoEd(true)
    const { error } = await supabase.rpc('fn_obra_mao_obra_editar', {
      p_id: ed.id,
      p_dados: { data: ef.data, funcao_id: ef.funcao_id, membro_id: ef.membro_id, descricao: ef.descricao || null, horas, custo_hora: custo },
    })
    setSalvandoEd(false)
    if (error) { setErro(erroAmigavel(error)); return }
    setEd(null)
    carregar()
  }

  const total = itens.reduce((s, a) => s + Number(a.valor ?? 0), 0)
  const nomeFn = (fid: string | null) => funcoes.find(x => x.id === fid)?.nome ?? '—'
  const nomeMembro = (mid: string | null) => membros.find(x => x.id === mid)?.nome_pessoa ?? '—'
  const inp: React.CSSProperties = { padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, background: '#fff', fontSize: 14, width: '100%', boxSizing: 'border-box' }
  const lab: React.CSSProperties = { fontSize: 12, color: MUT, fontWeight: 600, display: 'block', marginBottom: 4 }

  return (
    <div style={{ background: BG, minHeight: '100vh', padding: 16, color: ESP }}>
      <div style={{ maxWidth: 900, margin: '0 auto' }}>
        <Link href={`/dashboard/projetos/obras/${id}/cockpit?area=hub`} style={{ color: GOLD, fontSize: 13 }}>← Cockpit da obra</Link>
        <h1 style={{ fontSize: 22, margin: '8px 0 4px' }}>Lançar horas na obra</h1>
        <p style={{ fontSize: 13, color: MUT, margin: '0 0 12px' }}>Cada lançamento vira custo de mão de obra e aparece no Resultado por obra.</p>

        <form onSubmit={lancar} data-testid="horas-form" style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 12, display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
          <div><label style={lab}>Data</label>
            <input type="date" value={f.data} onChange={e => setF({ ...f, data: e.target.value })} style={inp} data-testid="horas-data" /> <AjudaCampo chave="projetos.horas_obra.data" rota={ROTA} /></div>
          <div><label style={lab}>Função</label>
            <AjudaCampo chave="projetos.horas_obra.funcao" rota={ROTA} /> <select value={f.funcao_id} onChange={e => escolherFuncao(e.target.value)} style={inp} data-testid="horas-funcao">
              <option value="">Sem função</option>{funcoes.map(x => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></div>
          <div><label style={lab}>Colaborador</label>
            <AjudaCampo chave="projetos.horas_obra.membro" rota={ROTA} /> <select value={f.membro_id} onChange={e => escolherMembro(e.target.value)} style={inp} data-testid="horas-membro">
              <option value="">Sem colaborador</option>{membros.map(x => <option key={x.id} value={x.id}>{x.nome_pessoa}</option>)}</select>
            {!loading && membros.length === 0 && <div style={{ fontSize: 11.5, color: MUT, marginTop: 4, lineHeight: 1.4 }} data-testid="horas-membro-vazio">Nenhum colaborador cadastrado ainda. <Link href="/dashboard/projetos/mao-obra" style={{ color: GOLD, fontWeight: 600 }}>Cadastre a equipe em Mão de obra › Equipes</Link> para apontar as horas por pessoa.</div>}</div>
          <div><label style={lab}>Horas</label>
            <input inputMode="decimal" value={f.horas} onChange={e => setF({ ...f, horas: e.target.value })} style={inp} data-testid="horas-horas" /> <AjudaCampo chave="projetos.horas_obra.horas" rota={ROTA} /></div>
          <div><label style={lab}>Custo da hora (R$)</label>
            <CampoMoeda value={f.custo_hora} onChange={v => setF({ ...f, custo_hora: v })} style={inp} testId="horas-custo" placeholder="R$ 0,00" /> <AjudaCampo chave="projetos.horas_obra.custo_hora" rota={ROTA} /></div>
          <div style={{ gridColumn: '1 / -1' }}><label style={lab}>O que foi feito</label>
            <input value={f.descricao} onChange={e => setF({ ...f, descricao: e.target.value })} style={inp} data-testid="horas-descricao" /> <AjudaCampo chave="projetos.horas_obra.descricao" rota={ROTA} /></div>
          <div><button type="submit" disabled={salvando} data-testid="horas-lancar" style={{ padding: '9px 16px', background: ESP, color: '#fff', border: 0, borderRadius: 8, fontWeight: 600 }}>{salvando ? 'Lançando…' : 'Lançar horas'}</button>
            <AjudaCampo chave="projetos.horas_obra.lancar" rota={ROTA} /></div>
        </form>

        {erro && <p role="alert" style={{ color: VERM }}>{erro}</p>}
        {loading && <p data-testid="horas-carregando">Carregando…</p>}
        {!loading && itens.length === 0 && <p data-testid="horas-vazio">Nenhuma hora lançada ainda. Preencha o formulário acima: o custo aparece no Resultado por obra.</p>}
        {!loading && itens.length > 0 && (
          <div style={{ overflowX: 'auto', background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12, marginTop: 12 }}>
            <table data-testid="horas-tabela" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead><tr style={{ borderBottom: `1px solid ${LINE}`, color: MUT, textAlign: 'left' }}>
                <th style={{ padding: 8 }}>Data</th><th style={{ padding: 8 }}>Função</th><th style={{ padding: 8 }}>Colaborador</th><th style={{ padding: 8 }}>Atividade</th>
                <th style={{ padding: 8, textAlign: 'right' }}>Horas</th><th style={{ padding: 8, textAlign: 'right' }}>R$/h</th><th style={{ padding: 8, textAlign: 'right' }}>Custo</th><th /></tr></thead>
              <tbody>
                {itens.map(a => (
                  <tr key={a.id} style={{ borderBottom: `1px solid ${LINE}` }}>
                    <td style={{ padding: 8 }}>{a.data}</td><td style={{ padding: 8 }}>{nomeFn(a.funcao_id)}</td><td style={{ padding: 8 }} data-testid="horas-col-membro">{nomeMembro(a.membro_id)}</td><td style={{ padding: 8 }}>{a.descricao ?? ''}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{a.horas}</td><td style={{ padding: 8, textAlign: 'right' }}>{brl(Number(a.custo_hora))}</td>
                    <td style={{ padding: 8, textAlign: 'right' }}>{brl(Number(a.valor))}</td>
                    <td style={{ padding: 8 }}>
                      <span style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                        <button onClick={() => abrirEditar(a)} data-testid="horas-editar" style={{ color: ESP, background: 'none', border: 0, cursor: 'pointer' }}>Editar <AjudaCampo chave="projetos.horas_obra.editar" rota={ROTA} /></button>
                        <button onClick={() => setConfirmar(a)} data-testid="horas-excluir" style={{ color: VERM, background: 'none', border: 0, cursor: 'pointer' }}>Excluir <AjudaCampo chave="projetos.horas_obra.excluir" rota={ROTA} /></button>
                      </span>
                    </td>
                  </tr>))}
                <tr style={{ fontWeight: 700 }}><td colSpan={6} style={{ padding: 8 }}>Total de mão de obra <AjudaCampo chave="projetos.horas_obra.total" rota={ROTA} /></td><td style={{ padding: 8, textAlign: 'right' }} data-testid="horas-total">{brl(total)}</td><td /></tr>
              </tbody>
            </table>
          </div>)}
      </div>

      {ed && (
        <div role="dialog" aria-label="Editar lançamento de horas" onClick={() => !salvandoEd && setEd(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 80, padding: 16 }}>
          <form onSubmit={salvarEditar} onClick={e => e.stopPropagation()} data-testid="horas-editar-form"
            style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 16, width: '100%', maxWidth: 460, display: 'grid', gap: 10 }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>Editar lançamento de horas</div>
            <div><label style={lab}>Data</label>
              <input type="date" value={ef.data} onChange={e => setEf({ ...ef, data: e.target.value })} style={inp} data-testid="horas-editar-data" /> <AjudaCampo chave="projetos.horas_obra.data" rota={ROTA} /></div>
            <div><label style={lab}>Função</label>
              <AjudaCampo chave="projetos.horas_obra.funcao" rota={ROTA} /> <select value={ef.funcao_id} onChange={e => setEf({ ...ef, funcao_id: e.target.value })} style={inp} data-testid="horas-editar-funcao">
                <option value="">Sem função</option>{funcoes.map(x => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></div>
            <div><label style={lab}>Colaborador</label>
              <AjudaCampo chave="projetos.horas_obra.membro" rota={ROTA} /> <select value={ef.membro_id} onChange={e => setEf({ ...ef, membro_id: e.target.value })} style={inp} data-testid="horas-editar-membro">
                <option value="">Sem colaborador</option>{membros.map(x => <option key={x.id} value={x.id}>{x.nome_pessoa}</option>)}</select>
              {membros.length === 0 && <div style={{ fontSize: 11.5, color: MUT, marginTop: 4, lineHeight: 1.4 }} data-testid="horas-editar-membro-vazio">Nenhum colaborador cadastrado. <Link href="/dashboard/projetos/mao-obra" style={{ color: GOLD, fontWeight: 600 }}>Cadastre em Mão de obra › Equipes</Link>.</div>}</div>
            <div><label style={lab}>Horas</label>
              <input inputMode="decimal" value={ef.horas} onChange={e => setEf({ ...ef, horas: e.target.value })} style={inp} data-testid="horas-editar-horas" /> <AjudaCampo chave="projetos.horas_obra.horas" rota={ROTA} /></div>
            <div><label style={lab}>Custo da hora (R$)</label>
              <CampoMoeda value={ef.custo_hora} onChange={v => setEf({ ...ef, custo_hora: v })} style={inp} testId="horas-editar-custo" placeholder="R$ 0,00" /> <AjudaCampo chave="projetos.horas_obra.custo_hora" rota={ROTA} /></div>
            <div><label style={lab}>O que foi feito</label>
              <input value={ef.descricao} onChange={e => setEf({ ...ef, descricao: e.target.value })} style={inp} data-testid="horas-editar-descricao" /> <AjudaCampo chave="projetos.horas_obra.descricao" rota={ROTA} /></div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button type="button" onClick={() => setEd(null)} disabled={salvandoEd} style={{ padding: '9px 16px', background: '#fff', color: ESP, border: `1px solid ${LINE}`, borderRadius: 8, cursor: 'pointer' }}>Cancelar</button>
              <button type="submit" disabled={salvandoEd} data-testid="horas-editar-salvar" style={{ padding: '9px 16px', background: ESP, color: '#fff', border: 0, borderRadius: 8, fontWeight: 600, cursor: salvandoEd ? 'wait' : 'pointer' }}>{salvandoEd ? 'Salvando…' : 'Salvar'}</button>
            </div>
          </form>
        </div>)}

      {confirmar && (
        <div role="dialog" aria-modal="true" aria-label="Excluir lançamento de horas" onClick={() => !excluindo && setConfirmar(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 80, padding: 16 }}
          data-testid="horas-excluir-modal">
          <div onClick={e => e.stopPropagation()}
            style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 14, padding: 20, width: '100%', maxWidth: 440, boxShadow: '0 20px 60px rgba(61,35,20,0.28)' }}>
            <div style={{ fontSize: 17, fontWeight: 700, color: ESP, marginBottom: 8 }}>
              Excluir o lançamento de {confirmar.horas} h em {confirmar.data}?
            </div>
            <div style={{ fontSize: 14, color: MUT, lineHeight: 1.5, marginBottom: 16 }}>
              O custo de {brl(Number(confirmar.valor))} sai do Resultado desta obra. A exclusão fica registrada na trilha de auditoria.
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setConfirmar(null)} disabled={excluindo} style={{ padding: '9px 16px', background: '#fff', color: ESP, border: `1px solid ${LINE}`, borderRadius: 8, cursor: 'pointer' }} data-testid="horas-excluir-voltar">Voltar</button>
              <button type="button" onClick={() => void excluir()} disabled={excluindo} style={{ padding: '9px 16px', background: VERM, color: '#fff', border: 0, borderRadius: 8, fontWeight: 600, cursor: excluindo ? 'wait' : 'pointer' }} data-testid="horas-excluir-confirmar">{excluindo ? 'Excluindo…' : 'Excluir lançamento'}</button>
            </div>
          </div>
        </div>)}
    </div>
  )
}
