/**
 * RTC (Reforma Tributária) · regime de apuração do IBS/CBS na NF-e/NFC-e.
 * Fase F2 — fatia 1 (pré-requisito). Ordem do CEO/Eng. Chefe de 03/12: as NTs entram em
 * PRODUÇÃO na SEFAZ em 14/12/2026.
 *
 * Base documental:
 *   - F1 · levantamento: docs/fiscal/RTC_14-12-2026.md (PR #7594).
 *   - NT 2026.005 v1.01 (Simples Nacional na NF-e/NFC-e), leiaute oficial SVRS.
 *
 * POR QUE ESTE MÓDULO (F1 seção 4, item 1 — "sem isto, nada do resto é confiável"):
 *   O emissor deriva hoje "é Simples" de companies.regime_tributario por
 *   String(...).toLowerCase().includes('simples') (src/lib/fiscal/nfe-builder.ts, ~l.130).
 *   Esse texto é LIVRE e está SUJO em produção: convivem 'simples_nacional', 'simples' e
 *   'Simples Nacional' (prova RD-38, companies em 03/12: 17 + 1 + 1), além de 'lucro_presumido',
 *   'lucro_real', 'pessoa_fisica' e vazio. 5 das 6 empresas que emitem NF-e são do Simples —
 *   então a NT 2026.005 é a de maior impacto, e mapear o CRT "na unha" por igualdade literal
 *   emitiria com regime errado. A normalização testada mora aqui, num só lugar.
 *
 * ESCOPO DESTA FATIA (regra certa e estável — não depende do texto ainda não confirmado da NT):
 *   - normalizar regime_tributario (texto sujo) → regime canônico;
 *   - derivar o CRT (1,2,3,4). O MEI (CRT 4) NÃO é derivável do texto do regime (lacuna de
 *     cadastro apontada na F1 seção 2, conclusão 3) → entra por flag explícita do chamador;
 *   - decidir QUAL grupo de IBS/CBS a nota informa: 'gTribSN' (Simples que recolhe pelo DAS),
 *     'gIBSCBS' (regime regular / optante fora do DAS) ou 'nenhum' (MEI).
 *
 * FORA DESTA FATIA (próxima PR — precisa do texto OFICIAL da NT; a F1 registra divergência nas
 * fontes secundárias sobre o VALOR de tpRegimeIBSCBS por CRT, então não se crava aqui):
 *   - o valor numérico de tpRegimeIBSCBS (C21a, enum 1..4) e de cAtivSN (I17d);
 *   - a montagem dos subgrupos gIBSSN/gCBSSN por item e dos totais vIBSSN/vCBSSN;
 *   - o vínculo nota × pagamento (NT 2026.006) e o valor líquido vProdLiq/vProdLiqTot (NT 2026.008).
 *
 * Módulo PURO (sem I/O, sem banco): não lê companies nem muda cadastro. A ligação ao emissor
 * (e a origem do dado de CRT/MEI em cadastro) é decisão do Eng. Chefe e fica para a fatia seguinte;
 * esta PR não altera nenhum caminho de emissão hoje (zero regressão).
 */

/** Regime tributário canônico, depois de normalizar o texto livre de companies.regime_tributario. */
export type RegimeCanonico =
  | 'simples_nacional'
  | 'lucro_presumido'
  | 'lucro_real'
  | 'pessoa_fisica'
  | 'desconhecido'

/**
 * CRT — Código de Regime Tributário do leiaute da NF-e.
 *   1 = Simples Nacional
 *   2 = Simples Nacional, excesso de sublimite de receita bruta
 *   3 = Regime Normal (Lucro Presumido/Real; e PF emitente)
 *   4 = Simples Nacional - MEI  (NT 2026.005: NÃO informa grupo IBS/CBS)
 */
export type CRT = 1 | 2 | 3 | 4

/** Grupo de IBS/CBS que a nota informa, conforme a NT 2026.005. */
export type GrupoIbsCbs = 'gTribSN' | 'gIBSCBS' | 'nenhum'

const semAcento = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '')

/**
 * Normaliza o texto livre de companies.regime_tributario para um regime canônico.
 * Tolerante a acento, caixa, espaços repetidos e às variantes vistas em produção
 * ('simples_nacional' | 'simples' | 'Simples Nacional'). Vazio/desconhecido → 'desconhecido'.
 */
export function normalizarRegimeTributario(texto: string | null | undefined): RegimeCanonico {
  const t = semAcento(String(texto ?? ''))
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
  if (!t) return 'desconhecido'
  if (t.includes('simples')) return 'simples_nacional'
  if (t.includes('presumido')) return 'lucro_presumido'
  if (t.includes('real')) return 'lucro_real'
  if (t.includes('fisica') || t === 'pf') return 'pessoa_fisica'
  return 'desconhecido'
}

export interface DadosCRT {
  /**
   * MEI (CRT 4). NÃO se distingue do Simples comum pelo texto do regime (F1 seção 2, conclusão 3):
   * vem explicitamente do cadastro. Enquanto não houver o dado de cadastro, o chamador deixa
   * `undefined`/`false` e a empresa é tratada como Simples comum (CRT 1/2).
   */
  mei?: boolean
  /** Simples que excedeu o sublimite de receita bruta → CRT 2. */
  excedeuSublimite?: boolean
}

/**
 * Deriva o CRT a partir do regime canônico. Lucro Presumido, Lucro Real, PF e 'desconhecido'
 * emitem no Regime Normal (CRT 3) — é o comportamento seguro (não assume Simples sem prova).
 */
export function crtDoRegime(regime: RegimeCanonico, dados: DadosCRT = {}): CRT {
  if (regime === 'simples_nacional') {
    if (dados.mei) return 4
    if (dados.excedeuSublimite) return 2
    return 1
  }
  return 3
}

export interface DadosGrupo {
  crt: CRT
  /**
   * Simples que OPTOU por recolher o IBS/CBS pelo regime regular (fora do DAS) → usa os grupos
   * normais (gIBSCBS) e NÃO informa gTribSN. Default (false): recolhe tudo pelo DAS → gTribSN.
   */
  optouRegimeRegular?: boolean
}

/**
 * Decide qual grupo de IBS/CBS a nota informa (NT 2026.005):
 *   - MEI (CRT 4)                              → 'nenhum' (não informa grupo IBS/CBS);
 *   - Simples (CRT 1/2) recolhendo pelo DAS    → 'gTribSN';
 *   - Simples (CRT 1/2) optante regime regular → 'gIBSCBS';
 *   - Regime Normal (CRT 3)                    → 'gIBSCBS'.
 */
export function grupoIbsCbsDaNota({ crt, optouRegimeRegular }: DadosGrupo): GrupoIbsCbs {
  if (crt === 4) return 'nenhum'
  if (crt === 1 || crt === 2) return optouRegimeRegular ? 'gIBSCBS' : 'gTribSN'
  return 'gIBSCBS'
}
