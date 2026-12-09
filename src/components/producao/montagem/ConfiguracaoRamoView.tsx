'use client'

// Indústria › Metal-mecânica · TELA 200 — Configuração do ramo (implementos rodoviários, CNAE 29.30-1).
// Mostra se o ramo está ligado, aplica o modelo de setores e cargos na planta (só o que falta), lista os modelos de
// reboque, os itens de estoque de produção e a formação de preço. Toda a regra está no banco (fn_mm_ramo_resumo,
// fn_mm_preset_aplicar); a tela só mostra. PaginaPremium, tokens --ps-*, "?" em todo campo/indicador/ação (RD-95).
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Factory, RefreshCw } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { type RamoResumo, ROTA_MM, brl, pct } from '@/lib/producao/montagem'
import { Aviso, Campo, FS, GAP, Indicador, Selo, SUAVE, TXT, btn, campo, cartao, td, th } from './estilo'

const ROTA = ROTA_MM
const Aj = ({ k }: { k: string }) => <AjudaCampo chave={k} rota={ROTA} />

export function ConfiguracaoRamoView() {
  const { selInfo, sel } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && sel ? sel : null
  const [dados, setDados] = useState<RamoResumo | null>(null)
  const [plantId, setPlantId] = useState<string>('')
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    if (!empresa) return
    setErro(null)
    const { data, error } = await supabase.rpc('fn_mm_ramo_resumo', { p_company_id: empresa })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível ler a configuração do ramo.')); return }
    const r = data as RamoResumo
    setDados(r)
    setPlantId((cur) => (cur && r.plantas.some((p) => p.id === cur) ? cur : r.plantas[0]?.id ?? ''))
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const aplicar = async () => {
    if (!empresa || !plantId) return
    setOcupado(true); setAviso(null); setErro(null)
    const { data, error } = await supabase.rpc('fn_mm_preset_aplicar', { p_company_id: empresa, p_plant_id: plantId })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível aplicar o modelo do ramo.')); return }
    const r = data as { setores_criados: number; cargos_criados: number; ramo_ligado: boolean }
    setAviso(`Pronto: ${r.setores_criados} setor(es) e ${r.cargos_criados} cargo(s) criados${r.ramo_ligado ? '; ramo Implementos rodoviários ligado' : ''}.`)
    await carregar()
  }

  if (!empresa) {
    return <PaginaPremium titulo="Metal-mecânica" ajudaChave="mm.ramo.tela"><p style={{ color: SUAVE, fontSize: FS.sm }}>Escolha uma empresa no seletor para configurar o ramo.</p></PaginaPremium>
  }

  const planta = dados?.plantas.find((p) => p.id === plantId) ?? null
  const faltam = (planta?.faltam_setores.length ?? 0) + (planta?.faltam_cargos.length ?? 0)
  const cfg = dados?.preco_config ?? null

  return (
    <PaginaPremium
      titulo="Metal-mecânica"
      subtitulo="Implementos rodoviários: setores, cargos, modelos de reboque e formação de preço."
      ajudaChave="mm.ramo.tela"
      acaoPrincipal={
        <button type="button" style={btn(true, !!plantId && !ocupado && faltam > 0)} disabled={!plantId || ocupado || faltam === 0} onClick={() => void aplicar()} data-testid="mm-aplicar-preset">
          <Factory size={16} aria-hidden /> Aplicar modelo do ramo <Aj k="mm.ramo.preset" />
        </button>
      }
      acoesSecundarias={[{ rotulo: 'Atualizar', onClick: () => void carregar(), icone: <RefreshCw size={14} aria-hidden /> }]}
    >
      {erro ? <Aviso texto={erro} /> : null}
      {aviso ? <Aviso texto={aviso} tom="ok" /> : null}
      {dados?.demo ? (
        <div style={{ marginBottom: GAP, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Selo>Dado de exemplo</Selo><Aj k="mm.ramo.demo" />
        </div>
      ) : null}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, marginBottom: 'var(--ps-space-4, 16px)' }}>
        <Indicador rota={ROTA} chave="mm.ramo.status" rotulo="Ramo da empresa"
          valor={dados ? (dados.ramo_ativo ? 'Implementos rodoviários' : 'Não ligado') : '...'}
          detalhe={dados?.preset ? `CNAE ${dados.preset.cnae}` : undefined} />
        <Indicador rota={ROTA} chave="mm.ramo.modelos" rotulo="Modelos" valor={dados ? dados.modelos.length : '...'} />
        <Indicador rota={ROTA} chave="mm.ramo.itens" rotulo="Itens de produção" valor={dados ? dados.itens_producao : '...'} detalhe="itens do estoque com uso na produção" />
        <Indicador rota={ROTA} chave="mm.ramo.preco" rotulo="Formação de preço"
          valor={cfg ? (cfg.modo_preco === 'margem' ? `Margem ${pct(cfg.margem_alvo_pct)}` : `Markup ${pct(cfg.markup_pct)}`) : 'Não configurada'}
          detalhe={cfg ? `${brl(cfg.indireto_hora)}/h indireto${cfg.aliquotas_confirmadas ? '' : ' · alíquotas a confirmar com o contador'}` : undefined} />
      </div>

      <section style={{ ...cartao, marginBottom: 'var(--ps-space-4, 16px)' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: GAP, alignItems: 'flex-end', marginBottom: GAP }}>
          <Campo rotulo="Planta" chave="mm.ramo.planta" rota={ROTA} largura="320px">
            <select style={campo} value={plantId} onChange={(e) => setPlantId(e.target.value)} data-testid="mm-planta">
              {dados?.plantas.length ? null : <option value="">Nenhuma planta cadastrada</option>}
              {dados?.plantas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </Campo>
          {planta ? <span style={{ fontSize: FS.sm, color: SUAVE }}>{planta.setores} setores e {planta.cargos} cargos na planta{faltam === 0 ? ' · modelo do ramo completo' : ''}</span> : null}
        </div>
        {!dados?.plantas.length && dados ? (
          <p style={{ fontSize: FS.sm, color: SUAVE }}>Cadastre a planta (unidade fabril) em Indústria › Configurações para aplicar o modelo do ramo.</p>
        ) : null}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: GAP }}>
          <div>
            <h2 style={{ fontSize: FS.base, color: TXT, margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 4 }}>Setores <Aj k="mm.ramo.setores" /></h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: FS.sm, color: TXT, lineHeight: 1.8 }}>
              {dados?.preset?.setores.map((s) => (
                <li key={s}>{s} {planta?.faltam_setores.includes(s) ? <Selo tom="alerta">falta na planta</Selo> : <Selo tom="ok">ok</Selo>}</li>
              ))}
            </ul>
          </div>
          <div>
            <h2 style={{ fontSize: FS.base, color: TXT, margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 4 }}>Cargos <Aj k="mm.ramo.cargos" /></h2>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: FS.sm, color: TXT, lineHeight: 1.8 }}>
              {dados?.preset?.cargos.map((c) => (
                <li key={c}>{c} {planta?.faltam_cargos.includes(c) ? <Selo tom="alerta">falta na planta</Selo> : <Selo tom="ok">ok</Selo>}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section style={cartao}>
        <h2 style={{ fontSize: FS.base, color: TXT, margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: 4 }}>Modelos de reboque <Aj k="mm.ramo.modelos" /></h2>
        {dados && dados.modelos.length === 0 ? (
          <p style={{ fontSize: FS.sm, color: SUAVE }}>Nenhum modelo ainda. Aplique o modelo do ramo e cadastre o primeiro reboque na ficha do produto.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={th}>Código</th><th style={th}>Modelo</th><th style={th}>Revisão</th><th style={th}>Conjuntos</th><th style={th}>Opcionais</th></tr></thead>
              <tbody>
                {dados?.modelos.map((m) => (
                  <tr key={m.id}>
                    <td style={td}>{m.codigo ?? 'sem código'}</td>
                    <td style={td}>{m.nome} {m.dado_exemplo ? <Selo>exemplo</Selo> : null}</td>
                    <td style={td}>rev. {m.revisao}</td>
                    <td style={td}>{m.conjuntos}</td>
                    <td style={td}>{m.opcionais}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p style={{ fontSize: FS.xs, color: SUAVE, marginTop: GAP }}>
          Itens e custo médio vêm do estoque da Gestão Empresarial. <Link href="/dashboard/commerce/estoque" style={{ color: TXT }}>Abrir o estoque</Link>
        </p>
      </section>
    </PaginaPremium>
  )
}
