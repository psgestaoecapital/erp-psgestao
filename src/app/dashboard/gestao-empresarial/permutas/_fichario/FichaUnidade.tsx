'use client'
// Permutas 2.0 · fatia 3b (CEO 03/12) — ficha da unidade: cabeçalho com cotação/data/fonte, abas Contrato e cada
// aditivo, extrato em linha do tempo com o saldo depois de cada lançamento, coluna FINANCEIRO com os botões por item,
// gráfico do saldo, "Imprimir fichário" e "Apresentar". Tudo de fn_permuta_ficha (uma leitura); decisões pelo
// DecidirItem (fn_permuta_vinculo_decidir). Lançar/editar pagamentos, parcelas e aditivos segue no extrato atual
// ("Lançamentos"), que esta ficha abre.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Ban, CalendarClock, CircleCheck, Clock, ExternalLink, KeyRound, ListPlus, Maximize2, Pencil, Printer, RotateCcw, Send, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { DecidirItem, type Acao, type ItemDecisao } from './DecidirItem'
import { PendenciasPermuta } from '../_leitor/PendenciasPermuta'
import { ImoveisContrato } from './ImoveisContrato'
import { EditarMovimento, EditarParcela } from './EditarLancamento'
import {
  ROTA, T, botao, brl, composicaoContrato, dataBr, mesAno, num3, partesImovelDinheiro, rotuloDecisao, selo, textoErro, tom, un6,
  type Ficha, type FichaAba, type FichaLinha,
} from './comum'

type Props = { permutaId: string; aoVoltar: () => void; aoLancamentos: (id: string) => void; recarregar: number; aoMudou: () => void; aoAbrirIndices?: () => void }

