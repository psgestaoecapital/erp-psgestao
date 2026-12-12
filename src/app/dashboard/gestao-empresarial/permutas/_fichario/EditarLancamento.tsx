'use client'
// Permutas · pedido da Tryo (CEO 11/12): "errei um lançamento de abatimento, botão para edição" e "nas parcelas só tem
// excluir, adicionar um botão para editar". Painel lateral de edição de UM pagamento (fn_permuta_movimento_editar) ou de
// UMA parcela do cronograma (fn_permuta_parcela_editar). O banco recalcula o saldo e grava antes × depois no histórico;
// item já decidido no financeiro volta com o porquê e o que fazer (desfazer a decisão antes).
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { T, botao, textoErro } from './comum'

const TIPOS_MOV = [{ v: 'material', l: 'Material' }, { v: 'servico', l: 'Nota de serviço' }, { v: 'dinheiro', l: 'Dinheiro' }, { v: 'imovel', l: 'Imóvel' }]
const TIPOS_PARCELA = [{ v: 'entrada', l: 'Entrada' }, { v: 'mensal', l: 'Mensal' }, { v: 'balao', l: 'Balão' }, { v: 'chaves', l: 'Chaves' }, { v: 'outro', l: 'Outro' }]

type Mov = { id: string; tipo: string; data: string | null; valor: number; num_nota: string | null; historico: string | null; competencia: string | null }
type Parc = { id: string; tipo: string; numero: number | null; descricao: string | null; vencimento: string | null; valor: number }

export function EditarMovimento({ id, aoFechar, aoSalvar }: { id: string; aoFechar: () => void; aoSalvar: () => void }) {
  const [m, setM] = useState<Mov | null>(null)
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.from('hub_permuta_movimento')
        .select('id, tipo, data, valor, num_nota, historico, competencia').eq('id', id).is('deleted_at', null).maybeSingle()
      if (error || !data) { setErro(error ? erroAmigavel(error) : 'Este lançamento não existe mais. Atualize a tela.'); return }
      const d = data as Mov
      setM(d); setValor(numeroParaMoeda(Number(d.valor)))
    })()
  }, [id])
  const salvar = async () => {
    if (!m) return
    const v = moedaParaNumero(valor)
    if (!v || v <= 0) { setErro('Informe um valor maior que zero. Para tirar o lançamento, use Excluir.'); return }
    if (!m.data) { setErro('Informe a data do lançamento.'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_movimento_editar', {
      p_id: m.id, p_tipo: m.tipo, p_data: m.data, p_valor: v, p_num_nota: m.num_nota || null, p_historico: m.historico || null,
      p_competencia: m.competencia || null, p_obs: null,
    })
    setSalvando(false)
    const d = data as { ok: boolean; erro?: string; porque?: string; o_que_fazer?: string } | null
    if (error) { setErro(erroAmigavel(error)); return }
    if (!d?.ok) { setErro(textoErro(d, 'Não consegui salvar a correção.')); return }
    aoSalvar()
  }
  return (
    <FormularioLateral aberto aoFechar={aoFechar} titulo="Editar lançamento" subtitulo="Corrige o abatimento; o saldo é recalculado na hora."
      ajudaChave="ge.permutas.mov_editar"
      rodape={<div style={{ display: 'flex', gap: T.s2, justifyContent: 'flex-end' }}>
        <button type="button" onClick={aoFechar} style={botao()} disabled={salvando}>Cancelar</button>
        <button type="button" onClick={() => void salvar()} style={{ ...botao('principal'), opacity: salvando || !m ? 0.6 : 1 }} disabled={salvando || !m} data-testid="permutas-mov-editar-salvar">{salvando ? 'Salvando…' : 'Salvar correção'}</button>
      </div>}>
      {!m && !erro && <p style={{ fontSize: T.fsSm, color: T.suave }}>Carregando…</p>}
      {m && <>
        <div data-ajuda="hub.permutas.mov_tipo"><CampoFormulario rotulo="Tipo" ajudaChave="hub.permutas.mov_tipo">
          <select value={m.tipo} onChange={e => setM({ ...m, tipo: e.target.value })} style={campo}>{TIPOS_MOV.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
        </CampoFormulario></div>
        <div data-ajuda="hub.permutas.mov_data"><CampoFormulario rotulo="Data" ajudaChave="hub.permutas.mov_data" obrigatorio>
          <input type="date" value={m.data ?? ''} onChange={e => setM({ ...m, data: e.target.value || null })} style={campo} />
        </CampoFormulario></div>
        <div data-ajuda="hub.permutas.mov_valor"><CampoFormulario rotulo="Valor (R$)" ajudaChave="hub.permutas.mov_valor" obrigatorio>
          <CampoMoeda value={valor} onChange={setValor} style={campo} placeholder="0,00" testId="permutas-mov-editar-valor" />
        </CampoFormulario></div>
        <div data-ajuda="hub.permutas.mov_competencia"><CampoFormulario rotulo="Competência (mês)" ajudaChave="hub.permutas.mov_competencia">
          <input type="month" value={m.competencia ? m.competencia.slice(0, 7) : ''} onChange={e => setM({ ...m, competencia: e.target.value ? `${e.target.value}-01` : null })} style={campo} />
        </CampoFormulario></div>
        <div data-ajuda="hub.permutas.mov_num_nota"><CampoFormulario rotulo="Nº da nota" ajudaChave="hub.permutas.mov_num_nota">
          <input value={m.num_nota ?? ''} onChange={e => setM({ ...m, num_nota: e.target.value })} style={campo} placeholder="NF 123" />
        </CampoFormulario></div>
        <div data-ajuda="ge.permutas.mov_editar"><CampoFormulario rotulo="Descrição (opcional)" ajudaChave="ge.permutas.mov_editar">
          <input value={m.historico ?? ''} onChange={e => setM({ ...m, historico: e.target.value })} style={campo} placeholder="ex.: Forro sala 3" />
        </CampoFormulario></div>
      </>}
      {erro && <div role="alert" style={{ fontSize: T.fsSm, color: T.vermelho }}>{erro}</div>}
    </FormularioLateral>
  )
}

