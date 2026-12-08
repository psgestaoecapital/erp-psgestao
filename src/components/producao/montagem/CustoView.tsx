'use client'

// Indústria › Metal-mecânica · TELA 213 — Custo e preço do modelo.
// Cascata por conjunto (materiais pelo custo médio do estoque, mão de obra pelo custo/hora da folha por cargo, terceiros,
// utilidades "a cadastrar", indiretos por hora de mão de obra) → preço sugerido (margem alvo sobre o preço ou markup), com
// impostos, comissão e frete editáveis por empresa ("a confirmar com o contador", RD-107). Opcionais com custo e preço
// próprios; praticado × sugerido; top 10 materiais; horas por setor; aviso de custo que subiu desde a última revisão;
// exportar Excel e PDF. Toda conta no banco (fn_mm_custo_preco). PaginaPremium, tokens, "?" em tudo (RD-95).
import { useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { type CustoPreco, type ModeloLista, type PrecoCfg, ROTA_MM, brl, lerNum, num, pct } from '@/lib/producao/montagem'
import { Aviso, Campo, DEST, FS, GAP, Indicador, LINHA, Selo, SUAVE, TXT, VERM, ZEBRA, btn, campo, cartao, td, th } from './estilo'

const ROTA = `${ROTA_MM}/custo`
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />
const s = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const competenciaAtual = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }

const CAMPOS_CFG: { k: keyof PrecoCfg; r: string; chave: string; sufixo: string }[] = [
  { k: 'margem_alvo_pct', r: 'Margem alvo %', chave: 'mm.custo.margem_alvo', sufixo: '%' },
  { k: 'markup_pct', r: 'Markup %', chave: 'mm.custo.markup', sufixo: '%' },
  { k: 'indireto_hora', r: 'Indiretos por hora (R$)', chave: 'mm.custo.indireto_hora', sufixo: 'R$/h' },
  { k: 'ipi_pct', r: 'IPI %', chave: 'mm.custo.ipi', sufixo: '%' },
  { k: 'icms_pct', r: 'ICMS %', chave: 'mm.custo.icms', sufixo: '%' },
  { k: 'pis_cofins_pct', r: 'PIS/COFINS %', chave: 'mm.custo.pis_cofins', sufixo: '%' },
  { k: 'ibs_cbs_pct', r: 'IBS/CBS %', chave: 'mm.custo.ibs_cbs', sufixo: '%' },
  { k: 'comissao_pct', r: 'Comissão %', chave: 'mm.custo.comissao', sufixo: '%' },
  { k: 'frete_valor', r: 'Frete (R$)', chave: 'mm.custo.frete', sufixo: 'R$' },
]

