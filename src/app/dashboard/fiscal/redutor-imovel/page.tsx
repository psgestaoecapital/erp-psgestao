'use client'
// REDUTOR DE AJUSTE DO IMÓVEL (IBS/CBS) — Gestão Empresarial · Fiscal · RD-107.
// Ato Conjunto RFB/CGIBS nº 11, de 09/12/2026 (DOU 11/12/2026 p.117): imóvel sem valor de referência no CIB/Sinter
// em 31/12/2026 pode ter o VALOR INICIAL do redutor de ajuste (que reduz a base de IBS/CBS na venda) fixado por
// estimativa de mercado, se o dono não optar pelo valor de aquisição atualizado (art. 375 §2º Dec. 12.955/2026).
// Esta tela (fatia 2) usa a camada da fatia 1 já na main (fiscal_imovel_redutor_ajuste +
// fn_fiscal_imovel_redutor_listar/_salvar/_excluir, RLS por empresa e guarda): lista os imóveis com o método, o valor
// inicial e os alertas derivados da norma (obra em andamento em 31/12/2026; estimativa >20% acima da referência; valor
// "a confirmar"; opção irretratável após a 1ª venda), e permite incluir, editar e excluir (exclusão com rastro — RD-98).
// RD-107: valor NÃO confirmado entra como "a confirmar" e NÃO é aplicado em cálculo — a tela deixa isso explícito para
// não induzir o cliente a erro. RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto, 0 emoji);
// RD-95: "?" em todo campo/coluna/indicador; sem window.alert/confirm (modal do kit). Escopo por company_id (as funções
// são SECURITY DEFINER e validam a empresa do usuário).
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela, type AcaoLinha } from '@/components/comum/TabelaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { AnexosRedutor } from './AnexosRedutor'

const ROTA = '/dashboard/fiscal/redutor-imovel'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

type Metodo = 'referencia_cib' | 'aquisicao_atualizado' | 'estimativa_mercado'
type TipoComprovacao =
  | 'laudo_nbr14653' | 'iptu' | 'itbi_itcmd_ipca' | 'referencia_itbi' | 'vtn_itr' | 'transacoes_equivalentes'

const METODO_ROTULO: Record<Metodo, string> = {
  referencia_cib: 'Referência CIB/Sinter',
  aquisicao_atualizado: 'Aquisição atualizada',
  estimativa_mercado: 'Estimativa de mercado',
}
const COMPROVACAO_ROTULO: Record<TipoComprovacao, string> = {
  laudo_nbr14653: 'Laudo NBR 14653 (ART/RRT)',
  iptu: 'Valor venal do IPTU (01/01/2027)',
  itbi_itcmd_ipca: 'ITBI/ITCMD mais recente + IPCA',
  referencia_itbi: 'Valor de referência do ITBI',
  vtn_itr: 'VTN do ITR (rural)',
  transacoes_equivalentes: 'Transações equivalentes (01/07–31/12/2026)',
}

type Item = {
  id: string
  descricao: string
  matricula: string | null
  endereco: string | null
  obra_id: string | null
  metodo: Metodo
  valor_inicial: number | null
  valor_referencia: number | null
  data_base: string | null
  tipo_comprovacao: TipoComprovacao | null
  valor_confirmado: boolean
  obra_em_andamento: boolean
  opcao_irretratavel: boolean
  primeira_alienacao_em: string | null
  pendente_confirmacao: boolean
  alerta_obra_andamento: boolean
  alerta_estimativa_acima_ref: boolean
  observacao: string | null
  excluida: boolean
}
type Resp = { ok?: boolean; erro?: string; itens?: Item[]; id?: string }

type Rascunho = {
  descricao: string
  matricula: string
  metodo: Metodo
  valor_inicial: string
  valor_referencia: string
  data_base: string
  tipo_comprovacao: '' | TipoComprovacao
  valor_confirmado: boolean
  obra_em_andamento: boolean
  opcao_irretratavel: boolean
}
const DATA_BASE_LEGAL = '2026-12-31'
const rascunhoVazio = (): Rascunho => ({
  descricao: '', matricula: '', metodo: 'referencia_cib',
  valor_inicial: '', valor_referencia: '', data_base: DATA_BASE_LEGAL,
  tipo_comprovacao: '', valor_confirmado: false, obra_em_andamento: false, opcao_irretratavel: false,
})

