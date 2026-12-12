-- RD-95 · Anexos do redutor do imóvel (fatia 4, RD-107 · Ato Conjunto RFB/CGIBS 11/2026): "?" dos campos
-- "Guardar até" (data do prazo de guarda, quando o usuário confirma) e "Observação" do formulário de anexo em
-- src/app/dashboard/fiscal/redutor-imovel/AnexosRedutor.tsx. Esses dois campos novos da fatia 4 estavam sem AjudaCampo
-- e reprovavam o build-pr (RD-95). Aditiva e idempotente (ON CONFLICT nada faz). Catálogo global de ajuda, sem dado de
-- cliente. RD-107 "não induzir a erro": o prazo "até a prescrição" não é cravado — o texto orienta deixar "a confirmar".
INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('fiscal.redutor_imovel.anexo_guardar_ate',
   '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Guardar até',
   'Data até quando guardar este documento. Aparece só depois que você confirma o prazo de guarda; antes disso o prazo fica "a confirmar".',
   'Registra o limite de guarda da prova do redutor, para o documento não ser descartado antes do prazo legal (a norma diz "até a prescrição").',
   'Ex.: 31/12/2032, se o contador definir 6 anos a partir do fato gerador.',
   'Cravar uma data sem base legal: confirme o prazo com o contador antes de informar a data.',
   'construcao', 18, 'publicado'),
  ('fiscal.redutor_imovel.anexo_observacao',
   '/dashboard/fiscal/redutor-imovel', 'Anexos do redutor', 'Observação',
   'Texto livre e opcional para anotar algo sobre este anexo (ex.: número do laudo, cartório, página do documento).',
   'Ajuda a localizar e explicar o anexo depois, sem precisar abrir o arquivo.',
   'Ex.: Laudo nº 123/2026, engenheiro responsável ART 456.',
   'Repetir aqui o tipo do documento (já tem campo próprio) em vez de uma nota que ajude a achar o anexo.',
   'construcao', 19, 'publicado')
ON CONFLICT (chave) DO NOTHING;
