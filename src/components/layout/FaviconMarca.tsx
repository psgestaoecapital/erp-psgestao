'use client'
// UP-B2 (CEO 07/12, RD-106) · favicon da aba de TODAS as abas = logo do produto enviado pela equipe PS.
// O layout raiz declara o favicon padrão do repo (icon-192.png) em metadata.icons; esta fatia troca esse
// favicon pelo logo enviado no bucket público global 'marca' (caminho fixo 'logo-ps', mesmo ponto que o
// SidebarHeader lê). Sem upload → mantém o logo PS padrão do repo (não mexe em nada).
//
// Por que no cliente: metadata.icons é estático (servidor) e não conhece o bucket. Aqui, no mount, lemos
// o bucket (leitura pública, sem login) e, se houver logo, apontamos os <link rel="icon"> da aba para ele.
// Idempotente: reusa/atualiza um único <link data-marca> por rel, sem acumular tags a cada navegação.
import { useEffect } from 'react'
import { supabase } from '@/lib/supabase'

const BUCKET = 'marca'
const CAMINHO = 'logo-ps'

function aplicarIcone(rel: string, href: string) {
  if (typeof document === 'undefined') return
  // um único link marcado por rel (evita duplicar e permite atualizar na troca)
  let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"][data-marca="1"]`)
  if (!link) {
    link = document.createElement('link')
    link.rel = rel
    link.setAttribute('data-marca', '1')
    document.head.appendChild(link)
  }
  link.href = href
}

export default function FaviconMarca() {
  useEffect(() => {
    let vivo = true
    void supabase.storage
      .from(BUCKET)
      .list('', { search: CAMINHO })
      .then(({ data, error }) => {
        if (!vivo || error) return
        const existe = (data ?? []).some((o) => o.name === CAMINHO)
        if (!existe) return // sem logo enviado → mantém o favicon padrão do repo
        const pub = supabase.storage.from(BUCKET).getPublicUrl(CAMINHO).data.publicUrl
        // cache-buster para a aba refletir a troca sem o navegador servir o ícone antigo
        const href = `${pub}?t=${Date.now()}`
        aplicarIcone('icon', href)
        aplicarIcone('shortcut icon', href)
        aplicarIcone('apple-touch-icon', href)
      })
    return () => {
      vivo = false
    }
  }, [])
  return null
}
