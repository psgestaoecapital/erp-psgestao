-- GE › Financeiro › Permutas V2 — FATIA 7 (parte 1): PDF do fichário no layout da construtora.
-- A tela ganha a ação "Imprimir / PDF do fichário", que abre uma janela pronta para imprimir/salvar em PDF
-- com o fichário completo da permuta (contrato, conta-corrente em unidades do índice, aditivos e abatimentos).
-- Padrão do repo (window.print, sem dependência nova). Esta migration só adiciona o "?" (RD-95) da nova ação.
-- ADITIVA e idempotente: 1 linha em erp_ajuda_campo. Não altera dado de cliente.
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES
  ('ge.permutas.fichario.imprimir','/dashboard/gestao-empresarial/permutas','Fichário','Imprimir / PDF do fichário',
   'Clique para abrir o fichário da permuta pronto para imprimir ou salvar em PDF.',
   'Gera o fichário completo (contrato, conta-corrente em unidades do índice, aditivos e abatimentos) no layout de impressão, para arquivar ou enviar.',
   'Antes de uma reunião, gerar o PDF do fichário da unidade 1601 para conferência.',
   'Esperar um arquivo baixar sozinho — o navegador abre a janela de impressão; escolha "Salvar como PDF". Se não abrir, libere pop-ups para o sistema.',
   'gestao_empresarial',340,1,'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota = EXCLUDED.rota, grupo = EXCLUDED.grupo, rotulo = EXCLUDED.rotulo,
  o_que_preencher = EXCLUDED.o_que_preencher, para_que_serve = EXCLUDED.para_que_serve,
  exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum, vertical = EXCLUDED.vertical,
  ordem = EXCLUDED.ordem, versao = EXCLUDED.versao, status = EXCLUDED.status;
