// Gate (pedido Jordana) — Oficina: cadastro de veículos do cliente (reusa erp_frota/erp_unidade), criação automática
// pela OS, tela Veículos, picker na OS e consulta de placa gratuita (edge, provedor trocável, cache, desligável).
// Checagem estática (sem rede/banco). Não toca fiscal/financeiro; não altera fn_os_destino_financeiro.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const raiz = join(__dirname, '..', '..')
const migDir = join(raiz, 'supabase', 'migrations')
const migNome = readdirSync(migDir).find((f) => f.endsWith('_oficina_veiculos_cliente.sql'))
ok(!!migNome, 'migration oficina_veiculos_cliente existe')
const mig = migNome ? readFileSync(join(migDir, migNome), 'utf8') : ''

// colunas aditivas no veículo + toggle + cache
for (const col of ['versao', 'motor', 'combustivel', 'cor', 'ano_modelo', 'fonte_dado', 'consulta_em', 'consulta_resposta'])
  ok(new RegExp(`ALTER TABLE public\\.erp_unidade ADD COLUMN IF NOT EXISTS ${col}\\b`).test(mig), `erp_unidade += ${col}`)
ok(/ALTER TABLE public\.erp_oficina_parametros ADD COLUMN IF NOT EXISTS consulta_placa_ativa boolean DEFAULT false/.test(mig), 'toggle consulta_placa_ativa (desligada por padrão)')
ok(/CREATE TABLE IF NOT EXISTS public\.erp_oficina_placa_consulta/.test(mig) && /ENABLE ROW LEVEL SECURITY/.test(mig) && /REVOKE ALL ON public\.erp_oficina_placa_consulta FROM anon/.test(mig), 'cache de placa com RLS + REVOKE anon')

// (1) criação automática pela OS (trigger) + não move placa de outro cliente
ok(/CREATE TRIGGER trg_oficina_os_auto_veiculo[\s\S]*ON public\.erp_os/.test(mig), 'trigger de auto-criação na OS')
ok(/RETURNS trigger[\s\S]*?REVOKE ALL ON FUNCTION public\.fn_oficina_os_auto_veiculo\(\) FROM PUBLIC, anon/.test(mig), 'fn_oficina_os_auto_veiculo · REVOKE anon')
ok(/f\.cliente_id <> NEW\.cliente_id[\s\S]*?RETURN NEW/.test(mig), 'placa em outro cliente → não move (sai sem criar)')
ok(/public\.fn_placa_mercosul\(NEW\.placa\)/.test(mig), 'normaliza a placa (fn_placa_mercosul)')

// funções CRUD + conflito + cache: SECURITY DEFINER + guarda + REVOKE anon + GRANT
for (const fn of ['fn_oficina_veiculos_cliente_listar', 'fn_oficina_veiculo_salvar', 'fn_oficina_veiculo_inativar', 'fn_oficina_veiculo_historico_os', 'fn_oficina_veiculo_importar_sugestoes', 'fn_oficina_placa_status', 'fn_oficina_placa_consulta_ler', 'fn_oficina_placa_consulta_gravar']) {
  ok(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\(`).test(mig), `define ${fn}`)
  ok(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`).test(mig), `${fn} · REVOKE anon`)
}
ok((mig.match(/PERFORM public\.fn__guarda_empresa/g) || []).length >= 7, 'guarda de empresa nas funções')
ok(/placa_outro_cliente/.test(mig), 'salvar recusa placa de outro cliente')
ok(/interval '30 days'/.test(mig), 'cache por 30 dias')

// não altera a regra de destino financeiro
ok(!/CREATE OR REPLACE FUNCTION public\.fn_os_destino_financeiro\(/.test(mig), 'não altera fn_os_destino_financeiro')
// menu + system_screens (RD-96)
ok(/INSERT INTO public\.module_catalog[\s\S]*?'oficina_veiculos'[\s\S]*?'\/dashboard\/oficina\/veiculos'/.test(mig), 'módulo no menu (module_catalog)')
ok(/INSERT INTO public\.system_screens[\s\S]*?'\/dashboard\/oficina\/veiculos'/.test(mig), 'tela em system_screens')
ok(mig.includes("'oficina.veic.placa'") && mig.includes("'oficina.os.veiculo'"), 'ajuda "?" semeada')

// edge function: nunca bloqueia, sem dado de proprietário, chave em segredo, cache
const edgePath = join(raiz, 'supabase', 'functions', 'oficina-consulta-placa', 'index.ts')
ok(existsSync(edgePath), 'edge function oficina-consulta-placa existe')
const edge = existsSync(edgePath) ? readFileSync(edgePath, 'utf8') : ''
ok(/manual: true/.test(edge) && /sem_provedor/.test(edge), 'nunca bloqueia — sem provedor/falha → manual')
ok(/AbortController/.test(edge) && /4000/.test(edge), 'timeout curto')
ok(/function soVeiculo/.test(edge) && /marca: g\(/.test(edge) && /modelo: g\(/.test(edge) && !/\b(proprietario|nome_proprietario|cpf_proprietario)\s*:/.test(edge), 'só dados do veículo (sem proprietário)')
ok(/Deno\.env\.get\("PLACA_PROVEDOR_KEY"\)/.test(edge), 'chave do provedor em segredo do servidor')
ok(/fn_oficina_placa_consulta_ler/.test(edge) && /fn_oficina_placa_consulta_gravar/.test(edge), 'usa o cache do banco')
const cfg = readFileSync(join(raiz, 'supabase', 'config.toml'), 'utf8')
ok(/\[functions\.oficina-consulta-placa\][\s\S]*?verify_jwt = true/.test(cfg), 'config.toml: verify_jwt=true')

// front: tela Veículos + picker na OS + aviso de outro cliente
const tela = readFileSync(join(raiz, 'src', 'app', 'dashboard', 'oficina', 'veiculos', 'page.tsx'), 'utf8')
ok(/rpc\('fn_oficina_veiculos_cliente_listar'/.test(tela) && /rpc\('fn_oficina_veiculo_salvar'/.test(tela), 'tela Veículos usa as RPCs')
ok(/functions\.invoke\('oficina-consulta-placa'/.test(tela), 'tela chama a consulta de placa (edge)')
ok(tela.includes('oficina.veic.placa') && tela.includes('oficina.veic.importar') && /AjudaCampo/.test(tela), 'tela com "?" (RD-95)')
const osp = readFileSync(join(raiz, 'src', 'app', 'dashboard', 'os', 'page.tsx'), 'utf8')
ok(osp.includes('data-testid="os-nova-veiculo-lista"'), 'OS: lista de veículos do cliente (picker)')
ok(osp.includes('data-testid="os-nova-placa-aviso"') && /rpc\('fn_oficina_placa_status'/.test(osp), 'OS: aviso de placa em outro cliente')

if (falhas) { console.error(`\n✗ check-oficina-veiculos: ${falhas} falha(s)`); process.exit(1) }
console.log('\n✓ check-oficina-veiculos — veículo do cliente + auto-criação na OS + tela + picker + consulta de placa.')
