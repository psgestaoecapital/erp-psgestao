'use client'
// Central de Desenvolvimento em MODO TV (CEO 05/12) — aba "Ao vivo" de /dashboard/dev: o painel que fica aberto o dia
// todo numa tela. SÓ dado real do banco (fn_dev_tv_topo, migration 20261207113045), nada estimado.
// Atualiza sozinho a cada 30 s sem recarregar a página; o relógio e o cronômetro andam a cada segundo.
// Acesso: equipe PS (fn_dev_painel_pode_ver) — a própria função recusa quem não é.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
import {
  ATUALIZA_MS, COR, JANELA_PUB_PADRAO, alertasTv, duracaoMin, lerLimiares, mostradoresPiscando, numero,
  type Graficos, type Janela, type JanelaPub, type Limiares, type Publicacoes, type Topo,
} from '@/lib/dev/centralTv'
import { TopoAoVivo } from './TopoAoVivo'
import { AnelPublicacaoEmCurso } from './AnelPublicacaoEmCurso'
import { FaixaMain } from './FaixaMain'
import { FaixaAcao } from './FaixaAcao'
import { FeedAgora } from './FeedAgora'
import { Mostrador } from './Mostrador'
import { GraficoPublicacoes } from './GraficoPublicacoes'
import { LinhasTrinta } from './LinhasTrinta'
import { PizzasTv } from './PizzasTv'
import { AneisVerticais } from './AneisVerticais'
import { BarrasCodes } from './BarrasCodes'
import { PrazosLegais } from './PrazosLegais'
import { AlertasTv } from './AlertasTv'
import { AreaTecnica } from './AreaTecnica'
import AprovacoesSocios from '@/components/dev/AprovacoesSocios'
import { BlocoSeguro } from '@/components/dev/BlocoSeguro'
import MeuCode from '@/components/dev/MeuCode'
import { ConectarClaude } from '@/components/dev/CanalPs'

export const ESTILO_TV = `
@keyframes tvPulso { 0%,100% { box-shadow: 0 0 0 0 transparent } 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--ps-vermelho) 35%, transparent) } }
@keyframes tvPulsoLeve { 0%,100% { background: transparent } 50% { background: color-mix(in srgb, var(--ps-vermelho) 10%, transparent) } }
@keyframes tvPonto { 0%,100% { opacity: 1 } 50% { opacity: .25 } }
@keyframes tvZerou { 0% { transform: scale(1) } 15% { transform: scale(1.03); box-shadow: 0 0 0 8px color-mix(in srgb, var(--ps-verde) 45%, transparent) } 100% { transform: scale(1) } }
.tv-pulso { animation: tvPulso 1.6s ease-in-out infinite }
.tv-pulso-leve { animation: tvPulsoLeve 2.4s ease-in-out infinite }
.tv-ponto { animation: tvPonto 1.4s ease-in-out infinite }
.tv-zerou { animation: tvZerou 1.2s ease-out 3 }
.tv-topo { grid-template-columns: 1fr }
.tv-main-grade { grid-template-columns: 1fr }
.tv-acao-grade { grid-template-columns: 1fr }
.tv-mostradores { grid-template-columns: repeat(2, minmax(0, 1fr)) }
.tv-feed-lista { max-height: 520px }
.tv-linhas-grade { grid-template-columns: 1fr }
.tv-pizzas { grid-template-columns: 1fr }
.tv-aneis-grade { grid-template-columns: repeat(2, minmax(0, 1fr)) }
.tv-base-grade { grid-template-columns: 1fr }
@media (min-width: 600px) { .tv-aneis-grade { grid-template-columns: repeat(4, minmax(0, 1fr)) } }
@media (min-width: 900px) {
  .tv-linhas-grade { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .tv-base-grade { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) }
  .tv-topo { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) }
  .tv-main-grade { grid-template-columns: minmax(0, 1fr) 320px }
  .tv-acao-grade { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .tv-mostradores { grid-template-columns: repeat(4, minmax(0, 1fr)) }
}
@media (min-width: 1100px) {
  .tv-aneis-grade { grid-template-columns: repeat(7, minmax(0, 1fr)) }
  .tv-linhas-grade { grid-template-columns: repeat(3, minmax(0, 1fr)) }
  .tv-pizzas { grid-template-columns: repeat(3, minmax(0, 1fr)) }
}
/* MODO TV (PR-3): empilhado no celular e na tela comum (status → agora → gráficos); 3 colunas a partir de 1600 px */
.tv-colunas { display: flex; flex-direction: column; gap: var(--ps-space-4) }
.tv-col { display: flex; flex-direction: column; gap: var(--ps-space-4); min-width: 0 }
.tv-col-a { order: 1 } .tv-col-c { order: 2 } .tv-col-b { order: 3 }
.tv-alertas-grade { grid-template-columns: 1fr }
@media (min-width: 900px) { .tv-alertas-grade { grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)) } }
@media (min-width: 1600px) {
  .tv-colunas { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr) minmax(0, 1fr); align-items: start }
  .tv-col-a, .tv-col-b, .tv-col-c { order: 0 }
  .tv-col .tv-topo, .tv-col .tv-main-grade, .tv-col .tv-acao-grade, .tv-col .tv-base-grade, .tv-col .tv-pizzas { grid-template-columns: 1fr }
  .tv-col .tv-mostradores { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .tv-col .tv-linhas-grade { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  .tv-col .tv-aneis-grade { grid-template-columns: repeat(4, minmax(0, 1fr)) }
  .tv-col .tv-feed-lista { max-height: 640px }
}
@media (prefers-reduced-motion: reduce) { .tv-pulso, .tv-pulso-leve, .tv-ponto, .tv-zerou { animation: none } }
`

