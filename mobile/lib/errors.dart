import 'api.dart';

/// Ce que le conducteur lit quand une action échoue : ce qui s'est passé, et quoi faire. Jamais de code technique.
/// Les erreurs de l'API sont déjà traduites par `Api` ; les autres (téléphone, bug) reçoivent un message général.
String humanError(Object error) => switch (error) {
  ApiException(:final message) => message,
  _ => 'Quelque chose s’est mal passé sur le téléphone. Réessayez ; si cela continue, prévenez le bureau.',
};
