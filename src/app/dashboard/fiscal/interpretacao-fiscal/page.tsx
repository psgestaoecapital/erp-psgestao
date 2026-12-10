'use client'
// INTERPRETAÇÃO FISCAL (RTC) — Gestão Empresarial · Fiscal · radar RTC item 7. Ato Conjunto RFB/CGIBS nº 9/2026:
// a empresa registra a interpretação que adotou para cada tema fiscal da reforma (IBS/CBS), com DATA de adoção,
// FUNDAMENTO (base legal) e CONTADOR responsável — trilha de governança/auditoria. Esta tela usa a camada já na
// main (erp_fiscal_interpretacao + fn_fiscal_interpretacao_listar/_salvar/_excluir, RLS por empresa e guarda):
// lista, inclui, edita e exclui (exclusão lógica, com rastro — RD-98). RD-106: casco PaginaPremium + tokens --ps-*
// (0 hex solto, 0 font-size solto, 0 emoji); RD-95: "?" em todo campo/coluna/indicador; sem window.alert/confirm
// (modal do kit). Escopo por company_id (as funções são SECURITY DEFINER e validam a empresa do usuário).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela, type AcaoLinha } from '@/components/comum/TabelaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/fiscal/interpretacao-fiscal'
const ATO_PADRAO = 'Ato Conjunto RFB/CGIBS nº 9/2026'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

const dataBR = (s: string | null) =>
  s ? new Date(`${s}T00:00:00`).toLocaleDateString('pt-BR', { dateStyle: 'short' }) : '—'
const resumir = (s: string | null, n = 70) => {
  const t = (s ?? '').trim()
  return t.length > n ? `${t.slice(0, n - 1)}…` : (t || '—')
}
const hojeISO = () => new Date().toISOString().slice(0, 10)

type Item = {
  id: string
  assunto: string
  interpretacao: string
  fundamento: string
  contador: string | null
  ato_referencia: string | null
  data_adocao: string | null
  vigente_de: string | null
  vigente_ate: string | null
}
type Resp = { ok?: boolean; erro?: string; itens?: Item[] }

type Rascunho = {
  assunto: string
  interpretacao: string
  fundamento: string
  contador: string
  ato_referencia: string
  data_adocao: string
  vigente_de: string
  vigente_ate: string
}
const rascunhoVazio = (): Rascunho => ({
  assunto: '', interpretacao: '', fundamento: '', contador: '',
  ato_referencia: ATO_PADRAO, data_adocao: hojeISO(), vigente_de: '', vigente_ate: '',
})

// Um registro está "vigente hoje" se o período de vigência inclui a data atual (extremos abertos = sem limite).
function vigenteHoje(i: Item): boolean {
  const h = hojeISO()
  if (i.vigente_de && i.vigente_de > h) return false
  if (i.vigente_ate && i.vigente_ate < h) return false
  return true
}
function vigenciaTexto(i: Item): string {
  if (!i.vigente_de && !i.vigente_ate) return 'Sem prazo'
  return `${dataBR(i.vigente_de)} – ${dataBR(i.vigente_ate)}`
}