export function CustoView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const params = useSearchParams()
  const router = useRouter()
  const fichaId = params.get('id') ?? ''
  const [lista, setLista] = useState<ModeloLista[]>([])
  const [opcSel, setOpcSel] = useState<string[]>([])
  const [comp, setComp] = useState(competenciaAtual())
  const [d, setD] = useState<CustoPreco | null>(null)
  const [cfgEd, setCfgEd] = useState<Record<string, string> | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  useEffect(() => {
    if (!empresa) return
    void supabase.rpc('fn_mm_modelos', { p_company_id: empresa }).then(({ data, error }) => {
      if (error) { setErro(erroAmigavel(error)); return }
      const ms = (data as ModeloLista[] | null) ?? []
      setLista(ms)
      if (!fichaId && ms.length) router.replace(`${ROTA}?id=${ms[0].id}`)
    })
  }, [empresa, fichaId, router])

  const carregar = useCallback(async () => {
    if (!empresa || !fichaId) return
    setOcupado(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_mm_custo_preco', {
      p_company_id: empresa, p_ficha_id: fichaId, p_opcionais: opcSel, p_competencia: `${comp}-01`,
    })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error)); setD(null); return }
    setD(data as CustoPreco)
  }, [empresa, fichaId, opcSel, comp])

  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { setOpcSel([]) }, [fichaId])

  const abrirCfg = () => {
    if (!d) return
    const c = d.config
    const v: Record<string, string> = { modo_preco: c.modo_preco, aliquotas_confirmadas: c.aliquotas_confirmadas ? '1' : '', aliquotas_obs: c.aliquotas_obs ?? '' }
    CAMPOS_CFG.forEach((x) => { v[x.k] = s(c[x.k] as number) })
    setCfgEd(v)
  }

  const salvarCfg = async () => {
    if (!empresa || !cfgEd) return
    const dados: Record<string, unknown> = { modo_preco: cfgEd.modo_preco, aliquotas_confirmadas: cfgEd.aliquotas_confirmadas === '1', aliquotas_obs: cfgEd.aliquotas_obs }
    for (const x of CAMPOS_CFG) {
      const n = lerNum(cfgEd[x.k] ?? '')
      if (n == null) { setErro(`Preencha ${x.r} (use 0 quando não houver).`); return }
      dados[x.k] = n
    }
    setOcupado(true); setErro(null)
    const { error } = await supabase.rpc('fn_mm_preco_config_salvar', { p_company_id: empresa, p_dados: dados })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error)); return }
    setCfgEd(null); setAviso('Formação de preço salva. Todos os modelos já usam os novos valores.')
    void carregar()
  }

  const exportarExcel = () => {
    if (!d) return
    const wb = XLSX.utils.book_new()
    const resumo = [
      ['Modelo', `${d.ficha.codigo ?? ''} ${d.ficha.nome}`], ['Revisão da ficha', d.ficha.revisao], ['Competência da folha', comp],
      ['Opcionais escolhidos', d.opcionais.filter((o) => o.selecionado).map((o) => o.nome).join(', ') || 'nenhum'], [],
      ['Materiais', d.totais.materiais], ['Mão de obra', d.totais.mo], ['Terceiros', d.totais.terceiros], ['Utilidades (a cadastrar)', 0],
      ['Indiretos', d.totais.indiretos], ['Custo total', d.totais.custo], ['Horas de mão de obra', d.totais.horas], ['Aço (kg)', d.totais.kg], [],
      ['Modo de preço', d.config.modo_preco === 'markup' ? 'Markup' : 'Margem alvo'], ['Preço sugerido', d.preco?.preco ?? ''],
      ['Preço com IPI', d.preco?.preco_com_ipi ?? ''], ['Impostos (R$)', d.preco?.impostos_rs ?? ''], ['Comissão (R$)', d.preco?.comissao_rs ?? ''],
      ['Margem (R$)', d.preco?.margem_rs ?? ''], ['Margem (%)', d.preco?.margem_pct ?? ''], ['Preço praticado', d.praticado?.preco ?? ''],
      ['Margem praticada (%)', d.praticado?.margem_pct ?? ''],
      ['Alíquotas', d.config.aliquotas_confirmadas ? 'confirmadas' : 'a confirmar com o contador'],
    ]
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(resumo), 'Resumo')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.conjuntos.map((c) => ({
      Conjunto: c.nome, Materiais: c.materiais, 'Mão de obra': c.mo, Terceiros: c.terceiros, Indiretos: c.indiretos, Horas: c.horas, Total: c.total,
    }))), 'Conjuntos')
    const nomeConj = new Map(d.conjuntos.map((c) => [c.id, c.nome]))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.itens.map((i) => ({
      Conjunto: nomeConj.get(i.conjunto_id) ?? 'Sem conjunto', Tipo: i.tipo_item === 'terceiro' ? 'Terceiro' : 'Material', Código: i.codigo, Descrição: i.nome,
      Quantidade: i.quantidade, Unidade: i.unidade, 'Perda %': i.perda_pct, 'Custo unitário': i.custo_unit, Total: i.total,
      Origem: i.tipo_item === 'terceiro' ? 'serviço' : i.estimado ? 'estimado (sem custo médio)' : 'custo médio', 'Memória de cálculo': i.memoria ?? '',
    }))), 'Materiais')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.passos.map((p) => ({
      Conjunto: nomeConj.get(p.conjunto_id) ?? 'Sem conjunto', Passo: p.nome, Setor: p.setor ?? '', Cargo: p.cargo ?? '', Pessoas: p.pessoas,
      'Tempo (min)': p.tempo_min ?? 'a medir', Horas: p.horas, 'Custo/hora': p.custo_hora, 'Mão de obra': p.mo, Indiretos: p.indiretos,
      Origem: p.fonte === 'folha' ? 'folha' : p.fonte === 'sem_dado' ? 'sem custo' : 'estimado',
    }))), 'Passos')
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.opcionais.map((o) => ({
      Opcional: `${o.codigo ?? ''} ${o.nome}`, Escolhido: o.selecionado ? 'sim' : 'não', Materiais: o.materiais, 'Item trocado (sai)': o.item_trocado,
      'Mão de obra': o.mo, Terceiros: o.terceiros, Indiretos: o.indiretos, Custo: o.custo, 'Preço sugerido': o.preco?.preco ?? '', 'Preço praticado': o.preco_praticado ?? '',
    }))), 'Opcionais')
    XLSX.writeFile(wb, `${(d.ficha.codigo ?? 'modelo').replace(/[^\w-]+/g, '_')}-custo-preco.xlsx`)
  }

  if (!empresa) return <PaginaPremium titulo="Custo e preço" ajudaChave="mm.custo.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor.</p></PaginaPremium>

  const maxConj = d ? Math.max(1, ...d.conjuntos.map((c) => c.total)) : 1
  const maxSetor = d ? Math.max(1, ...d.horas_setor.map((x) => x.horas)) : 1
  const a = d?.alertas

  return (
    <PaginaPremium
      titulo="Custo e preço"
      subtitulo="Custo de cada conjunto do reboque, preço sugerido e margem, com os opcionais do pedido."
      ajudaChave="mm.custo.tela"
      acaoPrincipal={<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {d ? <Link href={`${ROTA_MM}/ficha?id=${d.ficha.id}`} style={{ ...btn(), textDecoration: 'none' }}>Abrir ficha<Aj k="mm.custo.abrir_ficha" /></Link> : null}
        <button type="button" style={btn(false, !!d)} disabled={!d} onClick={() => window.print()}>Imprimir / PDF<Aj k="mm.custo.exportar_pdf" /></button>
        <button type="button" style={btn(true, !!d)} disabled={!d} onClick={exportarExcel}>Exportar Excel<Aj k="mm.custo.exportar_excel" /></button>
      </div>}
    >
      {erro ? <Aviso texto={erro} /> : null}
      {aviso ? <Aviso texto={aviso} tom="ok" /> : null}

      <div style={{ ...cartao, display: 'flex', flexWrap: 'wrap', gap: GAP, marginBottom: GAP }}>
        <Campo rotulo="Modelo" chave="mm.custo.modelo" rota={ROTA}>
          <select style={campo} value={fichaId} onChange={(e) => router.replace(`${ROTA}?id=${e.target.value}`)}>
            {lista.length === 0 ? <option value="">Nenhum modelo cadastrado</option> : null}
            {lista.map((m) => <option key={m.id} value={m.id}>{m.codigo ? `${m.codigo} · ` : ''}{m.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Competência da folha" chave="mm.custo.competencia" rota={ROTA} largura="180px">
          <input type="month" style={campo} value={comp} onChange={(e) => e.target.value && setComp(e.target.value)} />
        </Campo>
        {d && d.opcionais.length ? (
          <div style={{ flex: '2 1 320px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, marginBottom: 4 }}>Opcionais escolhidos<Aj k="mm.custo.opcionais" /></div>
            <div data-ajuda="mm.custo.opcionais" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {d.opcionais.map((o) => (
                <label key={o.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.sm, color: TXT, border: `1px solid ${LINHA}`, borderRadius: 999, padding: '6px 12px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={opcSel.includes(o.id)} onChange={(e) => setOpcSel((v) => (e.target.checked ? [...v, o.id] : v.filter((x) => x !== o.id)))} />
                  {o.nome}
                </label>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {lista.length === 0 && !ocupado ? (
        <div style={{ ...cartao, textAlign: 'center', padding: 32 }}>
          <p style={{ fontSize: FS.base, color: TXT, marginBottom: 12 }}>Cadastre um modelo e monte a ficha para ver o custo e o preço.</p>
          <Link href={`${ROTA_MM}/modelos`} style={{ ...btn(true), textDecoration: 'none' }}>Cadastrar modelo</Link>
        </div>
      ) : null}

      {ocupado && !d ? <p style={{ color: SUAVE, fontSize: FS.sm }}>Calculando…</p> : null}

      {d ? (
        <>
          {d.ficha.dado_exemplo ? <div style={{ marginBottom: GAP }}><Selo>Dado de exemplo</Selo></div> : null}
          {!a?.aliquotas_confirmadas ? <Aviso texto="Alíquotas a confirmar com o contador. O preço usa os percentuais informados pela empresa em Formação de preço." /> : null}
          {a?.config_padrao ? <Aviso texto="A empresa ainda não salvou a formação de preço: a conta usa margem de 15% e impostos zerados. Abra Formação de preço e informe os valores." /> : null}
          {a && a.subiu.length ? (
            <div style={{ ...cartao, marginBottom: GAP, borderColor: VERM }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700, color: VERM, fontSize: FS.sm, marginBottom: 6 }}>
                Custo de {a.subiu.length} item(ns) subiu desde a revisão {d.revisao?.versao ?? ''} da ficha<Aj k="mm.custo.subiu" />
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {a.subiu.map((x) => <Selo key={x.codigo} tom="alerta">{x.codigo} {x.nome}: {brl(x.antes)} → {brl(x.agora)} (+{num(x.pct, 1)}%)</Selo>)}
              </div>
            </div>
          ) : null}
          {a && (a.material_estimado + a.material_sem_custo + a.mo_estimada + a.mo_sem_custo + a.a_medir) > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: GAP, alignItems: 'center' }}>
              {a.material_estimado ? <Selo tom="alerta">{a.material_estimado} material(is) com custo estimado</Selo> : null}
              {a.material_sem_custo ? <Selo tom="alerta">{a.material_sem_custo} material(is) sem custo</Selo> : null}
              {a.mo_estimada ? <Selo tom="alerta">{a.mo_estimada} passo(s) com custo/hora estimado</Selo> : null}
              {a.mo_sem_custo ? <Selo tom="alerta">{a.mo_sem_custo} passo(s) sem custo/hora</Selo> : null}
              {a.a_medir ? <Selo tom="alerta">{a.a_medir} passo(s) a medir</Selo> : null}
              <Aj k="mm.custo.estimado" />
            </div>
          ) : null}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, marginBottom: GAP }}>
            <Indicador rotulo="Custo total" chave="mm.custo.custo_total" rota={ROTA} valor={brl(d.totais.custo)}
              detalhe={d.totais.opcionais ? `modelo ${brl(d.modelo.custo)} + opcionais ${brl(d.totais.opcionais)}` : `${num(d.totais.horas, 1)} h · ${num(d.totais.kg, 0)} kg de aço`} />
            <Indicador rotulo="Preço sugerido" chave="mm.custo.preco_sugerido" rota={ROTA} valor={d.preco?.erro ? 'sem preço' : brl(d.preco?.preco)}
              detalhe={d.preco?.erro ?? `${d.config.modo_preco === 'markup' ? `markup ${pct(d.config.markup_pct)}` : `margem alvo ${pct(d.config.margem_alvo_pct)}`}`} />
            <Indicador rotulo="Preço com IPI" chave="mm.custo.preco_ipi" rota={ROTA} valor={brl(d.preco?.preco_com_ipi)} detalhe={`IPI ${pct(d.config.ipi_pct)} por fora`} />
            <Indicador rotulo="Margem" chave="mm.custo.margem" rota={ROTA} valor={brl(d.preco?.margem_rs)} detalhe={pct(d.preco?.margem_pct)} />
            <Indicador rotulo="Praticado × sugerido" chave="mm.custo.praticado" rota={ROTA}
              valor={d.praticado ? brl(d.praticado.preco) : 'sem preço praticado'}
              detalhe={d.praticado && d.preco?.preco ? `margem ${pct(d.praticado.margem_pct)} · ${d.praticado.preco >= d.preco.preco ? 'acima' : 'abaixo'} do sugerido em ${brl(Math.abs(d.praticado.preco - d.preco.preco))}` : 'informe em Modelos e opcionais'} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: GAP, marginBottom: GAP }}>
            <div style={cartao}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 12px' }}>Custo por conjunto<Aj k="mm.custo.conjuntos" /></h2>
              {d.conjuntos.map((c) => (
                <div key={c.id ?? 'sem'} style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: FS.sm, color: TXT }}><span>{c.nome}</span><strong>{brl(c.total)}</strong></div>
                  <div style={{ height: 10, background: ZEBRA, borderRadius: 4, overflow: 'hidden' }} aria-hidden>
                    <div style={{ width: `${(c.total / maxConj) * 100}%`, height: '100%', background: DEST, borderRadius: 4 }} />
                  </div>
                  <div style={{ fontSize: FS.xs, color: SUAVE }}>materiais {brl(c.materiais)} · mão de obra {brl(c.mo)} · terceiros {brl(c.terceiros)} · indiretos {brl(c.indiretos)} · {num(c.horas, 1)} h</div>
                </div>
              ))}
            </div>
            <div style={cartao}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 12px' }}>Cascata do custo</h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <tbody>
                  {([
                    ['Materiais', d.totais.materiais, 'mm.custo.materiais', ''],
                    ['Mão de obra', d.totais.mo, 'mm.custo.mo', `${num(d.totais.horas, 1)} h`],
                    ['Terceiros', d.totais.terceiros, 'mm.custo.terceiros', ''],
                    ['Utilidades', 0, 'mm.custo.utilidades', 'a cadastrar'],
                    ['Indiretos', d.totais.indiretos, 'mm.custo.indiretos', `${brl(d.config.indireto_hora)}/h`],
                  ] as [string, number, string, string][]).map(([r, v, k, obs]) => (
                    <tr key={r}><td style={td}><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{r}<Aj k={k} /></span></td>
                      <td style={{ ...td, color: SUAVE }}>{obs === 'a cadastrar' ? <Selo>a cadastrar</Selo> : obs}</td><td style={{ ...td, textAlign: 'right' }}>{brl(v)}</td></tr>
                  ))}
                  <tr><td style={{ ...td, fontWeight: 700 }}>Custo</td><td style={td} /><td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{brl(d.totais.custo)}</td></tr>
                  {d.preco && !d.preco.erro ? (<>
                    <tr><td style={td}>Frete</td><td style={td} /><td style={{ ...td, textAlign: 'right' }}>{brl(d.preco.frete)}</td></tr>
                    <tr><td style={td}>Impostos sobre o preço</td><td style={{ ...td, color: SUAVE }}>ICMS + PIS/COFINS + IBS/CBS</td><td style={{ ...td, textAlign: 'right' }}>{brl(d.preco.impostos_rs)}</td></tr>
                    <tr><td style={td}>Comissão</td><td style={td} /><td style={{ ...td, textAlign: 'right' }}>{brl(d.preco.comissao_rs)}</td></tr>
                    <tr><td style={td}>Margem</td><td style={{ ...td, color: SUAVE }}>{pct(d.preco.margem_pct)}</td><td style={{ ...td, textAlign: 'right' }}>{brl(d.preco.margem_rs)}</td></tr>
                    <tr><td style={{ ...td, fontWeight: 700 }}>Preço sugerido</td><td style={td} /><td style={{ ...td, textAlign: 'right', fontWeight: 700 }}>{brl(d.preco.preco)}</td></tr>
                  </>) : null}
                </tbody>
              </table>
            </div>
          </div>

          {d.opcionais.length ? (
            <div style={{ ...cartao, marginBottom: GAP, overflowX: 'auto' }}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 12px' }}>Opcionais com preço próprio<Aj k="mm.custo.opcional_preco" /></h2>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 720 }}>
                <thead><tr><th style={th}>Opcional</th><th style={{ ...th, textAlign: 'right' }}>Materiais</th><th style={{ ...th, textAlign: 'right' }}>Item que sai</th>
                  <th style={{ ...th, textAlign: 'right' }}>Mão de obra + indiretos</th><th style={{ ...th, textAlign: 'right' }}>Custo</th><th style={{ ...th, textAlign: 'right' }}>Preço sugerido</th><th style={{ ...th, textAlign: 'right' }}>Praticado</th></tr></thead>
                <tbody>{d.opcionais.map((o) => (
                  <tr key={o.id}>
                    <td style={td}>{o.codigo ? `${o.codigo} · ` : ''}{o.nome}{o.selecionado ? <> <Selo tom="ok">escolhido</Selo></> : null}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{brl(o.materiais + o.item_trocado)}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{o.item_trocado ? `− ${brl(o.item_trocado)}` : ''}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{brl(o.mo + o.indiretos + o.terceiros)}</td>
                    <td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{brl(o.custo)}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{o.custo > 0 ? brl(o.preco?.preco) : 'reduz o custo'}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{o.preco_praticado != null ? `${brl(o.preco_praticado)} · ${pct(o.praticado?.margem_pct)}` : 'sem preço'}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 520px), 1fr))', gap: GAP, marginBottom: GAP }}>
            <div style={{ ...cartao, overflowX: 'auto' }}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 12px' }}>10 materiais mais caros<Aj k="mm.custo.top_materiais" /></h2>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr><th style={th}>Item</th><th style={{ ...th, textAlign: 'right' }}>Quantidade</th><th style={{ ...th, textAlign: 'right' }}>Custo unit.</th><th style={{ ...th, textAlign: 'right' }}>Total</th></tr></thead>
                <tbody>{d.top_materiais.map((i) => (
                  <tr key={i.id}><td style={td}>{i.codigo} {i.nome}{i.estimado ? <> <Selo tom="alerta">estimado</Selo></> : null}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{num(i.quantidade, 2)} {i.unidade}{i.perda_pct ? ` +${num(i.perda_pct, 0)}%` : ''}</td>
                    <td style={{ ...td, textAlign: 'right' }}>{brl(i.custo_unit)}</td><td style={{ ...td, textAlign: 'right', fontWeight: 600 }}>{brl(i.total)}</td></tr>))}
                </tbody>
              </table>
            </div>
            <div style={cartao}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: '0 0 12px' }}>Horas por setor<Aj k="mm.custo.horas_setor" /></h2>
              {d.horas_setor.length === 0 ? <p style={{ fontSize: FS.sm, color: SUAVE }}>Nenhum passo com tempo. Inclua os passos na ficha.</p> : null}
              {d.horas_setor.map((x) => (
                <div key={x.setor} style={{ marginBottom: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: FS.sm, color: TXT }}><span>{x.setor}</span><strong>{num(x.horas, 1)} h</strong></div>
                  <div style={{ height: 10, background: ZEBRA, borderRadius: 4, overflow: 'hidden' }} aria-hidden>
                    <div style={{ width: `${(x.horas / maxSetor) * 100}%`, height: '100%', background: DEST, borderRadius: 4 }} />
                  </div>
                  <div style={{ fontSize: FS.xs, color: SUAVE }}>mão de obra {brl(x.mo)}</div>
                </div>
              ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.xs, color: SUAVE, marginTop: 8 }}>Total {num(d.totais.horas, 1)} h de mão de obra<Aj k="mm.custo.horas" /> · {num(d.totais.kg, 0)} kg de aço<Aj k="mm.custo.aco" /></div>
            </div>
          </div>

          <div style={{ ...cartao, marginBottom: GAP }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: GAP, flexWrap: 'wrap' }}>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: FS.base, color: TXT, margin: 0 }}>Formação de preço da empresa<Aj k="mm.custo.config" /></h2>
              {cfgEd ? null : <button type="button" style={btn()} onClick={abrirCfg}>Editar formação de preço</button>}
            </div>
            {!cfgEd ? (
              <p style={{ fontSize: FS.sm, color: SUAVE, margin: '8px 0 0' }}>
                {d.config.modo_preco === 'markup' ? `Markup ${pct(d.config.markup_pct)}` : `Margem alvo ${pct(d.config.margem_alvo_pct)}`} · indiretos {brl(d.config.indireto_hora)}/h ·
                IPI {pct(d.config.ipi_pct)} · ICMS {pct(d.config.icms_pct)} · PIS/COFINS {pct(d.config.pis_cofins_pct, 2)} · IBS/CBS {pct(d.config.ibs_cbs_pct)} ·
                comissão {pct(d.config.comissao_pct)} · frete {brl(d.config.frete_valor)} · {d.config.aliquotas_confirmadas ? 'alíquotas confirmadas' : 'alíquotas a confirmar com o contador'}
              </p>
            ) : (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP }}>
                  <Campo rotulo="Margem ou markup" chave="mm.custo.modo" rota={ROTA} largura="200px">
                    <select style={campo} value={cfgEd.modo_preco} onChange={(e) => setCfgEd({ ...cfgEd, modo_preco: e.target.value })}>
                      <option value="margem">Margem alvo sobre o preço</option><option value="markup">Markup sobre o custo</option>
                    </select>
                  </Campo>
                  {CAMPOS_CFG.map((x) => (
                    <Campo key={x.k} rotulo={x.r} chave={x.chave} rota={ROTA} largura="150px">
                      <input inputMode="decimal" style={campo} value={cfgEd[x.k] ?? ''} onChange={(e) => setCfgEd({ ...cfgEd, [x.k]: e.target.value })} />
                    </Campo>
                  ))}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, marginTop: GAP, alignItems: 'flex-end' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: FS.sm, color: TXT }}>
                    <input type="checkbox" checked={cfgEd.aliquotas_confirmadas === '1'} onChange={(e) => setCfgEd({ ...cfgEd, aliquotas_confirmadas: e.target.checked ? '1' : '' })} />
                    Alíquotas confirmadas pelo contador<AjudaCampo chave="mm.custo.confirmadas" rota={ROTA} />
                  </label>
                  <Campo rotulo="Observação das alíquotas" chave="mm.custo.obs" rota={ROTA}>
                    <input style={campo} value={cfgEd.aliquotas_obs ?? ''} onChange={(e) => setCfgEd({ ...cfgEd, aliquotas_obs: e.target.value })} placeholder="Quem confirmou, quando e o regime" />
                  </Campo>
                  <button type="button" style={btn(true, !ocupado)} disabled={ocupado} onClick={() => void salvarCfg()}>Salvar formação de preço<Aj k="mm.custo.salvar_config" /></button>
                  <button type="button" style={btn()} onClick={() => setCfgEd(null)}>Cancelar</button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}
    </PaginaPremium>
  )
}
