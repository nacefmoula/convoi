-- Réponse perdue pendant une création dans Pennylane : on laisse passer un délai avant de rechercher puis de renvoyer.
ALTER TABLE "PennylaneItem" ADD COLUMN "uncertainAt" TIMESTAMP(3);