export default function InterpretacaoFiscalPage() {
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

  const [excluir, setExcluir] = useState<Item | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  const [erroExcluir, setErroExcluir] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_interpretacao_listar', { p_company_id: empresa })
    setLoading(false)
    if (error) {
      setErro(erroAmigavel(error, 'Não foi possível carregar as interpretações agora; tente de novo.'))
      setItens([])
      return
    }
    const r = (data ?? {}) as Resp
    if (r.ok === false) { setErro(r.erro ?? 'Não foi possível carregar as interpretações.'); setItens([]); return }
    setItens((r.itens ?? []) as Item[])
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  const kpi = useMemo(() => {
    const vig = itens.filter(vigenteHoje).length
    const ultima = itens.reduce<string | null>((m, i) => (i.data_adocao && (!m || i.data_adocao > m) ? i.data_adocao : m), null)
    return { total: itens.length, vigentes: vig, ultima }
  }, [itens])

  function abrirNovo() {
    setEditandoId(null)
    setRascunho(rascunhoVazio())
    setErroForm(null)
    setFormAberto(true)
  }
  function abrirEdicao(i: Item) {
    setEditandoId(i.id)
    setRascunho({
      assunto: i.assunto ?? '',
      interpretacao: i.interpretacao ?? '',
      fundamento: i.fundamento ?? '',
      contador: i.contador ?? '',
      ato_referencia: i.ato_referencia ?? ATO_PADRAO,
      data_adocao: i.data_adocao ?? hojeISO(),
      vigente_de: i.vigente_de ?? '',
      vigente_ate: i.vigente_ate ?? '',
    })
    setErroForm(null)
    setFormAberto(true)
  }

  async function salvar() {
    setErroForm(null)
    const assunto = rascunho.assunto.trim()
    const interpretacao = rascunho.interpretacao.trim()
    const fundamento = rascunho.fundamento.trim()
    if (!assunto) { setErroForm('Informe o assunto/regra fiscal.'); return }
    if (!interpretacao) { setErroForm('Informe a interpretação adotada.'); return }
    if (!fundamento) { setErroForm('Informe o fundamento (base legal).'); return }
    if (rascunho.vigente_de && rascunho.vigente_ate && rascunho.vigente_ate < rascunho.vigente_de) {
      setErroForm('A data final de vigência não pode ser anterior à inicial.'); return
    }
    setSalvando(true)
    const { data, error } = await supabase.rpc('fn_fiscal_interpretacao_salvar', {
      p_company_id: empresa,
      p_id: editandoId,
      p_assunto: assunto,
      p_interpretacao: interpretacao,
      p_fundamento: fundamento,
      p_data_adocao: rascunho.data_adocao || null,
      p_contador: rascunho.contador.trim() || null,
      p_ato_referencia: rascunho.ato_referencia.trim() || null,
      p_vigente_de: rascunho.vigente_de || null,
      p_vigente_ate: rascunho.vigente_ate || null,
    })
    setSalvando(false)
    if (error) { setErroForm(erroAmigavel(error, 'Não foi possível salvar o registro agora; tente de novo.')); return }
    const r = (data ?? {}) as Resp
    if (r.ok === false) { setErroForm(r.erro ?? 'Não foi possível salvar o registro.'); return }
    setFormAberto(false)
    await carregar()
  }

  async function confirmarExclusao() {
    if (!excluir) return
    setErroExcluir(null)
    setExcluindo(true)
    const { data, error } = await supabase.rpc('fn_fiscal_interpretacao_excluir', { p_company_id: empresa, p_id: excluir.id })
    setExcluindo(false)
    if (error) { setErroExcluir(erroAmigavel(error, 'Não foi possível excluir o registro agora; tente de novo.')); return }
    const r = (data ?? {}) as Resp
    if (r.ok === false) { setErroExcluir(r.erro ?? 'Não foi possível excluir o registro.'); return }
    setExcluir(null)
    await carregar()
  }

  const colunas: ColunaTabela<Item>[] = [
    { chave: 'assunto', titulo: 'Assunto', ajudaChave: 'fiscal.interpretacao.col_assunto', larguraMin: 180, render: (i) => <span style={{ fontWeight: 600, color: TEXTO }}>{i.assunto || '—'}</span> },
    { chave: 'interpretacao', titulo: 'Interpretação', ajudaChave: 'fiscal.interpretacao.col_interpretacao', larguraMin: 240, render: (i) => resumir(i.interpretacao) },
    { chave: 'fundamento', titulo: 'Fundamento', ajudaChave: 'fiscal.interpretacao.col_fundamento', larguraMin: 200, render: (i) => resumir(i.fundamento) },
    { chave: 'contador', titulo: 'Contador', ajudaChave: 'fiscal.interpretacao.col_contador', larguraMin: 140, render: (i) => i.contador || '—' },
    { chave: 'data_adocao', titulo: 'Adoção', ajudaChave: 'fiscal.interpretacao.col_data_adocao', larguraMin: 110, render: (i) => dataBR(i.data_adocao) },
    { chave: 'vigencia', titulo: 'Vigência', ajudaChave: 'fiscal.interpretacao.col_vigencia', larguraMin: 170, render: (i) => vigenciaTexto(i) },
    { chave: 'ato_referencia', titulo: 'Ato', ajudaChave: 'fiscal.interpretacao.col_ato', larguraMin: 180, render: (i) => i.ato_referencia || '—' },
  ]

  const acoes: AcaoLinha<Item>[] = [
    { rotulo: 'Editar', onClick: (i) => abrirEdicao(i) },
    { rotulo: 'Excluir', destrutiva: true, onClick: (i) => { setErroExcluir(null); setExcluir(i) } },
  ]

  if (!empresa) {
    return (
      <PaginaPremium
        titulo="Interpretação fiscal (RTC)"
        ajudaChave="fiscal.interpretacao.tela"
        subtitulo="Gestão Empresarial · Fiscal · Ato Conjunto RFB/CGIBS nº 9/2026"
      >
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa específica no topo para registrar e consultar as interpretações fiscais. Esta tela é por empresa."
        />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Interpretação fiscal (RTC)"
      ajudaChave="fiscal.interpretacao.tela"
      subtitulo="Posição fiscal adotada por tema (IBS/CBS), com fundamento e responsável — Ato Conjunto RFB/CGIBS nº 9/2026"
      acaoPrincipal={
        <button type="button" onClick={abrirNovo} style={botaoPrincipal} data-testid="interpretacao-novo">
          Novo registro
        </button>
      }
    >
      {erro ? <div role="alert" style={alertaErro}>{erro}</div> : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Registros', valor: String(kpi.total), ajudaChave: 'fiscal.interpretacao.kpi_total' },
            { rotulo: 'Vigentes hoje', valor: String(kpi.vigentes), apoio: 'valendo agora', ajudaChave: 'fiscal.interpretacao.kpi_vigentes' },
            { rotulo: 'Última adoção', valor: dataBR(kpi.ultima), ajudaChave: 'fiscal.interpretacao.kpi_ultima' },
          ]}
        />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : itens.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma interpretação registrada"
          descricao="Documente a primeira posição fiscal adotada pela empresa para a reforma (IBS/CBS). Use o botão “Novo registro” acima."
          acao={<button type="button" onClick={abrirNovo} style={botaoPrincipal}>Novo registro</button>}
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
        titulo={editandoId == null ? 'Novo registro' : 'Editar registro'}
        ajudaChave="fiscal.interpretacao.form"
        subtitulo="Posição fiscal adotada pela empresa, com fundamento e vigência."
        rodape={
          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setFormAberto(false)} style={botaoSecundario} disabled={salvando}>Cancelar</button>
            <button type="button" onClick={() => void salvar()} style={botaoPrincipal} disabled={salvando} data-testid="interpretacao-salvar">
              {salvando ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        }
      >
        {erroForm ? <div role="alert" style={alertaErro}>{erroForm}</div> : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          <label style={campoBox}>
            <span style={campoRotulo}>
              Assunto / tema <span style={asteriscoCor} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.interpretacao.campo_assunto" rota={ROTA} />
            </span>
            <input value={rascunho.assunto} onChange={(e) => setRascunho((r) => ({ ...r, assunto: e.target.value }))} style={inp} placeholder="Ex.: Crédito de IBS na transição" data-testid="interpretacao-assunto" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Interpretação adotada <span style={asteriscoCor} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.interpretacao.campo_interpretacao" rota={ROTA} />
            </span>
            <textarea value={rascunho.interpretacao} onChange={(e) => setRascunho((r) => ({ ...r, interpretacao: e.target.value }))} rows={3} style={{ ...inp, resize: 'vertical' }} placeholder="A posição que a empresa adota para esse tema." data-testid="interpretacao-texto" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Fundamento (base legal) <span style={asteriscoCor} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.interpretacao.campo_fundamento" rota={ROTA} />
            </span>
            <textarea value={rascunho.fundamento} onChange={(e) => setRascunho((r) => ({ ...r, fundamento: e.target.value }))} rows={2} style={{ ...inp, resize: 'vertical' }} placeholder="Ex.: LC 214/2025, art. 47; Ato Conjunto RFB/CGIBS nº 9/2026." data-testid="interpretacao-fundamento" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Contador responsável
              <AjudaCampo chave="fiscal.interpretacao.campo_contador" rota={ROTA} />
            </span>
            <input value={rascunho.contador} onChange={(e) => setRascunho((r) => ({ ...r, contador: e.target.value }))} style={inp} placeholder="Opcional" data-testid="interpretacao-contador" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Ato de referência
              <AjudaCampo chave="fiscal.interpretacao.campo_ato" rota={ROTA} />
            </span>
            <input value={rascunho.ato_referencia} onChange={(e) => setRascunho((r) => ({ ...r, ato_referencia: e.target.value }))} style={inp} data-testid="interpretacao-ato" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Data de adoção
              <AjudaCampo chave="fiscal.interpretacao.campo_data_adocao" rota={ROTA} />
            </span>
            <input type="date" value={rascunho.data_adocao} onChange={(e) => setRascunho((r) => ({ ...r, data_adocao: e.target.value }))} style={inp} data-testid="interpretacao-data-adocao" />
          </label>

          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)' }}>
            <label style={{ ...campoBox, flex: 1 }}>
              <span style={campoRotulo}>
                Vigência — início
                <AjudaCampo chave="fiscal.interpretacao.campo_vigente_de" rota={ROTA} />
              </span>
              <input type="date" value={rascunho.vigente_de} onChange={(e) => setRascunho((r) => ({ ...r, vigente_de: e.target.value }))} style={inp} data-testid="interpretacao-vigente-de" />
            </label>
            <label style={{ ...campoBox, flex: 1 }}>
              <span style={campoRotulo}>
                Vigência — fim
                <AjudaCampo chave="fiscal.interpretacao.campo_vigente_ate" rota={ROTA} />
              </span>
              <input type="date" value={rascunho.vigente_ate} onChange={(e) => setRascunho((r) => ({ ...r, vigente_ate: e.target.value }))} style={inp} data-testid="interpretacao-vigente-ate" />
            </label>
          </div>
        </div>
      </FormularioLateral>

      {excluir ? (
        <div
          role="dialog" aria-modal="true" aria-label={`Excluir o registro ${excluir.assunto}`}
          onClick={() => !excluindo && setExcluir(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)', background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 35%, transparent)' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-cartao, 14px)', width: '100%', maxWidth: 440, padding: 'var(--ps-space-5, 24px)', border: `1px solid ${BORDA}`, fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}
            data-testid="interpretacao-excluir-modal"
          >
            <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, marginBottom: 'var(--ps-space-2, 8px)' }}>Excluir este registro?</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, lineHeight: 1.5, marginBottom: 'var(--ps-space-4, 16px)' }}>
              O registro “{resumir(excluir.assunto, 60)}” sai da lista (exclusão com rastro). Você pode registrar a posição de novo depois, se precisar.
            </div>
            {erroExcluir ? <div role="alert" style={alertaErro}>{erroExcluir}</div> : null}
            <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setExcluir(null)} style={botaoSecundario} disabled={excluindo}>Cancelar</button>
              <button type="button" onClick={() => void confirmarExclusao()} style={botaoDestrutivo} disabled={excluindo} data-testid="interpretacao-excluir-confirmar">
                {excluindo ? 'Excluindo…' : 'Excluir'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </PaginaPremium>
  )
}

const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF, marginTop: 4 }
const campoBox: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }
const campoRotulo: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }
const asteriscoCor: CSSProperties = { color: 'var(--ps-vermelho, #DC2626)' }

const botaoPrincipal: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-destaque)' }
const botaoSecundario: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: TEXTO, background: SUPERF }
const botaoDestrutivo: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-vermelho, #DC2626)' }
const alertaErro: CSSProperties = { marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }
