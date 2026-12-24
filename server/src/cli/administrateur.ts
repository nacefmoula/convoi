/**
 * Comptes d'administration, depuis le serveur (jamais par l'API) :
 *   creer --email … --prenom … --nom …   premier administrateur, plus les réglages de départ ; refusé s'il en existe déjà un actif
 *   reinitialiser --email …              nouveau code pour un administrateur qui a perdu son mot de passe
 * Le code affiché ne sert qu'une fois, pendant 7 jours : l'administrateur choisit son mot de passe à sa première connexion.
 * En production : ./production.sh admin (voir docs/DEPLOIEMENT.md).
 */
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { isEmail } from 'class-validator';
import { newActivationCode } from '../common/activation-code';
import { addCostReference } from '../modules/cost/cost-reference';
import { DEFAULT_CHECKLISTS } from '../modules/settings/checklists';

const prisma = new PrismaClient();
/** Erreur attendue : seul son message est affiché. */
class Refused extends Error {}

function required(value: string | undefined, name: string) {
  const text = value?.trim();
  if (!text) throw new Refused(`Il manque --${name}`);
  return text;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { email: { type: 'string' }, prenom: { type: 'string' }, nom: { type: 'string' } },
  });
  const email = required(values.email, 'email').toLowerCase();
  if (!isEmail(email)) throw new Refused(`Adresse e-mail invalide : ${email}`);

  if (positionals[0] === 'creer') return create(email, required(values.prenom, 'prenom'), required(values.nom, 'nom'));
  if (positionals[0] === 'reinitialiser') return reset(email);
  throw new Refused('Commande attendue : creer ou reinitialiser');
}

async function create(email: string, firstName: string, lastName: string) {
  const { code, data } = await newActivationCode();
  await prisma.$transaction(async (tx) => {
    // Deux lancements en même temps ne créent pas deux « premiers » administrateurs
    await tx.$executeRaw`LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE`;
    const existing = await tx.user.findFirst({ where: { role: 'SUPER_ADMIN', isActive: true } });
    if (existing) {
      throw new Refused("Un administrateur existe déjà : créez les autres comptes dans le site (Paramètres › Utilisateurs), ou utilisez « reinitialiser » s'il a perdu son mot de passe.");
    }
    if (await tx.user.findUnique({ where: { email } })) throw new Refused('Cette adresse e-mail est déjà utilisée par un autre compte');
    const user = await tx.user.create({ data: { email, firstName, lastName, role: 'SUPER_ADMIN', ...data } });
    await tx.auditLog.create({ data: { action: 'CREATE', entity: 'User', entityId: user.id, after: { email, role: 'SUPER_ADMIN', depuis: 'commande du serveur' } } });
    await tx.appSetting.upsert({ where: { key: 'checklists' }, update: {}, create: { key: 'checklists', value: DEFAULT_CHECKLISTS } });
    await addCostReference(tx);
  }, { timeout: 30_000 });
  show(email, code);
  console.log('Réglages de départ ajoutés : points de contrôle des états des lieux, taux publics 2026 du prix de revient (« à vérifier »).');
}

async function reset(email: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.role !== 'SUPER_ADMIN') throw new Refused('Aucun administrateur avec cette adresse e-mail');
  const { code, data } = await newActivationCode();
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { ...data, passwordHash: null, isActive: true, tokenVersion: { increment: 1 } } }),
    prisma.session.deleteMany({ where: { userId: user.id } }),
    prisma.auditLog.create({ data: { action: 'UPDATE', entity: 'User', entityId: user.id, after: { activationCodeReset: true, depuis: 'commande du serveur' } } }),
  ]);
  show(email, code);
}

function show(email: string, code: string) {
  console.log(`
  Adresse e-mail    : ${email}
  Code d'activation : ${code}   (à usage unique, valable 7 jours)

  Ouvrez le site, cliquez sur « Première connexion », saisissez ce code et choisissez votre mot de passe.
`);
}

main()
  .catch((error: Error) => {
    console.error(error instanceof Refused || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS') ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
