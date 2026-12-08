'use client'

// Indústria · RH · Mão de Obra (CEO 06/11 · MODELO A decidido pelo Eng. Chefe 07/11).
// Gestão de custo de mão de obra ponta a ponta, SETOR a SETOR e NOME a NOME, a partir da folha
// IMPORTADA (industrial/folha → folha_competencia × ind_pessoa). RD-26: reusa a folha (import) e o
// painel de custo por setor (CustoFolhaSetor, fn_custo_folha_setor security_invoker). NÃO duplica a
// tela de Mão de Obra do Hub (/projetos/mao-obra = erp_mao_obra_custo, outro contexto).
// LGPD: salário é dado sensível — leitura escopada por empresa (RLS em folha_competencia/ind_pessoa:
// company_id IN get_user_company_ids()). Tela operacional de RH; o BI final expõe só o agregado por setor.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import CustoFolhaSetor from '@/components/inteligencia/CustoFolhaSetor'
import { Briefcase, Users, Upload, Lock } from 'lucide-react'

const ROTA = '/dashboard/industrial/mao-obra'
const ESP = 'var(--ps-estrutura)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', GOLD_D = 'color-mix(in srgb, var(--ps-destaque) 80%, var(--ps-estrutura))'
const LINE = 'var(--ps-borda)', CREAM = 'color-mix(in srgb, var(--ps-estrutura) 6%, var(--ps-superficie))', MUT = 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)', NEU = 'color-mix(in srgb, var(--ps-estrutura) 35%, var(--ps-superficie))'

const brl = (n: number) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtComp = (d: string) => { const [y, m] = d.slice(0, 7).split('-'); return `${m}/${y}` }
const ESPECIAL = (s: string) => s === 'SEM SETOR' || s.startsWith('PRÓ-LABORE')

type CompRow = { matricula: number; nome: string | null; competencia: string; total_geral: number; remuneracao: number }
type PessoaRow = { matricula: number; setor: string | null; vinculo: string | null }
type LinhaPessoa = { matricula: number; nome: string; remuneracao: number; total_geral: number }
type Grupo = { setor: string; especial: boolean; pessoas: LinhaPessoa[]; custo: number; remuneracao: number }
// Agregado por setor (gestor/diretoria sem papel RH) — SEM dado individual (LGPD).
type AggRow = { competencia: string; setor: string; colaboradores: number; custo_total: number; remuneracao_base: number; pct: number }
// Custo por setor da competência escolhida (fn_custo_folha_setor = v_custo_folha_setor): FONTE ÚNICA da
// faixa (colaboradores/custo/setores) E do gráfico por setor, para os dois nunca divergirem (RD-52).
type CustoSetorRow = { setor: string; colaboradores: number; custo_total: number; remuneracao_base: number; pct: number }
// pró-labore e sem-setor (⚠️ SEM SETOR na view) não contam como "setor" na faixa, nunca diluídos (RD-51)
const SETOR_ESPECIAL = (s: string) => s.includes('SEM SETOR') || s.startsWith('PRÓ-LABORE')

// mesma classificação da view v_custo_folha_setor (RD-51): pró-labore e sem-setor separados, nunca diluídos
function setorDe(vinculo: string | null, setor: string | null): string {
  if ((vinculo ?? '').trim().toLowerCase() === 'prolabore') return 'PRÓ-LABORE (sócios)'
  const s = (setor ?? '').trim()
  return s === '' ? 'SEM SETOR' : s
}

