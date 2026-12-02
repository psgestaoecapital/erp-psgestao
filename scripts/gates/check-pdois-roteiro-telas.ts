// Gate (CEO 01/10 · roteiro de teste da Pdois): os botões e campos que o roteiro entregue à Pdois cita continuam na tela.
// Se alguém renomear/remover um deles, o roteiro (e o teste pdois-roteiro-teste) quebraria em silêncio. Sem rede.
// Conserto-main 02/12 (desenvolvedor_5_g): o GUARDA é a função do botão (data-testid) + a palavra do rótulo, NÃO o
// enfeite. Os ícones-emoji (✅/💬/✓) saíram por força do check-icones-premium (CEO 09/10, RD-106: emoji não é ícone) e
// viraram lucide-react; os nomes das seções do menu da P&M perderam o número por CEO 29/11 ("português correto, sem
// número"). As asserções abaixo passaram a exigir testid + ícone lucide + rótulo — mesma garantia, sem exigir o que outro
// padrão proíbe. Remover/renomear um botão continua reprovando.
import { readFileSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const leads = readFileSync('src/app/dashboard/pm/leads/page.tsx', 'utf8')
const tarefas = readFileSync('src/components/pm/TarefasLead.tsx', 'utf8')
const libTarefas = readFileSync('src/lib/pm/tarefas.ts', 'utf8')
// #5564 moveu a Agenda comercial para o componente compartilhado AgendaComercialView (RD-26).
const agenda = readFileSync('src/components/agenda/AgendaComercialView.tsx', 'utf8')
const jobs = readFileSync('src/app/dashboard/producao/page.tsx', 'utf8')
const menu = readFileSync('src/lib/menu/useSidebarModulos.ts', 'utf8')

// menu citado no roteiro
ok(menu.includes("PM_COMERCIAL: 'Comercial'") && menu.includes("PM_PRODUCAO: 'Produção'"), 'seções do menu do P&M (CEO 29/11: português correto, sem número)')

// Leads: novo lead, origem, "Meus leads", tarefas, Minhas tarefas
ok(leads.includes('data-testid="lead-novo"') && leads.includes('+ Novo lead'), 'Leads: botão "+ Novo lead"')
ok(leads.includes('Origem do Lead') && leads.includes('data-testid="lead-salvar"'), 'Leads: campo "Origem do Lead" e CRIAR')
ok(leads.includes('>Meus leads</option>'), 'Leads: filtro "Meus leads"')
ok(leads.includes('data-testid="lead-observacoes"') && /observacoes: form\.observacoes/.test(leads), 'Leads: "Observações" no Novo lead, gravada na criação (#912)')
ok(/data-testid="lead-tarefas"[\s\S]*?<ListChecks[^>]*\/>\s*Tarefas/.test(leads), 'Leads: botão "Tarefas" no cartão do lead (ícone lucide, RD-106)')
ok(/data-testid="minhas-tarefas-abrir"[\s\S]*?<ListChecks[^>]*\/>\s*Minhas tarefas/.test(leads), 'Leads: botão "Minhas tarefas" no topo (ícone lucide, RD-106)')

// Tarefas do lead
ok(/data-testid="tarefas-whatsapp"[\s\S]*?<MessageCircle[^>]*\/>\s*WhatsApp/.test(tarefas), 'Tarefas: botão "WhatsApp" (ícone lucide, RD-106)')
ok(/https:\/\/wa\.me\//.test(libTarefas), 'WhatsApp abre o wa.me (sem integração paga)')
for (const id of ['tarefa-titulo', 'tarefa-data', 'tarefa-hora', 'tarefa-responsavel', 'tarefa-salvar', 'tarefa-resultado', 'tarefa-confirmar']) {
  ok(tarefas.includes(`data-testid="${id}"`), `Tarefas: ${id}`)
}
ok(tarefas.includes("'Criar tarefa'") && tarefas.includes('tarefa-feita-') && /<Check[^>]*\/>\s*Feita/.test(tarefas) && tarefas.includes('Abrir tarefas do lead'), 'Tarefas: "Criar tarefa", "Feita" (ícone lucide, RD-106) e "Abrir tarefas do lead"')

// Agenda (#119): Minha agenda × Equipe, abrindo na própria
ok(agenda.includes("useState<'minha' | 'equipe'>('minha')"), 'Agenda abre em "Minha agenda"')
ok(agenda.includes("'Minha agenda' : 'Equipe'") && agenda.includes('data-testid={`agenda-${k}`}'), 'Agenda: botões "Minha agenda" e "Equipe"')

// Jobs (#144)
ok(jobs.includes('+ Novo job'), 'Jobs: botão "+ Novo job"')
for (const id of ['job-cliente', 'job-tipo', 'job-titulo', 'job-prazo', 'job-responsavel']) {
  ok(jobs.includes(`data-testid="${id}"`) || jobs.includes(`testId="${id}"`), `Jobs: ${id}`)
}

if (falhas) { console.error(`\ncheck-pdois-roteiro-telas: ${falhas} falha(s)`); process.exit(1) }
console.log('\nRoteiro da Pdois · telas: ok')
