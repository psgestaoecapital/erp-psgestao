-- RD-95 · "?" do aviso de ST retido a consumidor final na prévia da NF-e de peças da OS (KGF · OS-2026-0432).
-- NT 2018.005 v1.30 (rejeição 938): o grupo de ST retido (vBCSTRet/pST/vICMSSubstituto/vICMSSTRet) do CST
-- 60/CSOSN 500 só é exigido quando a operação NÃO é a consumidor final. A consumidor final a nota sai sem
-- esses campos; o aviso explica isso (não bloqueia). Só dado de ajuda (tabela global erp_ajuda_campo);
-- aditivo e idempotente (ON CONFLICT (chave) DO UPDATE).
INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, 'Oficina', v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem,
       '/dashboard/os', 'oficina', 'publicado'
FROM (VALUES
 ('oficina.os.nfe_st_retido_consumidor_final', 'ICMS ST retido a consumidor final',
  'Nada a preencher aqui — é um aviso. Aparece quando a venda é a consumidor final e um produto tem CSOSN 500 / CST 60 (ICMS já retido por substituição) sem os campos de ST retido no cadastro. A nota sai assim mesmo.',
  'Para consumidor final, a nota não precisa dos campos de ST retido (base, alíquota e valor do ICMS retido): a lei só os exige em venda para revenda. A nota é emitida sem eles. Se a Sefaz do seu estado rejeitar, preencha esses campos no cadastro do produto (bloco Fiscal) e emita de novo.',
  'Óleo CSOSN 500 vendido ao cliente da OS: a NF-e sai normalmente, sem os campos de ST retido.',
  'Achar que a nota foi barrada: ela é emitida. O aviso é só para o caso raro de a Sefaz do estado pedir os campos mesmo a consumidor final.', 62)
) AS v(chave, rotulo, o_que, para_que, exemplo, erro, ordem)
ON CONFLICT (chave) DO UPDATE SET rotulo = EXCLUDED.rotulo, o_que_preencher = EXCLUDED.o_que_preencher,
  para_que_serve = EXCLUDED.para_que_serve, exemplo = EXCLUDED.exemplo, erro_comum = EXCLUDED.erro_comum,
  ordem = EXCLUDED.ordem, rota = EXCLUDED.rota, status = EXCLUDED.status;
