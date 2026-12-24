// Brouillon (facture, avoir, devis) : ne jamais écraser le travail d'un collègue, ni perdre une saisie en quittant la page.
import { Alert, Button, type FormInstance } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useBlocker } from 'react-router';
import { Dialog } from './components/ui';

interface Options<D, V> {
  form: FormInstance<V>;
  /** Version la plus récente reçue de l'API ; absente pour un nouveau document. */
  live?: D;
  /** Valeurs du formulaire pour une version ; sans version, celles d'un nouveau document. */
  toValues: (doc?: D) => object;
  /** Ce qui part à l'API : deux saisies qui donnent le même envoi sont la même. */
  toBody: (values: V) => unknown;
}

/**
 * Suit la version affichée dans le formulaire. Une version plus récente (enregistrée par un collègue) remplace un formulaire intact ; si la personne a
 * déjà modifié quelque chose, rien ne bouge et `notice` le dit. L'API refuse de son côté un envoi fait sur une version dépassée (`seenAt`).
 */
export function useDraft<D extends { updatedAt: string }, V extends object>({ form, live, toValues, toBody }: Options<D, V>) {
  const [shown, setShown] = useState(live);
  const sent = useRef<string[]>([]); // envois faits depuis la version affichée : la réponse de l'un d'eux a pu se perdre
  const left = useRef(false); // créé ou supprimé : on quitte la page sans question
  const content = (values: object) => JSON.stringify(toBody(values as V));
  const touched = () => content(form.getFieldsValue()) !== content(toValues(shown));
  const newer = live && shown && live.updatedAt > shown.updatedAt ? live : undefined;

  const adopt = (doc: D) => {
    sent.current = [];
    setShown(doc);
  };
  const show = (doc: D) => {
    form.resetFields();
    form.setFieldsValue(toValues(doc));
    adopt(doc);
  };
  useEffect(() => {
    if (!newer) return;
    // Notre propre enregistrement, dont la réponse s'était perdue : la saisie, peut-être poursuivie depuis, reste à l'écran
    if (sent.current.includes(content(toValues(newer)))) adopt(newer);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- le formulaire et la version affichée changent ensemble
    else if (!touched()) show(newer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule l'arrivée d'une autre version compte
  }, [newer?.updatedAt]);

  const notice: ReactNode = newer && (
    <Alert type="warning" showIcon style={{ marginBottom: 16 }} title="Quelqu’un d’autre vient de modifier ce brouillon"
      description="Votre saisie est encore à l’écran, mais elle ne peut plus être enregistrée. Notez ce que vous voulez garder, puis affichez la nouvelle version."
      action={<Button size="small" onClick={() => show(newer)}>Afficher sa version</Button>} />
  );

  return {
    /** Version affichée : son `updatedAt` accompagne chaque envoi (`seenAt`). */
    shown,
    touched,
    /** À l'envoi du formulaire : si la réponse se perd, la version enregistrée sera reconnue comme la nôtre. */
    sending: (body: unknown) => sent.current.push(JSON.stringify(body)),
    /** Après un enregistrement : la réponse de l'API devient la version affichée. */
    saved: adopt,
    /** Avant de quitter la page volontairement (document créé ou supprimé). */
    leave: () => {
      left.current = true;
    },
    /** Page en train de se quitter : un second clic ne doit plus rien enregistrer. */
    leaving: () => left.current,
    notice: <>{notice}<LeaveGuard unsaved={() => !left.current && touched()} /></>,
  };
}

/** Changer de page (ou fermer l'onglet) avec une saisie non enregistrée demande une confirmation. */
function LeaveGuard({ unsaved }: { unsaved: () => boolean }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => currentLocation.pathname !== nextLocation.pathname && unsaved());
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved()) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  });
  return (
    <Dialog title="Quitter sans enregistrer ?" open={blocker.state === 'blocked'} width={480}
      onCancel={() => blocker.reset?.()} onOk={() => blocker.proceed?.()} okText="Quitter sans enregistrer" cancelText="Rester sur la page">
      <p>Ce que vous avez saisi sur cette page n’est pas enregistré. En la quittant, vous le perdez.</p>
    </Dialog>
  );
}