export function EditarParcela({ id, aoFechar, aoSalvar }: { id: string; aoFechar: () => void; aoSalvar: () => void }) {
  const [p, setP] = useState<Parc | null>(null)
  const [valor, setValor] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.from('hub_permuta_parcela')
        .select('id, tipo, numero, descricao, vencimento, valor').eq('id', id).is('deleted_at', null).maybeSingle()
      if (error || !data) { setErro(error ? erroAmigavel(error) : 'Esta parcela não existe mais. Atualize a tela.'); return }
      const d = data as Parc
      setP(d); setValor(numeroParaMoeda(Number(d.valor)))
    })()
  }, [id])
  const salvar = async () => {
    if (!p) return
    const v = moedaParaNumero(valor)
    if (v == null || v < 0) { setErro('Informe o valor da parcela.'); return }
    if (!p.vencimento) { setErro('Informe o vencimento da parcela.'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_permuta_parcela_editar', {
      p_id: p.id, p_tipo: p.tipo, p_vencimento: p.vencimento, p_valor: v, p_numero: p.numero, p_descricao: p.descricao || null,
    })
    setSalvando(false)
    const d = data as { ok: boolean; erro?: string; porque?: string; o_que_fazer?: string } | null
    if (error) { setErro(erroAmigavel(error)); return }
    if (!d?.ok) { setErro(textoErro(d, 'Não consegui salvar a parcela.')); return }
    aoSalvar()
  }
  return (
    <FormularioLateral aberto aoFechar={aoFechar} titulo="Editar parcela" subtitulo="Ajusta a parcela do cronograma sem excluir."
      ajudaChave="ge.permutas.cronograma.editar"
      rodape={<div style={{ display: 'flex', gap: T.s2, justifyContent: 'flex-end' }}>
        <button type="button" onClick={aoFechar} style={botao()} disabled={salvando}>Cancelar</button>
        <button type="button" onClick={() => void salvar()} style={{ ...botao('principal'), opacity: salvando || !p ? 0.6 : 1 }} disabled={salvando || !p} data-testid="permutas-parcela-editar-salvar">{salvando ? 'Salvando…' : 'Salvar parcela'}</button>
      </div>}>
      {!p && !erro && <p style={{ fontSize: T.fsSm, color: T.suave }}>Carregando…</p>}
      {p && <>
        <div data-ajuda="ge.permutas.cronograma.tipo"><CampoFormulario rotulo="Tipo" ajudaChave="ge.permutas.cronograma.tipo">
          <select value={p.tipo} onChange={e => setP({ ...p, tipo: e.target.value })} style={campo}>{TIPOS_PARCELA.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}</select>
        </CampoFormulario></div>
        <div data-ajuda="ge.permutas.cronograma.vencimento"><CampoFormulario rotulo="Vencimento" ajudaChave="ge.permutas.cronograma.vencimento" obrigatorio>
          <input type="date" value={p.vencimento ?? ''} onChange={e => setP({ ...p, vencimento: e.target.value || null })} style={campo} />
        </CampoFormulario></div>
        <div data-ajuda="ge.permutas.cronograma.valor"><CampoFormulario rotulo="Valor (R$)" ajudaChave="ge.permutas.cronograma.valor" obrigatorio>
          <CampoMoeda value={valor} onChange={setValor} style={campo} placeholder="0,00" testId="permutas-parcela-editar-valor" />
        </CampoFormulario></div>
        <div data-ajuda="ge.permutas.cronograma.descricao"><CampoFormulario rotulo="Descrição (opcional)" ajudaChave="ge.permutas.cronograma.descricao">
          <input value={p.descricao ?? ''} onChange={e => setP({ ...p, descricao: e.target.value })} style={campo} placeholder="ex.: 3ª mensal" />
        </CampoFormulario></div>
      </>}
      {erro && <div role="alert" style={{ fontSize: T.fsSm, color: T.vermelho }}>{erro}</div>}
    </FormularioLateral>
  )
}

const campo = {
  width: '100%', minHeight: T.campo, borderRadius: T.raioBotao, border: `1px solid ${T.borda}`,
  background: T.superficie, color: T.texto, fontSize: T.fsSm, paddingInline: T.s3, fontFamily: 'inherit',
} as const
