-- Factures déjà entièrement annulées par avoir : elles étaient dites « payées ». (À part : une valeur ajoutée à un type ne sert qu'après sa migration.)
UPDATE "Invoice" SET "paymentStatus" = 'CREDITED', "paidAt" = NULL
WHERE "type" = 'INVOICE' AND "status" = 'ISSUED' AND "totalTtc" > 0 AND "creditedTtc" >= "totalTtc";
