'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { compararContaExtrato } from '@/lib/financeiro/saldoContaExtrato'
import { saldosPorConta, rotuloDataSaldo, type ContaSaldo } from '@/lib/financeiro/saldoPorConta'

// FIN-R1 · SALDO BANCÁRIO LIDO, NÃO CALCULADO (veredito da sonda #1156).
// Fonte única: fn_saldos_empresa — classifica banco × caixa × cartão × controle e
// devolve o saldo LIDO do extrato quando existe. saldo_atual saiu da tela.
// RD-106: cor só por token PS. Mantém o hex original como fallback dentro de var().
// Soft = tinta clara do token sobre a superfície (color-mix); cinza/linha = estrutura sobre transparente.
const estruturaAlfa = (pct: number) => `color-mix(in srgb, var(--ps-estrutura, #3D2314) ${pct}%, transparent)`
const COLORS = {
  espresso: 'var(--ps-estrutura, #3D2314)',
  offWhite: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 3%, var(--ps-superficie, #FFFFFF))',
  dourado: 'var(--ps-destaque, #C8941A)',
  douradoSoft: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 10%, var(--ps-superficie, #FFFFFF))',
  verde: 'var(--ps-verde, #3B6D11)',
  verdeSoft: 'color-mix(in srgb, var(--ps-verde, #3B6D11) 12%, var(--ps-superficie, #FFFFFF))',
  ambar: 'var(--ps-amarelo, #A87810)',
  ambarSoft: 'color-mix(in srgb, var(--ps-amarelo, #A87810) 12%, var(--ps-superficie, #FFFFFF))',
  ambarBorda: 'color-mix(in srgb, var(--ps-amarelo, #A87810) 30%, var(--ps-superficie, #FFFFFF))',
  vermelho: 'var(--ps-vermelho, #A32D2D)',
  cinza: estruturaAlfa(45),
  linha: estruturaAlfa(12),
}

type Bloco = { total: number; contas?: number; contas_sem_leitura?: number; lido_em?: string | null; origem?: string | null }
type Diferenca = { valor: number; movimentos_pendentes: number; ultima_conciliacao: string | null }
type Saldos = {
  sem_plano?: boolean
  sem_acesso?: boolean
  bancario: Bloco
  gerencial: { total: number }
  caixa: { total: number; contas: number }
  cartao: { total: number; contas: number }
  tem_extrato: boolean
  diferenca: Diferenca | null
  sem_conta?: { recebido: number; pago: number; n_titulos: number; valor: number }
  contas?: ContaSaldo[]
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function maisDe24h(iso: string | null | undefined): boolean {
  if (!iso) return false
  return Date.now() - new Date(iso).getTime() > 24 * 3600 * 1000
}
function nomeOrigem(o: string | null | undefined): string {
  if (o === 'api_sicoob') return 'Sicoob'
  if (o === 'api_pluggy') return 'Pluggy'
  if (o === 'ofx') return 'OFX'
  if (o === 'manual') return 'lançamento manual'
  return o || 'extrato'
}

export default function HeroSaldoBancario({ companyId }: { companyId: string }) {
  const router = useRouter()
  const [d, setD] = useState<Saldos | null>(null)
  const [bancos, setBancos] = useState<Record<string, string | null>>({})
  const [loading, setLoading] = useState(true)
  const [showComp, setShowComp] = useState(false)

  useEffect(() => {
    if (!companyId) return
    let ignore = false
    setLoading(true)
    ;(async () => {
      const [{ data }, { data: cad }] = await Promise.all([
        supabase.rpc('fn_saldos_empresa', { p_company_ids: [companyId] }),
        supabase.from('erp_banco_contas').select('id,banco').eq('company_id', companyId),
      ])
      if (!ignore) {
        setD(data as Saldos)
        setBancos(Object.fromEntries(((cad ?? []) as { id: string; banco: string | null }[]).map((b) => [b.id, b.banco])))
        setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [companyId])

  if (loading) {
    return (
      <div style={cardTopo}>
        <div style={{ fontSize: 12, color: COLORS.cinza }}>Carregando saldo…</div>
      </div>
    )
  }
  if (!d || d.sem_plano || d.sem_acesso) return null

  const banc = d.bancario || { total: 0 }
  const temLeitura = (banc.contas ?? 0) > 0
  const temContaBanco = temLeitura || (banc.contas_sem_leitura ?? 0) > 0
  const principal = temLeitura ? banc.total : (temContaBanco ? d.gerencial.total : null)
  const origem: 'lido' | 'calculado' | 'sem_dado' = temLeitura ? 'lido' : (temContaBanco ? 'calculado' : 'sem_dado')
  const semNada = !temContaBanco && d.caixa.contas === 0 && d.cartao.contas === 0

  if (semNada) {
    return (
      <div style={cardTopo}>
        <div style={rotulo}>Saldo bancário</div>
        <div style={{ fontSize: 14, color: COLORS.espresso, opacity: 0.7 }}>
          Cadastre uma conta bancária pra ver seu saldo aqui.
        </div>
      </div>
    )
  }

  const negativo = (principal ?? 0) < 0
  // #3952: um bloco por conta bancária ativa (empresa com Sicredi + Cresol vê cada saldo) e o total embaixo.
  const porConta = saldosPorConta(d.contas ?? [], bancos)
  const badge = origem === 'lido'
    ? { txt: `lido do ${nomeOrigem(banc.origem)}${banc.lido_em ? ' · saldo de ' + rotuloDataSaldo(banc.lido_em) : ''}`, cor: COLORS.verde, bg: COLORS.verdeSoft }
    : origem === 'calculado'
      ? { txt: '📐 calculado (saldo inicial + títulos liquidados)', cor: COLORS.ambar, bg: COLORS.ambarSoft }
      : { txt: '— sem leitura de extrato', cor: COLORS.cinza, bg: 'transparent' }

  return (
    <div style={{ marginBottom: 16 }}>
      {/* dois cards: bancário (lido) × gerencial (calculado) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
        {/* Bancário */}
        <div style={cardTopo}>
          <div style={rotulo}>🏦 Saldo bancário</div>
          {origem === 'lido' && porConta.linhas.length > 1 && (
            <div data-testid="saldo-por-conta" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
              {porConta.linhas.map((l) => (
                <div key={l.id} data-testid="saldo-conta" style={{ background: 'var(--ps-superficie, #FFFFFF)', border: `1px solid ${COLORS.linha}`, borderRadius: 10, padding: '8px 12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: COLORS.espresso }}>
                      {l.nome}{l.banco && !l.nome.toLowerCase().includes(l.banco.toLowerCase()) ? <span style={{ fontWeight: 400, color: COLORS.cinza }}> · {l.banco}</span> : null}
                    </span>
                    <span style={{ fontSize: 16, fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: (l.saldo ?? 0) < 0 ? COLORS.vermelho : COLORS.espresso }}>{fmt(l.saldo)}</span>
                  </div>
                  <div style={{ fontSize: 11.5, color: COLORS.cinza, marginTop: 2, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                    {l.saldo === null
                      ? <span>sem leitura de extrato</span>
                      : <span>saldo de {l.data} · {nomeOrigem(l.origem)}</span>}
                    {l.comparacao && (
                      <span style={{ color: l.comparacao.bate ? COLORS.verde : COLORS.ambar }}>
                        {' · '}{l.comparacao.bate ? 'sistema e extrato batem' : <>diferença sistema − extrato: <b>{fmt(l.comparacao.diferenca)}</b></>}
                      </span>
                    )}
                    <AjudaCampo chave="ge.saldo.conta_extrato" rota={ROTA_AJUDA_SALDO} />
                  </div>
                </div>
              ))}
              <div style={{ fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 1, fontWeight: 600, marginTop: 4 }}>Total das contas</div>
            </div>
          )}
          <div style={{ fontSize: 32, fontWeight: 700, color: negativo ? COLORS.vermelho : COLORS.espresso, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
            {fmt(principal)}
          </div>
          <div style={{ display: 'inline-block', marginTop: 8, fontSize: 11.5, fontWeight: 600, color: badge.cor, background: badge.bg, padding: badge.bg === 'transparent' ? 0 : '2px 8px', borderRadius: 6 }}>
            {badge.txt}
          </div>
          {origem === 'lido' && maisDe24h(banc.lido_em) && (
            <div style={{ fontSize: 11, color: COLORS.ambar, marginTop: 6 }}>⚠️ leitura de ontem — importe o extrato para atualizar</div>
          )}
          {(banc.contas_sem_leitura ?? 0) > 0 && (
            <div style={{ fontSize: 11, color: COLORS.cinza, marginTop: 6 }}>
              ⚠️ {banc.contas_sem_leitura} {banc.contas_sem_leitura === 1 ? 'conta sem leitura' : 'contas sem leitura'} de extrato
            </div>
          )}
        </div>

        {/* Gerencial */}
        <div style={{ ...cardTopo, background: 'var(--ps-superficie, #FFFFFF)' }}>
          <div style={rotulo}>📊 Saldo gerencial</div>
          <div style={{ fontSize: 32, fontWeight: 700, color: (d.gerencial.total < 0) ? COLORS.vermelho : COLORS.espresso, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1 }}>
            {fmt(d.gerencial.total)}
          </div>
          <div style={{ fontSize: 11.5, color: COLORS.cinza, marginTop: 8 }}>saldo inicial + títulos liquidados</div>
          <button type="button" onClick={() => setShowComp(true)}
            style={{ marginTop: 8, fontSize: 11.5, fontWeight: 600, color: COLORS.espresso, background: 'transparent', border: `1px solid ${COLORS.linha}`, borderRadius: 8, padding: '4px 10px', cursor: 'pointer' }}>
            🔍 Como é composto?
          </button>
        </div>
      </div>
      {showComp && <SaldoComposicaoModal companyId={companyId} onClose={() => setShowComp(false)} />}

      {/* Faixa de diferença — só quando há extrato importado (guarda anti-ruído) */}
      {d.tem_extrato && d.diferenca && temLeitura && (
        <button
          type="button"
          onClick={() => router.push('/dashboard/financeiro/conciliacao/inbox')}
          style={{ width: '100%', textAlign: 'left', marginTop: 12, padding: '12px 16px', background: COLORS.ambarSoft, border: `1px solid ${COLORS.ambarBorda}`, borderRadius: 12, cursor: 'pointer', font: 'inherit' }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.ambar }}>
            ⚠️ Diferença banco × sistema: {fmt(d.diferenca.valor)}
          </div>
          <div style={{ fontSize: 12, color: estruturaAlfa(70), marginTop: 3 }}>
            {d.diferenca.movimentos_pendentes} movimento{d.diferenca.movimentos_pendentes === 1 ? '' : 's'} a conciliar
            {d.diferenca.ultima_conciliacao ? ` · última conciliação ${new Date(d.diferenca.ultima_conciliacao + 'T00:00:00').toLocaleDateString('pt-BR')}` : ''}
            {'  ·  Conciliar agora →'}
          </div>
        </button>
      )}

      {/* Títulos baixados SEM conta atribuída — não entram em conta nenhuma (regra por conta) */}
      {d.sem_conta && d.sem_conta.n_titulos > 0 && (
        <button
          type="button"
          onClick={() => router.push('/dashboard/financeiro/pagar')}
          style={{ width: '100%', textAlign: 'left', marginTop: 12, padding: '12px 16px', background: 'color-mix(in srgb, var(--ps-destaque, #C8941A) 6%, var(--ps-superficie, #FFFFFF))', border: `1px solid ${COLORS.linha}`, borderRadius: 12, cursor: 'pointer', font: 'inherit' }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.espresso }}>
            📌 {d.sem_conta.n_titulos} título{d.sem_conta.n_titulos === 1 ? '' : 's'} baixado{d.sem_conta.n_titulos === 1 ? '' : 's'} sem conta — {fmt(Math.abs(d.sem_conta.valor))}
          </div>
          <div style={{ fontSize: 12, color: estruturaAlfa(70), marginTop: 3 }}>
            Não entram no saldo de nenhuma conta. Atribua a conta na baixa para eles contarem. Ver títulos →
          </div>
        </button>
      )}

      {/* Caixa e Cartão — cards separados, NUNCA somados no bancário */}
      {(d.caixa.contas > 0 || d.cartao.contas > 0) && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginTop: 12 }}>
          {d.caixa.contas > 0 && (
            <div style={cardMini}>
              <div style={{ ...rotuloMini, display: 'flex', alignItems: 'center', gap: 4 }}>💵 Caixa (espécie)<AjudaCampo chave="ge.saldo.caixa_especie" rota={ROTA_AJUDA_SALDO} /></div>
              <div style={valorMini}>{fmt(d.caixa.total)}</div>
              <div style={legendaMini}>{d.caixa.contas} {d.caixa.contas === 1 ? 'conta' : 'contas'}</div>
            </div>
          )}
          {d.cartao.contas > 0 && (
            <div style={cardMini}>
              <div style={{ ...rotuloMini, display: 'flex', alignItems: 'center', gap: 4 }}>💳 Cartão (fatura)<AjudaCampo chave="ge.saldo.cartao_fatura" rota={ROTA_AJUDA_SALDO} /></div>
              <div style={valorMini}>{fmt(d.cartao.total)}</div>
              <div style={legendaMini}>{d.cartao.contas} {d.cartao.contas === 1 ? 'cartão' : 'cartões'} · não soma no banco</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Composição do saldo (chamados #23 Julia / #25 Jordana) — explica de onde vem o número:
// por conta, saldo inicial (na SUA data) + recebido − pago = saldo. E mostra a DATA que o cálculo
// USA hoje — se divergir da data da conta, a própria tela mostra o bug (fix per-conta vem depois).
type CompConta = { conta_id?: string; saldo_extrato?: number | null; nome: string; saldo_inicial: number; data_saldo_inicial: string | null; data_diverge_do_calculo: boolean; tem_assinatura?: boolean; janela_subtraida?: number; recebido: number; pago: number; transf_entrada?: number; transf_saida?: number; saldo: number }
type CompTransf = { id: string; data: string; valor: number; origem: string; destino: string; conta_na_saida: boolean; conta_na_entrada: boolean }
type Composicao = { ok?: boolean; data_efetiva_calculo_atual: string | null; contas: CompConta[]; sem_conta: { recebido: number; pago: number }; total_saldo_inicial: number; total_recebido: number; total_pago: number; total_transferencias_entrada?: number; total_transferencias_saida?: number; transferencias?: CompTransf[]; saldo_composto: number; total_janela_subtraida?: number; saldo_gerencial_atual: number }
const dBR = (s: string | null) => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—'
// #2751 etapa 3 (Jordana/Gean): por conta, o saldo do sistema ao lado do saldo lido no último extrato importado
type LeituraExtrato = { saldo_extrato_em: string | null; saldo_extrato_origem: string | null }
const ROTA_AJUDA_SALDO = '/dashboard/gestao-empresarial'

function SaldoComposicaoModal({ companyId, onClose }: { companyId: string; onClose: () => void }) {
  const [c, setC] = useState<Composicao | null>(null)
  const [leituras, setLeituras] = useState<Record<string, LeituraExtrato>>({})
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let ignore = false
    ;(async () => {
      const [{ data }, { data: lidas }] = await Promise.all([
        supabase.rpc('fn_saldo_composicao', { p_company_ids: [companyId] }),
        supabase.from('erp_banco_contas').select('id,saldo_extrato_em,saldo_extrato_origem').eq('company_id', companyId),
      ])
      if (!ignore) {
        setC(data as Composicao)
        setLeituras(Object.fromEntries(((lidas ?? []) as ({ id: string } & LeituraExtrato)[]).map((l) => [l.id, l])))
        setLoading(false)
      }
    })()
    return () => { ignore = true }
  }, [companyId])
  const algumaDiverge = !!c?.contas?.some((x) => x.data_diverge_do_calculo && x.saldo_inicial > 0)
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura, #3D2314) 55%, transparent)', zIndex: 90, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'var(--ps-superficie, #FFFFFF)', borderRadius: 14, padding: 20, width: 'min(620px,100%)', maxHeight: '90vh', overflowY: 'auto', color: COLORS.espresso }}>
        <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 2 }}>Como o saldo é composto</div>
        <div style={{ fontSize: 12.5, color: COLORS.cinza, marginBottom: 14 }}>Por conta: saldo inicial (na data dele) + recebido − pago + transferências recebidas − transferências enviadas = saldo. É assim que o número do topo é calculado.</div>
        {loading ? <div style={{ fontSize: 13, color: COLORS.cinza }}>Carregando…</div>
          : !c?.ok ? <div style={{ fontSize: 13, color: COLORS.cinza }}>Sem dados de saldo para esta empresa.</div>
          : (
            <>
              {algumaDiverge && (
                <div style={{ background: COLORS.ambarSoft, border: `1px solid ${COLORS.ambarBorda}`, borderRadius: 10, padding: '10px 12px', marginBottom: 12, fontSize: 12.5, color: COLORS.ambar, lineHeight: 1.5 }}>
                  ⚠️ O cálculo de hoje usa a data <b>{dBR(c.data_efetiva_calculo_atual)}</b> para <b>todas</b> as contas (a mais antiga). As contas marcadas 🔶 têm data própria diferente — os recebimentos entre uma data e outra entram em duplicidade. É o que faz o saldo não bater.
                </div>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {c.contas.map((a) => (
                  <div key={a.nome} style={{ border: `1px solid ${COLORS.linha}`, borderRadius: 10, padding: '10px 12px' }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                      {a.nome}
                      {a.data_diverge_do_calculo && a.saldo_inicial > 0 && <span title="data própria diferente da usada no cálculo" style={{ fontSize: 11 }}>🔶</span>}
                    </div>
                    <div style={{ fontSize: 12.5, color: estruturaAlfa(85), marginTop: 4, fontVariantNumeric: 'tabular-nums' }}>
                      {fmt(a.saldo_inicial)} <span style={{ color: COLORS.cinza }}>em {dBR(a.data_saldo_inicial)}</span>
                      {' · '}<span style={{ color: COLORS.verde }}>+ {fmt(a.recebido)} recebido</span>
                      {' · '}<span style={{ color: COLORS.vermelho }}>− {fmt(a.pago)} pago</span>
                      {!!a.transf_entrada && <>{' · '}<span style={{ color: COLORS.verde }}>+ {fmt(a.transf_entrada)} transf. recebida</span></>}
                      {!!a.transf_saida && <>{' · '}<span style={{ color: COLORS.vermelho }}>− {fmt(a.transf_saida)} transf. enviada</span></>}
                      {' = '}<b>{fmt(a.saldo)}</b>
                    </div>
                    {(() => {
                      const cmp = compararContaExtrato(a.saldo, a.saldo_extrato)
                      if (!cmp) return null
                      const lida = a.conta_id ? leituras[a.conta_id] : undefined
                      const { diferenca: dif, bate } = cmp
                      return (
                        <div data-testid="saldo-composicao-extrato" style={{ fontSize: 12, marginTop: 6, padding: '6px 8px', borderRadius: 6, background: bate ? COLORS.verdeSoft : COLORS.ambarSoft, color: bate ? COLORS.verde : COLORS.ambar, fontVariantNumeric: 'tabular-nums', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                          <span>
                            Último extrato{lida?.saldo_extrato_origem || lida?.saldo_extrato_em ? ` (${[lida?.saldo_extrato_origem ? nomeOrigem(lida.saldo_extrato_origem) : '', lida?.saldo_extrato_em ? 'saldo de ' + rotuloDataSaldo(lida.saldo_extrato_em) : ''].filter(Boolean).join(' · ')})` : ''}: <b>{fmt(cmp.extrato)}</b>
                            {' · '}{bate ? 'sistema e extrato batem' : <>diferença sistema − extrato: <b>{fmt(dif)}</b></>}
                          </span>
                          <AjudaCampo chave="ge.saldo.conta_extrato" rota={ROTA_AJUDA_SALDO} />
                        </div>
                      )
                    })()}
                    {!!a.janela_subtraida && Math.abs(a.janela_subtraida) > 0.005 && (
                      <div style={{ fontSize: 11.5, color: COLORS.ambar, marginTop: 4, background: COLORS.ambarSoft, borderRadius: 6, padding: '4px 8px' }}>
                        🔻 janela dupla removida do saldo: <b>{fmt(a.janela_subtraida)}</b> — recebimentos/pagamentos entre {dBR(c.data_efetiva_calculo_atual)} e {dBR(a.data_saldo_inicial)} que já estão dentro do saldo inicial desta conta.
                      </div>
                    )}
                  </div>
                ))}
                {(c.sem_conta.recebido > 0 || c.sem_conta.pago > 0) && (
                  <div style={{ border: `1px dashed ${COLORS.linha}`, borderRadius: 10, padding: '10px 12px', fontSize: 12.5, color: COLORS.cinza }}>
                    <b>Sem conta atribuída</b> · + {fmt(c.sem_conta.recebido)} recebido · − {fmt(c.sem_conta.pago)} pago
                    <div style={{ fontSize: 11, marginTop: 2 }}>Títulos liquidados sem conta bancária definida — não dá pra atribuir a uma conta.</div>
                  </div>
                )}
                {!!c.transferencias?.length && (
                  <div data-testid="saldo-composicao-transferencias" style={{ border: `1px solid ${COLORS.linha}`, borderRadius: 10, padding: '10px 12px', fontSize: 12.5 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 4 }}>Transferências entre contas</div>
                    {c.transferencias.map((t) => (
                      <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '3px 0', fontVariantNumeric: 'tabular-nums' }}>
                        <span>{dBR(t.data)} · {t.origem} → {t.destino}</span>
                        <b>{fmt(t.valor)}</b>
                      </div>
                    ))}
                    <div style={{ fontSize: 11, color: COLORS.cinza, marginTop: 4 }}>Sai da conta de origem e entra na de destino. Transferência anterior à data do saldo inicial de uma conta já está dentro desse saldo e não conta de novo nela.</div>
                  </div>
                )}
              </div>
              <div style={{ borderTop: `1px solid ${COLORS.linha}`, marginTop: 12, paddingTop: 10, fontSize: 13 }}>
                {!!c.total_janela_subtraida && Math.abs(c.total_janela_subtraida) > 0.005 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: COLORS.ambar, marginBottom: 4 }}><span>🔻 janela dupla removida (não conta 2×)</span><b style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(c.total_janela_subtraida)}</b></div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Soma das contas (cada uma na sua data)</span><b style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(c.saldo_composto)}</b></div>
                <div style={{ display: 'flex', justifyContent: 'space-between', color: COLORS.cinza, marginTop: 4 }}><span>Saldo gerencial que o sistema mostra hoje</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{fmt(c.saldo_gerencial_atual)}</span></div>
                {Math.abs((c.saldo_composto ?? 0) - (c.saldo_gerencial_atual ?? 0)) > 0.01 && (
                  <div style={{ fontSize: 11, color: COLORS.cinza, marginTop: 6, lineHeight: 1.4 }}>
                    Os dois podem diferir: o <b>gerencial</b> remove a janela dupla (dupla contagem por data); a <b>soma por conta</b> rateia só o que tem conta identificada — o resto fica no bloco &ldquo;sem conta atribuída&rdquo;.
                  </div>
                )}
              </div>
            </>
          )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
          <button onClick={onClose} style={{ padding: '8px 16px', border: 'none', borderRadius: 8, background: COLORS.espresso, color: 'var(--ps-superficie, #FFFFFF)', fontWeight: 700, cursor: 'pointer' }}>Fechar</button>
        </div>
      </div>
    </div>
  )
}

const cardTopo: React.CSSProperties = {
  background: COLORS.douradoSoft,
  border: `1px solid ${COLORS.dourado}`,
  borderRadius: 14,
  padding: '18px 22px',
}
const cardMini: React.CSSProperties = {
  background: 'var(--ps-superficie, #FFFFFF)',
  border: `0.5px solid ${COLORS.linha}`,
  borderRadius: 12,
  padding: '14px 16px',
}
const rotulo: React.CSSProperties = {
  fontSize: 11, color: estruturaAlfa(55), textTransform: 'uppercase', letterSpacing: 1, fontWeight: 600, marginBottom: 8,
}
const rotuloMini: React.CSSProperties = { ...rotulo, marginBottom: 6 }
const valorMini: React.CSSProperties = {
  fontSize: 20, fontWeight: 700, color: COLORS.espresso, fontVariantNumeric: 'tabular-nums', lineHeight: 1.1,
}
const legendaMini: React.CSSProperties = { fontSize: 11, color: COLORS.cinza, marginTop: 4 }
