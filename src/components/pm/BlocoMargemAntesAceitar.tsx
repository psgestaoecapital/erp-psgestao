'use client'
// tela 108 · trilha 6 · req 8b4af015: simulador "Margem ANTES de aceitar o job" da IA preditiva (P&M).
// Chama fn_pm_margem_antes_aceitar (já na main, #7339): a partir das horas estimadas, do fee e do custo/hora
// (informado ou a média real do timesheet — RD-38), diz se o job "estoura o fee em X h", a margem prevista e a
// folga, ANTES de aceitar. Leitura pura (STABLE, não grava nada), escopo por company_id (a própria RPC gateia).
// "?" (RD-95) em cada campo e no resultado, com chaves já no banco (pm.ia_preditiva.aceite_*). Erro com motivo
// (CEO 01/12): valida os campos antes e, no erro do banco, usa erroAmigavel. RD-106: tokens --ps-*, sem hex/largura/
// fonte solta e sem emoji como ícone. Componente próprio (estado próprio), fatia independente. Code: aud8claudeps.
import { useCallback, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Calculator, AlertTriangle, CheckCircle2, TrendingDown } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Veredito = 'estoura' | 'abaixo_do_alvo' | 'ok'
type Resultado = {
  ok: boolean
  com_referencia: boolean
  motivo?: string
  horas_estimadas: number
  valor_fee: number
  terceiros: number
  custo_hora?: number
  fonte_custo_hora?: 'informado' | 'media_empresa'
  custo_estimado?: number
  margem?: number
  margem_pct?: number | null
  alvo_pct?: number | null
  horas_cobertas_pelo_fee?: number
  horas_excedentes?: number
  estoura?: boolean
  veredito?: Veredito
  mensagem?: string
}

const VEREDITO_COR: Record<Veredito, string> = {
  estoura: 'var(--ps-vermelho)',
  abaixo_do_alvo: 'var(--ps-amarelo)',
  ok: 'var(--ps-verde)',
}
const VEREDITO_LABEL: Record<Veredito, string> = {
  estoura: 'Estoura o fee',
  abaixo_do_alvo: 'Abaixo do alvo',
  ok: 'Dentro do fee',
}
const VEREDITO_ICONE: Record<Veredito, ReactNode> = {
  estoura: <AlertTriangle size={18} strokeWidth={1.75} aria-hidden />,
  abaixo_do_alvo: <TrendingDown size={18} strokeWidth={1.75} aria-hidden />,
  ok: <CheckCircle2 size={18} strokeWidth={1.75} aria-hidden />,
}
const FONTE_LABEL: Record<string, string> = {
  informado: 'custo/hora informado',
  media_empresa: 'média de custo/hora da empresa',
}

