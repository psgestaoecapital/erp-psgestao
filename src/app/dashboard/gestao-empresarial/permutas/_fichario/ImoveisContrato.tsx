'use client'
// Permutas · pedido da Tryo (CEO 11/12): "adicionar mais [imóveis] dentro do mesmo controle". Lista os imóveis do
// contrato (hub_permuta_unidade: apto, sala, box, lote) com incluir / editar / excluir (RD-98). Os abatimentos seguem
// no saldo do contrato inteiro (a Tryo não abate por apartamento). "Somar ao valor do contrato" soma o valor do imóvel
// na permuta; editar/excluir desfaz exatamente o que foi somado (fn_permuta_imovel_salvar / fn_permuta_imovel_excluir).
import { useCallback, useEffect, useState } from 'react'
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { ROTA, T, botao, brl, dataBr, textoErro } from './comum'

type Imovel = {
  id: string; edificio: string | null; unidade: string | null; vagas: string | null; area_privativa_m2: number | null
  valor: number | null; entrega_prevista: string | null; observacao: string | null; valor_somado_contrato: number | null
}
type Form = { id: string | null; edificio: string; unidade: string; vagas: string; area: string; valor: string; entrega: string; observacao: string; somar: boolean }
const VAZIO: Form = { id: null, edificio: '', unidade: '', vagas: '', area: '', valor: '', entrega: '', observacao: '', somar: true }

