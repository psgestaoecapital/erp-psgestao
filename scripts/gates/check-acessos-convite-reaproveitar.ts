// Gate · chamado #14622 (agência piloto) — convite duplicado em Admin › Acessos. Sem rede.
// Regra: um convite PENDENTE por empresa + e-mail (sem diferenciar maiúsculas). Convidar de novo reaproveita o pendente
// (renova validade, atualiza áreas/função/código e reenvia) e devolve acao 'convite_reenviado'; a migration não apaga
// nada e só cria o índice único se não houver repetidos; a lista de convites recarrega logo após adicionar.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const nome = readdirSync('supabase/migrations').find((f) => f.endsWith('_acessos_convite_reaproveitar.sql'))
ok(!!nome, 'existe a migration *_acessos_convite_reaproveitar.sql')
const mig = readFileSync(`supabase/migrations/${nome}`, 'utf8')
const codigo = mig.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

ok(/lower\(btrim\(email\)\) = v_email/.test(codigo) && /COALESCE\(is_used, false\) = false AND used_at IS NULL AND cancelado_em IS NULL/.test(codigo),
  'procura o convite pendente da mesma empresa + e-mail (sem maiúsculas), não usado e não cancelado')
ok(/pg_advisory_xact_lock\(hashtextextended\('convite:'/.test(codigo), 'trava por empresa + e-mail contra dois cliques simultâneos')
ok(/expires_at = now\(\) \+ interval '14 days'/.test(codigo) && /areas_liberadas = p_areas/.test(codigo) && /papel_slug = NULLIF/.test(codigo) && /vendedor_codigo = NULLIF/.test(codigo),
  'reaproveita: renova validade e atualiza áreas/função/código')
ok(/'convite_reenviado'/.test(codigo) && /'ACESSO_CONVITE_REENVIADO'/.test(codigo), "devolve acao 'convite_reenviado' e deixa trilha no audit")
ok(/v_code \|\| '-r' \|\|/.test(codigo), 'reenvio usa chave de idempotência nova (o e-mail sai de novo)')
ok(!/\bDELETE\s+FROM\s+(public\.)?invites\b/i.test(codigo) && !/UPDATE\s+(public\.)?invites\s+SET\s+cancelado_em/i.test(codigo), 'a migration não apaga nem cancela convite existente')
ok(/IF v_dup = 0 THEN\s+CREATE UNIQUE INDEX IF NOT EXISTS uq_invites_pendente_empresa_email/.test(codigo), 'índice único parcial só quando não há repetidos')
ok(/REVOKE ALL ON FUNCTION public\.fn_acessos_convidar_pessoa\(uuid, text, text, text\[\], text, uuid\[\], jsonb, text, text, text, text\) FROM PUBLIC, anon;/.test(codigo),
  'função continua fechada a anônimo')
ok(/fn_acessos_pode_gerir\(p_company_id\)/.test(codigo) && /Nível não permitido \(sem escalação para admin\)/.test(codigo), 'guardas originais mantidas (gerir + sem escalação)')

const tela = readFileSync('src/app/dashboard/admin/acessos/page.tsx', 'utf8')
ok(/res\.acao === "convite_reenviado"/.test(tela), 'tela explica o reaproveitamento')
const iConv = tela.indexOf('const reenviado = res.acao === "convite_reenviado"')
ok(iConv > 0 && tela.slice(iConv, iConv + 1800).includes('onReload();'), 'lista de convites recarrega logo após adicionar por convite')

if (falhas) { console.error(`\ncheck-acessos-convite-reaproveitar: ${falhas} falha(s)`); process.exit(1) }
console.log('\nConvite sem duplicar: ok')
