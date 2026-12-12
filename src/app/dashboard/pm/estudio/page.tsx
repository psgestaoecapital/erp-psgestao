'use client'
// P&M · Estúdio de criação com IA (tela 129) — fatia fa3fef5e: peça-mestre → variações e redimensionamento
// automático para todos os formatos de rede (feed, retrato, story/reels, banner), dentro do kit da marca.
// CAMPOS VARIÁVEIS POR CLIENTE (fatia fa3fef5e · kit da marca): escolhendo o cliente, o estúdio mostra o kit da
// marca dele (tom de voz, cores e termos obrigatórios/proibidos) — os campos que a peça-mestre usa nas variações.
// Leitura pura (fn_agency_marca_ler, SECURITY DEFINER, RLS por company_id); nenhuma ação altera dado.
// ESTADO HONESTO (RD-42): a geração automática usa a chave de IA do PRÓPRIO cliente, guardada no Cofre
// (tela de Integrações). Enquanto ela não está conectada, o estúdio mostra os formatos-alvo reais e leva
// para montar a peça-mestre no Planejamento e conectar a IA — nunca um botão que não funciona.
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto de design, 0 emoji); ícones lucide. As cores exibidas
// são DADO do cliente (o hex validado do kit da marca), não cor de design cravada. RD-95: "?" por campo/indicador.
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { Sparkles, ArrowRight, Square, RectangleVertical, Smartphone, RectangleHorizontal, Plug, PenLine, Palette, Users, type LucideIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ROTA = '/dashboard/pm/estudio'

// Formatos-alvo padrão de mercado que a peça-mestre expande por redimensionamento automático.
// Taxonomia fixa (não é número vindo do banco) — é o esqueleto honesto do requisito fa3fef5e.
type Formato = { nome: string; proporcao: string; dimensao: string; uso: string; ar: string; Icone: LucideIcon }
const FORMATOS: Formato[] = [
  { nome: 'Feed quadrado', proporcao: '1:1', dimensao: '1080 × 1080', uso: 'Post de feed', ar: '1 / 1', Icone: Square },
  { nome: 'Feed retrato', proporcao: '4:5', dimensao: '1080 × 1350', uso: 'Feed vertical (mais alcance)', ar: '4 / 5', Icone: RectangleVertical },
  { nome: 'Story / Reels', proporcao: '9:16', dimensao: '1080 × 1920', uso: 'Tela cheia do celular', ar: '9 / 16', Icone: Smartphone },
  { nome: 'Banner / capa', proporcao: '16:9', dimensao: '1920 × 1080', uso: 'Capa, anúncio, YouTube', ar: '16 / 9', Icone: RectangleHorizontal },
]

type Cliente = { id: string; nome: string; nome_fantasia: string | null }
type Cor = { nome: string; hex: string }
type Kit = {
  existe: boolean
  tom_de_voz: string
  cores: Cor[]
  termos_proibidos: string[]
  termos_obrigatorios: string[]
}

// Só aceita hex #RGB/#RRGGBB vindo do kit da marca (DADO do cliente). Qualquer outra coisa → null (sem amostra).
function hexValido(h: unknown): string | null {
  return typeof h === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(h.trim()) ? h.trim() : null
}

export default function EstudioPage() {
  const { companyIds } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null

  const [clientes, setClientes] = useState<Cliente[]>([])
  const [clienteId, setClienteId] = useState('')
  const [kit, setKit] = useState<Kit | null>(null)
  const [carregandoKit, setCarregandoKit] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    if (!companyId) { setClientes([]); return }
    void (async () => {
      const { data, error } = await supabase
        .from('agency_clientes')
        .select('id, nome, nome_fantasia')
        .eq('company_id', companyId)
        .is('excluido_em', null)
        .order('nome')
      if (!error) setClientes((data ?? []) as Cliente[])
    })()
  }, [companyId])

  const carregarKit = useCallback(async (cli: string) => {
    if (!cli) { setKit(null); setErro(null); return }
    setCarregandoKit(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_agency_marca_ler', { p_cliente_id: cli })
    if (error || !data || (data as { ok?: boolean }).ok === false) {
      setErro(error ? erroAmigavel(error) : ((data as { erro?: string })?.erro || 'Não foi possível ler o kit da marca do cliente.'))
      setKit(null); setCarregandoKit(false); return
    }
    const d = data as Record<string, unknown>
    setKit({
      existe: d.existe === true,
      tom_de_voz: (d.tom_de_voz as string) || '',
      cores: Array.isArray(d.cores) ? (d.cores as Cor[]) : [],
      termos_proibidos: Array.isArray(d.termos_proibidos) ? (d.termos_proibidos as string[]) : [],
      termos_obrigatorios: Array.isArray(d.termos_obrigatorios) ? (d.termos_obrigatorios as string[]) : [],
    })
    setCarregandoKit(false)
  }, [])

  useEffect(() => { void carregarKit(clienteId) }, [clienteId, carregarKit])

  const clienteSel = useMemo(() => clientes.find((c) => c.id === clienteId) ?? null, [clientes, clienteId])
  const temConteudo = !!kit && kit.existe && (kit.tom_de_voz.trim() !== '' || kit.cores.length > 0 || kit.termos_obrigatorios.length > 0 || kit.termos_proibidos.length > 0)
  // Cor primária do kit da marca do cliente (DADO validado) — tinge a prévia de reenquadramento; sem kit, usa o token.
  const corMarca = useMemo(() => {
    for (const c of kit?.cores ?? []) { const h = hexValido(c.hex); if (h) return h }
    return null
  }, [kit])

  return (
    <PaginaPremium titulo="Estúdio de criação com IA" subtitulo="P&M · peça-mestre e variações no kit da marca do cliente">
      <div className="flex flex-col gap-6" style={{ maxWidth: 'var(--ps-pagina-max, 1120px)' }}>
        {/* Como funciona: uma peça-mestre, todas as variações */}
        <section className="rounded-xl border border-[color:var(--ps-borda)] bg-[color:var(--ps-superficie)] p-6">
          <div className="flex items-start gap-3">
            <span aria-hidden className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--ps-destaque)_14%,transparent)] text-[color:var(--ps-destaque)]">
              <Sparkles size={20} />
            </span>
            <div>
              <h2 className="m-0 text-[length:var(--ps-fs-md)] font-semibold text-[color:var(--ps-texto)]">
                Uma peça-mestre, todas as variações
              </h2>
              <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                Você monta uma peça-mestre no kit da marca do cliente (tom, cores e termos). O estúdio redimensiona
                sozinho para cada formato de rede abaixo, mantendo o texto legível e o logo no lugar. A geração usa a
                chave de IA do próprio cliente — nada é cobrado da agência.
              </p>
            </div>
          </div>
        </section>

        {/* Campos variáveis POR CLIENTE: o kit da marca do cliente escolhido (fa3fef5e) */}
        <section className="rounded-xl border border-[color:var(--ps-borda)] bg-[color:var(--ps-superficie)] p-6">
          <div className="flex items-start gap-3">
            <span aria-hidden className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--ps-destaque)_14%,transparent)] text-[color:var(--ps-destaque)]">
              <Palette size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="m-0 text-[length:var(--ps-fs-md)] font-semibold text-[color:var(--ps-texto)]">
                Campos variáveis por cliente — o kit da marca
              </h2>
              <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                Escolha o cliente: o estúdio mostra o que a peça-mestre varia por marca — o tom do texto, as cores e os
                termos que sempre entram (ou nunca entram) nas variações.
              </p>

              {/* Seletor do cliente (filtro) */}
              <label className="mt-4 flex flex-col gap-1.5 sm:max-w-sm">
                <span className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]">
                  <Users size={14} aria-hidden /> Cliente
                  <AjudaCampo chave="pm.estudio.cliente" rota={ROTA} />
                </span>
                <select
                  value={clienteId}
                  onChange={(e) => setClienteId(e.target.value)}
                  disabled={!companyId || clientes.length === 0}
                  className="rounded-lg border border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]"
                >
                  <option value="">{companyId ? (clientes.length === 0 ? 'Nenhum cliente da agência ainda' : 'Selecione um cliente…') : 'Escolha uma única empresa para ver os clientes'}</option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>{c.nome_fantasia || c.nome}</option>
                  ))}
                </select>
              </label>

              {erro && (
                <p className="mt-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]">{erro}</p>
              )}

              {clienteId && carregandoKit && (
                <p className="mt-4 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando o kit da marca…</p>
              )}

              {clienteId && !carregandoKit && !erro && !temConteudo && (
                <div className="mt-4 rounded-lg border border-dashed border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] p-4">
                  <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">
                    {clienteSel ? `${clienteSel.nome_fantasia || clienteSel.nome} ainda não tem kit da marca.` : 'Cliente sem kit da marca ainda.'}
                  </p>
                  <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                    Cadastre o tom de voz, as cores e os termos na aba <b>Marca</b> do cadastro do cliente — aí a peça-mestre
                    passa a gerar as variações no jeito da marca.
                  </p>
                  <Link href="/dashboard/producao" className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)] transition hover:bg-[color-mix(in_srgb,var(--ps-texto)_5%,transparent)]">
                    Cadastrar o kit da marca <ArrowRight size={15} />
                  </Link>
                </div>
              )}

              {clienteId && !carregandoKit && temConteudo && kit && (
                <div className="mt-4 grid grid-cols-1 gap-4">
                  {/* Tom de voz */}
                  <div className="rounded-lg border border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] p-4">
                    <div className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]">
                      Tom de voz<AjudaCampo chave="pm.estudio.kit_tom" rota={ROTA} />
                    </div>
                    <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">
                      {kit.tom_de_voz.trim() || 'Sem tom de voz cadastrado.'}
                    </p>
                  </div>

                  {/* Cores da marca (amostra = hex DADO do cliente, validado) */}
                  <div className="rounded-lg border border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] p-4">
                    <div className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]">
                      Cores da marca<AjudaCampo chave="pm.estudio.kit_cores" rota={ROTA} />
                    </div>
                    {kit.cores.length === 0 ? (
                      <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Sem cores cadastradas.</p>
                    ) : (
                      <ul className="mt-2 flex flex-wrap gap-3">
                        {kit.cores.map((c, i) => {
                          const hex = hexValido(c.hex)
                          return (
                            <li key={`${c.nome}-${i}`} className="flex items-center gap-2">
                              <span aria-hidden className="inline-block h-6 w-6 rounded-md border border-[color:var(--ps-borda)]" style={hex ? { backgroundColor: hex } : undefined} />
                              <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]">{c.nome || hex || 'cor'}{hex ? ` · ${hex}` : ''}</span>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Termos obrigatórios/proibidos */}
                  <div className="rounded-lg border border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] p-4">
                    <div className="inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]">
                      Termos da marca<AjudaCampo chave="pm.estudio.kit_termos" rota={ROTA} />
                    </div>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div>
                        <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Sempre usar</p>
                        {kit.termos_obrigatorios.length === 0 ? (
                          <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">—</p>
                        ) : (
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {kit.termos_obrigatorios.map((t, i) => (
                              <span key={`o-${i}`} className="rounded-full border border-[color:var(--ps-borda)] px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)]">{t}</span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <p className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Nunca usar</p>
                        {kit.termos_proibidos.length === 0 ? (
                          <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">—</p>
                        ) : (
                          <div className="mt-1 flex flex-wrap gap-1.5">
                            {kit.termos_proibidos.map((t, i) => (
                              <span key={`p-${i}`} className="rounded-full border border-[color:var(--ps-vermelho)] px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-vermelho)]">{t}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Formatos-alvo: o que a peça-mestre expande automaticamente */}
        <section className="rounded-xl border border-[color:var(--ps-borda)] bg-[color:var(--ps-superficie)] p-6">
          <h2 className="m-0 text-[length:var(--ps-fs-md)] font-semibold text-[color:var(--ps-texto)]">
            Formatos gerados automaticamente
          </h2>
          <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
            Da mesma peça, para cada rede do cliente — sem recomeçar a arte. Cada quadro abaixo mostra a proporção real
            do reenquadramento{corMarca ? ' na cor da marca do cliente' : ''}: é o recorte que você confere antes de
            aprovar.
          </p>
          <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {FORMATOS.map((f) => (
              <li key={f.nome} className="flex flex-col gap-2 rounded-lg border border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] p-4">
                {/* Prévia do reenquadramento: quadro na proporção REAL do formato, com área segura do conteúdo */}
                <div className="flex items-end justify-center" style={{ minHeight: 96 }}>
                  <div
                    aria-hidden
                    className="relative flex items-center justify-center rounded-md border"
                    style={{
                      aspectRatio: f.ar,
                      height: f.ar === '9 / 16' ? 96 : f.ar === '4 / 5' ? 84 : 72,
                      maxWidth: '100%',
                      borderColor: corMarca ?? 'var(--ps-borda)',
                      backgroundColor: corMarca ? `color-mix(in srgb, ${corMarca} 12%, transparent)` : 'color-mix(in srgb, var(--ps-texto) 5%, transparent)',
                    }}
                  >
                    <span
                      className="rounded-sm border border-dashed"
                      style={{ width: '62%', height: '58%', borderColor: corMarca ? `color-mix(in srgb, ${corMarca} 55%, transparent)` : 'var(--ps-texto-suave)' }}
                    />
                    <f.Icone size={16} className="absolute text-[color:var(--ps-texto-suave)]" style={corMarca ? { color: corMarca } : undefined} />
                  </div>
                </div>
                <div className="min-w-0 text-center">
                  <div className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">{f.nome}</div>
                  <div className="text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">{f.proporcao} · {f.dimensao}</div>
                  <p className="mt-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{f.uso}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
            O quadro tracejado é a área segura: o texto e o logo ficam dentro dele em todas as redes, então nada corta
            ao reenquadrar.
          </p>
        </section>

        {/* Texto e legenda no tom de voz do cliente (req 83e4e2a5): para cada rede do post, a chamada e as
            hashtags saem no tom de voz e nos termos do kit da marca (respeitando as palavras bloqueadas),
            geradas a partir do post do Planejamento e editáveis antes de aprovar. A geração vive no post do
            Planejamento (botão "Gerar legenda"); aqui o estúdio leva direto para lá — nunca um botão morto. */}
        <section className="rounded-xl border border-[color:var(--ps-borda)] bg-[color:var(--ps-superficie)] p-6">
          <div className="flex items-start gap-3">
            <span aria-hidden className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--ps-destaque)_14%,transparent)] text-[color:var(--ps-destaque)]">
              <PenLine size={20} />
            </span>
            <div className="min-w-0">
              <h2 className="m-0 text-[length:var(--ps-fs-md)] font-semibold text-[color:var(--ps-texto)]">
                Texto e legenda no tom de voz do cliente
              </h2>
              <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                Para cada rede do post, a chamada e as hashtags saem no tom de voz e nos termos do kit da marca do
                cliente — e as palavras bloqueadas nunca aparecem. A legenda é gerada a partir do post no Planejamento
                e fica editável antes de ir para aprovação. A geração usa a chave de IA do próprio cliente, dentro do
                teto de custo da empresa.
              </p>
              <div className="mt-4">
                <Link href="/dashboard/pm/planejamento" data-testid="estudio-gerar-legenda"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)] transition hover:bg-[color-mix(in_srgb,var(--ps-texto)_5%,transparent)]">
                  Gerar legenda no Planejamento <ArrowRight size={15} />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Estado honesto RD-42: conectar a IA do cliente (Cofre/Integrações) */}
        <section className="rounded-xl border border-[color:var(--ps-borda)] bg-[color:var(--ps-superficie)] p-6">
          <div className="flex items-start gap-3">
            <span aria-hidden className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--ps-texto)_6%,transparent)] text-[color:var(--ps-texto-suave)]">
              <Plug size={20} />
            </span>
            <div className="min-w-0">
              <h2 className="m-0 text-[length:var(--ps-fs-md)] font-semibold text-[color:var(--ps-texto)]">
                Para gerar automaticamente, conecte a IA do cliente
              </h2>
              <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                A geração de imagem e texto usa a chave do próprio cliente, guardada no Cofre (sem custo fixo para a
                agência). Enquanto a conexão não está ativa, monte a peça-mestre e as legendas por rede no Planejamento
                e publique manualmente — assim que a IA for conectada, as variações saem sozinhas.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link href="/dashboard/pm/integracoes" data-testid="estudio-conectar-ia"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[color:var(--ps-estrutura)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-contraste,var(--ps-fundo))] transition hover:opacity-90">
                  <Plug size={15} /> Conectar a IA do cliente
                </Link>
                <Link href="/dashboard/pm/planejamento" data-testid="estudio-ir-planejamento"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)] transition hover:bg-[color-mix(in_srgb,var(--ps-texto)_5%,transparent)]">
                  Montar no Planejamento <ArrowRight size={15} />
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    </PaginaPremium>
  )
}
