'use client'
// PS EHS · M19 Cockpit SST · req e0c30220 — Frequência e gravidade: por setor, planta e período.
// Painel READ-ONLY sobre ehs_incidente, via fn_ehs_freq_gravidade (guarda de empresa). Frequência = nº de
// incidentes/quase-acidentes; Gravidade = dias perdidos (afastamento). A taxa normalizada por horas-homem (HHT)
// fica para uma fatia futura (o ERP ainda não registra HHT). Kit RD-106: tokens --ps-*, "?" (RD-95) em todo campo
// e indicador, sem hex solto, sem emoji como ícone.
import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium } from '@/components/comum/TabelaPremium'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type LinhaSetor = { setor: string; incidentes: number; com_afastamento: number; dias_perdidos: number }
type LinhaLocal = { local: string; incidentes: number; com_afastamento: number; dias_perdidos: number }
type LinhaMes = { mes: string; incidentes: number; com_afastamento: number; dias_perdidos: number }
type Dados = {
  periodo: { de: string; ate: string }
  totais: { incidentes: number; com_lesao: number; com_afastamento: number; quase_acidentes: number; dias_perdidos: number }
  por_setor: LinhaSetor[]
  por_local: LinhaLocal[]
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

export function FreqGravidadePainel({ empresaId }: { empresaId: string | null }) {
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [dados, setDados] = useState<Dados | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresaId) { setDados(null); setCarregando(false); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_freq_gravidade', {
      p_company_id: empresaId,
      p_de: de || null,
      p_ate: ate || null,
    })
    if (error) {
      setErro('Não foi possível carregar os indicadores de frequência e gravidade agora. Tente de novo em instantes.')
      setDados(null)
    } else {
      setDados(data as Dados)
    }
    setCarregando(false)
  }, [empresaId, de, ate])

  useEffect(() => { void carregar() }, [carregar])

  const t = dados?.totais

  return (
    <section
      aria-label="Frequência e gravidade"
      style={{
        marginTop: 'var(--ps-space-6, 32px)',
        display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)',
      }}
    >
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 'var(--ps-space-3, 12px)' }}>
        <div>
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-1, 4px)', margin: 0, fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>
            Frequência e gravidade
            <AjudaCampo chave="ehs_fg_incidentes" />
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)' }}>
            Acidentes e quase-acidentes por setor, planta e período.
            {dados?.periodo ? ` Período: ${dados.periodo.de.split('-').reverse().join('/')} a ${dados.periodo.ate.split('-').reverse().join('/')}.` : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', flexWrap: 'wrap' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
            <span style={rotuloEstilo}>De<AjudaCampo chave="ehs_fg_periodo" /></span>
            <input type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} style={inputEstilo} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
            <span style={rotuloEstilo}>Até<AjudaCampo chave="ehs_fg_periodo" testid="ehs_fg_periodo_ate" /></span>
            <input type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} style={inputEstilo} />
          </label>
        </div>
      </header>

      {erro ? (
        <ErroAmigavel titulo="Erro ao carregar" descricao={erro} aoTentar={() => void carregar()} />
      ) : carregando ? (
        <Esqueleto linhas={3} />
      ) : !t || t.incidentes === 0 ? (
        <EstadoVazio
          titulo="Nenhum incidente no período"
          descricao="Ajuste o período acima ou registre ocorrências em Gestão de Incidentes para ver a frequência e a gravidade por setor."
        />
      ) : (
        <>
          <FaixaKpi
            itens={[
              { rotulo: 'Incidentes', valor: num(t.incidentes), ajudaChave: 'ehs_fg_incidentes', apoio: `${num(t.com_lesao)} com lesão` },
              { rotulo: 'Com afastamento', valor: num(t.com_afastamento), ajudaChave: 'ehs_fg_com_afastamento' },
              { rotulo: 'Dias perdidos', valor: num(t.dias_perdidos), ajudaChave: 'ehs_fg_dias_perdidos' },
              { rotulo: 'Quase-acidentes', valor: num(t.quase_acidentes), ajudaChave: 'ehs_fg_quase_acidentes' },
            ]}
          />

          <TabelaPremium<LinhaSetor>
            colunas={[
              { chave: 'setor', titulo: 'Setor', ajudaChave: 'ehs_fg_por_setor', render: (l) => l.setor },
              { chave: 'incidentes', titulo: 'Incidentes', alinhar: 'fim', render: (l) => num(l.incidentes) },
              { chave: 'com_afastamento', titulo: 'Com afastamento', alinhar: 'fim', render: (l) => num(l.com_afastamento) },
              { chave: 'dias_perdidos', titulo: 'Dias perdidos', alinhar: 'fim', render: (l) => num(l.dias_perdidos) },
            ]}
            linhas={dados!.por_setor}
            chaveLinha={(l) => l.setor}
            vazio={<span>Sem incidentes por setor no período.</span>}
          />

          {dados!.por_local.length > 0 ? (
            <TabelaPremium<LinhaLocal>
              colunas={[
                { chave: 'local', titulo: 'Local / planta', ajudaChave: 'ehs_fg_por_setor', render: (l) => l.local },
                { chave: 'incidentes', titulo: 'Incidentes', alinhar: 'fim', render: (l) => num(l.incidentes) },
                { chave: 'com_afastamento', titulo: 'Com afastamento', alinhar: 'fim', render: (l) => num(l.com_afastamento) },
                { chave: 'dias_perdidos', titulo: 'Dias perdidos', alinhar: 'fim', render: (l) => num(l.dias_perdidos) },
              ]}
              linhas={dados!.por_local}
              chaveLinha={(l) => l.local}
            />
          ) : null}

          <TabelaPremium<LinhaMes>
            colunas={[
              { chave: 'mes', titulo: 'Mês', ajudaChave: 'ehs_fg_por_mes', render: (l) => mesBR(l.mes) },
              { chave: 'incidentes', titulo: 'Incidentes', alinhar: 'fim', render: (l) => num(l.incidentes) },
              { chave: 'com_afastamento', titulo: 'Com afastamento', alinhar: 'fim', render: (l) => num(l.com_afastamento) },
              { chave: 'dias_perdidos', titulo: 'Dias perdidos', alinhar: 'fim', render: (l) => num(l.dias_perdidos) },
            ]}
            linhas={dados!.por_mes}
            chaveLinha={(l) => l.mes}
          />
        </>
      )}
    </section>
  )
}

export default FreqGravidadePainel
