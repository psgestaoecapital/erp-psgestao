'use client'
// P&M · CONTRATADO × REALIZADO (Blueprint P&M §2 · Fase 1 · P6 — META CEO 02/11).
// Por cliente e item do contrato: o contratado (ex.: 4 posts/mês), o realizado (jobs do serviço no período),
// saldo, % e situação (verde/amarelo/vermelho). O alerta amarelo de ultrapassagem ao criar/mover job usa a RPC
// fn_pm_contrato_item_previa (nunca bloqueia). Escopo por company_id (RD-45). "?" RD-95.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem emoji.
// Code: desenvolvedor_4_g.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

const TEXTM = 'var(--ps-texto-suave)'
const VERDE = 'var(--ps-verde)', AMBAR = 'var(--ps-amarelo)', VERMELHO = 'var(--ps-vermelho)'

type Linha = {
  contrato_id: string; item_id: string; cliente_id: string | null; cliente_nome: string
  tipo_servico: string | null; servico_id: string | null; servico_nome: string | null
  unidade: string | null; periodicidade: string | null
  contratado: number; realizado: number; saldo: number; pct: number | null; status: 'ok' | 'atencao' | 'estourado'
}

const mesAtual = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
const nfmt = (v: number | null) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }))

const SELO: Record<Linha['status'], { txt: string; bg: string; fg: string }> = {
  ok: { txt: 'No prazo', bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)', fg: VERDE },
  atencao: { txt: 'No limite', bg: 'color-mix(in srgb, var(--ps-amarelo) 14%, transparent)', fg: AMBAR },
  estourado: { txt: 'Ultrapassou', bg: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)', fg: VERMELHO },
}

export default function ContratadoRealizadoPage() {
  const { companyIds, loading: loadingCompany } = useCompanyIds()
  const empresa = companyIds[0] ?? null
  const [mes, setMes] = useState(mesAtual())
  const [cliente, setCliente] = useState<string>('todos')
  const [linhas, setLinhas] = useState<Linha[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_contratado_realizado', { p_company_id: empresa, p_mes: `${mes}-01`, p_cliente_id: null })
    if (error) { setErro('Não foi possível carregar o acompanhamento agora.'); setLinhas([]); setLoading(false); return }
    setLinhas((data ?? []) as Linha[])
    setLoading(false)
  }, [empresa, mes])

  useEffect(() => { void carregar() }, [carregar])

  const clientes = useMemo(() => {
    const m = new Map<string, string>()
    linhas.forEach((l) => { if (l.cliente_id) m.set(l.cliente_id, l.cliente_nome) })
    return Array.from(m, ([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [linhas])

  const visiveis = useMemo(
    () => (cliente === 'todos' ? linhas : linhas.filter((l) => l.cliente_id === cliente)),
    [linhas, cliente],
  )
  const resumo = useMemo(() => ({
    estourado: visiveis.filter((l) => l.status === 'estourado').length,
    atencao: visiveis.filter((l) => l.status === 'atencao').length,
    ok: visiveis.filter((l) => l.status === 'ok').length,
  }), [visiveis])

  const card: CSSProperties = { background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', boxShadow: 'var(--ps-sombra)' }
  const th: CSSProperties = { textAlign: 'left', padding: '10px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, textTransform: 'uppercase', letterSpacing: '.03em', whiteSpace: 'nowrap' }
  const td: CSSProperties = { padding: '12px', borderTop: '1px solid var(--ps-borda)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)', verticalAlign: 'middle' }
  const campo: CSSProperties = { padding: '9px 12px', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', background: 'var(--ps-superficie)' }

  const Selo = ({ s }: { s: Linha['status'] }) => {
    const v = SELO[s]
    return <span style={{ background: v.bg, color: v.fg, fontWeight: 700, fontSize: 'var(--ps-fs-xs)', padding: '3px 10px', borderRadius: 999, whiteSpace: 'nowrap' }}>{v.txt}</span>
  }

  return (
    <PaginaPremium
      titulo="Contratado × realizado"
      subtitulo="O que cada cliente contratou e o que já virou job no período. O amarelo avisa que está no limite; o vermelho, que passou do contratado — sempre como aviso, nunca como bloqueio."
    >
      {/* filtros */}
      <div className="flex flex-wrap items-end" style={{ ...card, padding: 16, gap: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-4)' }}>
        <label className="flex flex-col" style={{ gap: 6, fontSize: 'var(--ps-fs-sm)', color: TEXTM, fontWeight: 600 }}>
          <span className="inline-flex items-center" style={{ gap: 4 }}>Mês <AjudaCampo chave="pm.contratado.filtro_mes" /></span>
          <input type="month" value={mes} onChange={(e) => setMes(e.target.value || mesAtual())} style={{ ...campo, minWidth: 160 }} />
        </label>
        <label className="flex flex-col" style={{ gap: 6, fontSize: 'var(--ps-fs-sm)', color: TEXTM, fontWeight: 600 }}>
          <span className="inline-flex items-center" style={{ gap: 4 }}>Cliente <AjudaCampo chave="pm.contratado.filtro_cliente" /></span>
          <select value={cliente} onChange={(e) => setCliente(e.target.value)} style={{ ...campo, minWidth: 200 }}>
            <option value="todos">Todos</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap items-center" style={{ marginLeft: 'auto', gap: 'var(--ps-space-2)' }}>
          <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, gap: 4 }}>
            Situação <AjudaCampo chave="pm.contratado.alerta" />
          </span>
          {resumo.estourado > 0 && <Selo s="estourado" />}
          {resumo.atencao > 0 && <Selo s="atencao" />}
        </div>
      </div>

      {/* conteúdo */}
      {loading || loadingCompany ? (
        <div style={{ ...card, padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM }}>Carregando…</div>
      ) : erro ? (
        <ErroAmigavel titulo="Não foi possível carregar o acompanhamento" descricao={erro} aoTentar={() => void carregar()} />
      ) : visiveis.length === 0 ? (
        <EstadoVazio
          titulo="Nenhum item contratado neste mês"
          descricao="Cadastre os itens do contrato de cada cliente para acompanhar aqui o contratado × realizado."
          acao={(
            <Link href="/dashboard/pm/contratos" style={{ padding: '10px 20px', borderRadius: 'var(--ps-raio-botao)', background: 'var(--ps-destaque)', color: 'var(--ps-superficie)', fontWeight: 600, fontSize: 'var(--ps-fs-sm)', textDecoration: 'none' }}>
              Cadastrar itens do contrato em P&amp;M › Contratos
            </Link>
          )}
        />
      ) : (
        <>
          {/* tabela (telas largas) */}
          <div className="cr-tabela" style={{ ...card, overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: 'var(--ps-fundo)' }}>
                  <th style={th}>Cliente <AjudaCampo chave="pm.contratado.col_cliente" /></th>
                  <th style={th}>Item / serviço <AjudaCampo chave="pm.contratado.col_item" /></th>
                  <th style={{ ...th, textAlign: 'right' }}>Contratado <AjudaCampo chave="pm.contratado.col_contratado" /></th>
                  <th style={{ ...th, textAlign: 'right' }}>Realizado <AjudaCampo chave="pm.contratado.col_realizado" /></th>
                  <th style={{ ...th, textAlign: 'right' }}>Saldo <AjudaCampo chave="pm.contratado.col_saldo" /></th>
                  <th style={{ ...th, textAlign: 'right' }}>% <AjudaCampo chave="pm.contratado.col_pct" /></th>
                  <th style={th}>Situação <AjudaCampo chave="pm.contratado.col_status" /></th>
                </tr>
              </thead>
              <tbody>
                {visiveis.map((l) => (
                  <tr key={l.item_id}>
                    <td style={td}>{l.cliente_nome}</td>
                    <td style={td}>{l.servico_nome || l.tipo_servico || '—'}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{nfmt(l.contratado)} {l.unidade ? <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>{l.unidade}</span> : null}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{nfmt(l.realizado)}</td>
                    <td style={{ ...td, textAlign: 'right', color: l.saldo < 0 ? VERMELHO : 'var(--ps-texto)' }}>{nfmt(l.saldo)}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{l.pct == null ? '—' : `${nfmt(l.pct)}%`}</td>
                    <td style={td}><Selo s={l.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* cards (celular) */}
          <div className="cr-cards" style={{ display: 'none', flexDirection: 'column', gap: 'var(--ps-space-3)' }}>
            {visiveis.map((l) => (
              <div key={l.item_id} style={{ ...card, padding: 14 }}>
                <div className="flex items-start justify-between" style={{ gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 800, color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-md)' }}>{l.servico_nome || l.tipo_servico || '—'}</div>
                    <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>{l.cliente_nome}</div>
                  </div>
                  <Selo s={l.status} />
                </div>
                <div className="grid" style={{ gridTemplateColumns: 'repeat(4,1fr)', gap: 8, marginTop: 'var(--ps-space-3)', textAlign: 'center' }}>
                  {[
                    ['Contratado', `${nfmt(l.contratado)}${l.unidade ? ' ' + l.unidade : ''}`],
                    ['Realizado', nfmt(l.realizado)],
                    ['Saldo', nfmt(l.saldo)],
                    ['%', l.pct == null ? '—' : `${nfmt(l.pct)}%`],
                  ].map(([k, v]) => (
                    <div key={k}>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, textTransform: 'uppercase', letterSpacing: '.03em' }}>{k}</div>
                      <div style={{ fontSize: 'var(--ps-fs-md)', fontWeight: 700, color: k === 'Saldo' && l.saldo < 0 ? VERMELHO : 'var(--ps-texto)' }}>{v}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <p style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)', marginTop: 'var(--ps-space-5)', borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-3)' }}>
        O realizado conta os jobs do serviço no contrato, no período — jobs excluídos não entram. Itens por projeto ou
        único somam o contrato inteiro.
      </p>

      <style>{`
        @media (max-width: 720px) {
          .cr-tabela { display: none !important; }
          .cr-cards { display: flex !important; }
        }
      `}</style>
    </PaginaPremium>
  )
}
