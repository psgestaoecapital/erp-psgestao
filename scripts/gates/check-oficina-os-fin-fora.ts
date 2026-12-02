// Gate — OS (oficina): emissão de NF sem financeiro gerado + "Financeiro por fora da OS" + tags/filtro de Financeiro.
// Estático, sem rede. Espelho das travas do modelo "NF fora da OS".
import { readFileSync, readdirSync, existsSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const dir = 'supabase/migrations'
const nome = readdirSync(dir).find((n) => n.endsWith('_oficina_os_financeiro_fora_e_nf_sem_financeiro.sql'))
ok(!!nome, 'migration do financeiro por fora presente')
const mig = nome ? readFileSync(`${dir}/${nome}`, 'utf8') : ''

// (2) tabela espelho de erp_os_nf_fora
ok(/CREATE TABLE IF NOT EXISTS public\.erp_os_fin_fora/.test(mig), 'tabela erp_os_fin_fora')
ok(/os_id\s+uuid PRIMARY KEY REFERENCES public\.erp_os\(id\)/.test(mig), 'os_id PK → erp_os')
ok(/ENABLE ROW LEVEL SECURITY/.test(mig) && /erp_os_fin_fora_ler/.test(mig) && /get_user_company_ids/.test(mig), 'RLS por empresa (SELECT)')
ok(/REVOKE ALL ON TABLE public\.erp_os_fin_fora FROM PUBLIC, anon/.test(mig), 'tabela fechada ao anon')
ok(/GRANT SELECT ON TABLE public\.erp_os_fin_fora TO authenticated/.test(mig), 'authenticated só lê a tabela (escrita via função)')

// (2) marcar/desmarcar — mesmas regras do modelo
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_fin_fora_marcar\(p_os_id uuid, p_dados jsonb\)/.test(mig), 'fn_os_fin_fora_marcar(uuid, jsonb)')
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_fin_fora_desmarcar\(p_os_id uuid\)/.test(mig), 'fn_os_fin_fora_desmarcar(uuid)')
ok((mig.match(/fn_oficina_papel\(v_company\) = 'OFICINA_MECANICO'/g) ?? []).length >= 2, 'papel OFICINA_MECANICO bloqueado em marcar e desmarcar')
ok(/fn_os_estoque_baixar_interno\(p_os_id\)/.test(mig), 'marcar baixa o estoque (baixa única/idempotente)')
ok(/fn_os_snapshot_custo_lucro\(p_os_id, false\)/.test(mig), 'marcar recalcula o painel custo/lucro')
ok(/já tem financeiro gerado/.test(mig), 'marcar recusa OS que já tem financeiro gerado')
ok(/REVOKE ALL ON FUNCTION public\.fn_os_fin_fora_marcar\(uuid, jsonb\) FROM PUBLIC, anon/.test(mig)
   && /REVOKE ALL ON FUNCTION public\.fn_os_fin_fora_desmarcar\(uuid\) FROM PUBLIC, anon/.test(mig), 'funções fechadas ao anon (fn-guards)')

// (3) fn_os_nf_situacao ADITIVO: mantém campos atuais + acrescenta financeiro
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_nf_situacao\(p_company_id uuid\)/.test(mig), 'fn_os_nf_situacao recriada (aditiva)')
ok(/'financeiro', CASE/.test(mig) && /'gerado'/.test(mig) && /'por_fora'/.test(mig) && /'pendente'/.test(mig), 'situacao devolve financeiro (gerado/por_fora/pendente)')
ok(/'fin_gerado'/.test(mig) && /'fin_fora'/.test(mig), 'devolve fin_gerado e fin_fora')
ok(/'fora',/.test(mig) && /'tem_valor',/.test(mig) && /'data_corte'/.test(mig), 'mantém os campos atuais (fora/tem_valor/data_corte) — sem regressão')
ok(/REVOKE ALL ON FUNCTION public\.fn_os_nf_situacao\(uuid\) FROM PUBLIC, anon/.test(mig), 'fn_os_nf_situacao fechada ao anon')

// (4) convivência: faturamento normal bloqueado quando há "por fora"
ok((mig.match(/FROM erp_os_fin_fora WHERE os_id = p_os_id\)\s+THEN\s+RETURN jsonb_build_object\('ok', false/g) ?? []).length >= 1
   || (mig.match(/'fin_por_fora', true/g) ?? []).length >= 2, 'fn_os_faturar e fn_os_vincular_financeiro bloqueiam quando marcado por fora')
ok(/CREATE OR REPLACE FUNCTION public\.fn_os_faturar\(/.test(mig) && /CREATE OR REPLACE FUNCTION public\.fn_os_vincular_financeiro\(/.test(mig), 'recria os dois pontos de faturamento com a guarda')

// ajuda RD-95
ok(/'os\.financeiro\.por_fora'/.test(mig) && /'os\.lista\.financeiro'/.test(mig) && /'os\.filtro\.financeiro'/.test(mig) && /'publicado'/.test(mig), 'ajuda RD-95 das tags/botão/filtro')

// ── FRONT ──
const comp = existsSync('src/components/comum/OSFinForaDaOS.tsx') ? readFileSync('src/components/comum/OSFinForaDaOS.tsx', 'utf8') : ''
ok(/fn_os_fin_fora_marcar/.test(comp) && /fn_os_fin_fora_desmarcar/.test(comp), 'OSFinForaDaOS usa as RPCs de marcar/desmarcar')
ok(/AjudaCampo chave="os\.financeiro\.por_fora"/.test(comp), 'OSFinForaDaOS tem "?" RD-95')

const lib = existsSync('src/lib/oficina/osFinLista.ts') ? readFileSync('src/lib/oficina/osFinLista.ts', 'utf8') : ''
ok(/passaFiltroFin/.test(lib) && /etiquetasFin/.test(lib) && /FILTROS_FIN/.test(lib), 'lib osFinLista (filtro + etiquetas)')

const card = existsSync('src/components/comum/OrdemServicoCard.tsx') ? readFileSync('src/components/comum/OrdemServicoCard.tsx', 'utf8') : ''
ok(/import OSFinForaDaOS/.test(card), 'OrdemServicoCard importa OSFinForaDaOS')
ok(/!os\.pedido_id && \(faturada \|\| podeFaturar\)/.test(card), 'emissão de NF liberada em OS pronta/entregue (não exige financeiro)')
ok(/OSFinForaDaOS[\s\S]{0,120}onChange=\{setFinForaMarcado\}/.test(card), 'botão "Financeiro por fora" na OS avulsa')

const page = existsSync('src/app/dashboard/os/page.tsx') ? readFileSync('src/app/dashboard/os/page.tsx', 'utf8') : ''
ok(/os-filtro-financeiro/.test(page) && /passaFiltroFin/.test(page), 'página: filtro "Financeiro"')
ok(/etiquetasFin\(/.test(page) && /ajudaChave="os\.lista\.financeiro"/.test(page), 'página: tag de financeiro no cartão')

if (falhas) { console.error(`${falhas} falha(s)`); process.exit(1) }
console.log('check-oficina-os-fin-fora OK')
