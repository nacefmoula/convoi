// Prix de revient du litre de gazole : TTC, hors TVA récupérable, remise de carte, remboursement partiel de TICPE.
import { MC_PER_CENT, PPM, assertRate, mulDiv, mulPpm } from './money';

export interface FuelPriceInput {
  /** Prix TTC à la pompe, par litre, en Mc (1,745 €/L = 174 500). */
  ttcMc: number;
  vatRecoverable: boolean;
  vatRatePpm: number;
  /** Remise de la carte carburant, appliquée au prix hors taxe. */
  cardDiscountPpm: number;
  /** Remboursement partiel de TICPE, en centimes par hectolitre. */
  ticpeRefundCentsPerHl: number;
}

export interface FuelPrice {
  ttcMc: number;
  htMc: number;
  discountMc: number;
  ticpeRefundMc: number;
  /** Prix de revient du litre. */
  netMc: number;
}

export function fuelNetPrice(input: FuelPriceInput): FuelPrice {
  if (!Number.isInteger(input.ttcMc) || input.ttcMc < 0) throw new RangeError('prix du carburant : entier positif attendu');
  if (!Number.isInteger(input.ticpeRefundCentsPerHl) || input.ticpeRefundCentsPerHl < 0) throw new RangeError('remboursement TICPE invalide');
  assertRate(input.vatRatePpm, 'TVA');
  assertRate(input.cardDiscountPpm, 'remise carte');
  const htMc = input.vatRecoverable ? mulDiv(input.ttcMc, PPM, PPM + input.vatRatePpm) : input.ttcMc;
  const discountMc = mulPpm(htMc, input.cardDiscountPpm);
  // 1 hl = 100 L : X centimes par hl = X / 100 centimes par litre = X x 10 Mc par litre
  const ticpeRefundMc = (input.ticpeRefundCentsPerHl * MC_PER_CENT) / 100;
  return { ttcMc: input.ttcMc, htMc, discountMc, ticpeRefundMc, netMc: Math.max(0, htMc - discountMc - ticpeRefundMc) };
}
