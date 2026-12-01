// Gate · Viagens amarradas (CEO 01/12) — sem rede. Protege os invariantes do banco (PR1):
//  1. erp_viagem_participante: pessoa OU equipe (CHECK), RLS ligada, leitura pela empresa;
//  2. veiculo_id em erp_viagem e erp_viagem_lancamento (vínculo com a Frota);
//  3. fonte do financeiro da Frota NÃO reconta o que a viagem lançou (ref_externa_sistema='viagem' excluído);
//  4. SEM DUPLA CONTAGEM: os 3 leitores da Frota (indicadores/consumo/rodagem) excluem o espelho origem='viagem'
//     das agregações de erp_hub_frota_custo (o gasto já vem direto de erp_viagem_lancamento);
//  5. espelho idempotente: índice único parcial (company_id, ref_externa) WHERE origem='viagem'.
// O ponto 4 é o que o CEO exige "nunca derrubar produção": se alguém remover a exclusão, a Frota passa a contar o
// abastecimento duas vezes. Este gate reprova essa regressão antes do merge.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIG_DIR = join(process.cwd(), 'supabase', 'migrations')
let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

// corpo da definição de uma função dentro de um SQL (do cabeçalho até o fecho do dollar-tag)
function corpoFuncao(sql: string, nome: string): string | null {
  const re = new RegExp(String.raw`CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.` + nome + String.raw`\s*\(`, 'i')
  const m = re.exec(sql)
  if (!m) return null
  const abre = sql.indexOf('AS $', m.index)
  if (abre < 0) return null
  const tagStart = abre + 3                              // posição do 1º '$'
  const tagEnd = sql.indexOf('$', tagStart + 1) + 1      // logo após o 2º '$'
  if (tagEnd <= tagStart) return null
  const tag = sql.slice(tagStart, tagEnd)                // $function$ / $esp$ ...
  const bodyStart = tagEnd                               // começo do corpo (após a tag de abertura)
  const bodyEnd = sql.indexOf(tag, bodyStart)            // tag de fecho
  return bodyEnd < 0 ? sql.slice(bodyStart) : sql.slice(bodyStart, bodyEnd)
}

// Confere os invariantes num conjunto de SQL (pura, testável).
export function analisar(sql: string): string[] {
  const falta: string[] = []
  const semComentario = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

  // 1 · participantes
  if (/CREATE TABLE IF NOT EXISTS public\.erp_viagem_participante/i.test(semComentario)) {
    if (!/CHECK \(funcionario_id IS NOT NULL OR equipe_id IS NOT NULL\)/i.test(semComentario))
      falta.push('erp_viagem_participante sem CHECK (funcionario_id OR equipe_id)')
    if (!/ALTER TABLE public\.erp_viagem_participante ENABLE ROW LEVEL SECURITY/i.test(semComentario))
      falta.push('erp_viagem_participante sem RLS')
    if (!/CREATE POLICY erp_viagem_participante_ler/i.test(semComentario))
      falta.push('erp_viagem_participante sem policy de leitura pela empresa')
  } else {
    falta.push('migration não cria erp_viagem_participante')
  }

  // 2 · veiculo_id nas duas tabelas de viagem
  for (const t of ['erp_viagem', 'erp_viagem_lancamento']) {
    if (!new RegExp(String.raw`ALTER TABLE public\.` + t + String.raw`\s+ADD COLUMN IF NOT EXISTS veiculo_id uuid`, 'i').test(semComentario))
      falta.push(`${t} sem coluna veiculo_id`)
  }

  // 3 · fonte do financeiro exclui o que a viagem lançou
  const fonte = corpoFuncao(semComentario, 'fn_frota_despesas_fonte')
  if (!fonte) falta.push('migration não redefine fn_frota_despesas_fonte')
  else if (!/ref_externa_sistema\s*,\s*''\)\s*<>\s*'viagem'/i.test(fonte) && !/coalesce\(p\.ref_externa_sistema,\s*''\)\s*<>\s*'viagem'/i.test(fonte))
    falta.push("fn_frota_despesas_fonte não exclui ref_externa_sistema='viagem' (reconta o lançamento da viagem)")

  // 4 · SEM DUPLA CONTAGEM — os 3 leitores excluem o espelho origem='viagem' nas agregações de custo
  for (const fn of ['fn_hub_frota_indicadores', 'fn_hub_frota_relatorio_consumo', 'fn_hub_frota_relatorio_rodagem']) {
    const corpo = corpoFuncao(semComentario, fn)
    if (!corpo) { falta.push(`migration não redefine ${fn}`); continue }
    // indicadores e consumo agregam erp_hub_frota_custo → têm de excluir origem='viagem'
    const leErpCusto = /erp_hub_frota_custo/i.test(corpo)
    if (leErpCusto && !/coalesce\(\s*c?\.?origem\s*,\s*''\)\s*<>\s*'viagem'/i.test(corpo))
      falta.push(`${fn} agrega erp_hub_frota_custo SEM excluir origem='viagem' (dupla contagem do espelho)`)
    // os três passam a casar por veículo com retorno pela placa (veiculo_id do registro)
    if (!/w\.id\s*=\s*\w+\.veiculo_id/i.test(corpo))
      falta.push(`${fn} não lê por veiculo_id (com retorno pela placa)`)
  }

  // 5 · espelho idempotente
  if (!/CREATE UNIQUE INDEX IF NOT EXISTS [a-z_]+\s+ON public\.erp_hub_frota_custo\s*\(company_id, ref_externa\)\s+WHERE origem\s*=\s*'viagem'/i.test(semComentario))
    falta.push('sem índice único do espelho (company_id, ref_externa) WHERE origem=viagem')

  return falta
}

