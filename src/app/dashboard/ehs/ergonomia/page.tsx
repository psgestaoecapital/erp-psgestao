'use client'

// PS EHS · M4 Ergonomia (NR-17 e NR-36) · AEP — Avaliação Ergonômica Preliminar
// Tela da AEP: lista as avaliações preliminares por posto, cria/edita o cabeçalho e monta o
// checklist de pontos verificados. O resultado preliminar e a indicação de AET (estudo completo)
// ficam "a confirmar" até a avaliação humana (RD-107 — valor legal não confirmado nunca é cravado).
// Backend: #8993 (tabelas ehs_ergonomia_aep + _item, RPCs SECURITY DEFINER, RLS por empresa, ajuda).
// Casco RD-106 (PaginaPremium) + tokens --ps-*. Genérico para toda vertical com SST (RD-108),
// nenhum nome de terceiro (RD-100), "?" em todo campo (RD-95).
// Atende: req 8957f40b (AEP: checklist por posto)
// Code: aud8claudeps

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { Esqueleto, ErroAmigavel, EstadoVazio } from '@/components/comum/EstadosTela'

type Item = {
  id: string
  ordem: number
  item: string
  fator: string | null
  resposta: string
  recomendacao: string | null
  base_legal: string | null
}
type Aep = {
  id: string
  posto: string
  setor: string | null
  data_avaliacao: string
  avaliador: string | null
  situacao: string
  nivel_risco: string
  recomenda_aet: boolean
  observacoes: string | null
  base_legal: string | null
  itens: Item[]
}

const campo: React.CSSProperties = {
  minHeight: 40,
  border: '1px solid var(--ps-borda)',
  borderRadius: 'var(--ps-raio-campo, 10px)',
  padding: '6px 10px',
  fontSize: 'var(--ps-fs-sm)',
  background: 'var(--ps-superficie)',
  color: 'var(--ps-texto)',
}
const btnPrimario: React.CSSProperties = {
  background: 'var(--ps-estrutura)',
  color: 'var(--ps-contraste, var(--ps-fundo))',
  border: 'none',
  borderRadius: 'var(--ps-raio-botao, 10px)',
  padding: '8px 16px',
  fontWeight: 700,
  fontSize: 'var(--ps-fs-sm)',
  cursor: 'pointer',
  minHeight: 40,
}
const btnSecundario: React.CSSProperties = {
  border: '1px solid var(--ps-borda)',
  background: 'var(--ps-superficie)',
  color: 'var(--ps-texto)',
  borderRadius: 'var(--ps-raio-botao, 10px)',
  padding: '8px 16px',
  fontWeight: 700,
  fontSize: 'var(--ps-fs-sm)',
  cursor: 'pointer',
  minHeight: 40,
}
const rotuloCampo: React.CSSProperties = {
  fontSize: 'var(--ps-fs-sm)',
  fontWeight: 600,
  color: 'var(--ps-texto)',
}

const RISCO_ROTULO: Record<string, string> = {
  baixo: 'Risco baixo',
  medio: 'Risco médio',
  alto: 'Risco alto',
  a_confirmar: 'A confirmar',
}
const RESPOSTA_ROTULO: Record<string, string> = {
  conforme: 'Conforme',
  nao_conforme: 'Não conforme',
  nao_aplica: 'Não se aplica',
  a_confirmar: 'A confirmar',
}

