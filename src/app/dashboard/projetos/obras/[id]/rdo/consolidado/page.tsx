'use client'
// HBF-4.3 · Diário de Obra (RDO) — Relatório consolidado por período (blueprint tela 321, reqs 676771d5 + 887660bf).
// Só leitura: reúne os diários (RDO) da obra num período escolhido, com o cabeçalho da organização/obra para
// "Imprimir / Salvar PDF", a galeria cronológica das fotos do período (por dia e por OS) e o total de fotos.
// Leitura direta de projetos_obra_rdo (RLS por empresa); fotos no bucket privado (URL assinada).
// Escrita única (req 55677f26): "Registrar relatório emitido" grava no histórico projetos_obra_relatorio_emitido
// (pela RPC fn_obra_relatorio_emitido_registrar, banco da #8205) e a lista "Relatórios emitidos" mostra o histórico.
// Enquanto a tabela/RPC não estiver em produção a leitura degrada para lista vazia (não derruba a tela).
// RD-95: "?" no período, nos indicadores e nos itens novos (erp_ajuda_campo). RD-100: nenhum nome de outro sistema.
import { use, useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { ehUuid, erroAmigavel } from '@/lib/erroAmigavel'
import { comPrazo, MSG_CARREGAMENTO_FALHOU } from '@/lib/comPrazo'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/projetos/obras/[id]/rdo/consolidado'
const ROTA_OS = '/dashboard/projetos/obras/os' // fotos do dia reusam a chave de ajuda já cadastrada na tela de OS
const BUCKET = 'projetos-plantas' // fotos do diário no bucket privado (URL assinada sob demanda, como no diário)
// RD-106: cores sempre pelos tokens do padrão de tela (--ps-*), nunca hex cravado na tela.
const ESP = 'var(--ps-texto)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', LINE = 'var(--ps-borda)', MUT = 'var(--ps-texto-suave)', VERM = 'var(--ps-vermelho)'

const CLIMA_ROTULO: Record<string, string> = { sol: 'Sol', nublado: 'Nublado', chuva: 'Chuva', chuva_forte: 'Chuva forte' }
const TIPO_ROTULO: Record<string, string> = { semanal: 'semanal', consolidado: 'consolidado', visita: 'de visita' }
const dataBR = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—')
const dataHoraBR = (ts: string | null) => {
  if (!ts) return '—'
  const d = new Date(ts)
  return isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

type Obra = {
  company_id: string; numero: string | null; nome: string | null; cliente_nome: string | null; cidade: string | null
  endereco: string | null; numero_endereco: string | null; bairro: string | null; uf: string | null; cep: string | null; responsavel_nome: string | null
}
const enderecoCompleto = (o: Obra) => {
  const rua = [o.endereco, o.numero_endereco].filter(Boolean).join(', ')
  const cidUf = [o.cidade, o.uf].filter(Boolean).join('/')
  const cep = o.cep && /^\d{8}$/.test(o.cep) ? `CEP ${o.cep.slice(0, 5)}-${o.cep.slice(5)}` : o.cep ? `CEP ${o.cep}` : ''
  return [rua, o.bairro, cidUf, cep].filter(Boolean).join(' — ')
}
type Os = { id: string; numero: string | null; descricao: string | null }
type Emitido = { id: string; tipo: string; periodo_inicio: string; periodo_fim: string; titulo: string | null; emitido_em: string }
type Rdo = {
  id: string; os_id: string; data: string; clima: string; praticavel: boolean; efetivo: number | null
  atividades: string | null; ocorrencias: string | null; quantidade_executada: number | null; fotos: string[]
}
// Metadados por foto (reqs 887660bf "legenda" + 10616e79 "IA sugere a descrição"), de projetos_obra_rdo_foto (#8212).
type FotoMeta = { rdo_id: string; caminho: string; descricao: string | null; descricao_ia: string | null; descricao_ia_revisada: boolean; capturada_em: string | null }

export default function RdoConsolidadoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [obra, setObra] = useState<Obra | null>(null)
  const [organizacao, setOrganizacao] = useState<string | null>(null)
  const [logo, setLogo] = useState<string | null>(null) // req 676771d5: marca (logo) da empresa no relatório

  const [oss, setOss] = useState<Os[]>([])
  const [rdos, setRdos] = useState<Rdo[]>([])
  const [fotoMeta, setFotoMeta] = useState<Map<string, FotoMeta>>(new Map())
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [emitidos, setEmitidos] = useState<Emitido[]>([])
  const [registrando, setRegistrando] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  // Histórico de relatórios emitidos (req 55677f26). Se a tabela ainda não estiver em produção
  // (banco da #8205 na fila) ou sem acesso, a lista fica vazia — nunca derruba a tela.
  const carregarEmitidos = useCallback(async () => {
    if (!ehUuid(id)) return
    const { data, error } = await supabase
      .from('projetos_obra_relatorio_emitido')
      .select('id,tipo,periodo_inicio,periodo_fim,titulo,emitido_em')
      .eq('obra_id', id)
      .order('emitido_em', { ascending: false })
    if (error) { setEmitidos([]); return }
    setEmitidos((data ?? []) as Emitido[])
  }, [id])

  const carregar = useCallback(async () => {
    if (!ehUuid(id)) { setLoading(false); setErro('Obra não encontrada. Abra pela lista de obras.'); return }
    setLoading(true); setErro(null)
    try {
      const [o, os, rd] = await comPrazo(async () => await Promise.all([
        supabase.from('projetos_obras').select('company_id,numero,nome,cliente_nome,cidade,endereco,numero_endereco,bairro,uf,cep,responsavel_nome').eq('id', id).maybeSingle(),
        supabase.from('projetos_obra_os').select('id,numero,descricao').eq('obra_id', id).is('excluido_em', null).order('numero', { ascending: true }),
        supabase.from('projetos_obra_rdo').select('id,os_id,data,clima,praticavel,efetivo,atividades,ocorrencias,quantidade_executada,fotos')
          .eq('obra_id', id).is('excluido_em', null).order('data', { ascending: true }).order('criado_em', { ascending: true }),
      ]), { ms: 9000, tentativas: 1, label: 'obra-rdo-consolidado' })
      if (o.error) { setLoading(false); setErro(erroAmigavel(o.error, 'Não foi possível carregar a obra. Tente de novo.')); return }
      if (!o.data) { setLoading(false); setErro('Esta obra não existe ou você não tem acesso a ela na empresa ativa. Troque de empresa ou abra pela lista de obras.'); return }
      setObra(o.data as Obra)
      // Organização que conduz a obra (cabeçalho do relatório). Falha aqui não derruba a tela.
      const { data: emp } = await supabase.from('companies').select('razao_social, nome_fantasia, logo_url').eq('id', (o.data as Obra).company_id).maybeSingle()
      const e = emp as { razao_social: string | null; nome_fantasia: string | null; logo_url: string | null } | null
      setOrganizacao(e?.nome_fantasia || e?.razao_social || null)
      setLogo((e?.logo_url ?? '').trim() || null)
      setOss((os.data ?? []) as Os[])
      const lista = ((rd.data ?? []) as Rdo[]).map((r) => ({ ...r, fotos: Array.isArray(r.fotos) ? r.fotos : [] }))
      setRdos(lista)
      // Legenda das fotos (reqs 887660bf + 10616e79): metadados por foto (projetos_obra_rdo_foto, banco da #8212).
      // Chave rdo_id|caminho. Falha/sem acesso → mapa vazio e galeria sem legenda (nunca derruba a tela).
      const fm = new Map<string, FotoMeta>()
      const { data: fdata } = await supabase
        .from('projetos_obra_rdo_foto')
        .select('rdo_id,caminho,descricao,descricao_ia,descricao_ia_revisada,capturada_em')
        .eq('obra_id', id).is('excluido_em', null)
      for (const m of ((fdata ?? []) as FotoMeta[])) fm.set(`${m.rdo_id}|${m.caminho}`, m)
      setFotoMeta(fm)
      // Período inicial = todo o intervalo que tem diário (o usuário estreita depois).
      if (lista.length) { setDe(lista[0].data); setAte(lista[lista.length - 1].data) }
      setLoading(false)
    } catch { setLoading(false); setErro(MSG_CARREGAMENTO_FALHOU) }
  }, [id])
  useEffect(() => { void carregar() }, [carregar]) // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { void carregarEmitidos() }, [carregarEmitidos]) // eslint-disable-line react-hooks/set-state-in-effect

  const osMap = useMemo(() => new Map(oss.map((o) => [o.id, o])), [oss])
  const rotuloOs = (osId: string) => { const o = osMap.get(osId); return o ? `OS ${o.numero ?? '—'}${o.descricao ? ` · ${o.descricao}` : ''}` : 'OS —' }
  const filtrados = useMemo(() => rdos.filter((r) => (!de || r.data >= de) && (!ate || r.data <= ate)), [rdos, de, ate])
  const dias = filtrados.length
  const praticaveis = filtrados.filter((r) => r.praticavel).length
  const homemDia = filtrados.reduce((a, r) => a + (r.efetivo ?? 0), 0)
  // Fotos do período (galeria cronológica · req 887660bf): total de fotos nos diários do período e, em cada dia, as
  // fotos daquele registro. Bucket privado → a foto abre por URL assinada sob demanda (mesmo caminho do diário).
  const totalFotos = filtrados.reduce((a, r) => a + r.fotos.length, 0)
  const verFoto = async (path: string) => {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600)
    if (error || !data) { setErro('Não foi possível abrir a foto. Tente de novo em instantes.'); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  // Resumo por serviço (OS) do período: para o relatório ao cliente ver, de relance, quais serviços tiveram diário
  // no período e o esforço de cada um (dias com registro, homem-dia e quantidade executada). Só leitura, agrega os
  // diários já filtrados — serve o req do blueprint 55677f26 ("lista os serviços/envolvidos do período"). Sem escrita.
  const numBR = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 4 })
  const resumoPorOs = useMemo(() => {
    const m = new Map<string, { osId: string; dias: number; homemDia: number; qtd: number }>()
    for (const r of filtrados) {
      const cur = m.get(r.os_id) ?? { osId: r.os_id, dias: 0, homemDia: 0, qtd: 0 }
      cur.dias += 1
      cur.homemDia += r.efetivo ?? 0
      cur.qtd += r.quantidade_executada ?? 0
      m.set(r.os_id, cur)
    }
    const numeroDe = (osId: string) => osMap.get(osId)?.numero ?? ''
    return [...m.values()].sort((a, b) => numeroDe(a.osId).localeCompare(numeroDe(b.osId), 'pt-BR', { numeric: true }))
  }, [filtrados, osMap])

  // presets de período, ancorados no último diário da obra
  const preset = (qtd: number | null) => {
    if (!rdos.length) return
    const fim = rdos[rdos.length - 1].data
    if (qtd == null) { setDe(rdos[0].data); setAte(rdos[rdos.length - 1].data); return }
    const d = new Date(fim + 'T00:00:00'); d.setDate(d.getDate() - (qtd - 1))
    setDe(d.toISOString().slice(0, 10)); setAte(fim)
  }

  const card: CSSProperties = { background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }
  const rotuloKpi: CSSProperties = { fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.6, color: MUT, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }
  const inp: CSSProperties = { padding: '8px 10px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, fontSize: 'var(--ps-fs-sm)' }
  const chip: CSSProperties = { padding: '7px 14px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer', border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: MUT }

  const vazio = !loading && !erro && filtrados.length === 0

  // Registra no histórico que o relatório consolidado do período foi emitido ao cliente (req 55677f26).
  const registrarEmitido = async () => {
    if (vazio || !de || !ate || registrando) return
    setRegistrando(true); setAviso(null); setErro(null)
    const titulo = `Diário consolidado ${dataBR(de)} a ${dataBR(ate)}`
    const { error } = await supabase.rpc('fn_obra_relatorio_emitido_registrar', {
      p_obra_id: id, p_tipo: 'consolidado', p_periodo_inicio: de, p_periodo_fim: ate, p_titulo: titulo,
    })
    setRegistrando(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível registrar a emissão do relatório. Tente de novo em instantes.')); return }
    setAviso('Emissão registrada no histórico de relatórios emitidos.')
    void carregarEmitidos()
  }

  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '20px 16px', color: ESP }} data-rota={ROTA}>
      {/* Impressão: só o relatório; esconde navegação e controles. */}
      <style>{`@media print{.no-print{display:none!important}body{background:var(--ps-superficie)}}`}</style>
      <div style={{ maxWidth: 900, margin: '0 auto' }} data-testid="hub-obra-rdo-consolidado">
        <Link href={`/dashboard/projetos/obras/${id}/rdo`} className="no-print" style={{ fontSize: 'var(--ps-fs-xs)', color: GOLD, textDecoration: 'none', fontWeight: 600 }}>← Diário de obra</Link>
        <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700, marginTop: 8 }}>Hub · Obra{obra ? ` · ${obra.numero ?? ''}` : ''}{obra?.nome ? ` · ${obra.nome}` : ''}</div>
        <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 'var(--ps-fs-lg)', fontWeight: 400, color: ESP, margin: '2px 0 4px' }}>Diário consolidado por período</h1>
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: MUT, marginBottom: 14 }}>Reúne os registros do diário (RDO) num período para imprimir ou salvar em PDF e enviar ao cliente.</div>

        {erro && <div role="alert" data-testid="rdo-cons-erro" style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))', color: VERM, borderRadius: 8, padding: 10, fontSize: 'var(--ps-fs-sm)', marginBottom: 12 }}>{erro}</div>}
        {aviso && <div className="no-print" data-testid="rdo-cons-aviso" style={{ background: 'var(--ps-superficie)', color: ESP, border: `1px solid ${GOLD}`, borderRadius: 8, padding: 10, fontSize: 'var(--ps-fs-sm)', marginBottom: 12 }}>{aviso}</div>}

        {/* Cabeçalho do relatório (impresso): organização, obra, cliente, endereço, responsável, período. */}
        {obra && (
          <div data-testid="rdo-cons-cabecalho" style={{ ...card, marginBottom: 12, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            {/* req 676771d5: marca da empresa no cabeçalho do relatório (companies.logo_url). Sem logo cadastrado,
                o relatório segue só com o nome da organização (estado honesto, nunca imagem quebrada). */}
            {logo && (
              <div data-testid="rdo-cons-cab-logo" style={{ gridColumn: '1 / -1' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo} alt={`Logo de ${organizacao ?? 'organização'}`} style={{ maxHeight: 56, maxWidth: 220, objectFit: 'contain' }} />
              </div>
            )}
            {([
              ['Organização', organizacao, 'rdo-cons-cab-org'],
              ['Obra', `${obra.numero ?? ''}${obra.nome ? ` · ${obra.nome}` : ''}`, 'rdo-cons-cab-obra'],
              ['Cliente', obra.cliente_nome, 'rdo-cons-cab-cliente'],
              ['Endereço da obra', enderecoCompleto(obra), 'rdo-cons-cab-endereco'],
              ['Responsável', obra.responsavel_nome, 'rdo-cons-cab-resp'],
              ['Período', de || ate ? `${dataBR(de || null)} a ${dataBR(ate || null)}` : 'Todo o diário', 'rdo-cons-cab-periodo'],
            ] as [string, string | null, string][]).map(([r, v, t]) => (
              <div key={t} data-testid={t}>
                <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, fontWeight: 700 }}>{r}</div>
                <div style={{ fontSize: 'var(--ps-fs-sm)', color: v ? ESP : MUT, fontWeight: v ? 600 : 400 }}>{v || 'Não informado'}</div>
              </div>
            ))}
          </div>
        )}

        {/* Controles: período + imprimir (não entram na impressão). */}
        <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'end', marginBottom: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 320px' }}>
            <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              Período do relatório <AjudaCampo chave="projetos.obra_rdo.consolidado_periodo" rota={ROTA} />
            </span>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} style={inp} data-testid="rdo-cons-de" />
              <span style={{ color: MUT, fontSize: 'var(--ps-fs-sm)' }}>a</span>
              <input type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} style={inp} data-testid="rdo-cons-ate" />
            </span>
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => preset(7)} style={chip} data-testid="rdo-cons-preset-semana">Semana</button>
            <button type="button" onClick={() => preset(30)} style={chip} data-testid="rdo-cons-preset-30">30 dias</button>
            <button type="button" onClick={() => preset(null)} style={chip} data-testid="rdo-cons-preset-tudo">Tudo</button>
          </div>
          <div style={{ flex: 1 }} />
          <button type="button" data-testid="rdo-cons-imprimir" onClick={() => window.print()} disabled={vazio}
            style={{ padding: '7px 16px', borderRadius: 999, border: `1px solid ${ESP}`, background: 'var(--ps-superficie)', color: vazio ? MUT : ESP, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: vazio ? 'default' : 'pointer' }}>
            Imprimir / PDF
          </button>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button type="button" data-testid="rdo-cons-registrar-emitido" onClick={() => void registrarEmitido()} disabled={vazio || registrando}
              style={{ padding: '7px 16px', borderRadius: 999, border: `1px solid ${GOLD}`, background: 'var(--ps-superficie)', color: (vazio || registrando) ? MUT : GOLD, fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: (vazio || registrando) ? 'default' : 'pointer' }}>
              {registrando ? 'Registrando…' : 'Registrar relatório emitido'}
            </button>
            <AjudaCampo chave="projetos.obra_rdo.relatorio_emitido_registrar" rota={ROTA} />
          </span>
        </div>

        {/* Indicadores do período. */}
        {obra && !erro && (
          <div data-testid="rdo-cons-kpis" style={{ ...card, marginBottom: 12, display: 'flex', flexWrap: 'wrap', gap: 24 }}>
            <div data-testid="rdo-cons-kpi-dias">
              <div style={rotuloKpi}>Dias com registro <AjudaCampo chave="projetos.obra_rdo.consolidado_dias" rota={ROTA} /></div>
              <div style={{ fontSize: 'var(--ps-fs-lg)', color: ESP, fontWeight: 700 }}>{dias}</div>
            </div>
            <div data-testid="rdo-cons-kpi-praticaveis">
              <div style={rotuloKpi}>Dias praticáveis <AjudaCampo chave="projetos.obra_rdo.consolidado_praticaveis" rota={ROTA} /></div>
              <div style={{ fontSize: 'var(--ps-fs-lg)', color: ESP, fontWeight: 700 }}>{praticaveis}<span style={{ fontSize: 'var(--ps-fs-sm)', color: MUT, fontWeight: 500 }}> de {dias}</span></div>
            </div>
            <div data-testid="rdo-cons-kpi-homem-dia">
              <div style={rotuloKpi}>Homem-dia (efetivo) <AjudaCampo chave="projetos.obra_rdo.consolidado_homem_dia" rota={ROTA} /></div>
              <div style={{ fontSize: 'var(--ps-fs-lg)', color: ESP, fontWeight: 700 }}>{homemDia}</div>
            </div>
            <div data-testid="rdo-cons-kpi-fotos">
              <div style={rotuloKpi}>Fotos no período <AjudaCampo chave="projetos.obra_rdo.consolidado_fotos" rota={ROTA} /></div>
              <div style={{ fontSize: 'var(--ps-fs-lg)', color: ESP, fontWeight: 700 }}>{totalFotos}</div>
            </div>
          </div>
        )}

        {/* Histórico de relatórios emitidos ao cliente (req 55677f26). Lista de gestão: fora da impressão. */}
        {obra && !erro && emitidos.length > 0 && (
          <div className="no-print" data-testid="rdo-cons-emitidos" style={{ ...card, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.6, color: MUT, fontWeight: 700, marginBottom: 10 }}>
              Relatórios emitidos <AjudaCampo chave="projetos.obra_rdo.relatorios_emitidos" rota={ROTA} />
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              {emitidos.map((e) => (
                <div key={e.id} data-testid={`rdo-cons-emitido-${e.id}`} style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', borderTop: `1px solid ${LINE}`, paddingTop: 8 }}>
                  <span style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, fontWeight: 600 }}>{e.titulo || `Relatório ${TIPO_ROTULO[e.tipo] ?? e.tipo}`}</span>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{dataBR(e.periodo_inicio)} a {dataBR(e.periodo_fim)}</span>
                  <div style={{ flex: 1 }} />
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>emitido em {dataHoraBR(e.emitido_em)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Resumo por serviço (OS) do período: esforço por serviço, para o relatório ao cliente. Entra na impressão. */}
        {obra && !erro && !loading && resumoPorOs.length > 0 && (
          <div data-testid="rdo-cons-resumo-os" style={{ ...card, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.6, color: MUT, fontWeight: 700, marginBottom: 10 }}>
              Resumo por serviço (OS) <AjudaCampo chave="projetos.obra_rdo.consolidado_resumo_os" rota={ROTA} />
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: MUT }}>
                    <th style={{ fontWeight: 700, padding: '0 8px 8px 0' }}>Serviço (OS)</th>
                    <th style={{ fontWeight: 700, padding: '0 8px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>Dias com registro</th>
                    <th style={{ fontWeight: 700, padding: '0 8px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>Homem-dia</th>
                    <th style={{ fontWeight: 700, padding: '0 0 8px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>Qtd. executada</th>
                  </tr>
                </thead>
                <tbody>
                  {resumoPorOs.map((s) => (
                    <tr key={s.osId} data-testid={`rdo-cons-resumo-os-${s.osId}`} style={{ borderTop: `1px solid ${LINE}` }}>
                      <td style={{ padding: '8px 8px 8px 0', color: ESP }}>{rotuloOs(s.osId)}</td>
                      <td style={{ padding: '8px', textAlign: 'right', color: ESP, fontWeight: 600 }}>{s.dias}</td>
                      <td style={{ padding: '8px', textAlign: 'right', color: ESP, fontWeight: 600 }}>{s.homemDia}</td>
                      <td style={{ padding: '8px 0 8px 8px', textAlign: 'right', color: ESP, fontWeight: 600 }}>{numBR(s.qtd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: MUT }}>Carregando…</div>
        ) : vazio ? (
          <div data-testid="rdo-cons-vazio" style={{ ...card, textAlign: 'center', padding: 20 }}>
            <div style={{ fontSize: 'var(--ps-fs-base)', color: ESP, fontWeight: 600, marginBottom: 6 }}>Nenhum diário no período</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: MUT, lineHeight: 1.5 }}>Ajuste as datas acima ou use “Tudo”. Para lançar um diário, volte ao diário de obra.</div>
            <Link href={`/dashboard/projetos/obras/${id}/rdo`} className="no-print" style={{ display: 'inline-block', marginTop: 14, padding: '9px 16px', borderRadius: 999, border: `1px solid ${ESP}`, background: ESP, color: 'var(--ps-superficie)', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, textDecoration: 'none' }}>
              Ir para o diário de obra
            </Link>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {filtrados.map((r) => (
              <div key={r.id} data-testid={`rdo-cons-dia-${r.id}`} style={card}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap', borderBottom: `1px solid ${LINE}`, paddingBottom: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: 'var(--ps-fs-base)', color: ESP, fontWeight: 700 }}>{dataBR(r.data)}</span>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>{rotuloOs(r.os_id)}</span>
                  <div style={{ flex: 1 }} />
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Clima: <strong style={{ color: ESP }}>{CLIMA_ROTULO[r.clima] ?? r.clima}</strong></span>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: r.praticavel ? ESP : VERM, fontWeight: 600 }}>{r.praticavel ? 'Praticável' : 'Não praticável'}</span>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: MUT }}>Efetivo: <strong style={{ color: ESP }}>{r.efetivo ?? 0}</strong></span>
                </div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, fontWeight: 700 }}>Atividades</div>
                <div style={{ fontSize: 'var(--ps-fs-sm)', color: r.atividades ? ESP : MUT, whiteSpace: 'pre-wrap', marginBottom: r.ocorrencias ? 8 : 0 }}>{r.atividades || 'Sem atividades registradas.'}</div>
                {r.ocorrencias && (
                  <>
                    <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, fontWeight: 700 }}>Ocorrências</div>
                    <div style={{ fontSize: 'var(--ps-fs-sm)', color: ESP, whiteSpace: 'pre-wrap' }}>{r.ocorrencias}</div>
                  </>
                )}
                {r.fotos.length > 0 && (
                  <div data-testid={`rdo-cons-dia-fotos-${r.id}`} style={{ marginTop: 8 }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, fontWeight: 700 }}>
                      Fotos ({r.fotos.length}) <AjudaCampo chave="projetos.os_obra.rdo_fotos" rota={ROTA_OS} />
                    </div>
                    <div className="no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6, alignItems: 'flex-start' }}>
                      {r.fotos.map((p, i) => {
                        const meta = fotoMeta.get(`${r.id}|${p}`)
                        const legenda = meta?.descricao || meta?.descricao_ia || null
                        const sugestao = !meta?.descricao && !!meta?.descricao_ia && !meta?.descricao_ia_revisada
                        return (
                          <div key={p} style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 220 }}>
                            <button type="button" onClick={() => void verFoto(p)} data-testid={`rdo-cons-dia-foto-${r.id}-${i}`}
                              style={{ padding: '6px 12px', borderRadius: 999, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, fontSize: 'var(--ps-fs-xs)', fontWeight: 600, cursor: 'pointer' }}>
                              Ver foto {i + 1}
                            </button>
                            {(legenda || meta?.capturada_em) && (
                              <div data-testid={`rdo-cons-dia-foto-legenda-${r.id}-${i}`} style={{ fontSize: 'var(--ps-fs-xs)', color: MUT, lineHeight: 1.35 }}>
                                {legenda && <span style={{ color: ESP }}>{legenda}</span>}
                                {sugestao && <span style={{ color: GOLD, fontWeight: 600 }}> (sugestão da IA · revisar)</span>}
                                {meta?.capturada_em && <span style={{ display: 'block' }}>Capturada em {dataHoraBR(meta.capturada_em)}</span>}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
