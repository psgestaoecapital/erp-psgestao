'use client'
// REFORMA TRIBUTÁRIA — ALÍQUOTAS POR ANO (Gestão Empresarial · Fiscal · radar RTC item 3). EC 132/2023 + LC 214/2025.
// O CEO preenche aqui as alíquotas de CBS e IBS (UF/Mun) de cada ano de transição. Enquanto o Senado não publica a
// resolução de 2027, vale a referência do TCU (11,3%) marcada como "a confirmar". A tela usa a camada de escrita
// guardada (#7722): fn_reforma_parametro_listar / _salvar / _excluir — só administrador grava (a função valida).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto, 0 emoji); RD-95: "?" em todo campo,
// coluna, indicador e ação; RD-98: incluir/editar/excluir visíveis; sem window.alert/confirm/prompt (modal do kit).
// Tabela de REFERÊNCIA nacional (sem company_id); o recorte por empresa não se aplica — a guarda é is_admin() no banco.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela, type AcaoLinha } from '@/components/comum/TabelaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/fiscal/reforma-tributaria'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

const ANO_ATUAL = new Date().getFullYear()

// Alíquota já formatada em % pt-BR (RD-95: nunca o número cru sem rótulo).
const pct = (v: number | null | undefined) =>
  `${(Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 4 })}%`
const dataBR = (s: string | null) =>
  s ? new Date(s).toLocaleDateString('pt-BR', { dateStyle: 'short' }) : '—'

type Param = {
  ano: number
  cbs_pct: number
  ibs_uf_pct: number
  ibs_mun_pct: number
  observacao: string | null
  a_confirmar: boolean
  updated_at: string | null
}

type Rascunho = {
  ano: string
  cbs_pct: string
  ibs_uf_pct: string
  ibs_mun_pct: string
  observacao: string
}

const RASCUNHO_VAZIO: Rascunho = { ano: String(ANO_ATUAL + 1), cbs_pct: '', ibs_uf_pct: '', ibs_mun_pct: '', observacao: '' }

// vírgula pt-BR → número; vazio → NaN (deixa a validação do form barrar).
const numBR = (s: string) => {
  const t = s.trim().replace(/\./g, '').replace(',', '.')
  return t === '' ? NaN : Number(t)
}

