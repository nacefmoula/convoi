-- Matériels, finitions : mémorise le prochain contrôle d'avant chaque contrôle (pour pouvoir supprimer le dernier). Ajout d'une colonne facultative.
-- AlterTable
ALTER TABLE "EquipmentControl" ADD COLUMN     "previousNextControlAt" DATE;

