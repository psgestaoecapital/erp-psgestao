'use client'

// fix(conciliacao) extrato sobreposto — faixa de revisão (CEO 08/12).
// Mostra, acima dos pendentes: (1) os "possíveis repetidos" (mesma conta+data+valor+natureza,
// descrição diferente) com "É o mesmo (ignorar)" / "É outro (manter)"; (2) os "agendados"
// (lançamentos futuros que ainda não aconteceram); (3) atalho para o relatório "Conciliações em dobro".
// Tudo decidido pelo usuário — nada automático (RD-98).

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

interface MovRevisar {
  id: string
  data_transacao: string
  valor: number
  natureza: string
  descricao: string | null
  status: string
  motivo_status: string | null
}
interface DobroRow {
  grupo_chave: string
  conta_nome: string | null
  data_transacao: string
  valor: number
  natureza: string
  qtd: number
  movimento_id: string
  descricao: string | null
  lancamento_tabela: string | null
  lancamento_id: string | null
  titulo_descricao: string | null
  titulo_valor: number | null
  conciliado_em: string | null
  conciliado_por: string | null
}

interface Evidencia {
  codigo?: string
  ocorrencias?: { data?: string; valor?: number }[]
}

const brl = (v: number) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const ddmm = (s?: string | null) => (s ? s.split('T')[0].split('-').reverse().slice(0, 2).join('/') : '—')

export default function RevisaoDuplicados({
  companyId, loteId, onChange,
}: { companyId: string; loteId?: string | null; onChange?: () => void }) {
  const [possiveis, setPossiveis] = useState<MovRevisar[]>([])
  const [agendados, setAgendados] = useState<MovRevisar[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [abrirDobro, setAbrirDobro] = useState(false)
  const [dobro, setDobro] = useState<DobroRow[] | null>(null)
  const [carregandoDobro, setCarregandoDobro] = useState(false)
  const [instaveis, setInstaveis] = useState<{ conta: string; desde: string; evidencia: Evidencia | null }[]>([])

  const carregar = useCallback(async () => {
    if (!companyId) return
    let q = supabase
      .from('conciliacao_movimento')
      .select('id,data_transacao,valor,natureza,descricao,status,motivo_status,lote_id')
      .eq('company_id', companyId)
      .in('status', ['possivel_duplicado', 'agendado'])
      .order('data_transacao', { ascending: true })
      .limit(500)
    if (loteId) q = q.eq('lote_id', loteId)
    const { data, error } = await q
    if (error) { setErro(erroAmigavel(error, 'Não consegui carregar os itens para revisar.')); return }
    const rows = (data ?? []) as (MovRevisar & { lote_id: string })[]
    setPossiveis(rows.filter((r) => r.status === 'possivel_duplicado'))
    setAgendados(rows.filter((r) => r.status === 'agendado'))

    // Contas cujo banco reaproveita o código do lançamento: a repetição é decidida pelo conteúdo (P0 duplicidade zero).
    const { data: marcas } = await supabase
      .from('conciliacao_conta_codigo_instavel')
      .select('conta_bancaria_id,detectado_em,evidencia')
      .eq('company_id', companyId)
    const lista = (marcas ?? []) as { conta_bancaria_id: string | null; detectado_em: string; evidencia: Evidencia | null }[]
    if (lista.length === 0) { setInstaveis([]); return }
    const ids = lista.map((m) => m.conta_bancaria_id).filter((x): x is string => !!x)
    const { data: contas } = ids.length
      ? await supabase.from('erp_banco_contas').select('id,nome').in('id', ids)
      : { data: [] as { id: string; nome: string }[] }
    const nomes = new Map(((contas ?? []) as { id: string; nome: string }[]).map((c) => [c.id, c.nome]))
    setInstaveis(lista.map((m) => ({
      conta: (m.conta_bancaria_id && nomes.get(m.conta_bancaria_id)) || 'Cartão',
      desde: m.detectado_em,
      evidencia: m.evidencia,
    })))
  }, [companyId, loteId])

  useEffect(() => { void carregar() }, [carregar])

  async function resolver(id: string, decisao: 'mesmo' | 'outro') {
    setBusyId(id); setErro(null)
    const { data, error } = await supabase.rpc('fn_conciliacao_resolver_duplicado', { p_movimento_id: id, p_decisao: decisao })
    setBusyId(null)
    const r = (data ?? {}) as { sucesso?: boolean; erro?: string }
    if (error || r.sucesso === false) { setErro(erroAmigavel(error ?? r.erro, 'Não consegui registrar a decisão.')); return }
    await carregar(); onChange?.()
  }

  async function carregarDobro() {
    setCarregandoDobro(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_conciliacao_em_dobro', { p_company_id: companyId })
    setCarregandoDobro(false)
    if (error) { setErro(erroAmigavel(error, 'Não consegui carregar o relatório.')); return }
    setDobro((data ?? []) as DobroRow[])
  }

  async function desfazerCopia(row: DobroRow) {
    if (!row.lancamento_tabela || !row.lancamento_id) {
      setErro('Este lançamento não tem título ligado para desfazer.'); return
    }
    const ok = window.confirm(
      `Desfazer a cópia de ${ddmm(row.data_transacao)} · ${brl(row.valor)}?\n\n` +
      'Isso desfaz a conciliação desta cópia (o lançamento volta a pendente e o título é liberado). ' +
      'Depois, exclua o título duplicado em Contas a pagar/receber, pelo caminho normal. ' +
      'O lançamento certo do par continua intacto.',
    )
    if (!ok) return
    setBusyId(row.movimento_id); setErro(null)
    const tipo = row.lancamento_tabela.replace(/^erp_/, '')
    const { data, error } = await supabase.rpc('fn_conciliacao_desvincular', { p_lancamento_id: row.lancamento_id, p_tipo: tipo })
    setBusyId(null)
    const r = (data ?? {}) as { sucesso?: boolean; erro?: string }
    if (error || r.sucesso === false) { setErro(erroAmigavel(error ?? r.erro, 'Não consegui desfazer a cópia.')); return }
    await carregarDobro(); onChange?.()
  }

  const nada = possiveis.length === 0 && agendados.length === 0

  return (
    <div style={{ marginBottom: 16 }}>
      {erro && (
        <div style={{ background: '#FBEAEA', border: '1px solid #E0A3A3', color: '#A32D2D', borderRadius: 8, padding: '8px 12px', fontSize: 13, marginBottom: 8 }}>{erro}</div>
      )}

      {instaveis.map((c) => {
        const oc = c.evidencia?.ocorrencias ?? []
        const exemplo = c.evidencia?.codigo && oc.length >= 2
          ? ` (o código ${c.evidencia.codigo} veio em ${ddmm(oc[0]?.data)} · ${brl(Number(oc[0]?.valor ?? 0))} e em ${ddmm(oc[1]?.data)} · ${brl(Number(oc[1]?.valor ?? 0))})`
          : ''
        return (
          <div key={c.conta + c.desde} style={{ background: 'var(--ps-superficie, #FAF7F2)', border: '1px solid var(--ps-borda, rgba(61,35,20,0.15))', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontSize: 13, color: 'var(--ps-texto, #3D2314)', display: 'flex', alignItems: 'flex-start', gap: 6 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong>{c.conta}</strong>: o banco reaproveita o código dos lançamentos{exemplo}. Desde {ddmm(c.desde)}, nesta conta, o que for igual ao que já existe (data, valor, entrada/saída e descrição) vai direto para Ignorados.
            </span>
            <AjudaCampo chave="conciliacao.conta_codigo_instavel" />
          </div>
        )
      })}

      {possiveis.length > 0 && (
        <div style={{ background: '#FFF8E7', border: '1px solid #E6C66A', borderRadius: 10, padding: 14, marginBottom: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#8A6400', fontSize: 14, marginBottom: 8 }}>
            <AlertTriangle size={16} aria-hidden />
            {possiveis.length} {possiveis.length === 1 ? 'lançamento parece repetido' : 'lançamentos parecem repetidos'} — confira
            <AjudaCampo chave="conciliacao.status_possivel_duplicado" />
          </div>
          {possiveis.map((m) => (
            <div key={m.id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid rgba(138,100,0,0.15)' }}>
              <span style={{ fontSize: 13, color: '#3D2314', flex: '1 1 220px', minWidth: 0 }}>
                <strong>{ddmm(m.data_transacao)}</strong> · {brl(Number(m.valor))} · {m.natureza === 'credito' ? 'entrada' : 'saída'}
                <br /><span style={{ color: 'rgba(61,35,20,0.7)', wordBreak: 'break-word' }}>{m.descricao ?? '(sem descrição)'}</span>
                {m.motivo_status === 'natureza_divergente' && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--ps-amarelo, #8A6400)', fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 2 }}>
                    Mesmo texto, mas entrada e saída trocadas
                    <AjudaCampo chave="conciliacao.possivel_duplicado_natureza" />
                  </span>
                )}
                {m.motivo_status === 'codigo_banco_diferente' && (
                  <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: 'var(--ps-amarelo, #8A6400)', fontSize: 'var(--ps-fs-xs, 12px)', marginTop: 2 }}>
                    Igual a outro lançamento, mas com código do banco diferente
                    <AjudaCampo chave="conciliacao.possivel_duplicado_codigo" />
                  </span>
                )}
              </span>
              <button type="button" disabled={busyId === m.id} onClick={() => resolver(m.id, 'mesmo')}
                style={{ background: '#8A6400', color: '#fff', border: 0, borderRadius: 6, padding: '7px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 36 }}>
                É o mesmo (ignorar)
              </button>
              <button type="button" disabled={busyId === m.id} onClick={() => resolver(m.id, 'outro')}
                style={{ background: 'transparent', color: '#3D2314', border: '1px solid rgba(61,35,20,0.25)', borderRadius: 6, padding: '7px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', minHeight: 36 }}>
                É outro (manter)
              </button>
            </div>
          ))}
        </div>
      )}

      {agendados.length > 0 && (
        <div style={{ background: '#EEF3FB', border: '1px solid #A9C2E6', borderRadius: 10, padding: '10px 14px', marginBottom: 10, fontSize: 13, color: '#2B4A73', display: 'flex', alignItems: 'center', gap: 6 }}>
          <CalendarClock size={16} aria-hidden style={{ flexShrink: 0 }} />
          {agendados.length} {agendados.length === 1 ? 'lançamento agendado' : 'lançamentos agendados'} (ainda não aconteceram — entram quando o extrato do dia trouxer).
          <AjudaCampo chave="conciliacao.status_agendado" />
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {nada && <span style={{ fontSize: 12, color: 'rgba(61,35,20,0.5)' }}>Nenhum item para revisar.</span>}
        <button type="button"
          onClick={() => { const n = !abrirDobro; setAbrirDobro(n); if (n && dobro === null) void carregarDobro() }}
          style={{ marginLeft: 'auto', background: 'transparent', border: '1px solid rgba(61,35,20,0.25)', borderRadius: 6, padding: '6px 12px', fontSize: 12, fontWeight: 600, cursor: 'pointer', color: '#3D2314', minHeight: 36 }}>
          {abrirDobro ? 'Ocultar' : 'Conciliações em dobro'}
        </button>
        <AjudaCampo chave="conciliacao.em_dobro" />
      </div>

      {abrirDobro && (
        <div style={{ marginTop: 10, border: '1px solid rgba(61,35,20,0.15)', borderRadius: 10, padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#3D2314', fontSize: 14, marginBottom: 8 }}>
            Conciliações em dobro
            <AjudaCampo chave="conciliacao.em_dobro_desfazer" />
          </div>
          {carregandoDobro && <div style={{ fontSize: 13, color: 'rgba(61,35,20,0.6)' }}>Carregando…</div>}
          {!carregandoDobro && dobro !== null && dobro.length === 0 && (
            <div style={{ fontSize: 13, color: '#3B6D11', display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={14} aria-hidden /> Nenhuma conciliação em dobro encontrada.</div>
          )}
          {!carregandoDobro && dobro !== null && dobro.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {dobro.map((row) => (
                <div key={row.movimento_id} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 0', borderTop: '1px solid rgba(61,35,20,0.1)' }}>
                  <span style={{ fontSize: 13, color: '#3D2314', flex: '1 1 260px', minWidth: 0 }}>
                    <strong>{ddmm(row.data_transacao)}</strong> · {brl(Number(row.valor))} · {row.natureza === 'credito' ? 'entrada' : 'saída'}
                    {row.conta_nome ? ` · ${row.conta_nome}` : ''} · <span style={{ color: '#A32D2D', fontWeight: 600 }}>{row.qtd}×</span>
                    <br /><span style={{ color: 'rgba(61,35,20,0.7)', wordBreak: 'break-word' }}>{row.descricao ?? '(sem descrição)'}</span>
                    {row.titulo_descricao && <span style={{ color: 'rgba(61,35,20,0.55)' }}> → título: {row.titulo_descricao} ({brl(Number(row.titulo_valor ?? 0))})</span>}
                    {row.conciliado_por && <span style={{ color: 'rgba(61,35,20,0.55)' }}> · por {row.conciliado_por} em {ddmm(row.conciliado_em)}</span>}
                  </span>
                  <button type="button" disabled={busyId === row.movimento_id || !row.lancamento_id}
                    onClick={() => desfazerCopia(row)}
                    style={{ background: 'transparent', color: '#A32D2D', border: '1px solid #E0A3A3', borderRadius: 6, padding: '7px 12px', fontSize: 12, fontWeight: 600, cursor: row.lancamento_id ? 'pointer' : 'not-allowed', minHeight: 36 }}>
                    Desfazer a cópia
                  </button>
                </div>
              ))}
              <div style={{ fontSize: 11, color: 'rgba(61,35,20,0.55)', marginTop: 4 }}>
                Confira com cuidado: só desfaça o que for cópia do mesmo lançamento. Nada é desfeito sozinho.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