export function useTopoTv() {
  const [janela, setJanela] = useState<Janela>('24h')
  const [dados, setDados] = useState<Topo | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [negado, setNegado] = useState(false)
  const [atualizadoEm, setAtualizadoEm] = useState<Date | null>(null)
  const [falhouUltima, setFalhouUltima] = useState(false)
  const janelaRef = useRef(janela)
  useEffect(() => {
    janelaRef.current = janela
  }, [janela])

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc('fn_dev_tv_topo', { p_janela: janelaRef.current })
    if (error) {
      if (error.code === '42501') setNegado(true)
      else setErro(error.message)
      setFalhouUltima(true)
      return
    }
    setErro(null)
    setFalhouUltima(false)
    setDados(data as Topo)
    setAtualizadoEm(new Date())
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void carregar(), 0)
    return () => clearTimeout(t)
  }, [carregar, janela])

  useEffect(() => {
    const t = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void carregar()
    }, ATUALIZA_MS)
    const vis = () => {
      if (document.visibilityState === 'visible') void carregar()
    }
    document.addEventListener('visibilitychange', vis)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [carregar])

  return { janela, setJanela, dados, erro, negado, atualizadoEm, falhouUltima, recarregar: carregar }
}

/** chama uma RPC de leitura agora e a cada 30 s (só com a aba visível); `dep` muda → recarrega na hora */
function useRpcAoVivo<T>(fn: string, args: Record<string, unknown> | undefined, dep: string) {
  const [dados, setDados] = useState<T | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const argsRef = useRef(args)
  useEffect(() => {
    argsRef.current = args
  }, [args])
  const carregar = useCallback(async () => {
    setCarregando(true)
    const { data, error } = await supabase.rpc(fn, argsRef.current)
    setCarregando(false)
    if (error) {
      setErro(error.message)
      return
    }
    setErro(null)
    setDados(data as T)
  }, [fn])
  useEffect(() => {
    const t = setTimeout(() => void carregar(), 0)
    return () => clearTimeout(t)
  }, [carregar, dep])
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void carregar()
    }, ATUALIZA_MS)
    return () => clearInterval(t)
  }, [carregar])
  return { dados, erro, carregando, recarregar: carregar }
}

export function useGraficosTv() {
  return useRpcAoVivo<Graficos>('fn_dev_tv_graficos', undefined, '')
}

export function usePublicacoesTv() {
  const [janela, setJanela] = useState<JanelaPub>(JANELA_PUB_PADRAO)
  const args = useMemo(() => ({ p_janela: janela }), [janela])
  return { janela, setJanela, ...useRpcAoVivo<Publicacoes>('fn_dev_tv_publicacoes', args, janela) }
}