export function MaoObraCustoView() {
  const { selInfo, sel } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && sel ? sel : null

  const [compRows, setCompRows] = useState<CompRow[]>([])
  const [pessoas, setPessoas] = useState<PessoaRow[]>([])
  const [compSel, setCompSel] = useState<string | null>(null)
  const [abertos, setAbertos] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [podeVer, setPodeVer] = useState<boolean | null>(null)
  // Gestor/diretoria sem papel RH: vê só o custo AGREGADO por setor (gerencial), nunca salário individual.
  const [podeAgregado, setPodeAgregado] = useState<boolean | null>(null)
  const [aggRows, setAggRows] = useState<AggRow[]>([])
  const [aggCompSel, setAggCompSel] = useState<string | null>(null)
  // Faixa (RH): custo por setor da competência escolhida, lido da view (fn_custo_folha_setor).
  const [custoSetor, setCustoSetor] = useState<CustoSetorRow[] | null>(null)

  // P0 corte de 1.000 linhas (CEO 07/12): as competências vêm agregadas (fn_folha_competencias_resumo) e as
  // pessoas só do MÊS escolhido, em páginas (fn_folha_competencia_linhas) — o select solto em folha_competencia
  // parava em 1.000 linhas e a faixa do topo mostrava um mês incompleto (ex.: "2 colaboradores").
  const [competencias, setCompetencias] = useState<string[]>([])
  const carregar = useCallback(async () => {
    if (!empresaUnica) { setLoading(false); return }
    setLoading(true); setErro(null)
    const [f, p] = await Promise.all([
      supabase.rpc('fn_folha_competencias_resumo', { p_company_id: empresaUnica }),
      supabase.from('ind_pessoa').select('matricula, setor, vinculo').eq('company_id', empresaUnica),
    ])
    if (f.error) { if (f.error.code !== '42501') setErro(f.error.message); setCompetencias([]); setLoading(false); return }
    const comps = ((f.data ?? []) as { competencia: string }[]).map((r) => r.competencia)
    setCompetencias(comps)
    setPessoas((p.data ?? []) as PessoaRow[])
    setCompSel((c) => (c && comps.includes(c) ? c : comps[0] ?? null))
    setLoading(false)
  }, [empresaUnica])
  useEffect(() => { void carregar() }, [carregar])

  // LGPD (contenção da folha): só RH/diretoria vê salário; sem permissão a tela mostra "Acesso restrito ao RH".
  useEffect(() => {
    if (!empresaUnica) { setPodeVer(null); return }
    let alive = true
    void supabase.rpc('fn__pode_ver_folha', { p_company_id: empresaUnica }).then(({ data }) => { if (alive) setPodeVer(data === true) })
    return () => { alive = false }
  }, [empresaUnica])

  // Gestor/diretoria (RH, owner, sócio, diretor, gerente, financeiro) e as camadas gerenciais do
  // escopo industrial podem ver o custo AGREGADO por setor (número gerencial), mesmo sem papel RH.
  // O salário INDIVIDUAL segue restrito ao RH/diretoria por guarda própria (fn__mao_obra_pode_ver_individual).
  useEffect(() => {
    if (!empresaUnica) { setPodeAgregado(null); return }
    let alive = true
    void supabase.rpc('fn__mao_obra_pode_ver_agregado', { p_company_id: empresaUnica }).then(({ data }) => { if (alive) setPodeAgregado(data === true) })
    return () => { alive = false }
  }, [empresaUnica])

  // Carrega o agregado por setor só quando é gestor-não-RH (evita chamada à toa).
  useEffect(() => {
    if (!empresaUnica || podeVer !== false || !podeAgregado) return
    let alive = true
    void supabase.rpc('fn_custo_folha_setor_agregado', { p_company_id: empresaUnica }).then(({ data }) => {
      if (!alive) return
      const rows = (data ?? []) as AggRow[]
      setAggRows(rows)
      const comps = [...new Set(rows.map((r) => r.competencia))].sort().reverse()
      setAggCompSel((c) => c ?? comps[0] ?? null)
    })
    return () => { alive = false }
  }, [empresaUnica, podeVer, podeAgregado])

  // Faixa e gráfico por setor (RH): mesma fonte da competência escolhida — fn_custo_folha_setor (view).
  useEffect(() => {
    if (!empresaUnica || podeVer !== true || !compSel) { setCustoSetor(null); return }
    let alive = true
    void supabase.rpc('fn_custo_folha_setor', { p_company_id: empresaUnica, p_competencia: compSel })
      .then(({ data }) => { if (alive) setCustoSetor((data as CustoSetorRow[]) ?? []) })
    return () => { alive = false }
  }, [empresaUnica, podeVer, compSel])

  // linhas do mês escolhido, paginadas (500 por página) até o total do mês
  useEffect(() => {
    if (!empresaUnica || podeVer !== true || !compSel) { setCompRows([]); return }
    let alive = true
    void (async () => {
      const todas: CompRow[] = []
      for (let off = 0; ; off += 500) {
        const { data, error } = await supabase.rpc('fn_folha_competencia_linhas', { p_company_id: empresaUnica, p_competencia: compSel, p_limite: 500, p_offset: off })
        if (!alive) return
        if (error) { setErro(error.message); break }
        const pg = (data ?? { total: 0, linhas: [] }) as { total: number; linhas: CompRow[] }
        todas.push(...pg.linhas)
        if (pg.linhas.length === 0 || todas.length >= pg.total) break
      }
      if (alive) setCompRows(todas)
    })()
    return () => { alive = false }
  }, [empresaUnica, podeVer, compSel])
  const setorPorMatricula = useMemo(() => {
    const m = new Map<number, PessoaRow>()
    for (const p of pessoas) m.set(Number(p.matricula), p)
    return m
  }, [pessoas])

  const grupos = useMemo<Grupo[]>(() => {
    if (!compSel) return []
    const porSetor = new Map<string, Grupo>()
    for (const r of compRows.filter((x) => x.competencia === compSel)) {
      const pr = setorPorMatricula.get(Number(r.matricula))
      const setor = setorDe(pr?.vinculo ?? null, pr?.setor ?? null)
      const g = porSetor.get(setor) ?? { setor, especial: ESPECIAL(setor), pessoas: [], custo: 0, remuneracao: 0 }
      g.pessoas.push({ matricula: r.matricula, nome: r.nome ?? `matrícula ${r.matricula}`, remuneracao: Number(r.remuneracao) || 0, total_geral: Number(r.total_geral) || 0 })
      g.custo += Number(r.total_geral) || 0
      g.remuneracao += Number(r.remuneracao) || 0
      porSetor.set(setor, g)
    }
    for (const g of porSetor.values()) g.pessoas.sort((a, b) => b.total_geral - a.total_geral)
    // setores "de verdade" primeiro (por custo desc); especiais ao fim
    return [...porSetor.values()].sort((a, b) => Number(a.especial) - Number(b.especial) || b.custo - a.custo)
  }, [compRows, compSel, setorPorMatricula])

  const totalCusto = useMemo(() => grupos.reduce((s, g) => s + g.custo, 0), [grupos])
  const totalPessoas = useMemo(() => grupos.reduce((s, g) => s + g.pessoas.length, 0), [grupos])
  // Faixa a partir da view (fn_custo_folha_setor): colaboradores = soma, custo = soma, setores = nº de
  // setores reais (sem contar ⚠️ SEM SETOR / pró-labore). Enquanto a view carrega, mostra o total da folha
  // (mesmo número, só evita piscar 0). Essa é a fonte que a tela exibe (RD-38: igual à consulta no banco).
  const faixaColab = useMemo(() => custoSetor === null ? totalPessoas : custoSetor.reduce((s, r) => s + (Number(r.colaboradores) || 0), 0), [custoSetor, totalPessoas])
  const faixaCusto = useMemo(() => custoSetor === null ? totalCusto : custoSetor.reduce((s, r) => s + (Number(r.custo_total) || 0), 0), [custoSetor, totalCusto])
  const faixaSetores = useMemo(() => custoSetor === null ? grupos.filter((g) => !g.especial).length : custoSetor.filter((r) => !SETOR_ESPECIAL(r.setor)).length, [custoSetor, grupos])

  if (!empresaUnica) {
    return <Casca><Box><b style={{ color: ESP }}>Selecione uma empresa</b><div style={{ color: MUT, fontSize: 'var(--ps-fs-sm)', marginTop: 6 }}>A mão de obra é por empresa. Escolha uma empresa específica no seletor do topo.</div></Box></Casca>
  }

  if (podeVer === false) {
    // Gestor/diretoria sem papel RH: mostra o custo AGREGADO por setor (gerencial),
    // sem nenhum salário individual. Enquanto a permissão carrega, aguarda.
    if (podeAgregado === null) {
      return <Casca><Box><span style={{ color: MUT, fontSize: 'var(--ps-fs-sm)' }}>Verificando acesso…</span></Box></Casca>
    }
    if (!podeAgregado) {
      return <Casca><Box><b style={{ color: ESP }}>Acesso restrito ao RH</b><div style={{ color: MUT, fontSize: 'var(--ps-fs-sm)', marginTop: 6 }}>Salários e folha de pagamento são visíveis apenas ao RH e à diretoria. Se você precisa deste acesso, fale com o RH.</div></Box></Casca>
    }
    const aggComps = [...new Set(aggRows.map((r) => r.competencia))].sort().reverse()
    const aggLinhas = aggRows
      .filter((r) => r.competencia === aggCompSel)
      .sort((a, b) => Number(ESPECIAL(a.setor)) - Number(ESPECIAL(b.setor)) || Number(b.custo_total) - Number(a.custo_total))
    const aggCusto = aggLinhas.reduce((s, r) => s + (Number(r.custo_total) || 0), 0)
    const aggColab = aggLinhas.reduce((s, r) => s + (Number(r.colaboradores) || 0), 0)
    const aggSetores = aggLinhas.filter((r) => !ESPECIAL(r.setor)).length
    return (
      <Casca>
        <div style={{ background: 'color-mix(in srgb, var(--ps-destaque) 8%, var(--ps-superficie))', border: `0.5px solid ${LINE}`, borderRadius: 10, padding: '10px 14px', fontSize: 'var(--ps-fs-xs)', color: ESP }}>
          <Briefcase size={14} aria-hidden style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />Visão de <b>gestão</b>: custo de mão de obra <b>agregado por setor</b>. O salário por pessoa é dado sensível e fica visível só ao RH.
        </div>
        {aggComps.length === 0 ? (
          <Box>
            <Users size={34} aria-hidden style={{ marginBottom: 8 }} />
            <b style={{ color: ESP, fontSize: 'var(--ps-fs-sm)' }}>Sem folha importada ainda</b>
            <div style={{ color: MUT, fontSize: 'var(--ps-fs-sm)', margin: '8px 0 16px', lineHeight: 1.5 }}>
              O custo por setor aparece assim que a folha de pagamento for importada. A importação é feita pelo RH, na tela da folha.
            </div>
            {/* RD-98 · estado vazio com ação: leva à tela da folha (as permissões de importação são aplicadas lá). */}
            <Link href="/dashboard/industrial/folha" style={{ ...btnGold, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Upload size={15} aria-hidden /> Ir para a folha</Link>
          </Box>
        ) : (
          <>
            <section style={card}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT }}>Competência</span>
                <AjudaCampo chave="industrial.mao_obra.competencia" rota={ROTA} />
                <select value={aggCompSel ?? ''} onChange={(e) => setAggCompSel(e.target.value)}
                  style={{ padding: '8px 11px', border: `0.5px solid ${LINE}`, borderRadius: 6, fontSize: 'var(--ps-fs-sm)', color: ESP, background: 'var(--ps-superficie)' }}>
                  {aggComps.map((k) => <option key={k} value={k}>competência {fmtComp(k)}</option>)}
                </select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                <Kpi t="Colaboradores" v={String(aggColab)} ajuda="industrial.mao_obra.pessoas" />
                <Kpi t="Custo total (com encargos)" v={brl(aggCusto)} destaque ajuda="industrial.mao_obra.total" />
                <Kpi t="Setores" v={String(aggSetores)} ajuda="industrial.mao_obra.setores" />
              </div>
            </section>

            <section style={card}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESP }}>Custo de mão de obra por setor</span>
                <AjudaCampo chave="industrial.mao_obra.custo_setor" rota={ROTA} />
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 360 }}>
                  <thead style={{ background: BG }}>
                    <tr>
                      <th style={th}>Setor</th>
                      <th style={{ ...th, textAlign: 'right' }}>Colaboradores</th>
                      <th style={{ ...th, textAlign: 'right' }}>Custo c/ encargos</th>
                      <th style={{ ...th, textAlign: 'right' }}>% do total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {aggLinhas.map((r) => (
                      <tr key={r.setor} style={{ borderTop: `0.5px solid ${LINE}` }}>
                        <td style={{ padding: '8px 12px', color: ESPECIAL(r.setor) ? MUT : ESP, fontWeight: ESPECIAL(r.setor) ? 700 : 600 }}>{r.setor}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', color: MUT, fontVariantNumeric: 'tabular-nums' }}>{r.colaboradores}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', color: ESP, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{brl(Number(r.custo_total) || 0)}</td>
                        <td style={{ padding: '8px 12px', textAlign: 'right', color: MUT, fontVariantNumeric: 'tabular-nums' }}>{(Number(r.pct) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </Casca>
    )
  }

  return (
    <Casca>
      {erro && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))', color: 'var(--ps-vermelho)', padding: '10px 14px', borderRadius: 8, fontSize: 'var(--ps-fs-sm)', fontWeight: 600 }}>{erro}</div>}

      {loading ? (
        <Box><span style={{ color: MUT, fontSize: 'var(--ps-fs-sm)' }}>Carregando folha…</span></Box>
      ) : competencias.length === 0 ? (
        // RD-98 · estado vazio diz o que fazer e tem o botão para fazer
        <Box>
          <Users size={34} aria-hidden style={{ marginBottom: 8 }} />
          <b style={{ color: ESP, fontSize: 'var(--ps-fs-sm)' }}>Nenhuma folha importada ainda</b>
          <div style={{ color: MUT, fontSize: 'var(--ps-fs-sm)', margin: '8px 0 16px', lineHeight: 1.5 }}>
            O custo de mão de obra por setor é montado a partir da folha de pagamento importada. Importe a folha (planilha do
            sistema de origem) para ver o custo por setor e a lista de pessoas de cada setor.
          </div>
          <Link href="/dashboard/industrial/folha" style={{ ...btnGold, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Upload size={15} aria-hidden /> Importar folha</Link>
        </Box>
      ) : (
        <>
          {/* Filtro de competência + KPIs */}
          <section style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT }}>Competência</span>
              <AjudaCampo chave="industrial.mao_obra.competencia" rota={ROTA} />
              <select value={compSel ?? ''} onChange={(e) => setCompSel(e.target.value)}
                style={{ padding: '8px 11px', border: `0.5px solid ${LINE}`, borderRadius: 6, fontSize: 'var(--ps-fs-sm)', color: ESP, background: 'var(--ps-superficie)' }}>
                {competencias.map((k) => <option key={k} value={k}>competência {fmtComp(k)}</option>)}
              </select>
              <Link href="/dashboard/industrial/folha" style={{ ...btnOutline, textDecoration: 'none', marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Upload size={15} aria-hidden /> Importar / atualizar folha</Link>
              <AjudaCampo chave="industrial.mao_obra.importar" rota={ROTA} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
              <Kpi t="Colaboradores" v={String(faixaColab)} ajuda="industrial.mao_obra.pessoas" />
              <Kpi t="Custo total (com encargos)" v={brl(faixaCusto)} destaque ajuda="industrial.mao_obra.total" />
              <Kpi t="Setores" v={String(faixaSetores)} ajuda="industrial.mao_obra.setores" />
            </div>
          </section>

          {/* Custo por setor (reuso do painel de BI de Gente) */}
          <section style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESP }}>Custo de mão de obra por setor</span>
              <AjudaCampo chave="industrial.mao_obra.custo_setor" rota={ROTA} />
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12, fontStyle: 'italic' }}>
              Agregado por setor (base: total_geral, com encargos). Disponível para o BI de Custo / centro de custo.
            </div>
            {/* Competência controlada pelo seletor do topo (um só) + mesma fonte da faixa (RD-52). */}
            <CustoFolhaSetor companyId={empresaUnica} comp={compSel} competencias={competencias} custo={custoSetor} />
          </section>

          {/* Pessoas por setor, nome a nome */}
          <section style={card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
              <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: ESP }}>Pessoas por setor</span>
              <AjudaCampo chave="industrial.mao_obra.pessoas_setor" rota={ROTA} />
            </div>
            <div style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}><Lock size={14} aria-hidden /> Dado sensível de RH (salário por pessoa). Visível só dentro da empresa; o BI expõe apenas o agregado.</div>
            {grupos.length === 0 ? (
              <div style={{ padding: 28, textAlign: 'center', color: MUT, fontSize: 'var(--ps-fs-sm)', border: `1px dashed ${LINE}`, borderRadius: 10 }}>Sem pessoas na competência {compSel ? fmtComp(compSel) : ''}.</div>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {grupos.map((g) => {
                  const aberto = abertos[g.setor] ?? false
                  return (
                    <div key={g.setor} style={{ border: `0.5px solid ${LINE}`, borderRadius: 10, overflow: 'hidden' }}>
                      <button onClick={() => setAbertos((s) => ({ ...s, [g.setor]: !aberto }))}
                        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: aberto ? 'color-mix(in srgb, var(--ps-destaque) 7%, var(--ps-superficie))' : 'var(--ps-superficie)', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
                        <span style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: g.especial ? 700 : 600, color: g.especial ? MUT : ESP, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.especial ? g.setor : g.setor}</span>
                        <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, whiteSpace: 'nowrap' }}>{g.pessoas.length}p</span>
                        <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: g.especial ? NEU : ESP, fontVariantNumeric: 'tabular-nums', minWidth: 104, textAlign: 'right' }}>{brl(g.custo)}</span>
                        <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, transform: aberto ? 'rotate(90deg)' : 'none', transition: 'transform .15s' }}>›</span>
                      </button>
                      {aberto && (
                        <div style={{ overflowX: 'auto', borderTop: `0.5px solid ${LINE}` }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 360 }}>
                            <thead style={{ background: BG }}>
                              <tr>
                                <th style={th}>Colaborador</th>
                                <th style={{ ...th, textAlign: 'right' }}>Remuneração base</th>
                                <th style={{ ...th, textAlign: 'right' }}>Custo c/ encargos</th>
                              </tr>
                            </thead>
                            <tbody>
                              {g.pessoas.map((pe) => (
                                <tr key={pe.matricula} style={{ borderTop: `0.5px solid ${LINE}` }}>
                                  <td style={{ padding: '8px 12px', color: ESP, fontWeight: 600 }}>{pe.nome}</td>
                                  <td style={{ padding: '8px 12px', textAlign: 'right', color: MUT, fontVariantNumeric: 'tabular-nums' }}>{brl(pe.remuneracao)}</td>
                                  <td style={{ padding: '8px 12px', textAlign: 'right', color: ESP, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{brl(pe.total_geral)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </>
      )}
    </Casca>
  )
}

function Casca({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '24px 16px', fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}>
      <div style={{ maxWidth: 960, margin: '0 auto', display: 'grid', gap: 14 }}>
        <header>
          <p style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: GOLD, margin: 0 }}>Indústria · RH</p>
          <h1 style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-xl)', fontWeight: 400, color: ESP, margin: '4px 0 0' }}>Mão de Obra</h1>
          <p style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, margin: '6px 0 0', lineHeight: 1.5 }}>Custo de mão de obra por setor e por pessoa, a partir da folha importada. Serve de base para o BI de Custo (centro de custo).</p>
        </header>
        {children}
      </div>
    </div>
  )
}
function Box({ children }: { children: React.ReactNode }) { return <div style={{ ...card, textAlign: 'center', padding: 28 }}>{children}</div> }
function Kpi({ t, v, destaque, ajuda }: { t: string; v: string; destaque?: boolean; ajuda?: string }) {
  return (
    <div style={{ background: destaque ? 'color-mix(in srgb, var(--ps-destaque) 8%, var(--ps-superficie))' : BG, border: `0.5px solid ${LINE}`, borderRadius: 10, padding: '10px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <span style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, fontWeight: 700 }}>{t}</span>
        {ajuda && <AjudaCampo chave={ajuda} rota={ROTA} />}
      </div>
      <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: destaque ? GOLD_D : ESP, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{v}</div>
    </div>
  )
}
const card: React.CSSProperties = { background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }
const th: React.CSSProperties = { padding: '9px 12px', textAlign: 'left', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT }
const btnGold: React.CSSProperties = { padding: '9px 16px', borderRadius: 8, border: 'none', background: GOLD, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer' }
const btnOutline: React.CSSProperties = { padding: '8px 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }
