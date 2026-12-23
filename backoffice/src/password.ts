import type { FormRule } from 'antd';

/** Même règle que l'API (`passwordProblem`) : 8 caractères au moins, avec trois des quatre sortes de signes. */
const FAMILIES = [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\d]/u];
export const PASSWORD_HINT = '8 caractères au moins, avec trois de ces quatre sortes : minuscule, majuscule, chiffre, signe';
export const passwordRule: FormRule = {
  validator: (_, value?: string) =>
    !value || (value.length >= 8 && FAMILIES.filter((family) => family.test(value)).length >= 3) ? Promise.resolve() : Promise.reject(new Error('Mot de passe trop simple')),
};
/** Deuxième saisie, identique au champ `field`. */
export const sameAs = (field: string): FormRule => ({ getFieldValue }) => ({
  validator: (_, value?: string) => (!value || value === getFieldValue(field) ? Promise.resolve() : Promise.reject(new Error('Les deux mots de passe sont différents'))),
});
