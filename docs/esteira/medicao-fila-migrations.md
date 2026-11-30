# Medição da fila de migrations (PRIORIDADE 00c, CEO 30/11)

Diagnóstico de por que ~80 PRs com migration andam a ~2,5/h, **sem mudar a fila**.
Ferramenta: `scripts/merge/medir-fila-migrations.ts` (só leitura; roda os MESMOS classificadores puros da
`fila-merge.sh`). Reproduza com `npx tsx scripts/merge/medir-fila-migrations.ts` (precisa de `gh` autenticado).

## FATIA 1 — onde a fila está (snapshot 2026-11-30 ~09:10 UTC)

**95 PRs abertas com migration** (não-draft, sem `nao-publicar`, com `supabase/migrations/*.sql` de verdade).

| Vertical | ADITIVA | BATELÁVEL | SOLO | Total |
|---|---|---|---|---|
| EHS | 0 | 0 | 13 | 13 |
| GE | 0 | 0 | 13 | 13 |
| Hub/Obras | 0 | 0 | 22 | 22 |
| P&M | 8 | 1 | 17 | 26 |
| outros | 0 | 1 | 20 | 21 |
| **Total** | **8** | **2** | **85** | **95** |

- **Balde** pelo classificador puro: `migracaoCriticidade` (aditiva × crítica) → se crítica, `criticaSolo`
  (SOLO × batelável); labels `conserto-main` (sempre SOLO), `hub` (via expressa aditiva), `so-demo` (backstop).

### Previsão para drenar (serialização do @pos)
O gargalo é a **serialização do @pos-migration**: cada **SOLO** ocupa um @pos inteiro (~45 min; varia 35–63 min).
- SOLO: 85 → **85 @pos** (1 cada).
- BATELÁVEL: 2 → 1 @pos (lotes de `LOTE_MIG_CRIT_MAX=10`).
- **≈ 86 @pos × ~45 min ≈ 64,5 h** só para as críticas.
- ADITIVA: 8 → ~2 rodadas de `LOTE_MIG_MAX=6` (não esperam o @pos crítico).

**Conclusão:** a vazão de ~2,5/h casa com 85 SOLO em série. **O problema não é o teto do lote** (quase ninguém é
batelável) — é que **85 de 95 caem em SOLO**, cada uma esperando um @pos próprio.

### Prova vs. painel "Próximas publicações" (aba Codes)
A tabela do painel vem de `erp_esteira_pr_estado` (`tem_migration`). No snapshot: **126** linhas com `tem_migration`.
Reconciliação (checado contra o estado vivo das PRs no GitHub):
- **1** fechada/merge já saiu (`#6720`) — flag velha no painel.
- **~30** estão abertas mas **não têm mais `supabase/migrations/*.sql`** (flag `tem_migration` desatualizada —
  amostra de 8 conferida, todas sem migration; inclui PR front-only como `#6758`/`#6764`).
- Sobram **~95**, que é exatamente a fila de migration de verdade medida pelo script.

→ **Achado extra:** o `tem_migration` do painel está **inflado** por flag velha. Vale um job que recomputa o flag
pelos arquivos vivos da PR (fora do escopo desta medição; anotado para o dono do painel).

## FATIA 2 — propostas (NÃO aplicadas; decisão do CEO)

> Mudança em regra de SOLO/RLS/financeiro é do CEO. Aqui só as opções e o ganho estimado. `critica-solo.ts` e os
> tetos **não** foram tocados.

### Proposta 1 — tirar o falso-positivo de token SOLO por substring (maior ganho, menor risco)
`critica-solo.ts` casa `SOLO_TOKENS` por **substring**, sem fronteira de palavra. Isso manda para SOLO PRs que só
contêm o token **dentro de outra palavra**:
- `#6560` — `concilia` casou em "re**concilia**" (reconcilia baseline do fechamento do dia; nada de conciliação
  financeira).
- `#6620` — `nfe` casou em "co**nfe**rePeca" (`src/lib/pm/conferePeca.ts`; "confere", não NF-e).
- Risco igual em `titulo` ("sub**título**"), `acesso` ("su**cesso**"), `guarda` ("sal**vaguarda**").

**Opção:** aplicar fronteira de palavra (`\b…\b`) aos tokens ambíguos — exatamente o que o arquivo **já faz** para
`\bpix\b`. Precedente no próprio código.
**Ganho estimado:** cada SOLO reclassificada para batelável deixa de ocupar um @pos sozinha (10 passam a dividir um
@pos). Só nos 2 casos provados já são ~1,5 h; uma varredura dos 85 SOLO deve achar mais (blueprints/seeds de
metadados que casam `rls`/`guarda`/`nfe` em comentário ou nome). Cada 10 falsos-positivos reclassificados ≈ **−7 h**
no dreno. **Sem afrouxar segurança** (um token com fronteira de palavra continua pegando o caso real).

### Proposta 2 — @pos roda só os specs das áreas tocadas pelo lote
O @pos leva 35–63 min por rodar a suíte inteira. Rodar só os specs das áreas tocadas pelas migrations do lote
(reusando o sinal de área de `escopo-aceitacao.ts`) encurta cada @pos.
**Ganho estimado:** se o @pos cair de ~45 para ~20 min, os ~86 @pos caem de ~64,5 h para **~29 h** (−55%).
**Risco:** médio — depende de mapear migration→área com segurança (viés: na dúvida, roda tudo). Decisão do CEO.

### Proposta 3 — próxima rodada de migration dispara logo após cada @pos verde
"Metade dos runs do @pos foi cancelada por estar superada", e o @pos fica verde a cada ~15–25 min mas o run leva
35–63 min. Disparar a rodada de migration **por evento** (assim que um @pos fica verde) em vez de esperar o próximo
ciclo tira o tempo ocioso entre o verde e a próxima pegada.
**Ganho estimado:** remove a janela ociosa por @pos (minutos por ciclo × dezenas de ciclos). **Risco:** baixo (não
mexe em SOLO/segurança), mas mexe no acionamento da fila → confirmar com o dono da esteira.

**Prioridade sugerida:** Proposta 1 primeiro (barata, segura, ataca a causa de 85 SOLO), depois 3, depois 2.
