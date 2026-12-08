-- P&M · Importador novo da pauta (CODE_MANUAL_pm_importar_pauta_v2, CEO 02/12) · passo "Ligar clientes" · RD-95 "?".
-- A tela /dashboard/pm/importar-sistema-anterior ganhou a seção "Ligar clientes do sistema anterior" (PR front),
-- que mostra quantos clientes da planilha casam sozinhos com o cadastro e quais precisam da pessoa. E a Pauta
-- ganhou o atalho "Importar pauta" no topo (PR front). Esta migration só ACRESCENTA o "?" dessas ações (RD-95).
--
-- Aditiva/idempotente: upsert pela própria chave; não toca nenhuma linha existente. Sem impacto em dado de cliente
-- (a tabela de ajuda é catálogo global do produto). RLS/anon da erp_ajuda_campo já definidas.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('pm.importacao.clientes', '/dashboard/pm/importar-sistema-anterior', 'Importar · Ligar clientes',
   'Ligar clientes do sistema anterior',
   'Não se preenche: ao clicar em "Ligar clientes", o sistema pega cada nome de cliente diferente da planilha e procura o cliente certo no seu cadastro. Nada é gravado nesta prévia.',
   'Mostra, antes de importar, quantos clientes casam sozinhos (por CNPJ, nome igual ou por uma ligação que você já ensinou) e quantos precisam da sua escolha. Assim você sabe de antemão quais jobs vão entrar já com o cliente certo e quais ainda não.',
   'Planilha com "VIVA MAIS NATURAL CHAPECÓ"; o cadastro tem "VivaMais Natural - Chapecó" → aparece como parecido para você confirmar. "ENERTRAFO" casa com "ENERTRAFO Transformadores S/A".',
   'Achar que importou errado: esta tela só confere; a ligação de verdade é gravada no passo de escolher/criar o cliente. Nome muito diferente do cadastro pode aparecer como "não achei" — crie o cliente ou procure o certo no próximo passo.',
   'pm', 18, 'publicado'),
  ('pm.pauta.importar', '/dashboard/pm/pauta', 'Pauta · Ações',
   'Importar pauta',
   'Não se preenche: abre a tela de importar os jobs do sistema anterior a partir de uma planilha (.xlsx, .xls ou .csv), com prévia antes de gravar.',
   'Traz os jobs da sua agência do sistema anterior para a Pauta sem redigitar um a um. Fica no topo da Pauta para você importar quando quiser, não só quando a lista está vazia.',
   'Começo de uso ou troca de sistema: exporte os jobs do sistema anterior e importe aqui; a tela liga clientes, responsáveis e peças ao seu cadastro antes de gravar.',
   'Sair importando sem conferir: a tela de importação sempre mostra a prévia (quantos entram, quantos ficam de fora e por quê) antes de gravar — confira antes de confirmar.',
   'pm', 19, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  vertical = EXCLUDED.vertical, ordem = EXCLUDED.ordem, status = EXCLUDED.status,
  atualizado_em = now();
