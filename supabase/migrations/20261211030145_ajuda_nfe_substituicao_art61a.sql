-- RD-95/RD-107 · Art. 61-A (Decreto 13.194/2026 e Res. CGIBS 23/2026 — norma 912d30df):
-- a tela de NF-e autorizada ganha a ação "Corrigir / substituir", que abre um aviso.
-- A SUBSTITUIÇÃO de documento fiscal do art. 61-A depende de ATO CONJUNTO RFB/CGIBS
-- ainda NÃO publicado — por isso NÃO há evento de substituição: o aviso só explica e
-- encaminha para os dois caminhos que já existem (cancelar / nota de crédito-débito).
-- Botão/ação nova exige "?" (RD-95); esta chave alimenta o AjudaCampo da tela.
-- Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de cliente.
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('fiscal.nfe.acao_substituir',
   '/dashboard/fiscal/nfe',
   'Notas emitidas',
   'Corrigir / substituir nota',
   'Abre as opções para corrigir uma NF-e que já foi autorizada com algum erro.',
   'A substituição de documento fiscal prevista na reforma (art. 61-A) ainda depende de regulamentação (ato conjunto dos órgãos competentes) e por isso ainda não está disponível. Enquanto isso, você corrige a nota de duas formas: cancelando (se ainda estiver dentro do prazo legal) ou emitindo uma nota de crédito/débito (complementar ou de ajuste).',
   'Ex.: valor ou imposto errado numa nota já autorizada — cancele dentro do prazo ou emita a nota de crédito/débito.',
   'Esperar uma "substituição" automática da nota: ela só existirá quando o ato conjunto for publicado. Até lá, use o cancelamento ou a nota de crédito/débito.',
   'fiscal', 59, 'publicado')
ON CONFLICT (chave) DO NOTHING;