export function FichaUnidade({ permutaId, aoVoltar, aoLancamentos, recarregar, aoMudou, aoAbrirIndices }: Props) {
  const [ficha, setFicha] = useState<Ficha | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aba, setAba] = useState('contrato')
  const [decidir, setDecidir] = useState<{ itens: ItemDecisao[]; acao: Acao } | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [apresentando, setApresentando] = useState(false)
  // pedido da Tryo (CEO 11/12): editar pagamento e parcela direto do extrato
  const [editar, setEditar] = useState<{ tipo: 'movimento' | 'parcela'; id: string } | null>(null)
  const sincronizado = useRef<string | null>(null)

  const carregar = useCallback(async () => {
    setErro(null)
    const buscar = async () => {
      const { data, error } = await supabase.rpc('fn_permuta_ficha', { p_permuta_id: permutaId })
      if (error) { setErro(erroAmigavel(error)); return null }
      const f = data as Ficha
      if (!f?.ok) { setErro(textoErro(f, 'Não consegui abrir a ficha desta unidade.')); return null }
      return f
    }
    let f = await buscar()
    if (!f) return
    // itens lançados antes do vínculo entram como "aguardando" (uma vez por empresa, só para quem é do financeiro)
    const cid = f.unidade?.company_id
    if (f.pode_financeiro && cid && sincronizado.current !== cid) {
      sincronizado.current = cid
      const { data: s } = await supabase.rpc('fn_permuta_vinculo_sincronizar', { p_company_id: cid })
      if ((s as { novos_pendentes?: number } | null)?.novos_pendentes) f = (await buscar()) ?? f
    }
    setFicha(f)
  }, [permutaId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void carregar() }, [carregar, recarregar])

  const u = ficha?.unidade
  // contrato com parte em dinheiro: as parcelas do principal vão para a aba "Parcelas em dinheiro", separadas do saldo do imóvel
  const temDinheiro = Number(u?.valor_dinheiro) > 0.005
  const linhas = useMemo(() => (ficha?.linhas ?? []).map(l => (
    temDinheiro && l.aba === 'contrato' && l.tipo === 'parcela' ? { ...l, aba: ABA_DINHEIRO } : l)), [ficha, temDinheiro])
  const abas = useMemo<FichaAba[]>(() => {
    const base = ficha?.abas ?? []
    if (!temDinheiro || !u) return base
    const din: FichaAba = { chave: ABA_DINHEIRO, titulo: 'Parcelas em dinheiro', tipo: 'fixo', valor: Number(u.valor_dinheiro), unidades: null,
      pago: Number(u.dinheiro_recebido ?? 0), saldo: Math.max(0, Number(u.valor_dinheiro) - Number(u.dinheiro_recebido ?? 0)),
      quitado: Number(u.valor_dinheiro) - Number(u.dinheiro_recebido ?? 0) <= 0.005, descricao: composicaoContrato(u).split(' · ').pop() ?? null,
      data_base: null, indice: null }
    const [contrato, ...resto] = base
    return contrato ? [{ ...contrato, titulo: 'Contrato · imóvel' }, din, ...resto] : [din, ...resto]
  }, [ficha, temDinheiro, u])
  const abaAtual = abas.find(a => a.chave === aba) ?? abas[0]
  const linhasAba = linhas.filter(l => l.aba === (abaAtual?.chave ?? 'contrato'))
  const pode = !!ficha?.pode_financeiro

  const pedir = (l: FichaLinha, acao: Acao) => {
    if (!l.vinculo || !l.item_tipo) return
    setAviso(null)
    setDecidir({ acao, itens: [{
      vinculoId: l.vinculo.id, itemTipo: l.item_tipo, descricao: l.descricao + (l.nota ? ` · ${l.nota}` : ''),
      unidade: u?.unidade, valor: l.vinculo.valor ?? l.valor, data: l.data,
      pedeLado: l.item_tipo === 'chaves' && !u?.lado_chaves,
    }] })
  }

  if (erro) return (
    <div>
      <button type="button" onClick={aoVoltar} style={{ ...botao(), marginBottom: T.s4 }}><ArrowLeft size={16} aria-hidden />Voltar às unidades</button>
      <ErroAmigavel descricao={erro} aoTentar={() => void carregar()} />
    </div>
  )
  if (!ficha || !u) return <Esqueleto linhas={6} altura={28} />

  const indexado = u.indice != null && u.contrato_unidades != null
  const historico = linhas.filter(l => l.aba === 'contrato' && l.saldo_rs != null && !l.futura && (l.tipo === 'contrato' || l.tipo === 'pagamento' || l.tipo === 'reajuste'))
  // último ponto = hoje, na cotação vigente (o mesmo saldo do cabeçalho)
  const pontos: FichaLinha[] = ficha.hoje && historico.length && (historico[historico.length - 1].data ?? '') < ficha.hoje
    ? [...historico, { ...historico[historico.length - 1], data: ficha.hoje, descricao: 'Hoje', saldo_rs: u.saldo_rs, saldo_unidades: u.saldo_unidades }]
    : historico

  return (
    <div data-testid="permutas-ficha" data-ficha-impressao>
      <style>{CSS_IMPRESSAO}</style>
      {/* topo */}
      <div data-nao-imprimir style={{ display: 'flex', flexWrap: 'wrap', gap: T.s2, alignItems: 'center', marginBottom: T.s4 }}>
        <button type="button" onClick={aoVoltar} style={botao()} data-testid="permutas-ficha-voltar"><ArrowLeft size={16} aria-hidden />Unidades</button>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => aoLancamentos(permutaId)} style={botao()}><ListPlus size={16} aria-hidden />Lançamentos</button>
          <AjudaCampo chave="hub.permutas.extrato" rota={ROTA} />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => window.print()} style={botao()} data-testid="permutas-imprimir"><Printer size={16} aria-hidden />Imprimir fichário</button>
          <AjudaCampo chave="ge.permutas.fichario.imprimir" rota={ROTA} />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => setApresentando(true)} style={botao('principal')} data-testid="permutas-apresentar"><Maximize2 size={16} aria-hidden />Apresentar</button>
          <AjudaCampo chave="ge.permutas.ficha.apresentar" rota={ROTA} />
        </span>
      </div>

      <Cabecalho ficha={ficha} aoAbrirIndices={aoAbrirIndices} />

      {/* Salvar com dados faltando (CEO/Eng. Chefe 05/12): selo "Incompleta · faltam X" + completar aqui mesmo */}
      {u.company_id && (
        <div data-nao-imprimir>
          <PendenciasPermuta permutaId={permutaId} companyId={u.company_id} recarregar={recarregar}
            aoMudou={() => { aoMudou(); void carregar() }} />
        </div>
      )}

      <ImoveisContrato permutaId={permutaId} recarregar={recarregar} aoMudou={() => { aoMudou(); void carregar() }} />

      {aviso &&<div role="status" data-nao-imprimir style={{ ...selo(T.verde), fontSize: T.fsSm, padding: `${T.s2} ${T.s3}`, borderRadius: T.raioCartao, marginBottom: T.s4, display: 'flex' }}><CircleCheck size={16} aria-hidden />{aviso}</div>}

      {indexado && pontos.length > 1 && <GraficoSaldo pontos={pontos} indice={u.indice ?? ''} />}

      {/* abas: contrato e cada aditivo */}
      <div data-nao-imprimir role="tablist" aria-label="Contrato e aditivos" style={{ display: 'flex', alignItems: 'center', gap: T.s1, overflowX: 'auto', borderBottom: `1px solid ${T.borda}`, marginBottom: T.s4 }}>
        {abas.map(a => {
          const on = a.chave === abaAtual?.chave
          return (
            <button key={a.chave} type="button" role="tab" aria-selected={on} onClick={() => setAba(a.chave)} data-testid={`permutas-aba-${a.chave === 'contrato' ? 'contrato' : a.titulo}`}
              style={{ all: 'unset', cursor: 'pointer', whiteSpace: 'nowrap', padding: `${T.s2} ${T.s3}`, fontSize: T.fsSm, fontWeight: 600,
                color: on ? T.texto : T.suave, borderBottom: `2px solid ${on ? T.destaque : 'transparent'}`, marginBottom: -1 }}>
              {a.titulo}{a.chave !== 'contrato' && a.quitado ? <span style={{ ...selo(T.verde), marginLeft: T.s1 }}>quitado</span> : null}
            </button>
          )
        })}
        <AjudaCampo chave="ge.permutas.ficha.abas" rota={ROTA} />
      </div>

      <div data-nao-imprimir>
        {abaAtual && <ResumoAba a={abaAtual} />}
        <Extrato linhas={linhasAba} pode={pode} aoPedir={pedir} aoEditar={(tipo, id) => setEditar({ tipo, id })} />
      </div>

      {/* impressão: todas as abas, uma após a outra */}
      <div data-so-impressao>
        {abas.map(a => (
          <section key={a.chave} style={{ breakInside: 'avoid-page', marginTop: T.s5 }}>
            <h3 style={{ fontFamily: T.titulo, fontSize: T.fsBase, margin: `0 0 ${T.s2}` }}>{a.titulo}{a.descricao && a.descricao !== a.titulo ? ` · ${a.descricao}` : ''}</h3>
            <ResumoAba a={a} />
            <Extrato linhas={linhas.filter(l => l.aba === a.chave)} pode={false} aoPedir={() => {}} />
          </section>
        ))}
        <p style={{ fontSize: T.fsXs, color: T.suave, marginTop: T.s5 }}>Gerado em {new Date().toLocaleString('pt-BR')} · Gestão Empresarial › Permutas.</p>
      </div>

      {apresentando && (
        <Apresentacao aoSair={() => setApresentando(false)}>
          <Cabecalho ficha={ficha} grande />
          {indexado && pontos.length > 1 && <GraficoSaldo pontos={pontos} indice={u.indice ?? ''} />}
          {abas.map(a => (
            <section key={a.chave} style={{ marginTop: T.s5 }}>
              <h3 style={{ fontFamily: T.titulo, fontSize: T.fsLg, margin: `0 0 ${T.s2}`, color: T.texto }}>{a.titulo}{a.descricao && a.descricao !== a.titulo ? ` · ${a.descricao}` : ''}</h3>
              <ResumoAba a={a} />
              <Extrato linhas={linhas.filter(l => l.aba === a.chave)} pode={false} aoPedir={() => {}} semFinanceiro />
            </section>
          ))}
        </Apresentacao>
      )}

      {editar?.tipo === 'movimento' && <EditarMovimento id={editar.id} aoFechar={() => setEditar(null)}
        aoSalvar={() => { setEditar(null); setAviso('Lançamento corrigido; o saldo foi recalculado.'); void carregar(); aoMudou() }} />}
      {editar?.tipo === 'parcela' && <EditarParcela id={editar.id} aoFechar={() => setEditar(null)}
        aoSalvar={() => { setEditar(null); setAviso('Parcela corrigida.'); void carregar(); aoMudou() }} />}

      {decidir && (
        <DecidirItem
          itens={decidir.itens}
          acao={decidir.acao}
          aoFechar={() => setDecidir(null)}
          aoConcluir={r => {
            const n = r.filter(x => x.ok).length
            setDecidir(null)
            setAviso(decidir.acao === 'vinculado' ? `${n === 1 ? 'Item enviado' : `${n} itens enviados`} ao financeiro.` : decidir.acao === 'nao_vincular' ? 'Item marcado para não ir ao financeiro.' : 'Decisão desfeita: o item voltou a aguardar o financeiro.')
            void carregar(); aoMudou()
          }}
        />
      )}
    </div>
  )
}

