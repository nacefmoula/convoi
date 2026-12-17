-- Étapes de la mission en un geste (en route, arrivé, chargé) et contacts de chargement / livraison.
-- Colonnes ajoutées seulement : aucune donnée existante n'est touchée.
ALTER TABLE "Mission"
  ADD COLUMN "pickupContactName" TEXT,
  ADD COLUMN "pickupContactPhone" TEXT,
  ADD COLUMN "deliveryContactName" TEXT,
  ADD COLUMN "deliveryContactPhone" TEXT,
  ADD COLUMN "enRouteAt" TIMESTAMP(3),
  ADD COLUMN "arrivedAt" TIMESTAMP(3),
  ADD COLUMN "loadedAt" TIMESTAMP(3);