const brl = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const pct = (n: number | null | undefined) => (n == null ? '—' : `${n}%`)
const hs = (n: number | null | undefined) =>
  n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`

const campoStyle: CSSProperties = {
  width: '100%',
  background: 'var(--ps-fundo)',
  border: '1px solid var(--ps-borda)',
  borderRadius: 'var(--ps-raio-botao, 8px)',
  padding: '8px 12px',
  fontSize: 'var(--ps-fs-sm, 14px)',
  color: 'var(--ps-texto)',
  minHeight: 40,
}
const rotuloStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 'var(--ps-fs-xs, 12px)',
  fontWeight: 600,
  color: 'var(--ps-texto-suave)',
  marginBottom: 'var(--ps-space-1, 4px)',
}

export function BlocoMargemAntesAceitar({ empresa }: { empresa: string | null }) {
  const [horas, setHoras] = useState('')
  const [fee, setFee] = useState('')
  const [custoHora, setCustoHora] = useState('')
  const [terceiros, setTerceiros] = useState('')
  const [res, setRes] = useState<Resultado | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)

  const num = (s: string): number | null => {
    const v = s.trim().replace(/\./g, '').replace(',', '.')
    if (v === '') return null
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }

  const simular = useCallback(async () => {
    if (!empresa) { setErro('Selecione uma empresa no topo para simular.'); setRes(null); return }
    // Validação com motivo (CEO 01/12): o aviso diz o campo que falta ou está inválido.
    const h = num(horas)
    const f = num(fee)
    const c = num(custoHora)
    const t = num(terceiros)
    const faltam: string[] = []
    if (h == null || h <= 0) faltam.push('Horas estimadas (maior que zero)')
    if (f == null || f < 0) faltam.push('Valor do fee (zero ou mais)')
    if (custoHora.trim() !== '' && (c == null || c <= 0)) faltam.push('Custo por hora (maior que zero quando informado)')
    if (terceiros.trim() !== '' && (t == null || t < 0)) faltam.push('Terceiros/mídia (zero ou mais)')
    if (faltam.length > 0) {
      setErro(`Revise: ${faltam.join('; ')}.`)
      setRes(null)
      return
    }
    setCarregando(true); setErro(null)
    const r = await supabase.rpc('fn_pm_margem_antes_aceitar', {
      p_company_id: empresa,
      p_horas_estimadas: h,
      p_valor_fee: f,
      p_custo_hora: custoHora.trim() === '' ? null : c,
      p_terceiros: terceiros.trim() === '' ? 0 : t,
      p_servico_id: null,
    })
    if (r.error) { setErro(erroAmigavel(r.error, 'Não foi possível simular a margem. Confira os valores e tente de novo.')); setRes(null) }
    else { setRes(r.data as Resultado) }
    setCarregando(false)
  }, [empresa, horas, fee, custoHora, terceiros])

  const vcor = useMemo(() => (res?.veredito ? VEREDITO_COR[res.veredito] : 'var(--ps-borda)'), [res])

  return (
    <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
      <div className="inline-flex items-center" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
        <span style={{ color: 'var(--ps-icone)' }} aria-hidden><Calculator size={18} strokeWidth={1.75} /></span>
        <h2 style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 800, margin: 0 }}>Margem antes de aceitar</h2>
        <AjudaCampo chave="pm.ia_preditiva.aceite_resultado" />
      </div>
      <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', margin: '0 0 var(--ps-space-4, 16px)' }}>
        Antes de dizer sim a um job: informe as horas estimadas e o fee para ver se ele cabe no valor combinado — ou
        em quantas horas ele estoura o fee. Sem o custo por hora, usamos a média real da sua equipe.
      </p>

      <form
        onSubmit={(e) => { e.preventDefault(); void simular() }}
        className="flex flex-wrap items-end"
        style={{
          gap: 'var(--ps-space-3, 12px)',
          background: 'var(--ps-superficie)',
          border: '1px solid var(--ps-borda)',
          borderRadius: 'var(--ps-raio-cartao, 12px)',
          padding: 'var(--ps-space-4, 16px)',
        }}
      >
        <label htmlFor="maa-horas" style={{ flex: '1 1 140px', minWidth: 130 }}>
          <span style={rotuloStyle}>Horas estimadas<AjudaCampo chave="pm.ia_preditiva.aceite_horas" /></span>
          <input id="maa-horas" data-testid="maa-horas" type="text" inputMode="decimal" placeholder="Ex.: 40"
            value={horas} onChange={(e) => setHoras(e.target.value)} style={campoStyle} />
        </label>
        <label htmlFor="maa-fee" style={{ flex: '1 1 160px', minWidth: 140 }}>
          <span style={rotuloStyle}>Valor do fee (R$)<AjudaCampo chave="pm.ia_preditiva.aceite_fee" /></span>
          <input id="maa-fee" data-testid="maa-fee" type="text" inputMode="decimal" placeholder="Ex.: 5000"
            value={fee} onChange={(e) => setFee(e.target.value)} style={campoStyle} />
        </label>
        <label htmlFor="maa-custohora" style={{ flex: '1 1 160px', minWidth: 140 }}>
          <span style={rotuloStyle}>Custo por hora (R$)<AjudaCampo chave="pm.ia_preditiva.aceite_custo_hora" /></span>
          <input id="maa-custohora" data-testid="maa-custohora" type="text" inputMode="decimal" placeholder="Opcional — média da equipe"
            value={custoHora} onChange={(e) => setCustoHora(e.target.value)} style={campoStyle} />
        </label>
        <label htmlFor="maa-terceiros" style={{ flex: '1 1 150px', minWidth: 130 }}>
          <span style={rotuloStyle}>Terceiros/mídia (R$)<AjudaCampo chave="pm.ia_preditiva.aceite_terceiros" /></span>
          <input id="maa-terceiros" data-testid="maa-terceiros" type="text" inputMode="decimal" placeholder="Opcional"
            value={terceiros} onChange={(e) => setTerceiros(e.target.value)} style={campoStyle} />
        </label>
        <button
          type="submit"
          data-testid="maa-simular"
          disabled={carregando}
          className="inline-flex items-center"
          style={{
            gap: 'var(--ps-space-1, 4px)',
            background: 'var(--ps-estrutura)',
            border: '1px solid var(--ps-estrutura)',
            color: 'var(--ps-contraste, var(--ps-fundo))',
            borderRadius: 'var(--ps-raio-botao, 8px)',
            padding: '10px 18px',
            fontSize: 'var(--ps-fs-sm, 14px)',
            fontWeight: 700,
            cursor: carregando ? 'wait' : 'pointer',
            minHeight: 40,
            opacity: carregando ? 0.7 : 1,
          }}
        >
          <Calculator size={16} strokeWidth={2} aria-hidden />{carregando ? 'Simulando…' : 'Simular'}
        </button>
      </form>

      {erro ? (
        <div
          data-testid="maa-erro"
          style={{
            marginTop: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)',
            border: '1px solid var(--ps-vermelho)', borderLeft: '4px solid var(--ps-vermelho)',
            borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)',
            fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)',
          }}
        >
          {erro}
        </div>
      ) : res && !res.com_referencia ? (
        <div
          data-testid="maa-sem-referencia"
          style={{
            marginTop: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)',
            border: '1px solid var(--ps-borda)', borderLeft: '4px solid var(--ps-amarelo)',
            borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)',
            fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)',
          }}
        >
          {res.motivo}
        </div>
      ) : res && res.veredito ? (
        <div
          data-testid="maa-resultado"
          style={{
            marginTop: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)',
            border: '1px solid var(--ps-borda)', borderLeft: `4px solid ${vcor}`,
            borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-4, 16px)',
          }}
        >
          <div className="inline-flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
            <span style={{ color: vcor }} aria-hidden>{VEREDITO_ICONE[res.veredito]}</span>
            <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--ps-contraste, var(--ps-fundo))', background: vcor, borderRadius: 999, padding: '2px 10px' }}>
              {VEREDITO_LABEL[res.veredito]}
            </span>
          </div>
          <p style={{ fontSize: 'var(--ps-fs-md, 16px)', fontWeight: 700, margin: '0 0 var(--ps-space-4, 16px)' }}>{res.mensagem}</p>
          <div
            className="grid"
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 'var(--ps-space-3, 12px)' }}
          >
            {[
              { r: 'Custo estimado', v: brl(res.custo_estimado) },
              { r: 'Margem', v: `${brl(res.margem)} (${pct(res.margem_pct)})` },
              { r: 'Meta de margem', v: pct(res.alvo_pct) },
              { r: 'Horas que o fee cobre', v: hs(res.horas_cobertas_pelo_fee) },
              { r: 'Horas excedentes', v: hs(res.horas_excedentes) },
              { r: `Custo/hora (${FONTE_LABEL[res.fonte_custo_hora ?? ''] ?? '—'})`, v: brl(res.custo_hora) },
            ].map((c) => (
              <div key={c.r}>
                <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>{c.r}</div>
                <div style={{ fontSize: 'var(--ps-fs-md, 16px)', fontWeight: 700 }}>{c.v}</div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  )
}