const ABA_DINHEIRO = 'dinheiro'

const CSS_IMPRESSAO = `
[data-so-impressao] { display: none; }
@media print {
  body * { visibility: hidden !important; }
  [data-ficha-impressao], [data-ficha-impressao] * { visibility: visible !important; }
  [data-ficha-impressao] { position: absolute; left: 0; top: 0; width: 100%; }
  [data-nao-imprimir] { display: none !important; }
  [data-so-impressao] { display: block; }
  @page { size: A4; margin: 14mm; }
}`

function Cabecalho({ ficha, grande, aoAbrirIndices }: { ficha: Ficha; grande?: boolean; aoAbrirIndices?: () => void }) {
  const u = ficha.unidade!
  const indexado = u.indice != null && u.contrato_unidades != null
  return (
    <header style={{ marginBottom: T.s4 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: T.s2, marginBottom: T.s2 }}>
        <h2 style={{ fontFamily: T.titulo, fontSize: grande ? 'var(--ps-fs-xl, 28px)' : T.fsLg, fontWeight: 600, margin: 0, color: T.texto }}>{u.unidade}</h2>
        <span style={{ fontSize: T.fsSm, color: T.suave }}>{u.empresa}</span>
        {u.box && <span style={{ ...selo(T.suave), display: 'inline-flex', alignItems: 'center' }}>Box {u.box}<AjudaCampo chave="ge.permutas.unidade.box" rota={ROTA} /></span>}
      </div>
      {u.partes.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: `${T.s1} ${T.s4}`, fontSize: T.fsSm, color: T.texto, marginBottom: T.s2 }}>
          {u.partes.map((p, i) => (
            <span key={i}>
              <strong>{p.nome}</strong>{p.documento ? ` · ${p.documento}` : ''}
              {p.contato ? <span style={{ color: T.suave, display: 'inline-flex', alignItems: 'center' }}>&nbsp;· {p.contato}{i === 0 ? <AjudaCampo chave="ge.permutas.parte.contato" rota={ROTA} /> : null}</span> : null}
            </span>
          ))}
        </div>
      )}
      {indexado && (
        <div data-testid="permutas-cotacao" style={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: T.s1, fontSize: T.fsSm, color: T.texto, background: tom(T.destaque, 10), borderRadius: T.raioBotao, padding: `${T.s1} ${T.s3}`, marginBottom: T.s4 }}>
          <strong>Cotação {u.indice}: {num3(u.cotacao_hoje)}</strong>
          <span style={{ color: T.suave }}>· competência {mesAno(u.cotacao_competencia)}{u.cotacao_fonte ? ` · fonte ${u.cotacao_fonte}` : ''} · base {num3(u.cotacao_base)} em {dataBr(u.data_base)}</span>
          <AjudaCampo chave="ge.permutas.painel.cotacao" rota={ROTA} />
        </div>
      )}
      {u.indice_base_falta && u.data_base && (
        <div role="alert" data-testid="permutas-ficha-falta-indice" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: T.s2, fontSize: T.fsSm, color: T.texto, background: tom(T.amarelo, 14), border: `1px solid ${tom(T.amarelo, 60)}`, borderRadius: T.raioBotao, padding: `${T.s2} ${T.s3}`, marginBottom: T.s4 }}>
          <AlertTriangle size={16} aria-hidden style={{ color: T.amarelo, flexShrink: 0 }} />
          <span style={{ flex: '1 1 240px', minWidth: 0 }}>
            <strong>Falta o {u.indice} de {mesAno(u.data_base)}</strong>: lance em Índices para o reajuste sair certo.
            <span style={{ color: T.suave }}> Por enquanto a base usa {mesAno(u.indice_base_competencia)} ({num3(u.cotacao_base)}), e os valores são provisórios.</span>
          </span>
          {aoAbrirIndices && !grande && (
            <span data-nao-imprimir style={{ display: 'inline-flex', alignItems: 'center' }}>
              <button type="button" onClick={aoAbrirIndices} style={botao()}>Lançar em Índices</button>
              <AjudaCampo chave="ge.permutas.indice.falta_base" rota={ROTA} testid="falta-indice-ficha" />
            </span>
          )}
        </div>
      )}
      {u.saldo_sem_indice && (
        <div role="status" data-testid="permutas-ficha-saldo-sem-indice" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: T.s2, fontSize: T.fsSm, color: T.texto, background: tom(T.amarelo, 10), borderRadius: T.raioBotao, padding: `${T.s2} ${T.s3}`, marginBottom: T.s4 }}>
          <span style={{ flex: '1 1 240px', minWidth: 0 }}>
            <strong>Saldo sem correção pelo {u.indice}</strong>: falta lançar a série do {u.indice} em Índices. Até lá o saldo é o valor do contrato menos o pago, em R$.
          </span>
          <AjudaCampo chave="ge.permutas.saldo_sem_indice" rota={ROTA} testid="saldo-sem-indice" />
        </div>
      )}
      {Number(u.valor_dinheiro) > 0.005 && (
        <dl data-testid="permutas-ficha-composicao" style={{ display: 'flex', flexWrap: 'wrap', gap: `${T.s1} ${T.s5}`, margin: `0 0 ${T.s3}`, fontSize: T.fsSm, color: T.texto }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: T.s1 }}>
            <dt style={{ color: T.suave }}>Contrato</dt>
            <dd style={{ margin: 0 }}><strong>{brl(u.valor_contrato_total)}</strong> · {composicaoContrato(u)}</dd>
            <AjudaCampo chave="ge.permutas.ficha.contrato_total" rota={ROTA} testid="composicao-contrato" />
          </div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: T.s1 }}>
            <dt style={{ color: T.suave }}>Saldo hoje</dt>
            <dd style={{ margin: 0 }}><strong>{brl(u.saldo_total)}</strong> · {partesImovelDinheiro(u.saldo_imovel, u.saldo_dinheiro)}{indexado ? ` (imóvel = ${un6(u.saldo_unidades)} ${u.indice})` : ''}</dd>
            <AjudaCampo chave="ge.permutas.painel.saldo" rota={ROTA} testid="composicao-saldo" />
          </div>
        </dl>
      )}
      <FaixaKpi itens={[
        ...(Number(u.valor_dinheiro) > 0.005 ? [
          { rotulo: 'Contrato', ajudaChave: 'ge.permutas.ficha.contrato_total', valor: brl(u.valor_contrato_total), apoio: composicaoContrato(u) },
          { rotulo: 'Pago do imóvel', ajudaChave: 'ge.permutas.painel.recebido', valor: brl(u.pago_rs), apoio: indexado ? `${un6(u.pago_unidades)} ${u.indice} · ${Number(u.pct_pago).toLocaleString('pt-BR')}%` : `${Number(u.pct_pago).toLocaleString('pt-BR')}%` },
          { rotulo: 'Saldo hoje', ajudaChave: 'ge.permutas.painel.saldo', valor: brl(u.saldo_total), apoio: partesImovelDinheiro(u.saldo_imovel, u.saldo_dinheiro) },
        ] : [
          { rotulo: 'Contrato', ajudaChave: 'hub.permutas.valor_permuta', valor: brl(u.contrato_base_rs), apoio: indexado ? `${un6(u.contrato_unidades)} ${u.indice}` : 'em R$' },
          { rotulo: 'Pago', ajudaChave: 'ge.permutas.painel.recebido', valor: brl(u.pago_rs), apoio: indexado ? `${un6(u.pago_unidades)} ${u.indice} · ${Number(u.pct_pago).toLocaleString('pt-BR')}%` : `${Number(u.pct_pago).toLocaleString('pt-BR')}%` },
          { rotulo: 'Saldo hoje', ajudaChave: 'ge.permutas.saldo_unidades', valor: brl(u.saldo_rs), apoio: indexado ? `${un6(u.saldo_unidades)} ${u.indice}` : u.saldo_sem_indice ? 'sem correção pelo índice' : undefined },
        ]),
        ...(u.aditivos ? [{ rotulo: 'Aditivos', ajudaChave: 'ge.permutas.aditivo_valor', valor: brl(u.aditivos_fixos_rs), apoio: u.aditivos_fixos_saldo > 0.005 ? `saldo ${brl(u.aditivos_fixos_saldo)}` : 'quitados' }] : []),
        ...(u.data_prevista_chaves ? [{ rotulo: 'Chaves', ajudaChave: 'ge.permutas.painel.chaves', valor: dataBr(u.data_prevista_chaves), apoio: u.dias_para_chaves != null ? (u.dias_para_chaves >= 0 ? `faltam ${u.dias_para_chaves} dias` : `há ${-u.dias_para_chaves} dias`) : undefined }] : []),
      ]} />
    </header>
  )
}

