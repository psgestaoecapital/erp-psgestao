// Gate (NR-36 Importar sem armadilha, CEO 02/12): nada fica só na prévia. O banco tem a RPC de marcar falha
// (upload órfão nunca fica 'pendente') e o detalhe de rejeição carrega o nome; a tela importa vários arquivos em
// fila, com "Salvar todos", aviso de não-salvo (beforeunload + troca de aba), faixa de dias que faltam e nomes sem
// CPF entrando como rejeitados. Só checagem estática.
import { readFileSync, existsSync } from 'node:fs'

let falhas = 0
const req = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✗ ${m}`) } else console.log(`✓ ${m}`) }
const ler = (p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : '')

const MIG = 'supabase/migrations/20261204141000_nr36_importar_marcar_falha.sql'
const PAGE = 'src/app/dashboard/ehs/pausas-tecnicas/page.tsx'

const mig = ler(MIG)
req(mig.length > 0, `migration existe: ${MIG}`)
req(/CREATE OR REPLACE FUNCTION public\.fn_nr36_upload_marcar_falha\([\s\S]*?SECURITY DEFINER/.test(mig), 'fn_nr36_upload_marcar_falha: SECURITY DEFINER')
req(/REVOKE ALL ON FUNCTION public\.fn_nr36_upload_marcar_falha\(/.test(mig), 'fn_nr36_upload_marcar_falha: REVOKE anon')
req(/fn_nr36_pode_subir\(/.test(mig), 'marcar_falha: guarda fn_nr36_pode_subir')
req(/'nome', NULLIF\(btrim\(COALESCE\(v_l->>'nome'/.test(mig), 'processar: detalhe de rejeição carrega o nome')
req(/UPDATE public\.nr36_upload[\s\S]*status = 'falhou'[\s\S]*status = 'pendente' AND COALESCE\(linhas_lidas, 0\) = 0/.test(mig), 'conserto dos órfãos: pendente + 0 linhas + >1 dia → falhou')
req(/INSERT INTO public\.erp_ajuda_campo/.test(mig) && /'publicado'/.test(mig), 'ajuda inserida com status publicado')

const page = ler(PAGE)
req(/type="file"[^>]*multiple/.test(page), 'tela: escolher VÁRIOS arquivos (multiple)')
req(/data-testid="nr36-importar-escolher"/.test(page) && /chave="nr36\.importar\.escolher"/.test(page), 'tela: campo escolher com "?"')
req(/salvarTodos/.test(page) && /Salvar todos \(/.test(page), 'tela: botão "Salvar todos"')
req(/position: 'sticky'/.test(page), 'tela: barra fixa (sticky) para o Salvar todos no celular')
req(/beforeunload/.test(page), 'tela: aviso ao sair com prévia não salva (beforeunload)')
req(/importarSujo/.test(page) && /irAba/.test(page), 'tela: aviso ao trocar de aba com prévia não salva')
req(/fn_nr36_dias_sem_dado/.test(page) && /data-testid="nr36-importar-faltam"/.test(page), 'tela: faixa de dias que faltam')
req(/fn_nr36_upload_marcar_falha/.test(page), 'tela: marca o upload órfão como falhou (processar falhou após registrar)')
req(/cpf: l\.cpf \|\| ''/.test(page) && /nome: l\._nome/.test(page), 'tela: nomes sem CPF vão ao processar como rejeitados (com nome)')
req(/Prévia — ainda NÃO salvo/.test(page), 'tela: cartão mostra "ainda não salvo"')

if (falhas) { console.error(`\n${falhas} verificação(ões) do NR-36 Importar (PR1) falharam.`); process.exit(1) }
console.log('✓ PR1 NR-36 Importar: fila + salvar todos + avisos + faltam dias + órfão + nome OK')
