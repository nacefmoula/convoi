// Champs de saisie en unités lisibles ; la valeur du formulaire reste celle de l'API (centimes, millionièmes, Mc).
import { InputNumber } from 'antd';

interface Props {
  value?: number | null;
  onChange?: (value: number | null) => void;
  id?: string;
  disabled?: boolean;
  min?: number;
  max?: number;
  suffix?: string;
  placeholder?: string;
}

/** Champ numérique dont la valeur affichée = valeur de l'API / `divisor`. */
function Scaled({ value, onChange, divisor, suffix, min = 0, max, ...rest }: Props & { divisor: number }) {
  return (
    <InputNumber
      {...rest}
      min={min}
      max={max === undefined ? undefined : max / divisor}
      suffix={suffix}
      decimalSeparator=","
      controls={false}
      style={{ width: '100%' }}
      value={value === null || value === undefined ? null : value / divisor}
      onChange={(next) => onChange?.(next === null ? null : Math.round(Number(next) * divisor))}
    />
  );
}

/** Montant en euros (la valeur du formulaire est en centimes). */
export const EuroInput = (props: Props) => <Scaled suffix="€" {...props} divisor={100} />;
/** Taux en % (la valeur du formulaire est en millionièmes). */
export const PercentInput = (props: Props) => <Scaled suffix="%" {...props} divisor={10_000} />;
/** €/km ou €/L (la valeur du formulaire est en Mc). */
export const McInput = (props: Props) => <Scaled {...props} divisor={100_000} />;
/** Litres aux 100 km (la valeur du formulaire est en dixièmes de litre). */
export const LitresInput = (props: Props) => <Scaled suffix="L/100 km" {...props} divisor={10} />;
/** Nombre entier (km, jours, mois...). */
export const IntInput = ({ suffix, ...props }: Props) => <Scaled suffix={suffix} {...props} divisor={1} />;
/** Plafond en multiples de PMSS (la valeur du formulaire est en millièmes de PMSS : 4 PMSS = 4000). */
export const PmssInput = (props: Props) => <Scaled suffix="× PMSS" {...props} divisor={1000} />;
