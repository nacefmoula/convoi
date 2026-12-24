-- Statut « annulée par avoir », et TVA figée d'un avoir qui solde la facture au centime près. Ajout seulement.
ALTER TYPE "PaymentStatus" ADD VALUE 'CREDITED';
ALTER TABLE "Invoice" ADD COLUMN "vatRates" JSONB;
