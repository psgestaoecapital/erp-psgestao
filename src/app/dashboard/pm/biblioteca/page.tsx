'use client'
// P&M · Biblioteca de ativos (tela 133) — acervo de peças finais de TODOS os jobs, com filtro por cliente
// (PRIORIDADE 08/12 · f2887e33 · fatia 08-C). A fundação (tabela agency_job_peca_final + RPCs por job) já está em
// produção; aqui a página passa de "em breve" a listar as peças finais aprovadas, todas as versões (v1, v2, …),
// com o cliente e o job de origem e o link de nuvem como fonte. Busca por texto e marcação por IA vêm na fatia 09.
// RD-106: casco PaginaPremium + kit (TabelaPremium, EstadoVazio, Esqueleto) + tokens --ps-*. RD-95: "?" nos campos.
import { useEffect, useMemo, useState } from 'react'
import { Images, ExternalLink, CheckCircle2 } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio, Esqueleto, ErroAmigavel } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

type Peca = {
  id: string
  job_id: string
  job_titulo: string
  cliente_id: string | null
  cliente_nome: string
  versao: number
  titulo: string
  descricao: string
  link_nuvem: string
  arquivo_nome: string
  tags: string[]
  aprovado_por: string
  aprovado_em: string
}
type Cliente = { id: string; nome: string }

function dataCurta(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR')
}

