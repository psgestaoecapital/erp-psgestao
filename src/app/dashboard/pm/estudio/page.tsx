'use client'
// P&M · Estúdio de criação com IA (tela 129) — fatia fa3fef5e: peça-mestre → variações e redimensionamento
// automático para todos os formatos de rede (feed, retrato, story/reels, banner), dentro do kit da marca.
// ESTADO HONESTO (RD-42): a geração automática usa a chave de IA do PRÓPRIO cliente, guardada no Cofre
// (tela de Integrações). Enquanto ela não está conectada, o estúdio mostra os formatos-alvo reais e leva
// para montar a peça-mestre no Planejamento e conectar a IA — nunca um botão que não funciona.
// Front-only, sem migration. RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 emoji); ícones lucide;
// sem campo de formulário (informação + atalhos), como a página honesta do kit.
import Link from 'next/link'
import { Sparkles, ArrowRight, Square, RectangleVertical, Smartphone, RectangleHorizontal, Plug, PenLine, type LucideIcon } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'

// Formatos-alvo padrão de mercado que a peça-mestre expande por redimensionamento automático.
// Taxonomia fixa (não é número vindo do banco) — é o esqueleto honesto do requisito fa3fef5e.
type Formato = { nome: string; proporcao: string; dimensao: string; uso: string; Icone: LucideIcon }
const FORMATOS: Formato[] = [
  { nome: 'Feed quadrado', proporcao: '1:1', dimensao: '1080 × 1080', uso: 'Post de feed', Icone: Square },
  { nome: 'Feed retrato', proporcao: '4:5', dimensao: '1080 × 1350', uso: 'Feed vertical (mais alcance)', Icone: RectangleVertical },
  { nome: 'Story / Reels', proporcao: '9:16', dimensao: '1080 × 1920', uso: 'Tela cheia do celular', Icone: Smartphone },
  { nome: 'Banner / capa', proporcao: '16:9', dimensao: '1920 × 1080', uso: 'Capa, anúncio, YouTube', Icone: RectangleHorizontal },
]

export default function EstudioPage() {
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

        {/* Formatos-alvo: o que a peça-mestre expande automaticamente */}
        <section className="rounded-xl border border-[color:var(--ps-borda)] bg-[color:var(--ps-superficie)] p-6">
          <h2 className="m-0 text-[length:var(--ps-fs-md)] font-semibold text-[color:var(--ps-texto)]">
            Formatos gerados automaticamente
          </h2>
          <p className="mt-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
            Da mesma peça, para cada rede do cliente — sem recomeçar a arte.
          </p>
          <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {FORMATOS.map((f) => (
              <li key={f.nome} className="flex items-center gap-3 rounded-lg border border-[color:var(--ps-borda)] bg-[color:var(--ps-fundo)] p-4">
                <span aria-hidden className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[color-mix(in_srgb,var(--ps-texto)_6%,transparent)] text-[color:var(--ps-icone,var(--ps-texto-suave))]">
                  <f.Icone size={18} />
                </span>
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">{f.nome}</span>
                    <span className="text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">{f.proporcao} · {f.dimensao}</span>
                  </div>
                  <p className="mt-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{f.uso}</p>
                </div>
              </li>
            ))}
          </ul>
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