export default function ErgonomiaAepPage() {
  const { companyIds } = useCompanyIds()
  const companyIdsKey = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const empresa = useMemo(() => (companyIds ?? [])[0] ?? '', [companyIdsKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [aeps, setAeps] = useState<Aep[]>([])

  // editor do cabeçalho da AEP
  const [editar, setEditar] = useState<Aep | 'nova' | null>(null)
  const [fPosto, setFPosto] = useState('')
  const [fSetor, setFSetor] = useState('')
  const [fData, setFData] = useState('')
  const [fAvaliador, setFAvaliador] = useState('')
  const [fSituacao, setFSituacao] = useState('rascunho')
  const [fNivel, setFNivel] = useState('a_confirmar')
  const [fAet, setFAet] = useState('nao')
  const [fObs, setFObs] = useState('')
  const [fBase, setFBase] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  // editor de itens do checklist
  const [gerirItensDe, setGerirItensDe] = useState<Aep | null>(null)
  const [iEditar, setIEditar] = useState<Item | 'novo' | null>(null)
  const [iItem, setIItem] = useState('')
  const [iFator, setIFator] = useState('')
  const [iResposta, setIResposta] = useState('a_confirmar')
  const [iRecomendacao, setIRecomendacao] = useState('')
  const [iOrdem, setIOrdem] = useState(0)
  const [salvandoI, setSalvandoI] = useState(false)
  const [msgI, setMsgI] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); setAeps([]); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_ehs_ergonomia_aep_listar', { p_company_id: empresa })
    if (error) {
      setErro(error.message || 'Não foi possível carregar as avaliações ergonômicas agora.')
      setAeps([])
    } else {
      setAeps((data ?? []) as Aep[])
    }
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  // mantém o painel de itens vivo após recarregar
  const itensEmGestao = useMemo(() => {
    if (!gerirItensDe) return []
    return aeps.find((a) => a.id === gerirItensDe.id)?.itens ?? gerirItensDe.itens
  }, [gerirItensDe, aeps])

  // ---- cabeçalho da AEP ----
  const abrirNova = () => {
    setEditar('nova'); setFPosto(''); setFSetor(''); setFData(''); setFAvaliador('')
    setFSituacao('rascunho'); setFNivel('a_confirmar'); setFAet('nao'); setFObs(''); setFBase(''); setMsg(null)
  }
  const abrirEditar = (a: Aep) => {
    setEditar(a); setFPosto(a.posto); setFSetor(a.setor ?? ''); setFData(a.data_avaliacao ?? '')
    setFAvaliador(a.avaliador ?? ''); setFSituacao(a.situacao); setFNivel(a.nivel_risco)
    setFAet(a.recomenda_aet ? 'sim' : 'nao'); setFObs(a.observacoes ?? ''); setFBase(a.base_legal ?? ''); setMsg(null)
  }
  const salvar = async () => {
    if (!empresa) return
    setSalvando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_ehs_ergonomia_aep_salvar', {
      p_company_id: empresa,
      p_id: editar === 'nova' ? null : (editar?.id ?? null),
      p_posto: fPosto,
      p_setor: fSetor.trim() || null,
      p_data_avaliacao: fData.trim() || null,
      p_avaliador: fAvaliador.trim() || null,
      p_situacao: fSituacao,
      p_nivel_risco: fNivel,
      p_recomenda_aet: fAet === 'sim',
      p_observacoes: fObs.trim() || null,
      p_base_legal: fBase.trim() || null,
    })
    setSalvando(false)
    if (error) { setMsg(error.message || 'Não salvou. Informe ao menos o posto e tente de novo.'); return }
    void data
    setEditar(null)
    await carregar()
  }
  const inativar = async (a: Aep) => {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_ehs_ergonomia_aep_inativar', { p_company_id: empresa, p_id: a.id })
    if (error) { setErro(error.message); return }
    if (gerirItensDe?.id === a.id) setGerirItensDe(null)
    await carregar()
  }

  // ---- itens do checklist ----
  const abrirNovoI = () => {
    const base = gerirItensDe
    setIEditar('novo'); setIItem(''); setIFator(''); setIResposta('a_confirmar'); setIRecomendacao('')
    setIOrdem((base?.itens?.length ?? 0) + 1); setMsgI(null)
  }
  const abrirEditarI = (i: Item) => {
    setIEditar(i); setIItem(i.item); setIFator(i.fator ?? ''); setIResposta(i.resposta)
    setIRecomendacao(i.recomendacao ?? ''); setIOrdem(i.ordem); setMsgI(null)
  }
  const salvarI = async () => {
    if (!empresa || !gerirItensDe) return
    setSalvandoI(true); setMsgI(null)
    const { error } = await supabase.rpc('fn_ehs_ergonomia_aep_item_salvar', {
      p_company_id: empresa,
      p_id: iEditar === 'novo' ? null : (iEditar?.id ?? null),
      p_aep_id: gerirItensDe.id,
      p_item: iItem,
      p_ordem: iOrdem,
      p_fator: iFator.trim() || null,
      p_resposta: iResposta,
      p_recomendacao: iRecomendacao.trim() || null,
      p_base_legal: gerirItensDe.base_legal ?? null,
    })
    setSalvandoI(false)
    if (error) { setMsgI(error.message || 'Não salvou o item. Reveja o ponto verificado e tente de novo.'); return }
    setIEditar(null)
    await carregar()
  }
  const excluirI = async (i: Item) => {
    if (!empresa) return
    const { error } = await supabase.rpc('fn_ehs_ergonomia_aep_item_excluir', { p_company_id: empresa, p_id: i.id })
    if (error) { setMsgI(error.message); return }
    await carregar()
  }

  return (
    <PaginaPremium
      titulo="Ergonomia — AEP por posto (NR-17 / NR-36)"
      subtitulo="Avaliação Ergonômica Preliminar: monte o checklist por posto de trabalho e registre o resultado preliminar e a indicação de estudo completo (AET)."
      ajudaChave="ehs.ergonomia.pagina"
      acaoPrincipal={
        <button type="button" onClick={abrirNova} data-testid="aep-nova" style={btnPrimario}>
          Nova avaliação
        </button>
      }
    >
      {loading ? (
        <Esqueleto linhas={6} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar as avaliações ergonômicas agora. Tente novamente." aoTentar={() => void carregar()} />
      ) : !empresa ? (
        <ErroAmigavel titulo="Nenhuma empresa selecionada" descricao="Escolha uma empresa para montar as avaliações ergonômicas (AEP)." />
      ) : aeps.length === 0 ? (
        <EstadoVazio
          titulo="Nenhuma AEP ainda"
          descricao="Crie a primeira Avaliação Ergonômica Preliminar por posto de trabalho. Depois monte o checklist dos pontos verificados (NR-17 / NR-36)."
          acao={<button type="button" onClick={abrirNova} data-testid="aep-vazio-nova" style={btnPrimario}>Nova avaliação</button>}
        />
      ) : (
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
          {aeps.map((a) => {
            const naoConformes = a.itens.filter((i) => i.resposta === 'nao_conforme').length
            return (
              <div
                key={a.id}
                data-testid={`aep-${a.id}`}
                style={{
                  border: '1px solid var(--ps-borda)',
                  borderRadius: 'var(--ps-raio-campo, 10px)',
                  padding: 'var(--ps-space-4, 16px)',
                  background: 'var(--ps-superficie)',
                  display: 'flex', flexDirection: 'column', gap: 8,
                }}
              >
                <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                  <div className="flex flex-col" style={{ gap: 2, minWidth: 0 }}>
                    <strong style={{ fontSize: 'var(--ps-fs-md)', color: 'var(--ps-texto)' }}>{a.posto}</strong>
                    <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
                      {a.setor ? `${a.setor} · ` : ''}{a.data_avaliacao}{a.avaliador ? ` · ${a.avaliador}` : ''}
                    </span>
                    <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
                      {RISCO_ROTULO[a.nivel_risco] ?? a.nivel_risco}
                      {` · ${a.situacao === 'concluida' ? 'Concluída' : 'Rascunho'}`}
                      {a.recomenda_aet ? ' · Indica AET' : ''}
                      {` · ${a.itens.length} ponto(s)`}
                      {naoConformes > 0 ? ` · ${naoConformes} não conforme(s)` : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                    <button type="button" onClick={() => setGerirItensDe(a)} data-testid={`aep-checklist-${a.id}`} style={btnSecundario}>
                      Checklist
                    </button>
                    <button type="button" onClick={() => abrirEditar(a)} data-testid={`aep-editar-${a.id}`} style={btnSecundario}>
                      Editar
                    </button>
                    <button type="button" onClick={() => void inativar(a)} data-testid={`aep-inativar-${a.id}`}
                      style={{ ...btnSecundario, color: 'var(--ps-vermelho)' }}>
                      Excluir
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* editor do cabeçalho da AEP */}
      <FormularioLateral
        aberto={editar !== null}
        aoFechar={() => setEditar(null)}
        titulo={editar === 'nova' ? 'Nova avaliação ergonômica (AEP)' : 'Editar avaliação ergonômica'}
        subtitulo="O nível de risco e a indicação de AET ficam 'a confirmar' até a avaliação do profissional responsável."
        ajudaChave="ehs.ergonomia.pagina"
        rodape={
          <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
            <button type="button" onClick={() => void salvar()} disabled={salvando} data-testid="aep-salvar" style={{ ...btnPrimario, opacity: salvando ? 0.6 : 1 }}>
              {salvando ? 'Salvando…' : 'Salvar avaliação'}
            </button>
            <button type="button" onClick={() => setEditar(null)} data-testid="aep-cancelar" style={btnSecundario}>Cancelar</button>
            {msg && <span data-testid="aep-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-vermelho)' }}>{msg}</span>}
          </div>
        }
      >
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Posto de trabalho<AjudaCampo chave="ehs.ergonomia.aep.posto" /></span>
            <input data-testid="aep-posto" value={fPosto} onChange={(e) => setFPosto(e.target.value)} style={campo} placeholder="Ex.: Montagem — esteira 2" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Setor / GHE<AjudaCampo chave="ehs.ergonomia.aep.setor" /></span>
            <input data-testid="aep-setor" value={fSetor} onChange={(e) => setFSetor(e.target.value)} style={campo} placeholder="Ex.: Produção" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Data da avaliação<AjudaCampo chave="ehs.ergonomia.aep.data_avaliacao" /></span>
            <input data-testid="aep-data" type="date" value={fData} onChange={(e) => setFData(e.target.value)} style={campo} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Avaliador<AjudaCampo chave="ehs.ergonomia.aep.avaliador" /></span>
            <input data-testid="aep-avaliador" value={fAvaliador} onChange={(e) => setFAvaliador(e.target.value)} style={campo} placeholder="Ex.: Responsável de SST" />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Situação<AjudaCampo chave="ehs.ergonomia.aep.situacao" /></span>
            <select data-testid="aep-situacao" value={fSituacao} onChange={(e) => setFSituacao(e.target.value)} style={campo}>
              <option value="rascunho">Rascunho</option>
              <option value="concluida">Concluída</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Nível de risco preliminar<AjudaCampo chave="ehs.ergonomia.aep.nivel_risco" /></span>
            <select data-testid="aep-nivel" value={fNivel} onChange={(e) => setFNivel(e.target.value)} style={campo}>
              <option value="a_confirmar">A confirmar</option>
              <option value="baixo">Risco baixo</option>
              <option value="medio">Risco médio</option>
              <option value="alto">Risco alto</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Indica AET (estudo completo)<AjudaCampo chave="ehs.ergonomia.aep.recomenda_aet" /></span>
            <select data-testid="aep-aet" value={fAet} onChange={(e) => setFAet(e.target.value)} style={campo}>
              <option value="nao">Não</option>
              <option value="sim">Sim</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Observações<AjudaCampo chave="ehs.ergonomia.aep.observacoes" /></span>
            <textarea data-testid="aep-obs" value={fObs} onChange={(e) => setFObs(e.target.value)} rows={2} style={{ ...campo, resize: 'vertical' }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="inline-flex items-center" style={rotuloCampo}>Base legal<AjudaCampo chave="ehs.ergonomia.aep.base_legal" /></span>
            <input data-testid="aep-base" value={fBase} onChange={(e) => setFBase(e.target.value)} style={campo} placeholder="NR-17 (ergonomia) · NR-36 (frigoríficos)" />
          </label>
        </div>
      </FormularioLateral>

      {/* checklist de itens da AEP */}
      <FormularioLateral
        aberto={gerirItensDe !== null}
        aoFechar={() => { setGerirItensDe(null); setIEditar(null) }}
        titulo={gerirItensDe ? `Checklist — ${gerirItensDe.posto}` : 'Checklist'}
        subtitulo="Cada ponto verificado do posto (mobiliário, ambiente, organização do trabalho, biomecânico) e se está conforme."
        ajudaChave="ehs.ergonomia.aep.item"
        rodape={
          <button type="button" onClick={abrirNovoI} data-testid="aep-item-novo" style={btnPrimario}>Novo ponto</button>
        }
      >
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-4, 20px)' }}>
          {itensEmGestao.length === 0 ? (
            <EstadoVazio titulo="Sem pontos no checklist ainda" descricao="Adicione o primeiro ponto verificado. Descreva o que foi observado no posto e marque se está conforme." />
          ) : (
            <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
              {itensEmGestao.map((i) => (
                <div key={i.id} data-testid={`aep-item-${i.id}`}
                  style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo, 10px)', padding: 'var(--ps-space-3, 12px)', background: 'var(--ps-superficie)', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>{i.ordem}. {i.item}</span>
                    <div className="flex items-center" style={{ gap: 8 }}>
                      <button type="button" onClick={() => abrirEditarI(i)} data-testid={`aep-item-editar-${i.id}`} style={btnSecundario}>Editar</button>
                      <button type="button" onClick={() => void excluirI(i)} data-testid={`aep-item-excluir-${i.id}`} style={{ ...btnSecundario, color: 'var(--ps-vermelho)' }}>Remover</button>
                    </div>
                  </div>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto)', opacity: 0.8 }}>
                    {i.fator ? `${i.fator} · ` : ''}{RESPOSTA_ROTULO[i.resposta] ?? i.resposta}
                    {i.recomendacao ? ` · ${i.recomendacao}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          {iEditar !== null && (
            <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)', borderTop: '1px solid var(--ps-borda)', paddingTop: 'var(--ps-space-3, 12px)' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Ponto verificado<AjudaCampo chave="ehs.ergonomia.aep.item" /></span>
                <textarea data-testid="aep-item-texto" value={iItem} onChange={(e) => setIItem(e.target.value)} rows={2} style={{ ...campo, resize: 'vertical' }} placeholder="Ex.: Mobiliário permite postura adequada?" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Fator ergonômico<AjudaCampo chave="ehs.ergonomia.aep.item_fator" /></span>
                <input data-testid="aep-item-fator" value={iFator} onChange={(e) => setIFator(e.target.value)} style={campo} placeholder="Mobiliário · Ambiente · Organização do trabalho · Biomecânico" />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Resposta<AjudaCampo chave="ehs.ergonomia.aep.item_resposta" /></span>
                <select data-testid="aep-item-resposta" value={iResposta} onChange={(e) => setIResposta(e.target.value)} style={campo}>
                  <option value="a_confirmar">A confirmar</option>
                  <option value="conforme">Conforme</option>
                  <option value="nao_conforme">Não conforme</option>
                  <option value="nao_aplica">Não se aplica</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="inline-flex items-center" style={rotuloCampo}>Recomendação<AjudaCampo chave="ehs.ergonomia.aep.item_recomendacao" /></span>
                <textarea data-testid="aep-item-recomendacao" value={iRecomendacao} onChange={(e) => setIRecomendacao(e.target.value)} rows={2} style={{ ...campo, resize: 'vertical' }} placeholder="O que fazer para corrigir o ponto não conforme" />
              </label>
              <div className="flex items-center" style={{ gap: 'var(--ps-space-3, 12px)' }}>
                <button type="button" onClick={() => void salvarI()} disabled={salvandoI} data-testid="aep-item-salvar" style={{ ...btnPrimario, opacity: salvandoI ? 0.6 : 1 }}>
                  {salvandoI ? 'Salvando…' : 'Salvar ponto'}
                </button>
                <button type="button" onClick={() => setIEditar(null)} data-testid="aep-item-cancelar" style={btnSecundario}>Cancelar</button>
                {msgI && <span data-testid="aep-item-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: 'var(--ps-vermelho)' }}>{msgI}</span>}
              </div>
            </div>
          )}
        </div>
      </FormularioLateral>
    </PaginaPremium>
  )
}
