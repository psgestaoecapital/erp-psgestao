'use client'
// Permutas 2.0 · fatia 3a (CEO 03/12) — lista: KPIs do grupo + um cartão por unidade, tudo de fn_permuta_painel
// (uma chamada; a tela só mostra o que o banco calcula). Toque no cartão abre a ficha da unidade.
import { AlertTriangle, Building2, CalendarClock, KeyRound, Pencil, Trash2, Wallet } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { ROTA, T, brl, botao, dataBr, mesAno, num3, composicaoContrato, partesImovelDinheiro, selo, tom, un6, type IndiceFaltando, type Painel, type Unidade } from './comum'
import { SeloIncompleta } from '../_leitor/PendenciasPermuta'
import type { Pendencia } from '../_leitor/api'

export type SituMapa = Record<string, { situacao: string; pendencias: Pendencia[] }>

type Props = {
  painel: Painel | null
  situMap?: SituMapa
  carregando: boolean
  erro: string | null
  aoTentar: () => void
  aoAbrir: (u: Unidade) => void
  aoEditar: (u: Unidade) => void
  aoExcluir: (u: Unidade) => void
  aoIncluir: () => void
  aoAbrirFila?: () => void
  aoAbrirIndices?: () => void
}

export function PainelUnidades({ painel, situMap, carregando, erro, aoTentar, aoAbrir, aoEditar, aoExcluir, aoIncluir, aoAbrirFila, aoAbrirIndices }: Props) {
  const k = painel?.kpis
  const unidades = painel?.unidades ?? []
  const anos = Object.entries(k?.a_receber_por_ano ?? {})
  const det = k?.a_receber_por_ano_detalhe ?? {}

  if (erro) return <ErroAmigavel descricao={erro} aoTentar={aoTentar} />

  return (
    <div data-testid="permutas-painel">
      <FaixaKpi
        carregando={carregando && !painel}
        itens={[
          { rotulo: 'Contratos ativos', ajudaChave: 'ge.permutas.painel.contratos', valor: String(k?.contratos_ativos ?? 0), apoio: `de ${k?.contratos ?? 0} unidade${(k?.contratos ?? 0) === 1 ? '' : 's'}` },
          { rotulo: 'Valor contratado hoje', ajudaChave: 'ge.permutas.painel.contratado', valor: brl(k?.valor_contratado_hoje) },
          { rotulo: 'Recebido', ajudaChave: 'ge.permutas.painel.recebido', valor: brl(k?.recebido) },
          { rotulo: 'Saldo a receber', ajudaChave: 'ge.permutas.painel.saldo', valor: brl(k?.saldo_a_receber), apoio: partesImovelDinheiro(k?.saldo_imovel, k?.saldo_dinheiro) || undefined },
          {
            rotulo: 'Aguardando o financeiro', ajudaChave: 'ge.permutas.fin.fila',
            valor: String(k?.aguardando_financeiro ?? 0),
            apoio: aoAbrirFila && (k?.aguardando_financeiro ?? 0) > 0
              ? <button type="button" onClick={aoAbrirFila} data-testid="permutas-kpi-fila" style={{ ...linkBotao }}>{brl(k?.aguardando_financeiro_valor)} · abrir a fila</button>
              : brl(k?.aguardando_financeiro_valor),
          },
          { rotulo: 'Parcelas vencidas', ajudaChave: 'ge.permutas.painel.vencidas', valor: String(k?.parcelas_vencidas ?? 0), apoio: brl(k?.parcelas_vencidas_valor) },
        ]}
      />

      {(k?.indices_faltando ?? []).map(f => <AvisoIndiceFaltando key={`${f.indice}-${f.competencia}`} f={f} aoAbrirIndices={aoAbrirIndices} />)}

      {anos.length > 0 && (
        <section aria-label="A receber por ano" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: T.s2, marginBottom: T.s5 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: T.fsSm, fontWeight: 600, color: T.suave }}>
            A receber por ano<AjudaCampo chave="ge.permutas.painel.por_ano" rota={ROTA} />
          </span>
          {(Number(k?.saldo_dinheiro) > 0.005 || Number(k?.saldo_imovel) > 0.005) && (
            <span data-testid="permutas-saldo-composicao" style={{ fontSize: T.fsSm, color: T.texto, flexBasis: '100%' }}>
              Total {brl(k?.saldo_a_receber)} = {partesImovelDinheiro(k?.saldo_imovel, k?.saldo_dinheiro).replace(' · ', ' + ')} (o mesmo do saldo a receber)
            </span>
          )}
          {anos.map(([ano, v]) => (
            <span key={ano} style={{ ...selo(T.texto), fontSize: T.fsSm, paddingBlock: T.s1 }}>
              <strong>{ano === 'sem_data' ? 'Sem data' : ano}</strong> {brl(v)}
              {det[ano] && <span style={{ fontWeight: 400, color: T.suave }}>· {partesImovelDinheiro(det[ano].imovel, det[ano].dinheiro)}</span>}
            </span>
          ))}
        </section>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: T.s2, marginBottom: T.s3 }}>
        <h2 style={{ fontFamily: T.titulo, fontSize: T.fsLg, fontWeight: 600, margin: 0, color: T.texto }}>Unidades</h2>
        <AjudaCampo chave="ge.permutas.painel.cartao" rota={ROTA} />
      </div>

      {carregando && !painel ? <Esqueleto linhas={4} altura={24} /> : unidades.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma unidade em permuta ainda"
          descricao="Cadastre o contrato da unidade (ou importe o fichário que você já tem) para acompanhar o que foi pago e o saldo corrigido pelo índice."
          icone={<Building2 size={28} strokeWidth={1.5} aria-hidden />}
          acao={<button type="button" onClick={aoIncluir} style={botao('principal')}>Incluir permuta</button>}
        />
      ) : (
        <div style={{ display: 'grid', gap: T.s4, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))' }}>
          {unidades.map(u => <CartaoUnidade key={u.id} u={u} pendencias={situMap?.[u.id]?.pendencias} aoAbrir={aoAbrir} aoEditar={aoEditar} aoExcluir={aoExcluir} />)}
        </div>
      )}
    </div>
  )
}

const linkBotao = { background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: T.destaque, fontWeight: 600, fontSize: T.fsSm, textDecoration: 'underline' } as const

function CartaoUnidade({ u, pendencias, aoAbrir, aoEditar, aoExcluir }: { u: Unidade; pendencias?: Pendencia[]; aoAbrir: (u: Unidade) => void; aoEditar: (u: Unidade) => void; aoExcluir: (u: Unidade) => void }) {
  const situacao = u.quitado ? { t: 'Quitada', c: T.verde } : u.parcelas_vencidas > 0 ? { t: 'Parcela vencida', c: T.vermelho } : { t: 'Em dia', c: T.suave }
  const pct = Math.max(0, Math.min(100, Number(u.pct_pago) || 0))
  const indexado = u.indice != null && u.contrato_unidades != null
  const proprietarios = u.partes.filter(p => p.nome).slice(0, 2)
  return (
    <article
      data-testid="permutas-cartao"
      data-unidade={u.unidade}
      style={{ background: T.superficie, border: `1px solid ${T.borda}`, borderRadius: T.raioCartao, boxShadow: T.sombra, display: 'flex', flexDirection: 'column', minWidth: 0 }}
    >
      <button
        type="button"
        onClick={() => aoAbrir(u)}
        aria-label={`Abrir a ficha de ${u.unidade}`}
        style={{ all: 'unset', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: T.s3, padding: T.s4, minWidth: 0 }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: T.s2 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: T.titulo, fontSize: T.fsBase, fontWeight: 600, color: T.texto, lineHeight: 1.3 }}>{u.unidade}</div>
            <div style={{ fontSize: T.fsXs, color: T.suave, marginTop: 2 }}>
              {u.empresa}{proprietarios.length ? ` · ${proprietarios.map(p => p.nome).join(', ')}` : u.contratante ? ` · ${u.contratante}` : ''}
            </div>
          </div>
          <span style={{ display: 'inline-flex', gap: T.s1, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <SeloIncompleta pendencias={pendencias} />
            <span style={selo(situacao.c)}>{situacao.t}</span>
          </span>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: T.fsXs, color: T.suave, marginBottom: T.s1 }}>
            <span>Pago {pct.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span>
            {indexado && <span>{u.indice}</span>}
          </div>
          <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} style={{ height: 8, background: tom(T.texto, 8), borderRadius: 999, overflow: 'hidden' }}>
            <div style={{ width: `${pct}%`, height: '100%', background: u.quitado ? T.verde : T.destaque, borderRadius: 999 }} />
          </div>
        </div>

        <dl style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: `${T.s2} ${T.s4}`, margin: 0 }}>
          {Number(u.valor_dinheiro) > 0.005
            ? <Dado rotulo="Contrato" valor={brl(u.valor_contrato_total)} apoio={composicaoContrato(u)} />
            : <Dado rotulo="Contrato" valor={brl(u.contrato_base_rs)} apoio={indexado ? `${un6(u.contrato_unidades)} ${u.indice}` : 'em R$'} />}
          <Dado rotulo="Pago" valor={brl(u.pago_rs)} apoio={u.ultimo_pagamento ? `último em ${dataBr(u.ultimo_pagamento)}` : 'nenhum pagamento'} />
          <Dado rotulo="Saldo hoje" valor={brl(u.saldo_total ?? u.saldo_rs)} forte
            apoio={Number(u.saldo_dinheiro) > 0.005 ? partesImovelDinheiro(u.saldo_imovel, u.saldo_dinheiro) : indexado ? `${un6(u.saldo_unidades)} ${u.indice}` : undefined} />
          <Dado rotulo="Aditivos" valor={u.aditivos ? brl(u.aditivos_fixos_rs) : '—'} apoio={u.aditivos ? (u.aditivos_fixos_saldo > 0.005 ? `saldo ${brl(u.aditivos_fixos_saldo)}` : 'quitados') : 'nenhum'} />
        </dl>

        {indexado && (
          <div style={{ fontSize: T.fsXs, color: T.suave }}>
            Cotação {u.indice} {num3(u.cotacao_hoje)} · {mesAno(u.cotacao_competencia)}{u.cotacao_fonte ? ` · ${u.cotacao_fonte}` : ''}
          </div>
        )}
        {u.indice_base_falta && u.data_base && (
          <span style={{ ...selo(T.amarelo), whiteSpace: 'normal' }} data-testid="permutas-falta-indice-cartao">
            <AlertTriangle size={14} aria-hidden />Falta o {u.indice} de {mesAno(u.data_base)}: valores provisórios
          </span>
        )}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: T.s2 }}>
          {u.parcelas_vencidas > 0 && (
            <span style={selo(T.vermelho)}><CalendarClock size={14} aria-hidden />{brl(u.parcelas_vencidas_valor)} vencido{u.vencida_desde ? ` desde ${dataBr(u.vencida_desde)}` : ''}</span>
          )}
          {u.aguardando_financeiro > 0 && (
            <span style={selo(T.destaque)}><Wallet size={14} aria-hidden />{u.aguardando_financeiro} aguardando o financeiro</span>
          )}
          {u.data_prevista_chaves && !u.quitado && (
            <span style={selo(T.suave)}><KeyRound size={14} aria-hidden />
              Chaves {dataBr(u.data_prevista_chaves)}{u.dias_para_chaves != null ? (u.dias_para_chaves >= 0 ? ` · faltam ${u.dias_para_chaves} dias` : ` · há ${-u.dias_para_chaves} dias`) : ''}
            </span>
          )}
        </div>
      </button>

      <div style={{ display: 'flex', gap: T.s2, borderTop: `1px solid ${T.borda}`, padding: `${T.s2} ${T.s4}`, alignItems: 'center' }}>
        <button type="button" onClick={() => aoAbrir(u)} style={{ ...botao('principal'), flex: 1 }} data-testid="permutas-abrir-ficha">Abrir ficha</button>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => aoEditar(u)} style={botao()} aria-label={`Editar ${u.unidade}`}><Pencil size={16} aria-hidden /></button>
          <AjudaCampo chave="hub.permutas.editar" rota={ROTA} testid={`editar-${u.id}`} />
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={() => aoExcluir(u)} style={botao('perigo')} aria-label={`Excluir ${u.unidade}`}><Trash2 size={16} aria-hidden /></button>
          <AjudaCampo chave="hub.permutas.excluir" rota={ROTA} testid={`excluir-${u.id}`} />
        </span>
      </div>
    </article>
  )
}