export function useGraficosAoVivo() {
  const g = useGraficosTv()
  const pub = usePublicacoesTv()
  const nomes = useMemo(() => Object.fromEntries((g.dados?.codes ?? []).map((c) => [c.agente, c.nome])), [g.dados])
  return { g, pub, nomes }
}

function GraficosCarregando({ g }: { g: ReturnType<typeof useGraficosTv> }) {
  return g.erro ? (
    <ErroAmigavel titulo="Os gráficos não carregaram" descricao="Tento de novo sozinho a cada 30 segundos." aoTentar={() => void g.recarregar()} />
  ) : (
    <Esqueleto linhas={4} altura={120} />
  )
}

export function useAgora(ms = 1000) {
  const [agora, setAgora] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setAgora(new Date()), ms)
    return () => clearInterval(t)
  }, [ms])
  return agora
}

export function MostradoresTv({ dados, agora }: { dados: Topo; agora: Date }) {
  const m = dados.mostradores
  const pisca = useMemo(() => mostradoresPiscando(dados.feed, agora.getTime()), [dados.feed, agora])
  const cad = m.cadencia_min
  const verdePct = Number(m.main_verde_pct_24h)
  return (
    <div className="tv-mostradores" style={{ display: 'grid', gap: 'var(--ps-space-4)' }}>
      <Mostrador
        testid="tv-mostrador-cadencia"
        titulo="Cadência"
        ajuda="dev.tv.cadencia"
        valor={cad == null ? '—' : numero(cad)}
        unidade="min entre publicações"
        // arco cheio = 0 min (melhor); vazio = 60 min ou mais
        fracao={cad == null ? null : 1 - Math.min(cad, 60) / 60}
        tom={cad == null ? 'neutro' : cad <= 15 ? 'verde' : cad <= 45 ? 'amarelo' : 'vermelho'}
        rodape={<><b style={{ color: COR.texto }}>{numero(m.pubs_24h)}</b> publicadas em 24 h</>}
        piscar={pisca.has('cadencia')}
      />
      <Mostrador
        testid="tv-mostrador-main"
        titulo="Main verde · 24 h"
        ajuda="dev.tv.main_verde"
        valor={`${numero(verdePct, 1)}%`}
        unidade={`${numero(m.min_vermelho_24h)} min vermelhos`}
        fracao={verdePct / 100}
        tom={verdePct >= 95 ? 'verde' : verdePct >= 80 ? 'amarelo' : 'vermelho'}
        rodape={<><b style={{ color: COR.texto }}>{numero(m.quedas_24h)}</b> quedas · {numero(m.registros_vermelhos_24h)} rodadas vermelhas</>}
        piscar={pisca.has('main') || dados.main.atual?.verde === false}
      />
      <Mostrador
        testid="tv-mostrador-fila"
        titulo="Fila esperando"
        ajuda="dev.tv.fila"
        valor={numero(m.fila_esperando)}
        unidade="PRs prontas"
        fracao={Math.min(1, m.fila_esperando / Math.max(150, m.fila_esperando))}
        tom={m.fila_esperando <= 20 ? 'verde' : m.fila_esperando <= 60 ? 'amarelo' : 'vermelho'}
        rodape={<>mais antiga há <b style={{ color: COR.texto }}>{m.fila_mais_antiga_dias == null ? '—' : duracaoMin(Number(m.fila_mais_antiga_dias) * 1440)}</b></>}
        piscar={pisca.has('fila')}
      />
      <Mostrador
        testid="tv-mostrador-chamados"
        titulo="Chamados abertos"
        ajuda="dev.tv.chamados"
        valor={numero(m.chamados_abertos)}
        unidade="de cliente"
        fracao={m.chamados_abertos ? m.chamados_esperando_ps / m.chamados_abertos : 0}
        tom={m.chamados_esperando_ps === 0 ? 'verde' : m.chamados_esperando_ps <= 10 ? 'amarelo' : 'vermelho'}
        rodape={<><b style={{ color: COR.texto }}>{numero(m.chamados_esperando_ps)}</b> esperando a PS</>}
        piscar={pisca.has('chamados')}
      />
    </div>
  )
}

