// Gate · App do vendedor sem tela em branco (P0 CEO 02/12, PR 2) — sem rede.
// Protege os invariantes do "nenhuma tela em branco no modo vendedor": o banco devolve a posição do vendedor e
// anonimiza os outros, e as telas tratam o modo vendedor (texto, ranking, metas, admin) em vez de ficar em branco.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const ler = (p: string): string => { try { return readFileSync(join(ROOT, p), 'utf8') } catch { return '' } }

function migracaoAppVendedor(): string {
  const dir = join(ROOT, 'supabase', 'migrations')
  try {
    const f = readdirSync(dir).filter((x) => x.endsWith('_comercial_app_vendedor.sql')).sort().pop()
    return f ? readFileSync(join(dir, f), 'utf8') : ''
  } catch { return '' }
}

// Conferência do BANCO (pura/testável): o ranking no modo vendedor devolve a própria posição e anonimiza os outros.
export function conferirBanco(sql: string): string[] {
  const f: string[] = []
  if (!sql) return ['migration _comercial_app_vendedor.sql não encontrada']
  const semComentario = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
  // ranking aceita 'vendedor' (não só 'lider')
  if (!/NOT IN \(\s*'lider',\s*'vendedor'\s*\)/i.test(semComentario))
    f.push('fn_bi_comercial_ranking_pontuacao não passou a aceitar o modo vendedor (guarda ainda só lider)')
  // devolve a posição do vendedor e o motivo quando está fora
  if (!/'minha_posicao'/.test(semComentario)) f.push('ranking do vendedor sem minha_posicao')
  if (!/'fora_do_ranking'/.test(semComentario)) f.push('ranking do vendedor sem fora_do_ranking (estado vazio honesto)')
  // anonimiza os outros: rótulo "Vendedor A/B.." e faixa, SEM nome do colega
  if (!/'rotulo',\s*'Vendedor '/.test(semComentario)) f.push("ranking do vendedor não anonimiza os outros ('Vendedor A, B…')")
  if (!/'faixa'/.test(semComentario)) f.push('ranking do vendedor sem faixa para os outros')
  // referência da empresa (agregado, sem identidade) + admin (prévia, lista sem usuário)
  if (!/FUNCTION public\.fn_bi_comercial_referencia_empresa/i.test(semComentario)) f.push('sem fn_bi_comercial_referencia_empresa')
  if (!/FUNCTION public\.fn_com_vendedor_acesso_previa/i.test(semComentario)) f.push('sem fn_com_vendedor_acesso_previa (prévia do que o vendedor vai ver)')
  if (!/'sem_usuario_com_venda'/.test(semComentario)) f.push('fn_com_vendedor_acesso_listar sem o bloco sem_usuario_com_venda')
  // equipe usa o nome da MV como fallback (sai "CARINE", não "Vendedor 80012")
  if (!/mv_nome/i.test(semComentario) || !/vendedor_nome/i.test(semComentario)) f.push('fn_com_equipe não usa o vendedor_nome da MV como fallback de nome')
  return f
}

// Conferência das TELAS: cada uma trata o modo vendedor (nada de tela em branco).
function conferirTelas(): void {
  const rk = ler('src/app/dashboard/comercial/meu-painel/AbaRanking.tsx')
  ok(/escopo === 'vendedor'/.test(rk) && /RankingVendedor/.test(rk), 'AbaRanking: renderiza a visão do vendedor (RankingVendedor) quando escopo=vendedor')
  ok(/minha_posicao/.test(rk) && /fora_do_ranking/.test(rk), 'AbaRanking: mostra a posição do vendedor ou o motivo de estar fora (sem tela em branco)')

  const pg = ler('src/app/dashboard/comercial/meu-painel/page.tsx')
  ok(/Como você está vendendo/.test(pg), "meu-painel: título do modo vendedor ('Como você está vendendo')")
  ok(/modo === 'vendedor'/.test(pg), 'meu-painel: trata base.modo vendedor (esconde seletor/aba Vendedores de um código só)')

  const mt = ler('src/app/dashboard/comercial/meu-painel/MetasV7.tsx')
  ok(/ainda não foi definida pelo gestor/.test(mt), 'Metas: mensagem honesta ao vendedor quando não há meta cadastrada')

  const adm = ler('src/app/dashboard/admin/vendedores/page.tsx')
  ok(/sem_usuario_com_venda/.test(adm), 'Admin Vendedores: lista os códigos com venda e sem usuário')
  ok(/fn_com_vendedor_acesso_previa/.test(adm), 'Admin Vendedores: prévia do que o vendedor vai ver ao vincular')
}

function autoteste(): void {
  const bom = `
    CREATE OR REPLACE FUNCTION public.fn_bi_comercial_ranking_pontuacao() AS $x$
      IF COALESCE(v_modo,'sem_acesso') NOT IN ('lider', 'vendedor') THEN NULL; END IF;
      'minha_posicao', x, 'fora_do_ranking', y, 'rotulo', 'Vendedor ' || z, 'faixa', w $x$;
    CREATE OR REPLACE FUNCTION public.fn_bi_comercial_referencia_empresa() AS $y$ 1 $y$;
    CREATE OR REPLACE FUNCTION public.fn_com_vendedor_acesso_previa() AS $z$ 'sem_usuario_com_venda' $z$;
    WITH mv_nome AS (SELECT vendedor_nome) SELECT 1;`
  if (conferirBanco(bom).length) { console.error('✗ autoteste: SQL bom reprovou — ' + conferirBanco(bom).join('; ')); process.exit(1) }
  const ruim = bom.replace("NOT IN ('lider', 'vendedor')", "<> 'lider'")
  if (!conferirBanco(ruim).some((x) => /aceitar o modo vendedor/.test(x))) { console.error('✗ autoteste: SQL só-lider passou (deveria reprovar)'); process.exit(1) }
}

function main(): void {
  autoteste()
  for (const m of conferirBanco(migracaoAppVendedor())) ok(false, m)
  conferirTelas()
  if (falhas === 0) console.log('✓ check:comercial-app-vendedor — banco anonimiza o ranking do vendedor e as telas tratam o modo vendedor (sem tela em branco).')
  process.exit(falhas === 0 ? 0 : 1)
}

main()
