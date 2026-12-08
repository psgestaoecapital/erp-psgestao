// Folha por pessoa (CEO 07/12) — tipos e leitura da RPC fn_folha_por_pessoa, compartilhados pela aba "Folha por pessoa"
// e pela lista "Pessoas do ponto" (Jornada e Remuneração da competência mais recente). Leitura só pela RPC com a guarda
// fn__pode_ver_folha: nunca select solto em folha_competencia/folha_verba (corte de 1.000 linhas do PostgREST).
import { supabase } from '@/lib/supabase'

export type PessoaFolha = {
  matricula: number; nome: string | null; funcao: string | null; setor: string; funcionario_id: string | null; ficha_conferida: boolean | null
  horas_normais: number; horas_noturnas: number; horas_extras: number; horas_intervalo: number; horas_faltas: number
  horas_faltas_dsr: number; horas_afastadas: number; jornada_cadastro: number | null; horas_pagas: number
  salario_base: number | null; total_proventos: number | null; inss_empregado: number; irrf: number; outros_descontos: number | null
  total_descontos: number | null; liquido: number | null; fgts: number | null; remuneracao: number | null; total_geral: number | null
  encargos_empresa: number | null; custo_total: number | null; custo_hora: number | null
  estimado: boolean; mascarado: boolean; so_recibo: boolean; so_encargos: boolean; sem_horas: boolean; horas_cadastro: boolean
}
export type Totais = {
  pessoas: number; custo_total: number; horas_pagas: number; custo_hora_medio: number | null; salario_base: number
  total_proventos: number; inss_empregado: number; irrf: number; outros_descontos: number; liquido: number; fgts: number
  encargos_empresa: number; n_estimados: number; n_mascarados: number; n_sem_horas: number
}
export type FolhaMes = { ok: boolean; competencia: string | null; competencias: string[]; setores: string[]; pessoas: PessoaFolha[]; totais: Totais }

/** competencia null = a mais recente com dados; setor null = todos. */
export async function carregarFolhaPorPessoa(companyId: string, competencia: string | null, setor: string | null) {
  return supabase.rpc('fn_folha_por_pessoa', { p_company_id: companyId, p_competencia: competencia, p_setor: setor })
}

