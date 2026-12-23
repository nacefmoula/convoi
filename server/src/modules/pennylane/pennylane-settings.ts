import { IsBoolean } from 'class-validator';
import { IsDay } from '../../common/validation';

/** Liaison Pennylane, désactivée tant que l'administrateur ne l'a pas activée. */
export interface PennylaneSettings {
  enabled: boolean;
  /** Faux : le bureau choisit ce qui part. Vrai : chaque facture émise et chaque charge avec justificatif part seule. */
  automatic: boolean;
  charges: boolean;
  /** Rien d'antérieur ne part : l'expert-comptable l'a peut-être déjà saisi. AAAA-MM-JJ. */
  startOn: string | null;
  /** Dossier Pennylane reconnu à l'activation : un jeton d'un autre dossier est refusé. */
  companyId: string | null;
  companyName: string | null;
}

export const PENNYLANE_DEFAULTS: PennylaneSettings = { enabled: false, automatic: false, charges: true, startOn: null, companyId: null, companyName: null };

export class PennylaneSettingsDto {
  @IsBoolean()
  enabled: boolean;

  @IsBoolean()
  automatic: boolean;

  @IsBoolean()
  charges: boolean;

  @IsDay()
  startOn: string;
}