function Dado({ rotulo, valor, apoio, forte }: { rotulo: string; valor: string; apoio?: string; forte?: boolean }) {
  return (
    <div style={{ minWidth: 0 }}>
      <dt style={{ fontSize: T.fsXs, color: T.suave }}>{rotulo}</dt>
      <dd style={{ margin: 0, fontSize: forte ? T.fsBase : T.fsSm, fontWeight: forte ? 700 : 600, color: T.texto, fontVariantNumeric: 'tabular-nums' }}>{valor}</dd>
      {apoio && <dd style={{ margin: 0, fontSize: T.fsXs, color: T.suave, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>{apoio}</dd>}
    </div>
  )
}

/** Aviso: a série do índice não tem o mês-base de algum contrato (o cálculo usa o mês anterior, provisório) */
export function AvisoIndiceFaltando({ f, aoAbrirIndices }: { f: IndiceFaltando; aoAbrirIndices?: () => void }) {
  return (
    <div role="alert" data-testid="permutas-falta-indice" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: T.s2, padding: `${T.s3} ${T.s4}`, marginBottom: T.s4, borderRadius: T.raioCartao, background: tom(T.amarelo, 14), border: `1px solid ${tom(T.amarelo, 60)}`, color: T.texto, fontSize: T.fsSm }}>
      <AlertTriangle size={18} aria-hidden style={{ color: T.amarelo, flexShrink: 0 }} />
      <span style={{ flex: '1 1 260px', minWidth: 0 }}>
        <strong>Falta o {f.indice} de {mesAno(f.competencia)}</strong>: lance em Índices para o reajuste sair certo.
        <span style={{ color: T.suave }}> Até lá, {f.unidades === 1 ? 'a unidade usa' : `as ${f.unidades} unidades usam`} o último mês lançado antes dele, e os valores são provisórios.</span>
      </span>
      {aoAbrirIndices && (
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" onClick={aoAbrirIndices} style={botao('principal')} data-testid="permutas-falta-indice-abrir">Lançar em Índices</button>
          <AjudaCampo chave="ge.permutas.indice.falta_base" rota={ROTA} />
        </span>
      )}
    </div>
  )
}
