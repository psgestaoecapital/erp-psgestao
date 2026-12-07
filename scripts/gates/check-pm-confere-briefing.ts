// Gate · P&M — tela 131 (req 6ba6fc1f · fatia 3): conferir a peça contra o BRIEFING do job antes do cliente.
// Trava o CONTRATO determinístico de conferirPecaContraBriefing (regra pura, sem rede/IA/custo) e garante que ela
// continua LIGADA nas telas onde o usuário a vê (Aprovação e o formulário de post). "Entrega só conta se o usuário
// enxerga" (RD-98). Sem rede e sem banco: só leitura de código + cenários da função pura.
import { readFileSync } from 'node:fs'
import { conferirPecaContraBriefing, type BriefingPeca } from '../../src/lib/pm/conferePeca'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }
const ler = (p: string) => readFileSync(p, 'utf8')

// tipos dos apontamentos, ordenados, para comparar com o esperado de cada cenário
const tipos = (texto: string, b: BriefingPeca | null) =>
  conferirPecaContraBriefing(texto, b).map((a) => a.tipo).sort()
const igual = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

// A) a peça cobre tudo o que o briefing cita (termos-chave, público, CTA, período e preço) → NADA a corrigir.
const briefA: BriefingPeca = {
  titulo: 'Lançamento Tênis Corrida',
  objetivo: 'Divulgar o novo tênis de corrida leve',
  publico_alvo: 'corredores amadores',
  descricao: 'Campanha de Natal, preço R$ 299,90',
}
const pecaA = 'Lançamento do tênis de corrida leve para corredores! Agende sua prova. Promoção de Natal por R$ 299,90.'
ok(igual(tipos(pecaA, briefA), []), 'peça que bate com o briefing → 0 apontamentos')

// B) peça sem os termos-chave do briefing → aponta briefing_termo citando o que falta.
const pecaB = 'Agende sua prova. Promoção de Natal por R$ 299,90 para corredores.'
const apB = conferirPecaContraBriefing(pecaB, briefA)
ok(igual(apB.map((a) => a.tipo).sort(), ['briefing_termo']), 'termos-chave ausentes → só briefing_termo')
ok(/tênis/i.test(apB[0]?.mensagem ?? '') && /corrida/i.test(apB[0]?.mensagem ?? ''), 'briefing_termo lista os termos que faltam (tênis, corrida)')

// C) público do briefing não citado na peça → briefing_publico (isolado).
ok(igual(tipos('Agende sua consulta hoje mesmo com a gente.', { publico_alvo: 'veterinarios clinicos' }), ['briefing_publico']),
  'público do briefing ausente na peça → só briefing_publico')

// D) peça sem nenhuma chamada para ação → briefing_cta.
ok(igual(tipos('Nossa loja tem os melhores produtos da cidade.', {}), ['briefing_cta']),
  'peça sem CTA → só briefing_cta')

// E) período de campanha do briefing (vocabulário fixo) que a peça não repete → briefing_prazo.
ok(igual(tipos('Agende agora e aproveite nossas ofertas.', { descricao: 'Ação de Black Friday' }), ['briefing_prazo']),
  'período (Black Friday) do briefing ausente na peça → só briefing_prazo')

// F) preço (R$) citado no briefing que não aparece igual na peça → briefing_preco.
ok(igual(tipos('Agende e aproveite a oferta especial.', { descricao: 'Oferta por R$ 49,90' }), ['briefing_preco']),
  'preço do briefing ausente na peça → só briefing_preco')

// G) sem briefing → nunca quebra e não inventa apontamento.
ok(igual(tipos('qualquer texto de peça', null), []), 'briefing nulo → 0 apontamentos (sem quebrar)')

// Continua LIGADA onde o usuário vê (RD-98: entrega só conta se o usuário enxerga).
const aprov = ler('src/app/dashboard/pm/aprovacao/page.tsx')
ok(/conferirPecaContraBriefing/.test(aprov), 'Aprovação do cliente usa conferirPecaContraBriefing')
const post = ler('src/components/pm/social/PostForm.tsx')
ok(/conferirPecaContraBriefing/.test(post), 'Formulário de post usa conferirPecaContraBriefing')

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
console.log('\nOK · conferência da peça contra o briefing (tela 131 · 6ba6fc1f · fatia 3)')
