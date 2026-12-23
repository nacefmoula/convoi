// Importé en premier par chaque script de données fictives : jamais sur une base de production.
if (process.env.NODE_ENV === 'production') {
  console.error('Refusé : données de démonstration interdites en production.');
  process.exit(1);
}
export {};
