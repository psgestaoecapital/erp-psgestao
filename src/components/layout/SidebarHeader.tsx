'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import AreaSwitcher from './AreaSwitcher'

interface EmpresaResumo {
  id: string
  nome: string
  ambiente: string | null   // producao | demo | sandbox | auditoria — marca visual de dado sintético
}

interface CompanyRow {
  id: string
  nome_fantasia: string | null
  razao_social: string | null
  ambiente_tenant: string | null
}

const EMPRESA_STORAGE_KEY = 'ps_empresa_sel'

// Marca o dropdown por ambiente_tenant (a fonte única que o sistema usa; producao não marca).
// Assim ninguém confunde dado sintético com cliente real, sem esconder (mantém o acesso).
function ambienteBadge(amb: string | null): string | null {
  switch (amb) {
    case 'auditoria': return 'bot'
    case 'demo': return 'demo'
    case 'sandbox': return 'sandbox'
    default: return null   // producao (ou nulo) → sem marca
  }
}

function lerEmpresaId(): string | null {
  if (typeof window === 'undefined') return null
  const v = localStorage.getItem(EMPRESA_STORAGE_KEY)
  if (!v || v === 'consolidado' || v.startsWith('group_')) return null
  return v
}

export default function SidebarHeader() {
  const [empresaAtual, setEmpresaAtual] = useState<EmpresaResumo | null>(null)
  const [empresas, setEmpresas] = useState<EmpresaResumo[]>([])
  const [empresaSelId, setEmpresaSelId] = useState<string | null>(() => lerEmpresaId())
  const [open, setOpen] = useState(false)
  // UP-B2 (CEO 07/12): logo do PRODUTO enviado pela equipe PS em Configurações › Marca (bucket público
  // 'marca', caminho fixo 'logo-ps'). Sem envio → cai no logo-texto padrão do repo (fallback abaixo).
  const [marcaUrl, setMarcaUrl] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let vivo = true
    void supabase.storage.from('marca').list('', { search: 'logo-ps' }).then(({ data, error }) => {
      if (!vivo || error) return
      if ((data ?? []).some((o) => o.name === 'logo-ps')) {
        setMarcaUrl(supabase.storage.from('marca').getPublicUrl('logo-ps').data.publicUrl)
      }
    })
    return () => { vivo = false }
  }, [])

  useEffect(() => {
    let ignore = false
    ;(async () => {
      // HOTFIX mobile (16bc8561): getSession (storage local) no lugar de getUser. Com getUser, sob a
      // disputa da trava no celular, esta chamada falhava → empresas ficava [] → empresaAtual null →
      // o seletor de EMPRESA sumia do menu (só sobrava "Selecionar área"). getSession não disputa a trava.
      const { data: { session } } = await supabase.auth.getSession()
      const user = session?.user
      if (!user) return
      const { data: roleData } = await supabase.from('users').select('role').eq('id', user.id).maybeSingle()
      let rows: CompanyRow[] = []
      if (roleData?.role === 'adm' || roleData?.role === 'acesso_total') {
        const { data } = await supabase.from('companies').select('id, nome_fantasia, razao_social, ambiente_tenant').order('nome_fantasia')
        rows = (data ?? []) as CompanyRow[]
      } else {
        const { data } = await supabase
          .from('user_companies')
          .select('companies(id, nome_fantasia, razao_social, ambiente_tenant)')
          .eq('user_id', user.id)
        const flat = (data ?? []) as unknown as Array<{ companies: CompanyRow | CompanyRow[] | null }>
        rows = flat.flatMap((u) => (Array.isArray(u.companies) ? u.companies : u.companies ? [u.companies] : []))
      }
      if (ignore) return
      const lista: EmpresaResumo[] = rows.map((c) => ({
        id: c.id,
        nome: c.nome_fantasia || c.razao_social || c.id,
        ambiente: c.ambiente_tenant ?? null,
      }))
      setEmpresas(lista)
      // TENANT-UNICO: usuario com EXATAMENTE 1 empresa e sem selecao valida no
      // storage — persiste a empresa dele em ps_empresa_sel (silencioso, sem
      // reload). Sem isso, telas que leem o storage direto veem "selecione uma
      // empresa". Espelha o auto-select do useCompanyIds pros 28 operadores.
      if (lista.length === 1 && !lerEmpresaId() && typeof window !== 'undefined') {
        localStorage.setItem(EMPRESA_STORAGE_KEY, lista[0].id)
        setEmpresaSelId(lista[0].id)
      }
    })()
    return () => { ignore = true }
  }, [])

  // FIX-VAZAMENTO-JORDANA (07/07): header ficava preso no company_id do 1o render
  // enquanto queries/menu (useCompanyIds, useSidebarModulos) usam polling e refletem
  // ps_empresa_sel atual. 17 paginas com seletor interno sobrescrevem essa chave
  // sem reload — dados/menu iam pra Gean, label continuava "Breier".
  // Fix: mesmo padrao de polling (500ms) + storage event (cross-tab imediato).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const aplicar = () => {
      const atual = lerEmpresaId()
      setEmpresaSelId((prev) => (prev === atual ? prev : atual))
    }
    const interval = setInterval(aplicar, 500)
    const onStorage = (e: StorageEvent) => {
      if (e.key === EMPRESA_STORAGE_KEY) aplicar()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      clearInterval(interval)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  // Deriva empresaAtual: sempre reflete (empresaSelId, empresas) — se o id nao
  // esta na lista (consolidado/grupo/id orfao) cai no 1o item como fallback.
  useEffect(() => {
    if (empresas.length === 0) return
    const atual = empresas.find((e) => e.id === empresaSelId) ?? empresas[0]
    setEmpresaAtual((prev) => (prev?.id === atual.id ? prev : atual))
  }, [empresaSelId, empresas])

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    if (open) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  function trocarEmpresa(e: EmpresaResumo) {
    setEmpresaAtual(e)
    setEmpresaSelId(e.id)
    setOpen(false)
    if (typeof window !== 'undefined') {
      localStorage.setItem(EMPRESA_STORAGE_KEY, e.id)
      window.location.reload()
    }
  }

  return (
    <div className="border-b border-[color-mix(in_srgb,var(--ps-estrutura-texto)_15%,transparent)]">
      {/* FIX-DASHBOARD-GE-DUPLO (07/07 · CEO Opcao B):
          Antes: logo -> /dashboard/home (Dashboard Universal generico).
          Empresa GE clicava e caia na tela errada em vez do DashboardRico.
          Agora: /dashboard (redirect inteligente — GestaoEmpresarialRouter
          decide rica vs hub por plano). Multi-tenant safe: empresa
          Commerce/Industrial/Agro tambem cai na landing certa dela. */}
      <Link href="/dashboard" className="block px-4 pt-4 pb-3 hover:opacity-90 transition-opacity">
        {marcaUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={marcaUrl} alt="PS Gestão" className="max-h-9 w-auto object-contain" />
        ) : (
          <>
            <div className="text-[16px] font-medium text-[#FAF7F2] leading-tight">PS Gestão</div>
            <div className="text-[11px] text-[#FAF7F2]/70 uppercase tracking-[1px] mt-0.5">Capital · ERP</div>
          </>
        )}
      </Link>

      <div className="px-3 pb-3 space-y-2">
        {empresaAtual && (
          <div ref={ref} className="relative">
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-haspopup="true"
              data-testid="empresa-switcher"
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#C8941A]/12 hover:bg-[#C8941A]/18 border border-[#C8941A]/30 text-[12px] font-medium text-[#FAF7F2] transition-colors"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="w-[7px] h-[7px] bg-[#C8941A] rounded-full flex-shrink-0" />
                <span className="truncate">{empresaAtual.nome}</span>
                {ambienteBadge(empresaAtual.ambiente) && (
                  <span className="flex-shrink-0 text-[11px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#FAF7F2]/20 text-[#FAF7F2]">{ambienteBadge(empresaAtual.ambiente)}</span>
                )}
              </span>
              <ChevronDown size={12} className="opacity-70 flex-shrink-0" />
            </button>
            {open && (
              <div className="absolute top-full left-0 right-0 mt-1 bg-[#FAF7F2] rounded-lg p-1.5 z-50 shadow-[0_12px_32px_rgba(0,0,0,0.45)] max-h-[280px] overflow-y-auto">
                {empresas.map((e) => (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => trocarEmpresa(e)}
                    className={`w-full text-left px-2.5 py-2 rounded-md text-[12.5px] font-medium text-[#3D2314] hover:bg-[#C8941A]/10 transition-colors flex items-center gap-2 ${
                      e.id === empresaAtual.id ? 'bg-[#C8941A]/10' : ''
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full flex-shrink-0 ${e.id === empresaAtual.id ? 'bg-[#C8941A]' : 'border border-[#3D2314]/20'}`} />
                    <span className="truncate">{e.nome}</span>
                    {ambienteBadge(e.ambiente) && (
                      <span className="flex-shrink-0 ml-auto text-[11px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[#3D2314]/10 text-[#3D2314]/70">{ambienteBadge(e.ambiente)}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <AreaSwitcher />
      </div>
    </div>
  )
}