export function ImoveisContrato({ permutaId, recarregar, aoMudou }: { permutaId: string; recarregar: number; aoMudou: () => void }) {
  const [lista, setLista] = useState<Imovel[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [excluir, setExcluir] = useState<Imovel | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from('hub_permuta_unidade')
      .select('id, edificio, unidade, vagas, area_privativa_m2, valor, entrega_prevista, observacao, valor_somado_contrato')
      .eq('permuta_id', permutaId).is('deleted_at', null).order('criado_em')
    if (error) { setErro(erroAmigavel(error)); return }
    setErro(null); setLista((data as Imovel[]) ?? [])
  }, [permutaId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar, recarregar])

  const total = lista.reduce((s, i) => s + Number(i.valor ?? 0), 0)
  const mudou = () => { setForm(null); setExcluir(null); void carregar(); aoMudou() }

  return (
    <section data-testid="permutas-imoveis" style={{ border: `1px solid ${T.borda}`, borderRadius: T.raioCartao, background: T.superficie, padding: T.s4, marginBottom: T.s4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: T.s2, flexWrap: 'wrap', marginBottom: lista.length ? T.s3 : 0 }}>
        <Building2 size={16} aria-hidden style={{ color: T.destaque }} />
        <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: T.fsSm, fontWeight: 700, color: T.texto }}>
          Imóveis do contrato{lista.length ? ` · ${lista.length}` : ''}<AjudaCampo chave="ge.permutas.imoveis" rota={ROTA} />
        </span>
        {lista.length > 1 && <span style={{ fontSize: T.fsXs, color: T.suave }}>soma {brl(total)}</span>}
        <span style={{ flex: 1 }} />
        <span data-nao-imprimir style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => setForm({ ...VAZIO })} style={botao()} data-testid="permutas-imovel-incluir"><Plus size={16} aria-hidden />Incluir imóvel</button>
        </span>
      </div>
      {lista.length === 0 && !erro && <p style={{ margin: `${T.s2} 0 0`, fontSize: T.fsSm, color: T.suave }}>Nenhum imóvel listado. Se este contrato tem mais de um apartamento, sala ou box, inclua cada um aqui: os abatimentos continuam no mesmo saldo.</p>}
      {erro && <p role="alert" style={{ margin: `${T.s2} 0 0`, fontSize: T.fsSm, color: T.vermelho }}>{erro}</p>}
      {lista.length > 0 && (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {lista.map((i, n) => (
            <li key={i.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: `${T.s1} ${T.s3}`, padding: `${T.s2} 0`, borderTop: n ? `1px solid ${T.borda}` : 'none' }}>
              <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                <div style={{ fontSize: T.fsSm, fontWeight: 600, color: T.texto }}>{[i.edificio, i.unidade].filter(Boolean).join(' · ')}</div>
                <div style={{ fontSize: T.fsXs, color: T.suave }}>
                  {[i.vagas, i.area_privativa_m2 != null ? `${Number(i.area_privativa_m2).toLocaleString('pt-BR')} m²` : null,
                    i.entrega_prevista ? `entrega ${dataBr(i.entrega_prevista)}` : null,
                    Number(i.valor_somado_contrato ?? 0) > 0 ? 'somado ao contrato' : null].filter(Boolean).join(' · ') || '—'}
                </div>
              </div>
              <strong style={{ fontSize: T.fsSm, color: T.texto, fontVariantNumeric: 'tabular-nums' }}>{i.valor != null ? brl(i.valor) : '—'}</strong>
              <span data-nao-imprimir style={{ display: 'inline-flex', gap: T.s1 }}>
                <button type="button" aria-label="Editar imóvel" title="Editar imóvel" style={mini} data-testid="permutas-imovel-editar"
                  onClick={() => setForm({ id: i.id, edificio: i.edificio ?? '', unidade: i.unidade ?? '', vagas: i.vagas ?? '',
                    area: i.area_privativa_m2 != null ? String(i.area_privativa_m2).replace('.', ',') : '', valor: numeroParaMoeda(i.valor),
                    entrega: i.entrega_prevista ?? '', observacao: i.observacao ?? '', somar: Number(i.valor_somado_contrato ?? 0) > 0 })}>
                  <Pencil size={14} aria-hidden />Editar
                </button>
                <button type="button" aria-label="Excluir imóvel" title="Excluir imóvel" style={{ ...mini, color: T.vermelho }} onClick={() => setExcluir(i)} data-testid="permutas-imovel-excluir">
                  <Trash2 size={14} aria-hidden />Excluir
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {form && <FormImovel permutaId={permutaId} inicial={form} aoFechar={() => setForm(null)} aoSalvar={mudou} />}
      {excluir && <ExcluirImovel imovel={excluir} aoFechar={() => setExcluir(null)} aoExcluir={mudou} />}
    </section>
  )
}

function FormImovel({ permutaId, inicial, aoFechar, aoSalvar }: { permutaId: string; inicial: Form; aoFechar: () => void; aoSalvar: () => void }) {
  const [f, setF] = useState<Form>(inicial)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const salvar = async () => {
    if (!f.edificio.trim() && !f.unidade.trim()) { setErro('Preencha o edifício ou a unidade.'); return }
    const area = f.area.trim() ? Number(f.area.replace(/\./g, '').replace(',', '.')) : null
    if (area != null && (!Number.isFinite(area) || area < 0)) { setErro('Área inválida: use só números, ex.: 98,50.'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_imovel_salvar', {
      p_permuta_id: permutaId, p_id: f.id, p_edificio: f.edificio || null, p_unidade: f.unidade || null, p_vagas: f.vagas || null,
      p_area: area, p_valor: moedaParaNumero(f.valor), p_entrega: f.entrega || null, p_observacao: f.observacao || null, p_somar: f.somar,
    })
    setSalvando(false)
    const d = data as { ok: boolean; erro?: string; porque?: string; o_que_fazer?: string } | null
    if (error) { setErro(erroAmigavel(error)); return }
    if (!d?.ok) { setErro(textoErro(d, 'Não consegui salvar o imóvel.')); return }
    aoSalvar()
  }
  return (
    <FormularioLateral aberto aoFechar={aoFechar} titulo={f.id ? 'Editar imóvel' : 'Incluir imóvel'} subtitulo="Imóvel recebido neste mesmo contrato de permuta."
      ajudaChave="ge.permutas.imoveis"
      rodape={<div style={{ display: 'flex', gap: T.s2, justifyContent: 'flex-end' }}>
        <button type="button" onClick={aoFechar} style={botao()} disabled={salvando}>Cancelar</button>
        <button type="button" onClick={() => void salvar()} style={{ ...botao('principal'), opacity: salvando ? 0.6 : 1 }} disabled={salvando} data-testid="permutas-imovel-salvar">{salvando ? 'Salvando…' : 'Salvar imóvel'}</button>
      </div>}>
      <div data-ajuda="ge.permutas.imovel.unidade"><CampoFormulario rotulo="Edifício" ajudaChave="ge.permutas.imovel.unidade">
        <input value={f.edificio} onChange={e => setF({ ...f, edificio: e.target.value })} style={campo} placeholder="ex.: Edifício Gaia 53" />
      </CampoFormulario></div>
      <div data-ajuda="ge.permutas.imovel.unidade"><CampoFormulario rotulo="Unidade" ajudaChave="ge.permutas.imovel.unidade">
        <input value={f.unidade} onChange={e => setF({ ...f, unidade: e.target.value })} style={campo} placeholder="ex.: Apto 1102" data-testid="permutas-imovel-unidade" />
      </CampoFormulario></div>
      <div data-ajuda="ge.permutas.imovel.valor"><CampoFormulario rotulo="Valor do imóvel (R$)" ajudaChave="ge.permutas.imovel.valor">
        <CampoMoeda value={f.valor} onChange={v => setF({ ...f, valor: v })} style={campo} placeholder="0,00" testId="permutas-imovel-valor" />
      </CampoFormulario></div>
      <div data-ajuda="ge.permutas.imovel.somar" style={{ display: 'flex', alignItems: 'flex-start', gap: T.s2, fontSize: T.fsSm, color: T.texto }}>
        <input id="permutas-imovel-somar" type="checkbox" checked={f.somar} onChange={e => setF({ ...f, somar: e.target.checked })} style={{ width: 20, height: 20, marginTop: 2 }} />
        <label htmlFor="permutas-imovel-somar" style={{ flex: 1 }}>Somar ao valor do contrato<span style={{ display: 'block', fontSize: T.fsXs, color: T.suave }}>Marque se este imóvel é novo no controle. Desmarque se o valor dele já está dentro do valor da permuta.</span></label>
        <AjudaCampo chave="ge.permutas.imovel.somar" rota={ROTA} />
      </div>
      <div data-ajuda="ge.permutas.imovel.detalhes"><CampoFormulario rotulo="Vagas / box (opcional)" ajudaChave="ge.permutas.imovel.detalhes">
        <input value={f.vagas} onChange={e => setF({ ...f, vagas: e.target.value })} style={campo} placeholder="ex.: Box 54" />
      </CampoFormulario></div>
      <div data-ajuda="ge.permutas.imovel.detalhes"><CampoFormulario rotulo="Área privativa m² (opcional)" ajudaChave="ge.permutas.imovel.detalhes">
        <input value={f.area} inputMode="decimal" onChange={e => setF({ ...f, area: e.target.value })} style={campo} placeholder="ex.: 98,50" />
      </CampoFormulario></div>
      <div data-ajuda="ge.permutas.imovel.detalhes"><CampoFormulario rotulo="Entrega prevista (opcional)" ajudaChave="ge.permutas.imovel.detalhes">
        <input type="date" value={f.entrega} onChange={e => setF({ ...f, entrega: e.target.value })} style={campo} />
      </CampoFormulario></div>
      <div data-ajuda="ge.permutas.imovel.detalhes"><CampoFormulario rotulo="Observação (opcional)" ajudaChave="ge.permutas.imovel.detalhes">
        <textarea value={f.observacao} onChange={e => setF({ ...f, observacao: e.target.value })} rows={2} style={{ ...campo, minHeight: 64, paddingBlock: T.s2 }} />
      </CampoFormulario></div>
      {erro && <div role="alert" style={{ fontSize: T.fsSm, color: T.vermelho }}>{erro}</div>}
    </FormularioLateral>
  )
}

function ExcluirImovel({ imovel, aoFechar, aoExcluir }: { imovel: Imovel; aoFechar: () => void; aoExcluir: () => void }) {
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const somado = Number(imovel.valor_somado_contrato ?? 0)
  const excluir = async () => {
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_imovel_excluir', { p_id: imovel.id, p_motivo: motivo.trim() || null })
    setSalvando(false)
    const d = data as { ok: boolean; erro?: string; porque?: string; o_que_fazer?: string } | null
    if (error) { setErro(erroAmigavel(error)); return }
    if (!d?.ok) { setErro(textoErro(d, 'Não consegui excluir o imóvel.')); return }
    aoExcluir()
  }
  return (
    <FormularioLateral aberto aoFechar={aoFechar} titulo="Excluir imóvel" subtitulo={[imovel.edificio, imovel.unidade].filter(Boolean).join(' · ')}
      ajudaChave="ge.permutas.imoveis"
      rodape={<div style={{ display: 'flex', gap: T.s2, justifyContent: 'flex-end' }}>
        <button type="button" onClick={aoFechar} style={botao()} disabled={salvando}>Cancelar</button>
        <button type="button" onClick={() => void excluir()} style={{ ...botao('perigo'), opacity: salvando ? 0.6 : 1 }} disabled={salvando} data-testid="permutas-imovel-excluir-confirmar">{salvando ? 'Excluindo…' : 'Sim, excluir'}</button>
      </div>}>
      <p style={{ margin: 0, fontSize: T.fsSm, color: T.texto }}>
        O imóvel sai do contrato (fica no histórico).{somado > 0 ? <> O valor que ele somou ao contrato (<strong>{brl(somado)}</strong>) é tirado do valor da permuta.</> : null}
      </p>
      <div data-ajuda="ge.permutas.imoveis"><CampoFormulario rotulo="Motivo (opcional)" ajudaChave="ge.permutas.imoveis">
        <input value={motivo} onChange={e => setMotivo(e.target.value)} style={campo} placeholder="ex.: lançado em duplicidade" />
      </CampoFormulario></div>
      {erro && <div role="alert" style={{ fontSize: T.fsSm, color: T.vermelho }}>{erro}</div>}
    </FormularioLateral>
  )
}

const campo = {
  width: '100%', minHeight: T.campo, borderRadius: T.raioBotao, border: `1px solid ${T.borda}`,
  background: T.superficie, color: T.texto, fontSize: T.fsSm, paddingInline: T.s3, fontFamily: 'inherit',
} as const
const mini = { ...botao(), minHeight: 36, paddingInline: T.s3, fontSize: T.fsXs } as const
