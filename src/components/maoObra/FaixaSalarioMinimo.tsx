'use client'
// RD-107 item 2 (CEO 08/12) · Base da insalubridade = salário mínimo VIGENTE, lido do banco com a base legal
// (fn_mao_obra_encargos_vigentes → salario_minimo_*). Componente compartilhado por Mão de obra (Hub), Indústria › RH ›
// Pessoas e Indústria › Folha › Encargos. Nunca um número no código: sem o valor do banco, "a confirmar".
//  • Faixa âmbar quando o ano corrente ainda não tem o mínimo cadastrado (ano_coberto = false) — e abre o item no radar
//    RD-107 (fn_salario_minimo_radar_virada, idempotente).
//  • Faixa âmbar quando não há mínimo nenhum (a insalubridade não é calculada).
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type InfoSalarioMinimo = {
  salario_minimo_efetivo?: number | null
  salario_minimo_origem?: 'nacional' | 'empresa'
  salario_minimo_base_legal?: string | null
  salario_minimo_ano_coberto?: boolean
  salario_minimo_vigencia_inicio?: string | null
  salario_minimo_nacional?: number | null
}

const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBR = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')

/** "R$ <valor> desde <dd/mm/aaaa> — <decreto>" (ou "a confirmar"), tudo vindo do banco. */
export function textoMinimoNacional(e: InfoSalarioMinimo | null | undefined): string {
  const v = Number(e?.salario_minimo_nacional)
  if (!e || e.salario_minimo_nacional == null || !Number.isFinite(v) || v <= 0) return 'a confirmar (salário mínimo não cadastrado no sistema)'
  const desde = e.salario_minimo_vigencia_inicio ? ` desde ${dataBR(e.salario_minimo_vigencia_inicio)}` : ''
  return `${brl(v)}${desde}${e.salario_minimo_base_legal && e.salario_minimo_origem !== 'empresa' ? ` — ${e.salario_minimo_base_legal}` : ''}`
}

/** Faixa âmbar da virada de ano / mínimo não cadastrado. Some quando está tudo coberto ou a empresa usa outra base. */
export function FaixaSalarioMinimo({ enc, ajudaRota }: { enc: InfoSalarioMinimo | null | undefined; ajudaRota?: string }) {
  const nacional = (enc?.salario_minimo_origem ?? 'nacional') === 'nacional'
  const semValor = !!enc && (enc.salario_minimo_efetivo == null || !(Number(enc.salario_minimo_efetivo) > 0))
  const descoberto = !!enc && nacional && enc.salario_minimo_ano_coberto === false
  const avisou = useRef(false)
  // ano de hoje no fuso de Brasília (lido uma vez, fora do render)
  const [anoHoje] = useState(() => new Date(Date.now() - 3 * 3600 * 1000).getUTCFullYear())
  useEffect(() => {
    if (!(descoberto || (semValor && nacional)) || avisou.current) return
    avisou.current = true
    // abre (uma vez por ano) o item no radar RD-107; falha aqui não atrapalha a tela
    void Promise.resolve(supabase.rpc('fn_salario_minimo_radar_virada')).then(() => undefined, () => undefined)
  }, [descoberto, semValor, nacional])
  if (!enc || (!descoberto && !semValor)) return null
  const anoUsado = enc.salario_minimo_vigencia_inicio?.slice(0, 4)
  return (
    <div className="rounded-md border border-[#C8941A]/60 bg-[#FAEEDA] px-3 py-2 text-[12.5px] text-[#5C3B00]" role="alert" data-testid="faixa-salario-minimo">
      <AlertTriangle size={13} className="inline -mt-0.5 mr-1" aria-hidden />
      {semValor
        ? <>Salário mínimo não cadastrado no sistema — a insalubridade fica <b>a confirmar</b> e não entra no custo.</>
        : <>Salário mínimo de {anoHoje} ainda não cadastrado no sistema — a insalubridade está usando o de {anoUsado} (<b>a confirmar</b>).</>}
      <AjudaCampo chave="projetos.mao_obra.padrao.base_insalubridade" rota={ajudaRota} />
    </div>
  )
}