function autoteste(): void {
  const bom = `
    ALTER TABLE public.erp_viagem ADD COLUMN IF NOT EXISTS veiculo_id uuid REFERENCES x;
    ALTER TABLE public.erp_viagem_lancamento ADD COLUMN IF NOT EXISTS veiculo_id uuid REFERENCES x;
    CREATE TABLE IF NOT EXISTS public.erp_viagem_participante (id uuid, CONSTRAINT k CHECK (funcionario_id IS NOT NULL OR equipe_id IS NOT NULL));
    ALTER TABLE public.erp_viagem_participante ENABLE ROW LEVEL SECURITY;
    CREATE POLICY erp_viagem_participante_ler ON public.erp_viagem_participante FOR SELECT USING (true);
    CREATE UNIQUE INDEX IF NOT EXISTS i ON public.erp_hub_frota_custo (company_id, ref_externa) WHERE origem = 'viagem';
    CREATE OR REPLACE FUNCTION public.fn_frota_despesas_fonte(a uuid) RETURNS void AS $function$ SELECT coalesce(p.ref_externa_sistema, '') <> 'viagem' $function$;
    CREATE OR REPLACE FUNCTION public.fn_hub_frota_indicadores(a uuid) RETURNS void AS $function$ SELECT w.id = e.veiculo_id FROM erp_hub_frota_custo WHERE coalesce(origem, '') <> 'viagem' $function$;
    CREATE OR REPLACE FUNCTION public.fn_hub_frota_relatorio_consumo(a uuid) RETURNS void AS $function$ SELECT w.id = l.veiculo_id FROM erp_hub_frota_custo WHERE coalesce(c.origem, '') <> 'viagem' $function$;
    CREATE OR REPLACE FUNCTION public.fn_hub_frota_relatorio_rodagem(a uuid) RETURNS void AS $function$ SELECT w.id = e.veiculo_id $function$;`
  const ruim = bom.replace("coalesce(origem, '') <> 'viagem'", 'true /* removido */')
  const f1 = analisar(bom)
  const f2 = analisar(ruim)
  const erros: string[] = []
  if (f1.length) erros.push('autoteste: SQL bom reprovou — ' + f1.join('; '))
  if (!f2.some((x) => /dupla contagem/.test(x))) erros.push('autoteste: SQL sem a exclusão do espelho passou (deveria reprovar)')
  if (erros.length) { console.error('✗ check:viagem-vinculos — ' + erros.join(' | ')); process.exit(1) }
}

// R1 da revisão #7248 · "salvar equipe preserva funcionario_id": o vínculo do integrante com a pessoa não pode sumir
// ao salvar a equipe. Confere nas 3 pontas: (a) a listagem traz o funcionario_id; (b) o salvar grava o funcionario_id;
// (c) a tela ENVIA o funcionario_id de cada membro SEM depender de origem==='pessoa' (senão apaga o vínculo carregado).
function preservaEquipeFuncionarioId(): string[] {
  const falta: string[] = []
  const migs = (() => { try { return readdirSync(MIG_DIR).filter((f) => f.endsWith('_viagens_vinculos_tela_ajuda.sql')) } catch { return [] } })()
  if (migs.length === 0) return falta   // migration da tela ainda não no repo
  const sql = migs.map((f) => readFileSync(join(MIG_DIR, f), 'utf8')).join('\n').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
  const salvar = corpoFuncao(sql, 'fn_projetos_equipe_salvar')
  if (!salvar || !/funcionario_id/i.test(salvar)) falta.push('fn_projetos_equipe_salvar não grava funcionario_id do integrante')
  const listar = corpoFuncao(sql, 'fn_projetos_equipe_listar')
  if (!listar || !/'funcionario_id'/i.test(listar)) falta.push('fn_projetos_equipe_listar não devolve funcionario_id do integrante')
  // a tela precisa ENVIAR funcionario_id de cada membro sem gate por origem
  const tela = join(process.cwd(), 'src', 'components', 'maoObra', 'MaoObraTela.tsx')
  let tsx = ''
  try { tsx = readFileSync(tela, 'utf8') } catch { return falta }
  if (!/funcionario_id:\s*m\.funcionario_id/.test(tsx)) falta.push('MaoObraTela: o salvar da equipe não envia funcionario_id de cada membro (p_membros) — vínculo se perde')
  if (/funcionario_id:\s*m\.origem\s*===\s*["']pessoa["']\s*\?/.test(tsx)) falta.push('MaoObraTela: funcionario_id ainda está gated por origem===pessoa (apaga o vínculo do membro carregado)')
  return falta
}

function main(): void {
  autoteste()
  const arquivos = readdirSync(MIG_DIR).filter((f) => f.endsWith('_viagens_vinculos_banco.sql'))
  if (arquivos.length === 0) {
    console.log('✓ check:viagem-vinculos — migration de viagens-vínculos ainda não está no repo (nada a conferir).')
    process.exit(0)
  }
  const sql = arquivos.map((f) => readFileSync(join(MIG_DIR, f), 'utf8')).join('\n')
  const falta = [...analisar(sql), ...preservaEquipeFuncionarioId()]
  for (const f of falta) ok(false, f)
  if (falhas === 0) console.log(`✓ check:viagem-vinculos — invariantes do banco de viagens OK (${arquivos.length} migration) + equipe preserva funcionario_id.`)
  process.exit(falhas === 0 ? 0 : 1)
}

main()
