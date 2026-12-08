// Main verde = deploy-migrations + gates (push na main) + @pos verdes no MESMO commit (Eng. Chefe 08/12).
// Espelho puro de public.fn_dev_main_teste_set (migration *_conserto_main_gates_painel.sql): o gate check-main-verde-tres-partes.ts prova
// esta regra e confere que a função do banco tem as mesmas cláusulas. A tela lê a parte vermelha pelo prefixo do motivo.

export type ParteMain = 'deploy' | 'gates' | 'pos'
export type EstadoParte = 'success' | 'failure' | 'skipped' | 'cancelled'
export type InfoParte = { estado: EstadoParte; motivo?: string | null; sha?: string | null }
export type Partes = Partial<Record<ParteMain, InfoParte>>
export type EstadoMain = { verde: boolean | null; motivo: string | null }

export const ORDEM_PARTES: ParteMain[] = ['deploy', 'gates', 'pos']
const PREFIXO: Record<ParteMain, string> = { deploy: 'deploy: ', gates: 'gates: ', pos: '@pos: ' }

/** Aplica o informe de UMA parte sobre as partes já conhecidas e devolve as partes novas + a cor da main. */
export function informarParte(partes: Partes, anterior: EstadoMain, parte: ParteMain, info: InfoParte): { partes: Partes; main: EstadoMain } {
  if (info.estado === 'cancelled') return { partes, main: anterior } // cancelado não é vermelho nem verde
  const novas: Partes = { ...partes, [parte]: info }
  return { partes: novas, main: combinarMain(novas, anterior) }
}

export function combinarMain(partes: Partes, anterior: EstadoMain): EstadoMain {
  let ok = 0
  for (const p of ORDEM_PARTES) {
    const x = partes[p]
    if (x && (x.estado === 'failure' || x.estado === 'skipped')) {
      const padrao = x.estado === 'skipped' ? 'pulado (o deploy das migrations falhou)' : 'falhou'
      return { verde: false, motivo: PREFIXO[p] + (x.motivo?.trim() || padrao) }
    }
    if (x?.estado === 'success') ok++
  }
  const shas = new Set(ORDEM_PARTES.map((p) => partes[p]?.sha).filter((s): s is string => !!s))
  if (ok === 3 && shas.size <= 1) return { verde: true, motivo: null }
  return anterior // commit novo ainda rodando: mantém a cor e o motivo
}

/** Qual parte deixou a main vermelha, pelo prefixo do motivo gravado (spec_falha). Motivo antigo sem prefixo = @pos. */
export function parteDoMotivo(motivo: string | null | undefined): ParteMain | null {
  if (!motivo) return null
  if (motivo.startsWith(PREFIXO.deploy)) return 'deploy'
  if (motivo.startsWith(PREFIXO.gates)) return 'gates'
  return 'pos'
}

export function rotuloParte(p: ParteMain | null): string | null {
  return p === 'deploy' ? 'deploy das migrations' : p === 'gates' ? 'gates' : p === 'pos' ? '@pos' : null
}
