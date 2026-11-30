// IND 02 (CEO 30/11) — Kit BI PS. Barrel do kit: todo BI compõe estes blocos para nascer rico e uniforme.
// Extraído do BI Comercial (padrão-ouro), RD-106. Novos blocos (filtro, diagnóstico, abas, gráfico, ranking,
// metas) entram aqui conforme as PRs da Fase 0.
export { CabecalhoBI, type CabecalhoBIProps } from './CabecalhoBI'
export { FaixaKpiBI, type FaixaKpiBIProps } from './FaixaKpiBI'
export { FiltroEscopoBI, type FiltroEscopoBIProps, type FiltroExtraBI } from './FiltroEscopoBI'
export { DiagnosticoBI, type DiagnosticoBIProps } from './DiagnosticoBI'
export { AbasBI, type AbasBIProps, type AbaBI } from './AbasBI'
export { CardGraficoBI, type CardGraficoBIProps, type TipoGraficoBI, type SerieBI } from './CardGraficoBI'
export { TabelaRankingBI, type TabelaRankingBIProps, type ColunaRankingBI } from './TabelaRankingBI'
export { MetasBI, type MetasBIProps, type MetaBI } from './MetasBI'
export { type ComparativoBI, type KpiBI } from './tipos'
export {
  avaliarDiagnostico, diagnosticoVazio,
  type RegraDiagnostico, type ResultadoDiagnostico, type ColunaDiagnostico,
} from '@/lib/bi/motorDiagnostico'
export {
  PERIODOS_BI, intervaloDe, isoDia, lerEscopoSalvo, salvarEscopo,
  type PeriodoBI, type EscopoEscolha,
} from '@/lib/bi/escopo'
