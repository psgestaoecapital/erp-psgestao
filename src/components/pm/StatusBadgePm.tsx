// P&M · tela 101 · req 4b99c6da — SELO DE SITUAÇÃO no vocabulário único da P&M.
// Problema de mercado que estamos evitando: "situações duplicadas e nomes diferentes" — cada tela montava o
// próprio mapa de status cru (em_producao/enviada/nao_iniciada/virou_job…) com rótulos, ordem e cores próprios.
// Este selo é o jeito ÚNICO de a P&M exibir uma situação: recebe o status cru e resolve rótulo + cor por
// statusPm() (que espelha 1:1 a função canônica do banco fn_pm_status_canonico).
//
// RD-106: não decide cor em hex. O TOM semântico de statusPm (neutro/info/atencao/sucesso/erro) vira token
// var(--ps-*) aqui, com fundo em color-mix leve (mesmo idioma dos selos já publicados no de-hex da P&M).
'use client'
import { etapaJobPm, statusPm, type TomStatus } from '@/lib/pmStatus'

// Tom → par (fundo leve, cor do texto) só com tokens --ps-*. Nenhum hex cravado (RD-106).
const TOM_TOKEN: Record<TomStatus, { bg: string; fg: string }> = {
  neutro:  { bg: 'color-mix(in srgb, var(--ps-texto) 8%, transparent)',     fg: 'var(--ps-texto-suave)' },
  info:    { bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)', fg: 'var(--ps-destaque)' },
  atencao: { bg: 'color-mix(in srgb, var(--ps-amarelo) 22%, transparent)',  fg: 'var(--ps-texto)' },
  sucesso: { bg: 'color-mix(in srgb, var(--ps-verde) 14%, transparent)',    fg: 'var(--ps-verde)' },
  erro:    { bg: 'color-mix(in srgb, var(--ps-vermelho) 14%, transparent)', fg: 'var(--ps-vermelho)' },
}

/**
 * Selo de situação da P&M. Mostra SEMPRE o rótulo canônico (o mesmo em toda a P&M) e a cor do tom.
 * @param status status cru vindo do banco (ex.: 'em_producao', 'virou_job').
 */
export function StatusBadgePm({ status, testId, vocab = 'geral' }: { status: string | null | undefined; testId?: string; vocab?: 'geral' | 'job' }) {
  // chamado #14616: no JOB o selo usa as etapas próprias (Não iniciado · Em produção · Em aprovação · Concluído · Publicado)
  const j = vocab === 'job' ? etapaJobPm(status) : null
  const s = statusPm(status)
  const rotulo = j ? j.rotulo : s.rotulo
  const t = TOM_TOKEN[j ? j.tom : s.tom]
  return (
    <span
      className="rounded-full px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold"
      style={{ background: t.bg, color: t.fg }}
      data-testid={testId ?? 'pm-status-badge'}
      data-status={j ? j.etapa : s.canonico}
    >
      {rotulo}
    </span>
  )
}
