// Provas do núcleo (Eng. Chefe 30/11), sem rede/banco: `npx tsx nucleo.test.ts`.
//  Teste 1 — a carga grande que não cabe numa rodada termina em VÁRIAS rodadas lendo CADA página UMA vez, sem reler a
//            página 1, avançando o cursor só no fim de cada recurso, alcançando tickets/work_plans e limpando __pagina.
//  Teste 2 — o tipo da ordem (corretiva/preventiva) vem do MAPA EXTERNO dos formulários mesmo quando a rodada retoma
//            direto em `works` sem reler `forms` (o conserto da 2ª revisão).
import { sincronizarNucleo, RECURSOS, paramsExtrasRecurso, migrarCursor, CURSOR_VERSAO, type EstadoCursor, type Pagina, type RegistroExterno } from "./nucleo.ts"

// ---------- Teste 1: carga grande retomável ----------
async function prova15Rodadas(): Promise<string[]> {
  const PAGINAS: Record<string, number> = {}
  for (const r of RECURSOS) PAGINAS[r.recurso] = 5
  PAGINAS["tickets"] = 0        // 404 (opcional)
  PAGINAS["work_plans"] = 3
  let relogio = 0
  const PASSO_MS = 600          // simula o ritmo de 0,6 s por página
  const chamadas: string[] = []
  const buscar = async (recurso: string, page: number): Promise<Pagina> => {
    relogio += PASSO_MS; chamadas.push(`${recurso}#${page}`)
    const total = PAGINAS[recurso] ?? 0
    if (total === 0) return { inexistente: true }
    if (page > total) return { results: [], total_pages: total }
    const base = Date.UTC(2026, 0, 1) + (page * 2) * 3_600_000
    const results = [0, 1].map((i) => ({ id: `${recurso}-p${page}-r${i}`, name: `${recurso} ${page}.${i}`, status: "finished", updated_at: new Date(base + i * 60_000).toISOString() }))
    return { results, total_pages: total }
  }
  const ORC = 1500             // pequeno de propósito: força corte NO MEIO e entre recursos
  let cursor: EstadoCursor = {}
  let rodadas = 0
  const falhas: string[] = []
  const snaps: { retomada: string | null; prox: number | null; cursorDoRetomado: boolean }[] = []
  do {
    const res = await sincronizarNucleo({ cursorInicial: cursor, buscarPagina: buscar, agora: () => relogio, orcamentoMs: ORC, gravarLinhas: async () => {} })
    cursor = res.cursor; rodadas++
    const pag = cursor.__pagina
    snaps.push({ retomada: pag?.recurso ?? null, prox: pag?.proxima_pagina ?? null, cursorDoRetomado: pag ? cursor[pag.recurso] !== undefined : false })
    if (res.status !== "ok") falhas.push(`rodada ${rodadas}: status=${res.status}`)
    if (rodadas > 100) { falhas.push("não convergiu"); break }
  } while (cursor.__pagina)

  const vistas = new Map<string, number>()
  for (const c of chamadas) vistas.set(c, (vistas.get(c) ?? 0) + 1)
  const dup = [...vistas.entries()].filter(([, n]) => n > 1)
  if (dup.length) falhas.push(`páginas relidas: ${dup.map(([k, n]) => `${k}×${n}`).join(", ")}`)
  const esperadas: string[] = []
  for (const r of RECURSOS) { const n = PAGINAS[r.recurso]; if (n === 0) esperadas.push(`${r.recurso}#1`); else for (let p = 1; p <= n; p++) esperadas.push(`${r.recurso}#${p}`) }
  const faltando = esperadas.filter((e) => !vistas.has(e)); if (faltando.length) falhas.push(`páginas não lidas: ${faltando.join(", ")}`)
  const sobra = [...vistas.keys()].filter((k) => !esperadas.includes(k)); if (sobra.length) falhas.push(`páginas inesperadas: ${sobra.join(", ")}`)
  if (!vistas.has("tickets#1")) falhas.push("tickets nunca foi alcançado")
  if (!vistas.has("work_plans#1")) falhas.push("work_plans nunca foi alcançado")
  const meio = snaps.filter((s) => s.retomada && (s.prox ?? 1) > 1)
  if (meio.filter((s) => s.cursorDoRetomado).length) falhas.push("cursor avançou com recurso pela metade")
  if (!meio.length) falhas.push("não exercitou nenhum corte no meio de recurso")
  if (cursor.__pagina) falhas.push("__pagina não foi limpa ao terminar")
  for (const r of RECURSOS) { if (PAGINAS[r.recurso] > 0 && cursor[r.recurso] === undefined) falhas.push(`cursor final ausente para ${r.recurso}`) }
  console.log(`[teste 1] rodadas=${rodadas} leituras=${chamadas.length}/${esperadas.length} cortes-no-meio=${meio.length}`)
  return falhas
}