// busca sem diferenciar acento nem caixa ("promocao" acha "Promoção")
function normaliza(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

export default function BibliotecaPage() {
  // Escopo por empresa SELECIONADA (F1 02/12): a RPC exige p_company_id e valida a empresa,
  // para a Biblioteca nunca somar peças de outras empresas do usuário (vazava clientes reais na DEMO).
  const { companyIds } = useCompanyIds()
  const empresa = companyIds[0] ?? null
  const [pecas, setPecas] = useState<Peca[]>([])
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [clienteSel, setClienteSel] = useState<string>('')
  const [busca, setBusca] = useState<string>('')
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(false)

  useEffect(() => {
    let vivo = true
    setCarregando(true)
    setErro(false)
    if (!empresa) { setPecas([]); setClientes([]); setCarregando(false); return }
    supabase
      .rpc('fn_agency_biblioteca_pecas_listar', { p_company_id: empresa, p_cliente_id: null })
      .then(({ data, error }) => {
        if (!vivo) return
        if (error || !data || (data as { ok?: boolean }).ok === false) {
          setErro(true)
          setPecas([])
          setClientes([])
        } else {
          const d = data as { pecas: Peca[]; clientes: Cliente[] }
          setPecas(Array.isArray(d.pecas) ? d.pecas : [])
          setClientes(Array.isArray(d.clientes) ? d.clientes : [])
        }
        setCarregando(false)
      })
    return () => {
      vivo = false
    }
  }, [empresa])

  const visiveis = useMemo(() => {
    const porCliente = clienteSel ? pecas.filter((p) => p.cliente_id === clienteSel) : pecas
    const termo = normaliza(busca)
    if (!termo) return porCliente
    return porCliente.filter((p) => {
      const alvo = normaliza(
        [p.titulo, p.descricao, p.cliente_nome, p.job_titulo, p.arquivo_nome, ...(p.tags ?? [])]
          .filter(Boolean)
          .join(' '),
      )
      return alvo.includes(termo)
    })
  }, [pecas, clienteSel, busca])

  const colunas: ColunaTabela<Peca>[] = [
    {
      chave: 'peca',
      titulo: 'Peça',
      ajudaChave: 'pm.biblioteca.col_peca',
      render: (p) => (
        <div>
          <div style={{ fontWeight: 600, color: 'var(--ps-texto)' }}>{p.titulo}</div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>
            versão {p.versao}
            {p.arquivo_nome ? ` · ${p.arquivo_nome}` : ''}
          </div>
        </div>
      ),
      larguraMin: 260,
    },
    {
      chave: 'cliente',
      titulo: 'Cliente / Job',
      ajudaChave: 'pm.biblioteca.col_cliente',
      render: (p) => (
        <div>
          <div style={{ color: 'var(--ps-texto)' }}>{p.cliente_nome}</div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{p.job_titulo}</div>
        </div>
      ),
      larguraMin: 200,
    },
    {
      chave: 'tags',
      titulo: 'Marcações',
      ajudaChave: 'pm.biblioteca.col_tags',
      render: (p) =>
        p.tags && p.tags.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--ps-space-1, 4px)' }}>
            {p.tags.map((t) => (
              <span
                key={t}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '2px var(--ps-space-2, 8px)',
                  borderRadius: 'var(--ps-raio-pill, 999px)',
                  border: '1px solid var(--ps-borda)',
                  background: 'var(--ps-superficie-2, var(--ps-superficie))',
                  color: 'var(--ps-texto-suave)',
                  fontSize: 'var(--ps-fs-xs)',
                }}
              >
                {t}
              </span>
            ))}
          </div>
        ) : (
          <span style={{ color: 'var(--ps-texto-suave)', fontSize: 'var(--ps-fs-xs)' }}>—</span>
        ),
      larguraMin: 160,
    },
    {
      chave: 'aprovacao',
      titulo: 'Aprovação',
      ajudaChave: 'pm.biblioteca.col_aprovacao',
      render: (p) => (
        <div>
          <div style={{ color: 'var(--ps-texto)' }}>{p.aprovado_por || '—'}</div>
          <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{dataCurta(p.aprovado_em)}</div>
        </div>
      ),
      larguraMin: 160,
    },
  ]

  return (
    <PaginaPremium
      titulo="Biblioteca de ativos"
      subtitulo="P&M · peças finais aprovadas, por cliente, para reaproveitar"
      ajudaChave="pm.biblioteca.tela"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: 'var(--ps-space-3, 12px)',
          marginBottom: 'var(--ps-space-3, 12px)',
          flexWrap: 'wrap',
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)', flex: '1 1 260px' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              fontSize: 'var(--ps-fs-xs)',
              color: 'var(--ps-texto-suave)',
            }}
          >
            Buscar
            <AjudaCampo chave="pm.biblioteca.busca" />
          </span>
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Peça, cliente, job, marcação ou descrição…"
            data-testid="biblioteca-busca"
            style={{
              minWidth: 220,
              padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
              borderRadius: 'var(--ps-raio, 10px)',
              border: '1px solid var(--ps-borda)',
              background: 'var(--ps-superficie)',
              color: 'var(--ps-texto)',
              fontSize: 'var(--ps-fs-sm)',
            }}
          />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              fontSize: 'var(--ps-fs-xs)',
              color: 'var(--ps-texto-suave)',
            }}
          >
            Cliente
            <AjudaCampo chave="pm.biblioteca.filtro_cliente" />
          </span>
          <select
            value={clienteSel}
            onChange={(e) => setClienteSel(e.target.value)}
            style={{
              minWidth: 220,
              padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
              borderRadius: 'var(--ps-raio, 10px)',
              border: '1px solid var(--ps-borda)',
              background: 'var(--ps-superficie)',
              color: 'var(--ps-texto)',
              fontSize: 'var(--ps-fs-sm)',
            }}
          >
            <option value="">Todos os clientes</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </label>
      </div>

      {carregando ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel
          titulo="Não deu para carregar a biblioteca"
          descricao="Tente de novo em instantes. Se continuar, avise o suporte."
        />
      ) : visiveis.length === 0 ? (
        <EstadoVazio
          icone={<Images size={28} strokeWidth={1.75} />}
          titulo={
            busca.trim()
              ? 'Nada encontrado para esta busca'
              : clienteSel
                ? 'Este cliente ainda não tem peça final'
                : 'Nenhuma peça final no acervo ainda'
          }
          descricao={
            busca.trim()
              ? 'Tente outras palavras ou limpe a busca. A busca olha peça, cliente, job, marcação e descrição.'
              : 'Quando um job tiver uma peça aprovada marcada como final, ela aparece aqui — com todas as versões — para reaproveitar.'
          }
          /* req 4968ba7f · estado vazio diz o que fazer E tem o botão para fazer: o acervo é alimentado
             pelas peças aprovadas, então o próximo passo é a Aprovação de peças (só quando não é busca). */
          acao={
            !busca.trim() ? (
              <a
                href="/dashboard/pm/aprovacao"
                data-testid="biblioteca-vazio-ir-aprovacao"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)',
                  padding: 'var(--ps-space-2, 8px) var(--ps-space-4, 16px)',
                  borderRadius: 'var(--ps-raio-botao, 8px)', textDecoration: 'none',
                  background: 'var(--ps-destaque)', color: 'var(--ps-destaque-contraste)',
                  fontSize: 'var(--ps-fs-sm)', fontWeight: 600,
                }}
              >
                <CheckCircle2 size={16} strokeWidth={2} aria-hidden /> Ir para Aprovação de peças
              </a>
            ) : undefined
          }
        />
      ) : (
        <TabelaPremium<Peca>
          colunas={colunas}
          linhas={visiveis}
          chaveLinha={(p) => p.id}
          acoesPrimarias={[
            {
              rotulo: 'Abrir',
              icone: <ExternalLink size={14} />,
              onClick: (p) => {
                if (p.link_nuvem) window.open(p.link_nuvem, '_blank', 'noopener,noreferrer')
              },
            },
          ]}
        />
      )}
    </PaginaPremium>
  )
}
