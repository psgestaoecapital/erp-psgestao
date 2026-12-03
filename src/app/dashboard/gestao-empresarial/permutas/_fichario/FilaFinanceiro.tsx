'use client'
// Permutas 2.0 · fatia 3c (CEO 03/12) — fila "Aguardando o financeiro": todos os itens das permutas que ainda não foram
// decididos, com filtros (unidade, tipo, situação), seleção em lote e o total em R$ do que está marcado. O lote é
// confirmado no DecidirItem e cada item é gravado à parte (fn_permuta_vinculo_decidir), com o próprio rastro.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Ban, CircleCheck, Clock, ExternalLink, RotateCcw, Send } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'
import { DecidirItem, type Acao, type ItemDecisao } from './DecidirItem'
import { ROTA, T, botao, brl, dataBr, rotuloDecisao, selo, textoErro, type Decisao, type ItemTipo } from './comum'

type ItemFila = {
  id: string; permuta_id: string; unidade: string; contratante: string | null
  item_tipo: ItemTipo; item_id: string; item_descr: string | null; item_data: string | null
  vencida: boolean; valor: number | null; decisao: Decisao; motivo: string | null
  titulo_tipo: string | null; titulo_rota: string | null; titulo_status: string | null
  lado_chaves: string | null; decidido_por: string | null; decidido_em: string | null
  empresa?: string
}

const TIPOS: { v: ItemTipo | ''; l: string }[] = [
  { v: '', l: 'Todos os tipos' }, { v: 'movimento', l: 'Pagamentos (notas)' }, { v: 'parcela', l: 'Parcelas' },
  { v: 'chaves', l: 'Saldo das chaves' }, { v: 'aditivo', l: 'Aditivos' }, { v: 'reajuste', l: 'Atualização monetária' },
]
const TIPO_CURTO: Record<ItemTipo, string> = { movimento: 'Pagamento', parcela: 'Parcela', chaves: 'Chaves', aditivo: 'Aditivo', reajuste: 'Atualização' }