export default function CentralAoVivo() {
  const agora = useAgora()
  const tv = useTopoTv()
  const gr = useGraficosAoVivo()
  // limiares do cronômetro por parâmetro na URL (?verde=15&amarelo=45)
  const [limiares] = useState<Limiares>(() => lerLimiares(typeof window === 'undefined' ? null : window.location.search))

  if (tv.negado) {
    return (
      <div data-testid="tv-acesso-negado" style={{ background: COR.superficie, border: `1px solid ${COR.borda}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', color: COR.texto, maxWidth: 520 }}>
        <div style={{ fontWeight: 700, marginBottom: 'var(--ps-space-1)' }}>Acesso restrito à equipe PS</div>
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.suave }}>O painel ao vivo mostra a esteira de desenvolvimento e só abre para quem está na equipe PS.</div>
      </div>
    )
  }
  if (!tv.dados) {
    return tv.erro ? (
      <ErroAmigavel titulo="O painel ao vivo não carregou" descricao="Tento de novo sozinho a cada 30 segundos. Se continuar, avise a equipe da esteira." aoTentar={() => void tv.recarregar()} />
    ) : (
      <Esqueleto linhas={6} altura={28} />
    )
  }
  const d = tv.dados
  const gd = gr.g.dados
  const alertas = alertasTv(d, gd?.prazos, agora.getTime())
  return (
    <div data-testid="tv-central" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4)', color: COR.texto }}>
      <style>{ESTILO_TV}</style>
      <AlertasTv alertas={alertas} />
      <div className="tv-colunas" data-testid="tv-colunas">
        <div className="tv-col tv-col-a" data-testid="tv-col-status">
          <TopoAoVivo agora={agora} ultima={d.ultima_pub} limiares={limiares} atualizadoEm={tv.atualizadoEm} erroAtualizar={tv.falhouUltima} />
          {/* Anel da publicação EM CURSO (CEO 10/12): enche de 0 a 100 % mostrando a PR que a fila publica agora; some quando não há nenhuma. */}
          <AnelPublicacaoEmCurso />
          <FaixaMain dados={d} janela={tv.janela} onJanela={tv.setJanela} agora={agora} />
          <MostradoresTv dados={d} agora={agora} />
          <FaixaAcao acao={d.acao} />
          {/* Aprovações dos sócios na tela principal (CEO 10/12): o sócio aprova/recusa aqui mesmo, sem a aba Codes.
              O bloco se esconde sozinho para quem não é aprovador (fn_pr_bandeja_listar). */}
          <AprovacoesSocios />
        </div>
        <div className="tv-col tv-col-b" data-testid="tv-col-graficos">
          <div data-testid="tv-graficos" style={{ display: 'contents' }}>
            <GraficoPublicacoes dados={gr.pub.dados} janela={gr.pub.janela} onJanela={gr.pub.setJanela} nomes={gr.nomes} carregando={gr.pub.carregando} />
            {gd ? <><LinhasTrinta g={gd} /><PizzasTv g={gd} /></> : <GraficosCarregando g={gr.g} />}
          </div>
        </div>
        <div className="tv-col tv-col-c" data-testid="tv-col-agora">
          <FeedAgora feed={d.feed} />
          {gd && <><AneisVerticais aneis={gd.aneis} /><BarrasCodes codes={gd.codes} limite={gd.limite_prs} /><PrazosLegais prazos={gd.prazos} /></>}
        </div>
      </div>
      {/* "Meu Code" e "Conectar a minha Claude" vieram da aba Codes para a tela principal (CEO 10/12), antes de a aba
          sair. "Meu Code" só aparece para o sócio dono de um Code; "Conectar a minha Claude" abre ao clicar. */}
      <BlocoSeguro nome="Meu Code"><MeuCode /></BlocoSeguro>
      <BlocoSeguro nome="Conectar a minha Claude"><ConectarClaude /></BlocoSeguro>
      <AreaTecnica />
    </div>
  )
}
