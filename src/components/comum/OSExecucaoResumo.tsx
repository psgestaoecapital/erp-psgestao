'use client'
// SPEC4 · resumo de execução da OS para as telas de gestão: "Execução: X de Y feitos" e, quando o master
// liberou como pronta com pendência, a justificativa e quem liberou. Só aparece onde a empresa liga a
// conferência de execução e a OS tem item aprovado. Leitura aditiva, RLS por empresa.
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { ClipboardCheck } from 'lucide-react'

type Info = { exige: boolean; total: number; feitos: number; libNome: string | null; libEm: string | null; just: string | null; pend: number }

export default function OSExecucaoResumo({ osId, companyId }: { osId: string; companyId: string }) {
  const [info, setInfo] = useState<Info | null>(null)
  useEffect(() => {
    let vivo = true
    void (async () => {
      const [par, itens, os] = await Promise.all([
        supabase.from('erp_oficina_parametros').select('exige_conferencia_execucao').eq('company_id', companyId).maybeSingle(),
        supabase.from('erp_os_diagnostico_item').select('executado_em').eq('company_id', companyId).eq('os_id', osId).eq('aprovado', true),
        supabase.from('erp_os').select('pronta_liberada_por_nome,pronta_liberada_em,pronta_liberada_justificativa,pronta_liberada_itens_pendentes').eq('id', osId).maybeSingle(),
      ])
      if (!vivo) return
      const arr = (itens.data as { executado_em: string | null }[] | null) ?? []
      const o = (os.data as { pronta_liberada_por_nome?: string | null; pronta_liberada_em?: string | null; pronta_liberada_justificativa?: string | null; pronta_liberada_itens_pendentes?: unknown } | null) ?? null
      const pend = Array.isArray(o?.pronta_liberada_itens_pendentes) ? (o?.pronta_liberada_itens_pendentes as unknown[]).length : 0
      setInfo({
        exige: !!(par.data as { exige_conferencia_execucao?: boolean | null } | null)?.exige_conferencia_execucao,
        total: arr.length, feitos: arr.filter((i) => i.executado_em).length,
        libNome: o?.pronta_liberada_por_nome ?? null, libEm: o?.pronta_liberada_em ?? null,
        just: o?.pronta_liberada_justificativa ?? null, pend,
      })
    })()
    return () => { vivo = false }
  }, [osId, companyId])

  if (!info || !info.exige || info.total === 0) return null
  const tudo = info.feitos === info.total
  const C = { esp: '#3D2314', espM: '#6B5D4F', ok: '#166534', amber: '#B45309', line: '#E0D8CC', okBg: '#EAF3DE', amberBg: '#FDF3E3' }
  return (
    <div style={{ marginTop: 8, border: `1px solid ${C.line}`, borderRadius: 8, overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', background: tudo ? C.okBg : '#FBF7EF', fontSize: 12.5, fontWeight: 700, color: C.esp }}>
        <ClipboardCheck size={14} /> Execução: {info.feitos} de {info.total} feitos
      </div>
      {info.libEm && (
        <div style={{ padding: '8px 10px', background: C.amberBg, fontSize: 11.5, color: C.esp, borderTop: `1px solid ${C.line}` }}>
          Liberada como pronta por <b>{info.libNome ?? 'responsável'}</b> em {new Date(info.libEm).toLocaleString('pt-BR')} · {info.pend} item(ns) pendente(s)
          {info.just && <div style={{ marginTop: 3, color: C.espM }}>“{info.just}”</div>}
        </div>
      )}
    </div>
  )
}