// ---------- Teste 2: tipo da ordem via mapa externo quando `forms` não é relido ----------
async function provaTipoViaMapaExterno(): Promise<string[]> {
  const falhas: string[] = []
  // ordem do formulário "Manutenção Corretiva" (id F-CORR); o título NÃO revela o tipo
  const workCorr: RegistroExterno = { id: "W-1", form_id: "F-CORR", title: "(2608) FABIO - FAZER PORTA", status: "started", updated_at: "2026-01-02T00:00:00.000Z" }
  // mock: só `works` tem 1 página; os recursos seguintes vêm vazios → a rodada completa e limpa __pagina
  const buscar = async (recurso: string, _page: number): Promise<Pagina> =>
    recurso === "works" ? { results: [workCorr], total_pages: 1 } : { results: [], total_pages: 0 }
  // a rodada começa RETOMANDO em works (sem passar por `forms` nesta rodada)
  const cursorRetoma = (): EstadoCursor => ({ __pagina: { recurso: "works", updated_after: null, proxima_pagina: 1, maior_updated: 0 } })

  // (a) COM o mapa externo → tipo corretiva
  const grav1: Record<string, RegistroExterno[]> = {}
  const r1 = await sincronizarNucleo({ cursorInicial: cursorRetoma(), buscarPagina: buscar, agora: () => 0, orcamentoMs: 120_000,
    gravarLinhas: async (t, l) => { (grav1[t] ??= []).push(...l) }, tiposIniciais: { "F-CORR": "corretiva" } })
  const ordem = (grav1["manut_ordem"] ?? []).find((o) => o.id_externo === "W-1")
  if (!ordem) falhas.push("a ordem W-1 não foi gravada")
  else if (ordem.tipo !== "corretiva") falhas.push(`tipo esperado 'corretiva', veio '${String(ordem.tipo)}'`)
  if (r1.status !== "ok") falhas.push(`status com mapa: ${r1.status}`)
  if (r1.cursor.__pagina) falhas.push("com mapa: __pagina não foi limpa ao terminar")

  // (b) controle: SEM o mapa e sem reler forms → cai em 'outro' (prova que é o mapa que corrige)
  const grav2: Record<string, RegistroExterno[]> = {}
  await sincronizarNucleo({ cursorInicial: cursorRetoma(), buscarPagina: buscar, agora: () => 0, orcamentoMs: 120_000,
    gravarLinhas: async (t, l) => { (grav2[t] ??= []).push(...l) } })
  const semMapa = (grav2["manut_ordem"] ?? []).find((o) => o.id_externo === "W-1")
  if (!semMapa || semMapa.tipo !== "outro") falhas.push(`controle: sem mapa deveria dar 'outro', veio '${String(semMapa?.tipo)}'`)

  console.log(`[teste 2] retoma em works · com mapa → tipo='${String(ordem?.tipo)}' · sem mapa (controle) → tipo='${String(semMapa?.tipo)}'`)
  return falhas
}

// ---------- Teste 3: include_team_works + recarga única de works/form_fills (P0 CEO 30/11) ----------
async function provaTeamWorks(): Promise<string[]> {
  const f: string[] = []
  // (1) include_team_works só em works e form_fills
  for (const r of ["works", "form_fills"]) if (paramsExtrasRecurso(r).include_team_works !== "true") f.push(`${r} deveria levar include_team_works=true`)
  for (const r of ["resource_places", "forms", "account_members", "services", "parts", "attachments", "tickets", "work_plans"]) {
    if ("include_team_works" in paramsExtrasRecurso(r)) f.push(`${r} NÃO deveria levar include_team_works`)
  }
  // (2) cursor sem __versao perde works/form_fills, ganha __versao=2, preserva os demais, sem mutar a entrada
  const antes: EstadoCursor = { resource_places: "A", works: "B", form_fills: "C", attachments: "D" }
  const dep = migrarCursor(antes)
  if (dep.works !== undefined) f.push("migrarCursor deveria apagar o cursor de works")
  if (dep.form_fills !== undefined) f.push("migrarCursor deveria apagar o cursor de form_fills")
  if (dep.resource_places !== "A" || dep.attachments !== "D") f.push("migrarCursor não deveria mexer nos demais recursos")
  if (dep.__versao !== CURSOR_VERSAO) f.push("migrarCursor deveria gravar __versao=2")
  if (antes.works !== "B") f.push("migrarCursor não deve mutar o cursor de entrada (imutável)")
  // (3) __pagina de works é apagada; __pagina de outro recurso fica
  if (migrarCursor({ __pagina: { recurso: "works", updated_after: null, proxima_pagina: 3, maior_updated: 0 } }).__pagina) f.push("migrarCursor deveria apagar __pagina que aponta para works")
  const pagAnexo = migrarCursor({ __pagina: { recurso: "attachments", updated_after: null, proxima_pagina: 2, maior_updated: 0 } })
  if (pagAnexo.__pagina?.recurso !== "attachments") f.push("migrarCursor NÃO deveria apagar __pagina de attachments")
  // (4) cursor já na versão 2 fica intacto (não reseta de novo)
  const dep2 = migrarCursor({ works: "X", form_fills: "Y", __versao: CURSOR_VERSAO })
  if (dep2.works !== "X" || dep2.form_fills !== "Y") f.push("migrarCursor não deve resetar um cursor já na versão 2")
  console.log(`[teste 3] include_team_works só em works/form_fills · migrarCursor reseta works/form_fills e sobe __versao=${CURSOR_VERSAO} · v2 intacto`)
  return f
}

async function main() {
  const falhas = [...(await prova15Rodadas()), ...(await provaTipoViaMapaExterno()), ...(await provaTeamWorks())]
  if (falhas.length) { console.error("FALHOU:\n - " + falhas.join("\n - ")); process.exit(1) }
  console.log("OK — retomada por página 1×, cursor só no fim, tickets/work_plans alcançados, tipo via mapa externo, __pagina limpa.")
}
main().catch((e) => { console.error(e); process.exit(1) })