export default function ReformaTributariaPage() {
  const [linhas, setLinhas] = useState<Param[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [formAberto, setFormAberto] = useState(false)
  const [editandoAno, setEditandoAno] = useState<number | null>(null) // null = novo ano
  const [rascunho, setRascunho] = useState<Rascunho>(RASCUNHO_VAZIO)
  const [salvando, setSalvando] = useState(false)
  const [erroForm, setErroForm] = useState<string | null>(null)

  const [excluirAno, setExcluirAno] = useState<number | null>(null)
  const [excluindo, setExcluindo] = useState(false)
  const [erroExcluir, setErroExcluir] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_reforma_parametro_listar')
    setLoading(false)
    if (error) {
      setErro(erroAmigavel(error, 'Não foi possível carregar os parâmetros da Reforma Tributária agora; tente de novo.'))
      setLinhas([])
      return
    }
    setLinhas((data ?? []) as Param[])
  }, [])
  useEffect(() => { void carregar() }, [carregar])

  const aConfirmar = useMemo(() => linhas.filter((l) => l.a_confirmar).length, [linhas])
  const vigente = useMemo(() => linhas.find((l) => l.ano === ANO_ATUAL) ?? null, [linhas])

  function abrirNovo() {
    setEditandoAno(null)
    setRascunho(RASCUNHO_VAZIO)
    setErroForm(null)
    setFormAberto(true)
  }
  function abrirEdicao(l: Param) {
    setEditandoAno(l.ano)
    setRascunho({
      ano: String(l.ano),
      cbs_pct: String(l.cbs_pct).replace('.', ','),
      ibs_uf_pct: String(l.ibs_uf_pct).replace('.', ','),
      ibs_mun_pct: String(l.ibs_mun_pct).replace('.', ','),
      observacao: l.observacao ?? '',
    })
    setErroForm(null)
    setFormAberto(true)
  }

  async function salvar() {
    setErroForm(null)
    const ano = Number(rascunho.ano)
    const cbs = numBR(rascunho.cbs_pct)
    const ibsUf = numBR(rascunho.ibs_uf_pct)
    const ibsMun = numBR(rascunho.ibs_mun_pct)
    if (!Number.isInteger(ano) || ano < 2025 || ano > 2100) {
      setErroForm('Informe um ano entre 2025 e 2100.')
      return
    }
    for (const [nome, v] of [['CBS', cbs], ['IBS-UF', ibsUf], ['IBS-Mun', ibsMun]] as const) {
      if (!Number.isFinite(v) || v < 0 || v > 100) {
        setErroForm(`A alíquota de ${nome} deve ser um número entre 0 e 100.`)
        return
      }
    }
    setSalvando(true)
    const { error } = await supabase.rpc('fn_reforma_parametro_salvar', {
      p_ano: ano,
      p_cbs_pct: cbs,
      p_ibs_uf_pct: ibsUf,
      p_ibs_mun_pct: ibsMun,
      p_observacao: rascunho.observacao.trim() || null,
    })
    setSalvando(false)
    if (error) {
      setErroForm(erroAmigavel(error, 'Não foi possível salvar o ano agora; tente de novo.'))
      return
    }
    setFormAberto(false)
    await carregar()
  }

  async function confirmarExclusao() {
    if (excluirAno == null) return
    setErroExcluir(null)
    setExcluindo(true)
    const { error } = await supabase.rpc('fn_reforma_parametro_excluir', { p_ano: excluirAno })
    setExcluindo(false)
    if (error) {
      setErroExcluir(erroAmigavel(error, 'Não foi possível excluir o ano agora; tente de novo.'))
      return
    }
    setExcluirAno(null)
    await carregar()
  }

  const colunas: ColunaTabela<Param>[] = [
    {
      chave: 'ano', titulo: 'Ano', ajudaChave: 'fiscal.reforma_parametro.col_ano', larguraMin: 120,
      render: (l) => (
        <span style={{ fontWeight: 700, color: TEXTO }}>
          {l.ano}
          {l.ano === ANO_ATUAL ? (
            <span style={{ marginLeft: 8, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: 'var(--ps-destaque)' }}>vigente</span>
          ) : null}
        </span>
      ),
    },
    { chave: 'cbs_pct', titulo: 'CBS', ajudaChave: 'fiscal.reforma_parametro.col_cbs', alinhar: 'fim', render: (l) => pct(l.cbs_pct) },
    { chave: 'ibs_uf_pct', titulo: 'IBS — Estado', ajudaChave: 'fiscal.reforma_parametro.col_ibs_uf', alinhar: 'fim', render: (l) => pct(l.ibs_uf_pct) },
    { chave: 'ibs_mun_pct', titulo: 'IBS — Município', ajudaChave: 'fiscal.reforma_parametro.col_ibs_mun', alinhar: 'fim', render: (l) => pct(l.ibs_mun_pct) },
    {
      chave: 'a_confirmar', titulo: 'Situação', ajudaChave: 'fiscal.reforma_parametro.col_situacao',
      render: (l) => (
        <span
          style={{
            display: 'inline-block', padding: '2px 10px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', fontWeight: 600,
            color: TEXTO,
            background: l.a_confirmar
              ? 'color-mix(in srgb, var(--ps-ambar, #C8941A) 16%, transparent)'
              : 'color-mix(in srgb, var(--ps-verde) 14%, transparent)',
          }}
        >
          {l.a_confirmar ? 'A confirmar' : 'Confirmada'}
        </span>
      ),
    },
    { chave: 'observacao', titulo: 'Observação', ajudaChave: 'fiscal.reforma_parametro.col_observacao', larguraMin: 260, render: (l) => l.observacao || '—' },
    { chave: 'updated_at', titulo: 'Atualizado em', ajudaChave: 'fiscal.reforma_parametro.col_atualizado', render: (l) => dataBR(l.updated_at) },
  ]

  const acoes: AcaoLinha<Param>[] = [
    { rotulo: 'Editar', onClick: (l) => abrirEdicao(l) },
    { rotulo: 'Excluir', destrutiva: true, onClick: (l) => { setErroExcluir(null); setExcluirAno(l.ano) } },
  ]

  return (
    <PaginaPremium
      titulo="Reforma Tributária — alíquotas por ano"
      ajudaChave="fiscal.reforma_parametro.tela"
      subtitulo="CBS e IBS por ano de transição (EC 132/2023 · LC 214/2025). Preencha quando o Senado publicar a resolução."
      acaoPrincipal={
        <button type="button" onClick={abrirNovo} style={botaoPrincipal} data-testid="reforma-parametro-novo">
          Novo ano
        </button>
      }
    >
      {erro ? (
        <div role="alert" style={alertaErro}>{erro}</div>
      ) : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Anos cadastrados', valor: String(linhas.length), ajudaChave: 'fiscal.reforma_parametro.kpi_anos' },
            { rotulo: 'Ano vigente', valor: vigente ? pct(Number(vigente.cbs_pct) + Number(vigente.ibs_uf_pct) + Number(vigente.ibs_mun_pct)) : '—', apoio: `soma CBS+IBS de ${ANO_ATUAL}`, ajudaChave: 'fiscal.reforma_parametro.kpi_vigente' },
            { rotulo: 'A confirmar', valor: String(aConfirmar), apoio: 'ainda sem resolução oficial', ajudaChave: 'fiscal.reforma_parametro.kpi_a_confirmar' },
          ]}
        />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : linhas.length === 0 ? (
        <EstadoVazio
          titulo="Nenhum ano cadastrado"
          descricao="Cadastre o primeiro ano de transição com as alíquotas de CBS e IBS. Use o botão “Novo ano” acima."
          acao={<button type="button" onClick={abrirNovo} style={botaoPrincipal}>Novo ano</button>}
        />
      ) : (
        <TabelaPremium<Param>
          colunas={colunas}
          linhas={linhas}
          chaveLinha={(l) => String(l.ano)}
          acoesPrimarias={acoes}
          carregando={false}
        />
      )}

      <FormularioLateral
        aberto={formAberto}
        aoFechar={() => setFormAberto(false)}
        titulo={editandoAno == null ? 'Novo ano' : `Editar ${editandoAno}`}
        ajudaChave="fiscal.reforma_parametro.form"
        subtitulo="Alíquotas de CBS e IBS do ano (EC 132/2023 · LC 214/2025)."
        rodape={
          <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setFormAberto(false)} style={botaoSecundario} disabled={salvando}>Cancelar</button>
            <button type="button" onClick={() => void salvar()} style={botaoPrincipal} disabled={salvando} data-testid="reforma-parametro-salvar">
              {salvando ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        }
      >
        {erroForm ? <div role="alert" style={alertaErro}>{erroForm}</div> : null}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          <label style={campoBox}>
            <span style={campoRotulo}>
              Ano <span style={{ color: 'var(--ps-vermelho, #DC2626)' }} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.reforma_parametro.campo_ano" rota={ROTA} />
            </span>
            <input
              type="number" inputMode="numeric" min={2025} max={2100}
              value={rascunho.ano}
              onChange={(e) => setRascunho((r) => ({ ...r, ano: e.target.value }))}
              disabled={editandoAno != null}
              style={inp} data-testid="reforma-parametro-ano"
            />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              CBS (%) <span style={{ color: 'var(--ps-vermelho, #DC2626)' }} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.reforma_parametro.campo_cbs" rota={ROTA} />
            </span>
            <input value={rascunho.cbs_pct} onChange={(e) => setRascunho((r) => ({ ...r, cbs_pct: e.target.value }))} style={inp} placeholder="0,9" data-testid="reforma-parametro-cbs" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              IBS — Estado (%) <span style={{ color: 'var(--ps-vermelho, #DC2626)' }} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.reforma_parametro.campo_ibs_uf" rota={ROTA} />
            </span>
            <input value={rascunho.ibs_uf_pct} onChange={(e) => setRascunho((r) => ({ ...r, ibs_uf_pct: e.target.value }))} style={inp} placeholder="0,1" data-testid="reforma-parametro-ibs-uf" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              IBS — Município (%) <span style={{ color: 'var(--ps-vermelho, #DC2626)' }} aria-hidden>*</span>
              <AjudaCampo chave="fiscal.reforma_parametro.campo_ibs_mun" rota={ROTA} />
            </span>
            <input value={rascunho.ibs_mun_pct} onChange={(e) => setRascunho((r) => ({ ...r, ibs_mun_pct: e.target.value }))} style={inp} placeholder="0,0" data-testid="reforma-parametro-ibs-mun" />
          </label>

          <label style={campoBox}>
            <span style={campoRotulo}>
              Observação
              <AjudaCampo chave="fiscal.reforma_parametro.campo_observacao" rota={ROTA} />
            </span>
            <textarea
              value={rascunho.observacao}
              onChange={(e) => setRascunho((r) => ({ ...r, observacao: e.target.value }))}
              rows={3} style={{ ...inp, resize: 'vertical' }}
              placeholder="Ex.: sem resolução do Senado — vale a referência do TCU (a confirmar)."
              data-testid="reforma-parametro-obs"
            />
          </label>
        </div>
      </FormularioLateral>

      {excluirAno != null ? (
        <div
          role="dialog" aria-modal="true" aria-label={`Excluir o ano ${excluirAno}`}
          onClick={() => !excluindo && setExcluirAno(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4, 16px)', background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 35%, transparent)' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-cartao, 14px)', width: '100%', maxWidth: 440, padding: 'var(--ps-space-5, 24px)', border: `1px solid ${BORDA}`, fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif' }}
            data-testid="reforma-parametro-excluir-modal"
          >
            <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, marginBottom: 'var(--ps-space-2, 8px)' }}>Excluir o ano {excluirAno}?</div>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, lineHeight: 1.5, marginBottom: 'var(--ps-space-4, 16px)' }}>
              As alíquotas cadastradas para {excluirAno} serão removidas. Você pode cadastrá-las de novo depois pelo botão “Novo ano”.
            </div>
            {erroExcluir ? <div role="alert" style={alertaErro}>{erroExcluir}</div> : null}
            <div style={{ display: 'flex', gap: 'var(--ps-space-3, 12px)', justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setExcluirAno(null)} style={botaoSecundario} disabled={excluindo}>Cancelar</button>
              <button type="button" onClick={() => void confirmarExclusao()} style={botaoDestrutivo} disabled={excluindo} data-testid="reforma-parametro-excluir-confirmar">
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

const botaoPrincipal: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-destaque)' }
const botaoSecundario: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: TEXTO, background: SUPERF }
const botaoDestrutivo: CSSProperties = { border: 'none', borderRadius: 'var(--ps-raio-campo)', padding: '9px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', color: 'var(--ps-contraste, #FFFFFF)', background: 'var(--ps-vermelho, #DC2626)' }

const alertaErro: CSSProperties = { marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }
