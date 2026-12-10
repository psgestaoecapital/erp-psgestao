#!/usr/bin/env tsx
// P0 inanição 2 (Eng. Chefe 09/12 22:47Z): qual é a última migration CRÍTICA da main?
//
// O estado_main (fila-merge.sh, via revisada) libera a migration CRÍTICA quando já existe um @pos-migration VERDE cujo
// head contém a "última migration da main". Mas a migration ADITIVA (via rápida, Mundo 1) entra SEM esperar o @pos, por
// desenho — então cada aditiva com migration mudava a "última migration" e a crítica voltava a esperar um @pos novo
// (20–30 min). Caso real: @pos verde 22:40Z; a #8285 (crítica autorizada, 1ª da ordem, esperando desde 20:42Z) devia
// sair e às 22:47Z a fila publicou a #8313 (aditiva, migration 20261211170045) na frente — a #8285 voltou para o fim da
// espera. A régua certa é a última migration CRÍTICA: é ela que o @pos precisa ter julgado.
//
// Puro e testado (gate check-fila-inanicao-aditiva.ts). Usa os MESMOS classificadores que a fila aplica à PR, na mesma
// ordem (ver classificar-fila-criticas.ts → classificar): 1) soCatalogo (só catálogo de ajuda/metadado) → aditiva;
// 2) migracaoCriticidade (conteúdo) → crítica ou aditiva. VIÉS DE SEGURANÇA: arquivo .sql vazio/ilegível, commit sem
// arquivo legível (só remoção, sem pai no clone raso) ou com arquivos demais → CRÍTICA.
//
// Entrada (JSON, arquivo no argv[2] ou stdin): [{ sha, arquivos: [{ nome, sql }], ilegivel? }], do MAIS NOVO para o mais
// antigo (ordem do `git log`). Saída (JSON): { sha, indice, motivo } — sha = 1º commit com migration crítica; null se
// nenhum no limite (a fila então usa a última migration qualquer, como antes — fail-closed).
import { existsSync, readFileSync } from 'node:fs'
import { soCatalogo } from './migracao-catalogo'
import { migracaoCriticidade } from './migracao-criticidade'

export type ArquivoMig = { nome: string; sql: string | null }
export type CommitMig = { sha: string; arquivos: ArquivoMig[]; ilegivel?: boolean }
export type Resultado = { sha: string | null; indice: number; motivo: string }

// Mesma ordem da fila para a PR (classificar-fila-criticas.ts): catálogo primeiro, depois o conteúdo.
export function arquivoCritico(a: ArquivoMig): { critica: boolean; motivo: string } {
  const sql = typeof a.sql === 'string' ? a.sql : ''
  if (!sql.trim()) return { critica: true, motivo: `migration vazia ou ilegível (${a.nome}) — na dúvida, crítica` }
  if (soCatalogo(sql).catalogo) return { critica: false, motivo: `só catálogo de ajuda/metadado (${a.nome})` }
  const c = migracaoCriticidade(sql, a.nome)
  return { critica: c.critica, motivo: c.motivo }
}

export function commitCritico(c: CommitMig): { critica: boolean; motivo: string } {
  if (c.ilegivel) return { critica: true, motivo: 'commit ilegível (sem pai no clone ou arquivos demais) — na dúvida, crítica' }
  const arquivos = Array.isArray(c.arquivos) ? c.arquivos : []
  if (arquivos.length === 0) return { critica: true, motivo: 'commit toca supabase/migrations sem arquivo legível (remoção?) — na dúvida, crítica' }
  const sqls = arquivos.filter((a) => /\.sql$/i.test(a?.nome ?? ''))
  // só arquivo que não é migration (README etc.) na pasta: não é commit de migration
  if (sqls.length === 0) return { critica: false, motivo: 'nenhum .sql (só arquivo auxiliar da pasta)' }
  for (const a of sqls) {
    const r = arquivoCritico(a)
    if (r.critica) return r
  }
  return { critica: false, motivo: `${sqls.length} migration(s) aditiva(s)` }
}

export function ultimaMigrationCritica(commits: CommitMig[]): Resultado {
  if (!Array.isArray(commits)) return { sha: null, indice: -1, motivo: 'entrada ilegível' }
  for (let i = 0; i < commits.length; i++) {
    const c = commits[i]
    // item sem sha válido: não dá para pular (podia ser a crítica) → sem resposta = fila usa a régua antiga (fail-closed)
    if (!c || typeof c.sha !== 'string' || !/^[0-9a-f]{7,40}$/i.test(c.sha)) return { sha: null, indice: -1, motivo: `item ${i} sem sha válido` }
    const r = commitCritico(c)
    if (r.critica) return { sha: c.sha, indice: i, motivo: r.motivo }
  }
  return { sha: null, indice: -1, motivo: `nenhuma migration crítica nos ${commits.length} commit(s) lidos` }
}

if (process.argv[1] && /\/ultima-migration-critica\.ts$/.test(process.argv[1])) {
  const arg = process.argv[2]
  let entrada: unknown = null
  try { entrada = JSON.parse(arg && existsSync(arg) ? readFileSync(arg, 'utf8') : readFileSync(0, 'utf8')) } catch { entrada = null }
  process.stdout.write(JSON.stringify(ultimaMigrationCritica(entrada as CommitMig[])))
}
