'use client'
// PS EHS · M19 Cockpit SST · req 51b7484c — Indicadores antecedentes (quase-acidentes, inspeções, treinamentos, pausas).
// Painel READ-ONLY via fn_ehs_indicadores_antecedentes (guarda de empresa). Indicadores antecedentes são as ações
// preventivas ANTES do acidente. Hoje o ERP registra quase-acidentes (Gestão de Incidentes) e diálogos diários de
// segurança/DDS; inspeções com execução, treinamentos e pausas entram quando houver o registro com data (fatia futura)
// — não inventamos número (RD-38). Kit RD-106: tokens --ps-*, "?" (RD-95) em todo campo e indicador, sem hex solto,
// sem emoji como ícone.
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium } from '@/components/comum/TabelaPremium'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type LinhaMes = { mes: string; quase_acidentes: number; dds_sessoes: number; dds_participantes: number }
type Dados = {
  periodo: { de: string; ate: string }
  totais: { quase_acidentes: number; dds_sessoes: number; dds_minutos: number; dds_participantes: number }
  por_mes: LinhaMes[]
}

const num = (n: number | null | undefined) => (n ?? 0).toLocaleString('pt-BR')
const mesBR = (m: string) => {
  const [a, mm] = m.split('-')
  const nomes = ['', 'jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
  return `${nomes[Number(mm)] ?? mm}/${a}`
}

const inputEstilo: CSSProperties = {
  padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
  borderRadius: 'var(--ps-raio-campo, 8px)',
  border: '1px solid var(--ps-borda, #ECE7E1)',
  background: 'var(--ps-superficie, #FFFFFF)',
  color: 'var(--ps-texto, #2A1E16)',
  fontSize: 'var(--ps-fs-sm, 14px)',
  fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif',
}
const rotuloEstilo: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)',
  fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)',
}

export function IndicadoresAntecedentesPainel({ empresaId }: { empresaId: string | null }) {
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [dados, setDados] = useState<Dados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresaId) { setDados(null); setCarregando(false); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_indicadores_antecedentes', {
      p_company_id: empresaId,
      p_de: de || null,
      p_ate: ate || null,
    })
    if (error) {
      setErro('Não foi possível carregar os indicadores antecedentes agora. Tente de novo em instantes.')
      setDados(null)
    } else {
      setDados(data as Dados)
    }
    setCarregando(false)
  }, [empresaId, de, ate])

  useEffect(() => { void carregar() }, [carregar])

  const t = dados?.totais
  const temAlgo = !!t && (t.quase_acidentes > 0 || t.dds_sessoes > 0)

  return (
    <section
      aria-label="Indicadores antecedentes"
      style={{
        marginTop: 'var(--ps-space-6, 32px)',
        display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)',
      }}
    >
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)' }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', margin: 0, fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>
            Indicadores antecedentes
            <AjudaCampo chave="ehs_ant_quase_acidentes" />
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
            As ações de prevenção antes do acidente: quase-acidentes captados e diálogos diários de segurança (DDS).
            {dados?.periodo ? ` Período: ${dados.periodo.de.split('-').reverse().join('/')} a ${dados.periodo.ate.split('-').reverse().join('/')}.` : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
            <span style={rotuloEstilo}>De<AjudaCampo chave="ehs_ant_periodo" /></span>
            <input type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} style={inputEstilo} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
            <span style={rotuloEstilo}>Até<AjudaCampo chave="ehs_ant_periodo" testid="ehs_ant_periodo_ate" /></span>
            <input type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} style={inputEstilo} />
          </label>
        </div>
      </header>

      {erro ? (
        <ErroAmigavel titulo="Erro ao carregar" descricao={erro} aoTentar={() => void carregar()} />
      ) : carregando ? (
        <Esqueleto linhas={3} />
      ) : !temAlgo ? (
        <EstadoVazio
          titulo="Nenhuma ação preventiva no período"
          descricao="Ajuste o período acima ou registre quase-acidentes em Gestão de Incidentes e diálogos de segurança (DDS) para acompanhar a prevenção."
        />
      ) : (
        <>
          <FaixaKpi
            itens={[
              { rotulo: 'Quase-acidentes', valor: num(t!.quase_acidentes), ajudaChave: 'ehs_ant_quase_acidentes' },
              { rotulo: 'Diálogos de segurança', valor: num(t!.dds_sessoes), ajudaChave: 'ehs_ant_dds_sessoes', apoio: `${num(t!.dds_minutos)} min` },
              { rotulo: 'Participantes nos DDS', valor: num(t!.dds_participantes), ajudaChave: 'ehs_ant_dds_participantes' },
            ]}
          />

          <TabelaPremium<LinhaMes>
            colunas={[
              { chave: 'mes', titulo: 'Mês', ajudaChave: 'ehs_ant_por_mes', render: (l) => mesBR(l.mes) },
              { chave: 'quase_acidentes', titulo: 'Quase-acidentes', alinhar: 'fim', ajudaChave: 'ehs_ant_quase_acidentes', render: (l) => num(l.quase_acidentes) },
              { chave: 'dds_sessoes', titulo: 'DDS', alinhar: 'fim', ajudaChave: 'ehs_ant_dds_sessoes', render: (l) => num(l.dds_sessoes) },
              { chave: 'dds_participantes', titulo: 'Participantes', alinhar: 'fim', ajudaChave: 'ehs_ant_dds_participantes', render: (l) => num(l.dds_participantes) },
            ]}
            linhas={dados!.por_mes}
            chaveLinha={(l) => l.mes}
            vazio={<span>Sem ações preventivas registradas no período.</span>}
          />
        </>
      )}
    </section>
  )
}

export default IndicadoresAntecedentesPainel