export function FilaFinanceiro({ empresas, aoVoltar, aoAbrirUnidade, aoMudou }: {
  empresas: { id: string; nome: string }[]; aoVoltar: () => void; aoAbrirUnidade: (permutaId: string) => void; aoMudou: () => void
}) {
  const [itens, setItens] = useState<ItemFila[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [semPermissao, setSemPermissao] = useState<string | null>(null)
  const [situacao, setSituacao] = useState<Decisao>('pendente')
  const [tipo, setTipo] = useState<ItemTipo | ''>('')
  const [unidade, setUnidade] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [decidir, setDecidir] = useState<{ itens: ItemDecisao[]; acao: Acao } | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const celular = useCelular()
  const chaveEmp = empresas.map(e => `${e.id}\t${e.nome}`).join('\n')

  const carregar = useCallback(async () => {
    setErro(null); setSemPermissao(null)
    const lista = chaveEmp ? chaveEmp.split('\n').map(l => { const [id, nome] = l.split('\t'); return { id, nome } }) : []
    const todos: ItemFila[] = []; const negadas: string[] = []
    for (const e of lista) {
      // itens lançados antes do vínculo entram como "aguardando"; depois a lista da empresa
      await supabase.rpc('fn_permuta_vinculo_sincronizar', { p_company_id: e.id })
      const { data, error } = await supabase.rpc('fn_permuta_vinculo_listar', { p_company_id: e.id, p_permuta_id: null, p_decisao: null })
      if (error) { setErro(erroAmigavel(error)); return }
      const d = data as { ok: boolean; itens?: ItemFila[]; erro?: string; porque?: string; o_que_fazer?: string } | null
      if (!d?.ok) {
        if (d?.erro === 'sem_permissao_financeiro') { negadas.push(textoErro(d, 'Sem acesso ao financeiro.')); continue }
        setErro(textoErro(d, 'Não consegui carregar a fila.')); return
      }
      todos.push(...(d.itens ?? []).map(i => ({ ...i, empresa: e.nome })))
    }
    if (negadas.length === lista.length && lista.length > 0) setSemPermissao(negadas[0])
    setItens(todos); setSel(new Set())
  }, [chaveEmp])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar])

  const unidades = useMemo(() => [...new Set((itens ?? []).map(i => i.unidade))].sort(), [itens])
  const visiveis = useMemo(() => (itens ?? []).filter(i =>
    i.decisao === situacao && (!tipo || i.item_tipo === tipo) && (!unidade || i.unidade === unidade)), [itens, situacao, tipo, unidade])
  const marcados = visiveis.filter(i => sel.has(i.id))
  const totalMarcado = marcados.reduce((s, i) => s + (i.valor ?? 0), 0)
  const cont = (d: Decisao) => (itens ?? []).filter(i => i.decisao === d)
  const soma = (l: ItemFila[]) => l.reduce((s, i) => s + (i.valor ?? 0), 0)

  const paraDecisao = (l: ItemFila[]): ItemDecisao[] => l.map(i => ({
    vinculoId: i.id, itemTipo: i.item_tipo, descricao: `${TIPO_CURTO[i.item_tipo]} · ${i.item_descr ?? ''}`,
    unidade: i.unidade, valor: i.valor, data: i.item_data, pedeLado: i.item_tipo === 'chaves' && !i.lado_chaves,
  }))
  const pedir = (l: ItemFila[], acao: Acao) => { if (l.length) { setAviso(null); setDecidir({ itens: paraDecisao(l), acao }) } }

  if (erro) return <div><Voltar aoVoltar={aoVoltar} /><ErroAmigavel descricao={erro} aoTentar={() => void carregar()} /></div>
  if (semPermissao) return <div><Voltar aoVoltar={aoVoltar} /><EstadoVazio titulo="A fila é do financeiro" descricao={semPermissao} /></div>

  const colunas: ColunaTabela<ItemFila>[] = [
    { chave: 'unidade', titulo: 'Unidade', larguraMin: 180, render: i => (
      <button type="button" onClick={() => aoAbrirUnidade(i.permuta_id)} style={{ all: 'unset', cursor: 'pointer', color: T.texto, fontWeight: 600 }}>
        {i.unidade}{empresas.length > 1 && <span style={{ display: 'block', fontWeight: 400, fontSize: T.fsXs, color: T.suave }}>{i.empresa}</span>}
      </button>) },
    { chave: 'item', titulo: 'Item', larguraMin: 200, render: i => (
      <span><span style={{ color: T.suave, fontSize: T.fsXs, display: 'block' }}>{TIPO_CURTO[i.item_tipo]}</span>{i.item_descr}</span>) },
    { chave: 'data', titulo: 'Data', render: i => <span style={{ color: i.vencida ? T.vermelho : T.texto, whiteSpace: 'nowrap' }}>{dataBr(i.item_data)}{i.vencida ? ' · vencida' : ''}</span> },
    { chave: 'valor', titulo: 'Valor', alinhar: 'fim', render: i => <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{brl(i.valor)}</span> },
    { chave: 'situacao', titulo: 'Financeiro', ajudaChave: 'ge.permutas.fin.coluna', larguraMin: 180, render: i => i.decisao === 'pendente'
      ? <span style={selo(T.destaque)}><Clock size={14} aria-hidden />{rotuloDecisao.pendente}</span>
      : i.decisao === 'vinculado'
        ? <span style={{ display: 'inline-flex', gap: T.s2, alignItems: 'center' }}><span style={selo(T.verde)}><CircleCheck size={14} aria-hidden />{i.titulo_tipo === 'baixa_por_permuta' ? 'Baixado por permuta' : 'Título no financeiro'}</span>
            {i.titulo_rota && <a href={i.titulo_rota} aria-label="Abrir no financeiro" style={{ color: T.suave }}><ExternalLink size={14} aria-hidden /></a>}</span>
        : <span style={selo(T.suave)} title={i.motivo ?? undefined}><Ban size={14} aria-hidden />{i.motivo ?? rotuloDecisao.nao_vincular}</span> },
  ]

  return (
    <div data-testid="permutas-fila">
      <div style={{ display: 'flex', alignItems: 'center', gap: T.s2, marginBottom: T.s4, flexWrap: 'wrap' }}>
        <Voltar aoVoltar={aoVoltar} />
        <h2 style={{ fontFamily: T.titulo, fontSize: T.fsLg, fontWeight: 600, margin: 0, color: T.texto }}>Aguardando o financeiro</h2>
        <AjudaCampo chave="ge.permutas.fin.fila" rota={ROTA} />
      </div>

      <FaixaKpi carregando={!itens} itens={[
        { rotulo: 'Aguardando', ajudaChave: 'ge.permutas.fin.fila', valor: String(cont('pendente').length), apoio: brl(soma(cont('pendente'))) },
        { rotulo: 'No financeiro', ajudaChave: 'ge.permutas.fin.enviar', valor: String(cont('vinculado').length), apoio: brl(soma(cont('vinculado'))) },
        { rotulo: 'Fora do financeiro', ajudaChave: 'ge.permutas.fin.nao_vincular', valor: String(cont('nao_vincular').length), apoio: brl(soma(cont('nao_vincular'))) },
      ]} />

      {aviso && <div role="status" style={{ ...selo(T.verde), fontSize: T.fsSm, padding: `${T.s2} ${T.s3}`, borderRadius: T.raioCartao, marginBottom: T.s4, display: 'flex' }}><CircleCheck size={16} aria-hidden />{aviso}</div>}

      {/* filtros numa linha, acima da lista */}
      <div role="group" aria-label="Filtros" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: T.s2, marginBottom: T.s3 }}>
        <div role="tablist" aria-label="Situação" style={{ display: 'inline-flex', border: `1px solid ${T.borda}`, borderRadius: T.raioBotao, overflow: 'hidden' }}>
          {(['pendente', 'vinculado', 'nao_vincular'] as Decisao[]).map(d => (
            <button key={d} type="button" role="tab" aria-selected={situacao === d} onClick={() => { setSituacao(d); setSel(new Set()) }}
              style={{ all: 'unset', cursor: 'pointer', padding: `${T.s2} ${T.s3}`, fontSize: T.fsSm, fontWeight: 600, background: situacao === d ? T.texto : T.superficie, color: situacao === d ? T.superficie : T.suave }}>
              {d === 'pendente' ? 'Aguardando' : d === 'vinculado' ? 'No financeiro' : 'Fora'}
            </button>
          ))}
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: T.s1 }}>
          <select aria-label="Tipo de item" value={tipo} onChange={e => { setTipo(e.target.value as ItemTipo | ''); setSel(new Set()) }} style={campo} data-testid="permutas-fila-tipo">
            {TIPOS.map(t => <option key={t.v} value={t.v}>{t.l}</option>)}
          </select>
          <AjudaCampo chave="ge.permutas.fin.filtro" rota={ROTA} testid="fila-filtro-tipo" />
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: T.s1 }}>
          <select aria-label="Unidade" value={unidade} onChange={e => { setUnidade(e.target.value); setSel(new Set()) }} style={campo} data-testid="permutas-fila-unidade">
            <option value="">Todas as unidades</option>
            {unidades.map(u => <option key={u} value={u}>{u}</option>)}
          </select>
          <AjudaCampo chave="ge.permutas.fin.filtro" rota={ROTA} testid="fila-filtro-unidade" />
        </label>
      </div>

      {/* barra do lote: total do que está marcado e as ações */}
      {marcados.length > 0 && (
        <div data-testid="permutas-fila-lote" style={{ position: 'sticky', top: 0, zIndex: 5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: T.s2, padding: `${T.s2} ${T.s3}`, marginBottom: T.s3, background: T.superficie, border: `1px solid ${T.destaque}`, borderRadius: T.raioCartao, boxShadow: T.sombra }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: T.fsSm, color: T.texto }}>
            <strong>{marcados.length} {marcados.length === 1 ? 'item' : 'itens'} · {brl(totalMarcado)}</strong>
            <AjudaCampo chave="ge.permutas.fin.total" rota={ROTA} />
          </span>
          <span style={{ flex: 1 }} />
          {situacao === 'pendente' ? <>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button type="button" onClick={() => pedir(marcados, 'vinculado')} style={botao('principal')} data-testid="permutas-fila-enviar"><Send size={16} aria-hidden />Enviar ao financeiro</button>
              <AjudaCampo chave="ge.permutas.fin.lote" rota={ROTA} />
            </span>
            <button type="button" onClick={() => pedir(marcados, 'nao_vincular')} style={botao()}><Ban size={16} aria-hidden />Não vincular</button>
          </> : (
            <button type="button" onClick={() => pedir(marcados, 'desfazer')} style={botao('perigo')}><RotateCcw size={16} aria-hidden />Desfazer</button>
          )}
        </div>
      )}

      {celular ? (
        <ListaCelular itens={visiveis} sel={sel} aoSelecionar={setSel} situacao={situacao} aoPedir={pedir} aoAbrirUnidade={aoAbrirUnidade} />
      ) : <TabelaPremium
        colunas={colunas}
        linhas={visiveis}
        chaveLinha={i => i.id}
        carregando={!itens}
        selecionaveis
        selecionadas={sel}
        aoSelecionar={setSel}
        acoesPrimarias={situacao === 'pendente'
          ? [{ rotulo: 'Enviar', icone: <Send size={14} aria-hidden />, onClick: i => pedir([i], 'vinculado') },
             { rotulo: 'Não vincular', icone: <Ban size={14} aria-hidden />, onClick: i => pedir([i], 'nao_vincular') }]
          : [{ rotulo: 'Desfazer', icone: <RotateCcw size={14} aria-hidden />, destrutiva: true, onClick: i => pedir([i], 'desfazer') }]}
        vazio={<EstadoVazio
          titulo={situacao === 'pendente' ? 'Nada aguardando o financeiro' : situacao === 'vinculado' ? 'Nenhum item enviado ao financeiro' : 'Nenhum item fora do financeiro'}
          descricao={situacao === 'pendente' ? 'Cada pagamento, parcela, aditivo ou saldo das chaves lançado numa permuta aparece aqui até alguém do financeiro decidir.' : 'Mude o filtro de situação para ver os outros itens.'}
          icone={<CircleCheck size={28} strokeWidth={1.5} aria-hidden />} />}
      />}

      {decidir && (
        <DecidirItem itens={decidir.itens} acao={decidir.acao} aoFechar={() => setDecidir(null)}
          aoConcluir={r => {
            const n = r.filter(x => x.ok).length
            setDecidir(null)
            setAviso(decidir.acao === 'vinculado' ? `${n} ${n === 1 ? 'item enviado' : 'itens enviados'} ao financeiro.` : decidir.acao === 'nao_vincular' ? `${n} ${n === 1 ? 'item ficou' : 'itens ficaram'} fora do financeiro.` : `${n} ${n === 1 ? 'decisão desfeita' : 'decisões desfeitas'}.`)
            void carregar(); aoMudou()
          }} />
      )}
    </div>
  )
}