function ResumoAba({ a }: { a: FichaAba }) {
  if (a.chave === 'contrato') return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: `${T.s1} ${T.s4}`, fontSize: T.fsSm, color: T.texto, marginBottom: T.s3 }}>
      {a.descricao && a.descricao !== a.titulo && <span>{a.descricao}</span>}
      <span>Valor <strong>{brl(a.valor)}</strong>{a.tipo === 'indexado' && a.unidades != null ? ` (${un6(a.unidades)} ${a.indice ?? ''})` : ''}</span>
      {a.pago != null && <span>Pago <strong>{brl(a.pago)}</strong></span>}
      {a.saldo != null && <span>Saldo <strong>{brl(a.saldo)}</strong></span>}
      {a.pago_por && <span style={{ display: 'inline-flex', alignItems: 'center' }}>Pago por {a.pago_por}<AjudaCampo chave="ge.permutas.pago_por" rota={ROTA} testid="pago-por-aba" /></span>}
    </div>
  )
}

const ICONE_TIPO: Record<FichaLinha['tipo'], typeof Clock> = {
  contrato: KeyRound, aditivo: ListPlus, pagamento: CircleCheck, parcela: CalendarClock, reajuste: RotateCcw, chaves: KeyRound,
}

function Extrato({ linhas, pode, aoPedir, semFinanceiro, aoEditar }: { linhas: FichaLinha[]; pode: boolean; aoPedir: (l: FichaLinha, a: Acao) => void; semFinanceiro?: boolean; aoEditar?: (tipo: 'movimento' | 'parcela', id: string) => void }) {
  if (linhas.length === 0) return <p style={{ fontSize: T.fsSm, color: T.suave }}>Nenhum lançamento nesta aba ainda. Use <strong>Lançamentos</strong> para registrar pagamentos e parcelas.</p>
  return (
    <div data-testid="permutas-extrato" style={{ border: `1px solid ${T.borda}`, borderRadius: T.raioCartao, background: T.superficie, overflow: 'hidden' }}>
      <div data-nao-imprimir style={{ display: 'flex', alignItems: 'center', gap: T.s1, padding: `${T.s2} ${T.s4}`, fontSize: T.fsXs, color: T.suave, borderBottom: `1px solid ${T.borda}`, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        Extrato<AjudaCampo chave="ge.permutas.ficha.extrato" rota={ROTA} />
        <span style={{ flex: 1 }} />
        {!semFinanceiro && <span style={{ display: 'inline-flex', alignItems: 'center' }}>Financeiro<AjudaCampo chave="ge.permutas.fin.coluna" rota={ROTA} /></span>}
      </div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {linhas.map((l, i) => {
          const Ic = ICONE_TIPO[l.tipo]
          const cor = l.vencida ? T.vermelho : l.tipo === 'pagamento' ? T.verde : l.futura ? T.suave : T.texto
          const informativa = l.tipo === 'parcela' || l.tipo === 'chaves'
          return (
            <li key={`${l.item_tipo ?? l.tipo}-${l.item_id ?? i}`} data-tipo={l.tipo}
              style={{ display: 'flex', flexWrap: 'wrap', gap: `${T.s2} ${T.s4}`, padding: `${T.s3} ${T.s4}`, borderTop: i ? `1px solid ${T.borda}` : 'none', opacity: l.futura && !l.vencida ? 0.85 : 1 }}>
              <div style={{ display: 'flex', gap: T.s2, alignItems: 'flex-start', flex: '1 1 240px', minWidth: 0 }}>
                <span style={{ color: cor, marginTop: 2 }}><Ic size={16} aria-hidden /></span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: T.fsXs, color: T.suave, fontVariantNumeric: 'tabular-nums' }}>{dataBr(l.data)}{l.vencida ? ' · vencida' : l.tipo === 'parcela' ? (l.baixada ? ' · paga' : ' · a vencer') : ''}</div>
                  <div style={{ fontSize: T.fsSm, color: T.texto, fontWeight: 600 }}>{l.descricao}{l.nota ? <span style={{ fontWeight: 400, color: T.suave }}> · nota {l.nota}</span> : null}</div>
                  {(l.pago_por || l.acrescimo) && (
                    <div style={{ fontSize: T.fsXs, color: T.suave }}>
                      {l.pago_por ? `pago por ${l.pago_por}` : ''}{l.pago_por && l.acrescimo ? ' · ' : ''}{l.acrescimo ? `${l.acrescimo > 0 ? 'acréscimo' : 'desconto'} ${brl(Math.abs(l.acrescimo))}` : ''}
                    </div>
                  )}
                </div>
              </div>
              <div style={{ flex: '1 1 130px', textAlign: 'right', minWidth: 0 }}>
                <div style={{ fontSize: T.fsSm, fontWeight: 600, color: l.tipo === 'pagamento' ? T.verde : T.texto, fontVariantNumeric: 'tabular-nums' }}>
                  {l.tipo === 'pagamento' ? '− ' : ''}{brl(l.valor)}
                </div>
                {l.unidades != null && <div style={{ fontSize: T.fsXs, color: T.suave, fontVariantNumeric: 'tabular-nums' }}>{un6(l.unidades)} un{l.cotacao != null ? ` @ ${num3(l.cotacao)}` : ''}</div>}
              </div>
              <div style={{ flex: '1 1 130px', textAlign: 'right', minWidth: 0 }}>
                {!informativa || l.tipo === 'chaves' ? <>
                  <div style={{ fontSize: T.fsXs, color: T.suave }}>{l.tipo === 'chaves' ? 'a liquidar' : 'saldo'}</div>
                  <div style={{ fontSize: T.fsSm, fontWeight: 700, color: T.texto, fontVariantNumeric: 'tabular-nums' }}>{brl(l.saldo_rs)}</div>
                  {l.saldo_unidades != null && <div style={{ fontSize: T.fsXs, color: T.suave, fontVariantNumeric: 'tabular-nums' }}>{un6(l.saldo_unidades)} un</div>}
                </> : null}
              </div>
              {!semFinanceiro && (
                <div data-nao-imprimir style={{ flex: '1 1 220px', display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: T.s2, flexWrap: 'wrap' }}>
                  <CelulaFinanceiro l={l} pode={pode} aoPedir={aoPedir} />
                  {aoEditar && l.item_id && (l.item_tipo === 'movimento' || l.item_tipo === 'parcela') && (!l.vinculo || l.vinculo.decisao === 'pendente') && (
                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                      <button type="button" onClick={() => aoEditar(l.item_tipo as 'movimento' | 'parcela', l.item_id as string)}
                        style={{ ...botao(), minHeight: 36, paddingInline: T.s3, fontSize: T.fsXs }} aria-label={`Editar ${l.descricao}`} data-testid="permutas-extrato-editar">
                        <Pencil size={14} aria-hidden />Editar
                      </button>
                      <AjudaCampo chave={l.item_tipo === 'movimento' ? 'ge.permutas.mov_editar' : 'ge.permutas.cronograma.editar'} rota={ROTA} />
                    </span>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function CelulaFinanceiro({ l, pode, aoPedir }: { l: FichaLinha; pode: boolean; aoPedir: (l: FichaLinha, a: Acao) => void }) {
  const v = l.vinculo
  if (!v) return <span style={{ fontSize: T.fsXs, color: T.suave }}>—</span>
  const mini = { ...botao(), minHeight: 36, paddingInline: T.s3, fontSize: T.fsXs }
  if (v.decisao === 'pendente') return <>
    <span style={selo(T.destaque)}><Clock size={14} aria-hidden />{rotuloDecisao.pendente}</span>
    {pode && <>
      <button type="button" onClick={() => aoPedir(l, 'vinculado')} style={{ ...botao('principal'), minHeight: 36, paddingInline: T.s3, fontSize: T.fsXs }} data-testid="permutas-fin-enviar"><Send size={14} aria-hidden />Enviar</button>
      <button type="button" onClick={() => aoPedir(l, 'nao_vincular')} style={mini} data-testid="permutas-fin-nao"><Ban size={14} aria-hidden />Não vincular</button>
    </>}
  </>
  return <>
    {v.decisao === 'vinculado'
      ? <span style={selo(T.verde)} title={v.decidido_por ? `por ${v.decidido_por} em ${dataBr(v.decidido_em)}` : undefined}><CircleCheck size={14} aria-hidden />{v.titulo_tipo === 'baixa_por_permuta' ? 'Baixado por permuta' : 'Título no financeiro'}</span>
      : <span style={selo(T.suave)} title={v.motivo ?? undefined}><Ban size={14} aria-hidden />{rotuloDecisao.nao_vincular}</span>}
    {v.decisao === 'vinculado' && v.titulo_rota && (
      <a href={v.titulo_rota} style={{ ...mini, textDecoration: 'none' }} aria-label="Abrir no financeiro"><ExternalLink size={14} aria-hidden />Ver</a>
    )}
    {pode && <button type="button" onClick={() => aoPedir(l, 'desfazer')} style={mini} data-testid="permutas-fin-desfazer"><RotateCcw size={14} aria-hidden />Desfazer</button>}
    {v.decisao === 'nao_vincular' && v.motivo && <span style={{ fontSize: T.fsXs, color: T.suave, flexBasis: '100%', textAlign: 'right' }}>Motivo: {v.motivo}</span>}
  </>
}

// Gráfico do saldo (uma série, eixo único): linha 2px no tom de destaque, cruz + dica ao passar o dedo/mouse.
function GraficoSaldo({ pontos, indice }: { pontos: FichaLinha[]; indice: string }) {
  const [foco, setFoco] = useState<number | null>(null)
  const caixa = useRef<HTMLDivElement>(null)
  const [L, setL] = useState(640)
  useEffect(() => {
    const el = caixa.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setL(Math.max(240, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const A = 180, m = { e: 8, d: 8, t: 12, b: 24 }
  const ts = pontos.map(p => new Date((p.data ?? '') + 'T00:00:00').getTime())
  const vs = pontos.map(p => p.saldo_rs ?? 0)
  const t0 = Math.min(...ts), t1 = Math.max(...ts), vMax = Math.max(...vs, 1)
  const x = (t: number) => m.e + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * (L - m.e - m.d)
  const y = (v: number) => m.t + (1 - v / vMax) * (A - m.t - m.b)
  const caminho = pontos.map((_, i) => `${i ? 'L' : 'M'}${x(ts[i]).toFixed(1)},${y(vs[i]).toFixed(1)}`).join(' ')
  const p = foco != null ? pontos[foco] : null
  return (
    <figure data-nao-imprimir style={{ margin: `0 0 ${T.s5}`, border: `1px solid ${T.borda}`, borderRadius: T.raioCartao, padding: T.s4, background: T.superficie }}>
      <figcaption style={{ display: 'flex', alignItems: 'center', fontSize: T.fsSm, fontWeight: 600, color: T.texto, marginBottom: T.s2 }}>
        Evolução do saldo do contrato (R$, na cotação {indice} de cada data)<AjudaCampo chave="ge.permutas.ficha.grafico" rota={ROTA} />
      </figcaption>
      <div ref={caixa} style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${L} ${A}`} width={L} height={A} style={{ display: 'block' }} role="img" aria-label="Saldo do contrato ao longo do tempo"
          onMouseLeave={() => setFoco(null)}
          onMouseMove={e => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
            const px = ((e.clientX - r.left) / r.width) * L
            let melhor = 0
            ts.forEach((t, i) => { if (Math.abs(x(t) - px) < Math.abs(x(ts[melhor]) - px)) melhor = i })
            setFoco(melhor)
          }}>
          <line x1={m.e} x2={L - m.d} y1={A - m.b} y2={A - m.b} stroke={T.borda} strokeWidth={1} />
          <path d={caminho} fill="none" stroke={T.destaque} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {pontos.map((_, i) => <circle key={i} cx={x(ts[i])} cy={y(vs[i])} r={4} fill={T.destaque} stroke={T.superficie} strokeWidth={2} />)}
          {foco != null && <line x1={x(ts[foco])} x2={x(ts[foco])} y1={m.t} y2={A - m.b} stroke={T.suave} strokeWidth={1} strokeDasharray="3 3" />}
          <text x={m.e} y={A - 6} style={{ fontSize: T.fsXs }} fill={T.suave}>{mesAno(pontos[0].data)}</text>
          <text x={L - m.d} y={A - 6} style={{ fontSize: T.fsXs }} fill={T.suave} textAnchor="end">{mesAno(pontos[pontos.length - 1].data)}</text>
        </svg>
        {p && (
          <div role="tooltip" style={{ position: 'absolute', top: 0, left: `${(x(ts[foco!]) / L) * 100}%`, transform: `translateX(${x(ts[foco!]) > L / 2 ? '-105%' : '5%'})`, background: T.superficie, border: `1px solid ${T.borda}`, borderRadius: T.raioBotao, boxShadow: T.sombra, padding: `${T.s1} ${T.s2}`, fontSize: T.fsXs, color: T.texto, pointerEvents: 'none', whiteSpace: 'nowrap' }}>
            <div style={{ color: T.suave }}>{dataBr(p.data)} · {p.descricao}</div>
            <strong>{brl(p.saldo_rs)}</strong>{p.saldo_unidades != null ? ` · ${un6(p.saldo_unidades)} un` : ''}
          </div>
        )}
      </div>
    </figure>
  )
}

// Modo apresentar: a ficha em tela cheia, sem botões de lançamento (para a conversa com o permutante).
function Apresentacao({ children, aoSair }: { children: React.ReactNode; aoSair: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const sair = useRef(aoSair)
  useEffect(() => { sair.current = aoSair }, [aoSair])
  useEffect(() => {
    const aoSair = () => sair.current()
    const el = ref.current
    if (el?.requestFullscreen) el.requestFullscreen().catch(() => { /* sem tela cheia: segue como sobreposição */ })
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') aoSair() }
    const saiuTelaCheia = () => { if (!document.fullscreenElement) aoSair() }
    window.addEventListener('keydown', tecla)
    document.addEventListener('fullscreenchange', saiuTelaCheia)
    return () => {
      window.removeEventListener('keydown', tecla)
      document.removeEventListener('fullscreenchange', saiuTelaCheia)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
  }, [])
  return (
    <div ref={ref} data-nao-imprimir data-testid="permutas-apresentacao" role="dialog" aria-modal="true" aria-label="Apresentação da ficha"
      style={{ position: 'fixed', inset: 0, zIndex: 80, background: T.fundo, overflowY: 'auto', padding: 'var(--ps-space-6, 32px)' }}>
      <button type="button" onClick={aoSair} aria-label="Sair da apresentação" style={{ ...botao(), position: 'sticky', top: 0, float: 'right', zIndex: 1 }}><X size={18} aria-hidden />Sair</button>
      <div style={{ maxWidth: 'var(--ps-pagina-max, 1200px)', marginInline: 'auto' }}>{children}</div>
    </div>
  )
}
