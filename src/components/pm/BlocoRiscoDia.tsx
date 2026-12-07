'use client'
// tela 108 · trilha 6 · req 8b4af015: bloco "Risco do dia" da IA preditiva (P&M).
// Lê fn_pm_risco_diario (já na main, #7321): jobs ativos que merecem atenção HOJE — prazo vencido/próximo, ritmo
// que vai estourar, margem negativa/abaixo do alvo, sem responsável, sem estimativa de horas. Leitura pura (RD-38),
// escopo por company_id (a própria RPC gateia). "?" (RD-95) em cada indicador e coluna, com chaves já no banco
// (pm.ia_preditiva.*). RD-106: kit premium + tokens --ps-*, sem hex/largura/fonte solta e sem emoji como ícone.
// Componente próprio (fetch próprio) para não tocar o carregar() da página — fatia independente. Code: aud8claudeps.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, ShieldAlert } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

type Nivel = 'alto' | 'medio'
type RiscoJob = {
  job_id: string; titulo: string; status: string; responsavel: string | null
  data_prazo: string | null; data_prevista: string | null
  margem_pct: number | null; alvo_pct: number | null; nivel: Nivel; motivos: string[]; rota: string
}
type RiscoResp = { ok: boolean; gerado_em?: string; resumo: { gerado_para: string; total: number; alto: number; medio: number }; jobs: RiscoJob[] }

// motivos vindos de fn_pm_risco_diario → rótulo na língua do usuário (RD-95 'e': nunca o código cru)
const MOTIVO_LABEL: Record<string, string> = {
  prazo_vencido: 'Prazo vencido',
  prazo_proximo: 'Prazo próximo',
  ritmo_vai_estourar: 'Ritmo vai estourar',
  margem_negativa: 'Margem negativa',
  margem_abaixo_do_alvo: 'Margem abaixo do alvo',
  sem_responsavel: 'Sem responsável',
  sem_estimativa_de_horas: 'Sem estimativa de horas',
}
const NIVEL_LABEL: Record<Nivel, string> = { alto: 'Alto', medio: 'Médio' }
const NIVEL_COR: Record<Nivel, string> = { alto: 'var(--ps-vermelho)', medio: 'var(--ps-amarelo)' }
const fmtData = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—')
const fmtPct = (n: number | null) => (n == null ? '—' : `${n}%`)

export function BlocoRiscoDia({ empresa }: { empresa: string | null }) {
  const router = useRouter()
  const [resp, setResp] = useState<RiscoResp | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true); setErro(null)
    const r = await supabase.rpc('fn_pm_risco_diario', { p_company_id: empresa })
    if (r.error) { setErro(erroAmigavel(r.error, 'Não foi possível carregar os riscos do dia. Tente de novo.')); setResp(null) }
    else { setResp(r.data as RiscoResp) }
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const jobs = useMemo(() => resp?.jobs ?? [], [resp])
  const colunas: ColunaTabela<RiscoJob>[] = useMemo(() => [
    { chave: 'titulo', titulo: 'Job', ajudaChave: 'pm.ia_preditiva.proj_job', larguraMin: 180,
      render: (j) => <span style={{ fontWeight: 700 }}>{j.titulo}</span> },
    { chave: 'nivel', titulo: 'Risco', ajudaChave: 'pm.ia_preditiva.risco_nivel', alinhar: 'centro',
      render: (j) => (
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--ps-contraste, var(--ps-fundo))', background: NIVEL_COR[j.nivel], borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap' }}>{NIVEL_LABEL[j.nivel]}</span>
      ) },
    { chave: 'motivos', titulo: 'Motivos', ajudaChave: 'pm.ia_preditiva.risco_motivos', larguraMin: 200,
      render: (j) => (
        <span className="inline-flex items-center flex-wrap" style={{ gap: 'var(--ps-space-1, 4px)' }}>
          {(j.motivos ?? []).map((m) => (
            <span key={m} style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', background: 'var(--ps-fundo)', border: '1px solid var(--ps-borda)', borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap' }}>{MOTIVO_LABEL[m] ?? m}</span>
          ))}
        </span>
      ) },
    { chave: 'data_prazo', titulo: 'Prazo', ajudaChave: 'pm.ia_preditiva.proj_prazo', alinhar: 'centro',
      render: (j) => fmtData(j.data_prazo) },
    { chave: 'data_prevista', titulo: 'Previsão', ajudaChave: 'pm.ia_preditiva.proj_prevista', alinhar: 'centro',
      render: (j) => fmtData(j.data_prevista) },
    { chave: 'margem_pct', titulo: 'Margem', ajudaChave: 'pm.ia_preditiva.risco_margem', alinhar: 'centro',
      render: (j) => (
        <span style={{ fontWeight: 700, color: j.margem_pct != null && j.margem_pct < 0 ? 'var(--ps-vermelho)' : 'var(--ps-texto)' }}>{fmtPct(j.margem_pct)}</span>
      ) },
  ], [])

  return (
    <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
      <div className="inline-flex items-center" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
        <span style={{ color: 'var(--ps-icone)' }} aria-hidden><ShieldAlert size={18} strokeWidth={1.75} /></span>
        <h2 style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 800, margin: 0 }}>Risco do dia</h2>
        <AjudaCampo chave="pm.ia_preditiva.risco" />
      </div>
      <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', margin: '0 0 var(--ps-space-4, 16px)' }}>
        Os jobs ativos que merecem atenção HOJE — prazo vencido ou próximo, ritmo que vai estourar, margem negativa ou abaixo do alvo, sem responsável ou sem estimativa. Clique para abrir o job no painel.
      </p>

      {erro ? (
        <ErroAmigavel titulo="Não foi possível carregar os riscos do dia" descricao={erro} aoTentar={() => void carregar()} />
      ) : (
        <>
          <FaixaKpi
            carregando={loading}
            itens={[
              { rotulo: 'Em risco hoje', valor: String(resp?.resumo.total ?? 0), ajudaChave: 'pm.ia_preditiva.risco' },
              { rotulo: 'Risco alto', valor: String(resp?.resumo.alto ?? 0), ajudaChave: 'pm.ia_preditiva.risco_nivel' },
              { rotulo: 'Risco médio', valor: String(resp?.resumo.medio ?? 0), ajudaChave: 'pm.ia_preditiva.risco_nivel' },
            ]}
          />
          <div style={{ marginTop: 'var(--ps-space-4, 16px)' }}>
            <TabelaPremium<RiscoJob>
              colunas={colunas}
              linhas={jobs}
              chaveLinha={(j) => j.job_id}
              carregando={loading}
              acoesPrimarias={[{ rotulo: 'Abrir', icone: <ArrowRight size={16} strokeWidth={2} aria-hidden />, onClick: (j) => router.push(`${j.rota}?job=${j.job_id}`) }]}
              vazio={
                <EstadoVazio
                  titulo="Nenhum risco para hoje"
                  descricao="Nenhum job ativo com risco agora. Para o alerta ficar mais preciso, mantenha prazo, horas estimadas e responsável nos jobs ativos."
                />
              }
            />
          </div>
        </>
      )}
    </section>
  )
}