// celular (até 640px): cartões em vez de tabela, para o valor e os botões ficarem à vista sem rolar de lado
const consultaCelular = '(max-width: 640px)'
function useCelular() {
  return useSyncExternalStore(
    cb => { const m = window.matchMedia(consultaCelular); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) },
    () => window.matchMedia(consultaCelular).matches,
    () => false)
}

function ListaCelular({ itens, sel, aoSelecionar, situacao, aoPedir, aoAbrirUnidade }: {
  itens: ItemFila[]; sel: Set<string>; aoSelecionar: (s: Set<string>) => void; situacao: Decisao
  aoPedir: (l: ItemFila[], a: Acao) => void; aoAbrirUnidade: (id: string) => void
}) {
  if (itens.length === 0) return <EstadoVazio titulo="Nada nesta situação" descricao="Mude o filtro de situação ou de tipo para ver outros itens." />
  const alternar = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); aoSelecionar(n) }
  const mini = { ...botao(), minHeight: 36, paddingInline: T.s3, fontSize: T.fsXs }
  const todos = itens.every(i => sel.has(i.id))
  return (
    <>
    <button type="button" onClick={() => aoSelecionar(todos ? new Set() : new Set(itens.map(i => i.id)))} style={{ ...mini, marginBottom: T.s2 }} data-testid="permutas-fila-marcar-todos">
      {todos ? 'Desmarcar todos' : `Marcar todos (${itens.length})`}
    </button>
    <ul data-testid="permutas-fila-celular" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: T.s2 }}>
      {itens.map(i => (
        <li key={i.id} style={{ border: `1px solid ${sel.has(i.id) ? T.destaque : T.borda}`, borderRadius: T.raioCartao, background: T.superficie, padding: T.s3, display: 'flex', flexDirection: 'column', gap: T.s2 }}>
          <div style={{ display: 'flex', gap: T.s2, alignItems: 'flex-start' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', minHeight: 24 }}>
              <input type="checkbox" checked={sel.has(i.id)} onChange={() => alternar(i.id)} aria-label={`Marcar ${i.item_descr ?? ''}`} style={{ width: 20, height: 20 }} />
              <AjudaCampo chave="ge.permutas.fin.lote" rota={ROTA} testid={`fila-marcar-${i.id}`} />
            </label>
            <div style={{ flex: 1, minWidth: 0 }}>
              <button type="button" onClick={() => aoAbrirUnidade(i.permuta_id)} style={{ all: 'unset', cursor: 'pointer', fontSize: T.fsXs, color: T.suave }}>{i.unidade}</button>
              <div style={{ fontSize: T.fsSm, fontWeight: 600, color: T.texto }}>{TIPO_CURTO[i.item_tipo]} · {i.item_descr}</div>
              <div style={{ fontSize: T.fsXs, color: i.vencida ? T.vermelho : T.suave }}>{dataBr(i.item_data)}{i.vencida ? ' · vencida' : ''}</div>
            </div>
            <strong style={{ fontSize: T.fsSm, color: T.texto, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{brl(i.valor)}</strong>
          </div>
          <div style={{ display: 'flex', gap: T.s2, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            {situacao === 'pendente' ? <>
              <button type="button" onClick={() => aoPedir([i], 'nao_vincular')} style={mini}><Ban size={14} aria-hidden />Não vincular</button>
              <button type="button" onClick={() => aoPedir([i], 'vinculado')} style={{ ...botao('principal'), minHeight: 36, paddingInline: T.s3, fontSize: T.fsXs }}><Send size={14} aria-hidden />Enviar</button>
            </> : <>
              {i.decisao === 'nao_vincular' && i.motivo && <span style={{ fontSize: T.fsXs, color: T.suave, flex: 1 }}>Motivo: {i.motivo}</span>}
              {i.titulo_rota && <a href={i.titulo_rota} style={{ ...mini, textDecoration: 'none' }}><ExternalLink size={14} aria-hidden />Ver</a>}
              <button type="button" onClick={() => aoPedir([i], 'desfazer')} style={mini}><RotateCcw size={14} aria-hidden />Desfazer</button>
            </>}
          </div>
        </li>
      ))}
    </ul>
    </>
  )
}

function Voltar({ aoVoltar }: { aoVoltar: () => void }) {
  return <button type="button" onClick={aoVoltar} style={botao()} data-testid="permutas-fila-voltar"><ArrowLeft size={16} aria-hidden />Unidades</button>
}

const campo = {
  minHeight: T.campo, borderRadius: T.raioBotao, border: `1px solid ${T.borda}`, background: T.superficie,
  color: T.texto, fontSize: T.fsSm, paddingInline: T.s3, fontFamily: 'inherit', maxWidth: '100%',
} as const