const dataBR = (s: string | null) =>
  s ? new Date(`${s}T00:00:00`).toLocaleDateString('pt-BR', { dateStyle: 'short' }) : '—'
const moedaBR = (v: number | null) =>
  v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const resumir = (s: string | null, n = 60) => {
  const t = (s ?? '').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : (t || '—')
}

// "Erro de fato" na norma: a opção é irretratável depois da 1ª venda. A tela mostra isso como selo, não bloqueia.
function Selo({ texto, tom }: { texto: string; tom: 'alerta' | 'pendente' | 'ok' }) {
  const cor =
    tom === 'alerta' ? 'var(--ps-vermelho, #DC2626)'
      : tom === 'pendente' ? 'var(--ps-ambar, #C8941A)'
        : 'var(--ps-verde, #047857)'
  return (
    <span
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 600,
        color: cor, border: `1px solid color-mix(in srgb, ${cor} 40%, transparent)`,
        background: `color-mix(in srgb, ${cor} 8%, transparent)`,
        borderRadius: 'var(--ps-raio-campo, 8px)', padding: '2px 8px', whiteSpace: 'nowrap',
      }}
    >
      {texto}
    </span>
  )
}

export default function RedutorImovelPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [itens, setItens] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [formAberto, setFormAberto] = useState(false)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [rascunho, setRascunho] = useState<Rascunho>(rascunhoVazio())
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  const [anexoDe, setAnexoDe] = useState<Item | null>(null)

  const [excluir, setExcluir] = useState<Item | null>(null)
  const [motivoExcluir, setMotivoExcluir] = useState('')
  const [excluindo, setExcluindo] = useState(false)
  const [erroExcluir, setErroExcluir] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_imovel_redutor_listar', { p_company_id: empresa })
    setLoading(false)
    if (error) {
      setErro(erroAmigavel(error, 'Não foi possível carregar os imóveis agora; tente de novo.'))
      setItens([]); return
    }
    const r = (data ?? {}) as Resp
    if (r.ok === false) { setErro(r.erro ?? 'Não foi possível carregar os imóveis.'); setItens([]); return }
    setItens((r.itens ?? []) as Item[])
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  const kpi = useMemo(() => {
    const aConfirmar = itens.filter((i) => i.pendente_confirmacao).length
    const comAlerta = itens.filter((i) => i.alerta_obra_andamento || i.alerta_estimativa_acima_ref).length
    return { total: itens.length, aConfirmar, comAlerta }
  }, [itens])

  function abrirNovo() {
    setEditandoId(null); setRascunho(rascunhoVazio()); setErroForm(null); setFormAberto(true)
  }
  function abrirEdicao(i: Item) {
    setEditandoId(i.id)
    setRascunho({
      descricao: i.descricao ?? '',
      matricula: i.matricula ?? '',
      metodo: i.metodo,
      valor_inicial: i.valor_inicial == null ? '' : String(i.valor_inicial),
      valor_referencia: i.valor_referencia == null ? '' : String(i.valor_referencia),
      data_base: i.data_base ?? DATA_BASE_LEGAL,
      tipo_comprovacao: i.tipo_comprovacao ?? '',
      valor_confirmado: i.valor_confirmado,
      obra_em_andamento: i.obra_em_andamento,
      opcao_irretratavel: i.opcao_irretratavel,
    })
    setErroForm(null); setFormAberto(true)
  }

  async function salvar() {
    setErroForm(null)
    const descricao = rascunho.descricao.trim()
    if (!descricao) { setErroForm('Informe a descrição do imóvel para identificá-lo na lista.'); return }
    const vIni = rascunho.valor_inicial.trim() === '' ? null : Number(rascunho.valor_inicial.replace(',', '.'))
    const vRef = rascunho.valor_referencia.trim() === '' ? null : Number(rascunho.valor_referencia.replace(',', '.'))
    if (vIni != null && (Number.isNaN(vIni) || vIni < 0)) { setErroForm('O valor inicial precisa ser um número maior ou igual a zero.'); return }
    if (vRef != null && (Number.isNaN(vRef) || vRef < 0)) { setErroForm('O valor de referência precisa ser um número maior ou igual a zero.'); return }
    if (rascunho.valor_confirmado && vIni == null) {
      setErroForm('Para marcar o valor como confirmado, informe o valor inicial. Sem valor, deixe "a confirmar".'); return
    }
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_fiscal_imovel_redutor_salvar', {
      p_dados: {
        id: editandoId,
        company_id: empresa,
        descricao,
        matricula: rascunho.matricula.trim() || null,
        metodo: rascunho.metodo,
        valor_inicial: vIni,
        valor_referencia: vRef,
        data_base: rascunho.data_base || DATA_BASE_LEGAL,
        tipo_comprovacao: rascunho.tipo_comprovacao || null,
        valor_confirmado: rascunho.valor_confirmado,
        obra_em_andamento: rascunho.obra_em_andamento,
        opcao_irretratavel: rascunho.opcao_irretratavel,
      },
    })
    setSalvando(false)
    if (error) { setErroForm(erroAmigavel(error, 'Não foi possível salvar o imóvel agora; tente de novo.')); return }
    const r = (data ?? {}) as Resp
    if (r.ok === false) { setErroForm(erroAmigavel(r.erro, 'Não foi possível salvar o imóvel.')); return }
    setFormAberto(false)
    await carregar()
  }

  async function confirmarExclusao() {
    if (!excluir) return
    const motivo = motivoExcluir.trim()
    if (!motivo) { setErroExcluir('Informe o motivo da exclusão (fica registrado no histórico).'); return }
    setErroExcluir(null); setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_fiscal_imovel_redutor_excluir', { p_id: excluir.id, p_motivo: motivo })
    setExcluindo(false)
    if (error) { setErroExcluir(erroAmigavel(error, 'Não foi possível excluir o imóvel agora; tente de novo.')); return }
    const r = (data ?? {}) as Resp
    if (r.ok === false) { setErroExcluir(erroAmigavel(r.erro, 'Não foi possível excluir o imóvel.')); return }
    setExcluir(null); setMotivoExcluir('')
    await carregar()
  }

  const colunas: ColunaTabela<Item>[] = [
    {
      chave: 'descricao', titulo: 'Imóvel', ajudaChave: 'fiscal.redutor_imovel.descricao', larguraMin: 200,
      render: (i) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontWeight: 600, color: TEXTO }}>{i.descricao || '—'}</span>
          {i.matricula ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Matrícula {i.matricula}</span> : null}
        </div>
      ),
    },
    { chave: 'metodo', titulo: 'Método', ajudaChave: 'fiscal.redutor_imovel.metodo', larguraMin: 170, render: (i) => METODO_ROTULO[i.metodo] },
    {
      chave: 'valor_inicial', titulo: 'Valor inicial', ajudaChave: 'fiscal.redutor_imovel.valor_inicial', alinhar: 'fim', larguraMin: 150,
      render: (i) => i.pendente_confirmacao
        ? <Selo texto="A confirmar" tom="pendente" />
        : <span style={{ fontWeight: 600, color: TEXTO }}>{moedaBR(i.valor_inicial)}</span>,
    },
    { chave: 'comprovacao', titulo: 'Comprovação', ajudaChave: 'fiscal.redutor_imovel.tipo_comprovacao', larguraMin: 180, render: (i) => i.tipo_comprovacao ? COMPROVACAO_ROTULO[i.tipo_comprovacao] : '—' },
    { chave: 'data_base', titulo: 'Data-base', ajudaChave: 'fiscal.redutor_imovel.data_base', larguraMin: 110, render: (i) => dataBR(i.data_base) },
    {
      chave: 'alertas', titulo: 'Alertas do fisco', ajudaChave: 'fiscal.redutor_imovel.obra_em_andamento', larguraMin: 200,
      render: (i) => {
        const selos: ReactNode[] = []
        if (i.alerta_obra_andamento) selos.push(<Selo key="obra" texto="Obra em andamento" tom="alerta" />)
        if (i.alerta_estimativa_acima_ref) selos.push(<Selo key="ref" texto="Estimativa >20% da referência" tom="alerta" />)
        if (i.opcao_irretratavel) selos.push(<Selo key="irr" texto="Opção irretratável" tom="ok" />)
        return selos.length ? <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{selos}</div> : <span style={{ color: TEXTM }}>—</span>
      },
    },
  ]

  const acoes: AcaoLinha<Item>[] = [
    { rotulo: 'Anexos', onClick: (i) => setAnexoDe(i) },
    { rotulo: 'Editar', onClick: (i) => abrirEdicao(i) },
    { rotulo: 'Excluir', destrutiva: true, onClick: (i) => { setErroExcluir(null); setMotivoExcluir(''); setExcluir(i) } },
  ]

  if (!empresa) {
    return (
      <PaginaPremium
        titulo="Redutor de ajuste do imóvel (IBS/CBS)"
        subtitulo="Gestão Empresarial · Fiscal · Ato Conjunto RFB/CGIBS nº 11/2026"
      >
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa específica no topo para registrar e consultar o redutor de ajuste dos imóveis. Esta tela é por empresa."
        />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Redutor de ajuste do imóvel (IBS/CBS)"
      subtitulo="Valor inicial do redutor por imóvel, com método, comprovação e alertas — Ato Conjunto RFB/CGIBS nº 11/2026"
      acaoPrincipal={
        <button type="button" onClick={abrirNovo} style={botaoPrincipal} data-testid="redutor-imovel-novo">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            Novo imóvel
            <AjudaCampo chave="fiscal.redutor_imovel.novo" rota={ROTA} alinhar="fim" />
          </span>
        </button>
      }
    >
      {erro ? <div role="alert" style={alertaErro}>{erro}</div> : null}

      <div role="note" style={aviso}>
        O valor marcado como <strong>“a confirmar”</strong> não é aplicado em nenhum cálculo até você comprovar (laudo
        NBR 14653, IPTU, ITBI/ITCMD, VTN do ITR ou transações equivalentes). A emissão da NF-e ABI (modelo 77) ainda
        não existe no ERP: aqui o dado fica pronto e rastreável.
      </div>

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Imóveis registrados', valor: String(kpi.total) },
            { rotulo: 'A confirmar', valor: String(kpi.aConfirmar), apoio: 'sem valor aplicado', ajudaChave: 'fiscal.redutor_imovel.valor_confirmado' },
            { rotulo: 'Com alerta do fisco', valor: String(kpi.comAlerta), apoio: 'obra ou estimativa alta', ajudaChave: 'fiscal.redutor_imovel.obra_em_andamento' },
          ]}
        />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : itens.length === 0 ? (
        <EstadoVazio
          titulo="Nenhum imóvel com redutor registrado"
          descricao="Cadastre o primeiro imóvel com o valor inicial do redutor de ajuste do IBS/CBS (Ato Conjunto RFB/CGIBS nº 11/2026). Use o botão “Novo imóvel” acima."
          acao={<button type="button" onClick={abrirNovo} style={botaoPrincipal}>Novo imóvel</button>}
        />
      ) : (
        <TabelaPremium<Item>
          colunas={colunas}
          linhas={itens}
          chaveLinha={(i) => i.id}
          acoesPrimarias={acoes}
          carregando={false}
        />
      )}

      <FormularioLateral
        aberto={formAberto}
        aoFechar={() => setFormAberto(false)}
        titulo={editandoId == null ? 'Novo imóvel' : 'Editar imóvel'}
        subtitulo="Valor inicial do redutor de ajuste do IBS/CBS, com método e comprovação."
        rodape={
          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setFormAberto(false)} style={botaoSecundario} disabled={salvando}>Cancelar</button>
            <button type="button" onClick={() => void salvar()} style={botaoPrincipal} disabled={salvando} data-testid="redutor-imovel-salvar">
              {salvando ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        }
      >
        {erroForm ? <div role="alert" style={alertaErro}>{erroForm}</div> : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          <label style={campoBox}>
            <span style={campoRotulo}>
              Descrição do imóvel <span style={asteriscoCor} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.redutor_imovel.descricao" rota={ROTA} />
            </span>
            <input value={rascunho.descricao} onChange={(e) => setRascunho((r) => ({ ...r, descricao: e.target.value }))} style={inp} placeholder="Ex.: Ed. Aurora - apto 702" data-testid="redutor-imovel-descricao" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Matrícula
              <AjudaCampo chave="fiscal.redutor_imovel.matricula" rota={ROTA} />
            </span>
            <input value={rascunho.matricula} onChange={(e) => setRascunho((r) => ({ ...r, matricula: e.target.value }))} style={inp} placeholder="Nº da matrícula no registro de imóveis" data-testid="redutor-imovel-matricula" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Método do valor inicial <span style={asteriscoCor} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.redutor_imovel.metodo" rota={ROTA} />
            </span>
            <select value={rascunho.metodo} onChange={(e) => setRascunho((r) => ({ ...r, metodo: e.target.value as Metodo }))} style={inp} data-testid="redutor-imovel-metodo">
              <option value="referencia_cib">{METODO_ROTULO.referencia_cib}</option>
              <option value="aquisicao_atualizado">{METODO_ROTULO.aquisicao_atualizado}</option>
              <option value="estimativa_mercado">{METODO_ROTULO.estimativa_mercado}</option>
            </select>
          </label>

          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)' }}>
            <label style={{ ...campoBox, flex: 1 }}>
              <span style={campoRotulo}>
                Valor inicial (R$)
                <AjudaCampo chave="fiscal.redutor_imovel.valor_inicial" rota={ROTA} />
              </span>
              <input type="number" min={0} step="0.01" value={rascunho.valor_inicial} onChange={(e) => setRascunho((r) => ({ ...r, valor_inicial: e.target.value }))} style={inp} placeholder="0,00" data-testid="redutor-imovel-valor-inicial" />
            </label>
            <label style={{ ...campoBox, flex: 1 }}>
              <span style={campoRotulo}>
                Valor de referência (CIB)
                <AjudaCampo chave="fiscal.redutor_imovel.valor_referencia" rota={ROTA} />
              </span>
              <input type="number" min={0} step="0.01" value={rascunho.valor_referencia} onChange={(e) => setRascunho((r) => ({ ...r, valor_referencia: e.target.value }))} style={inp} placeholder="Se houver no CIB/Sinter" data-testid="redutor-imovel-valor-referencia" />
            </label>
          </div>

          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)' }}>
            <label style={{ ...campoBox, flex: 1 }}>
              <span style={campoRotulo}>
                Data-base
                <AjudaCampo chave="fiscal.redutor_imovel.data_base" rota={ROTA} />
              </span>
              <input type="date" value={rascunho.data_base} onChange={(e) => setRascunho((r) => ({ ...r, data_base: e.target.value }))} style={inp} data-testid="redutor-imovel-data-base" />
            </label>
            <label style={{ ...campoBox, flex: 1 }}>
              <span style={campoRotulo}>
                Tipo de comprovação
                <AjudaCampo chave="fiscal.redutor_imovel.tipo_comprovacao" rota={ROTA} />
              </span>
              <select value={rascunho.tipo_comprovacao} onChange={(e) => setRascunho((r) => ({ ...r, tipo_comprovacao: e.target.value as '' | TipoComprovacao }))} style={inp} data-testid="redutor-imovel-tipo-comprovacao">
                <option value="">Sem comprovação ainda</option>
                <option value="laudo_nbr14653">{COMPROVACAO_ROTULO.laudo_nbr14653}</option>
                <option value="iptu">{COMPROVACAO_ROTULO.iptu}</option>
                <option value="itbi_itcmd_ipca">{COMPROVACAO_ROTULO.itbi_itcmd_ipca}</option>
                <option value="referencia_itbi">{COMPROVACAO_ROTULO.referencia_itbi}</option>
                <option value="vtn_itr">{COMPROVACAO_ROTULO.vtn_itr}</option>
                <option value="transacoes_equivalentes">{COMPROVACAO_ROTULO.transacoes_equivalentes}</option>
              </select>
            </label>
          </div>

          <label style={checkboxBox}>
            <input type="checkbox" checked={rascunho.valor_confirmado} onChange={(e) => setRascunho((r) => ({ ...r, valor_confirmado: e.target.checked }))} data-testid="redutor-imovel-valor-confirmado" />
            <span style={campoRotulo}>
              Valor confirmado (comprovado)
              <AjudaCampo chave="fiscal.redutor_imovel.valor_confirmado" rota={ROTA} />
            </span>
          </label>

          <label style={checkboxBox}>
            <input type="checkbox" checked={rascunho.obra_em_andamento} onChange={(e) => setRascunho((r) => ({ ...r, obra_em_andamento: e.target.checked }))} data-testid="redutor-imovel-obra-andamento" />
            <span style={campoRotulo}>
              Obra em andamento em 31/12/2026
              <AjudaCampo chave="fiscal.redutor_imovel.obra_em_andamento" rota={ROTA} />
            </span>
          </label>

          <label style={checkboxBox}>
            <input type="checkbox" checked={rascunho.opcao_irretratavel} onChange={(e) => setRascunho((r) => ({ ...r, opcao_irretratavel: e.target.checked }))} data-testid="redutor-imovel-opcao-irretratavel" />
            <span style={campoRotulo}>
              Opção irretratável (após a 1ª venda)
              <AjudaCampo chave="fiscal.redutor_imovel.opcao_irretratavel" rota={ROTA} />
            </span>
          </label>
        </div>
      </FormularioLateral>

      {excluir ? (
        <div
          role="dialog" aria-modal="true" aria-label={`Excluir o imóvel ${excluir.descricao}`}
          onClick={() => !excluindo && setExcluir(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)', background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 35%, transparent)' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-cartao, 14px)', width: '100%', maxWidth: 440, padding: 'var(--ps-space-5, 24px)', border: `1px solid ${BORDA}`, fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}
            data-testid="redutor-imovel-excluir-modal"
          >
            <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, marginBottom: 'var(--ps-space-2, 8px)' }}>Excluir este imóvel?</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, lineHeight: 1.5, marginBottom: 'var(--ps-space-4, 16px)' }}>
              O imóvel “{resumir(excluir.descricao, 60)}” sai da lista (exclusão com rastro). Você pode registrá-lo de novo depois, se precisar.
            </div>
            <label style={campoBox}>
              <span style={campoRotulo}>
                Motivo da exclusão <span style={asteriscoCor} aria-hidden>*</span>
                <AjudaCampo chave="fiscal.redutor_imovel.excluir" rota={ROTA} />
              </span>
              <input value={motivoExcluir} onChange={(e) => setMotivoExcluir(e.target.value)} style={inp} placeholder="Ex.: cadastro em duplicidade" data-testid="redutor-imovel-excluir-motivo" />
            </label>
            {erroExcluir ? <div role="alert" style={{ ...alertaErro, marginTop: 'var(--ps-space-3, 12px)' }}>{erroExcluir}</div> : null}
            <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end', marginTop: 'var(--ps-space-4, 16px)' }}>
              <button type="button" onClick={() => setExcluir(null)} style={botaoSecundario} disabled={excluindo}>Cancelar</button>
              <button type="button" onClick={() => void confirmarExclusao()} style={botaoDestrutivo} disabled={excluindo} data-testid="redutor-imovel-excluir-confirmar">
                {excluindo ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <AnexosRedutor
        aberto={anexoDe != null}
        aoFechar={() => setAnexoDe(null)}
        redutorId={anexoDe?.id ?? null}
        redutorDescricao={anexoDe?.descricao ?? ''}
      />
    </PaginaPremium>
  )
}

const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF, marginTop: 4 }
const campoBox: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }
const checkboxBox: CSSProperties = { display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', cursor: 'pointer' }
const campoRotulo: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }
const asteriscoCor: CSSProperties = { color: 'var(--ps-vermelho, #DC2626)' }

const aviso: CSSProperties = { marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-destaque) 6%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)', lineHeight: 1.5 }
const botaoPrincipal: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-destaque)' }
const botaoSecundario: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: TEXTO, background: SUPERF }
const botaoDestrutivo: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-vermelho, #DC2626)' }
const alertaErro: CSSProperties = { marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }
