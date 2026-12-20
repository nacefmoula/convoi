// Adresse du serveur : saisie tolérante et parcours depuis la connexion (appels réseau : serveur_reseau_test.dart).
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

void main() {
  group('adresse saisie', () {
    for (final (typed, wanted) in [
      ('192.168.1.20', 'http://192.168.1.20:3001/api'),
      (' 192.168.1.20:3002 ', 'http://192.168.1.20:3002/api'),
      ('http://192.168.1.20:3002/api/', 'http://192.168.1.20:3002/api'),
      ('HTTP://192.168.1.20:3002', 'http://192.168.1.20:3002/api'),
      ('demo.trycloudflare.com', 'https://demo.trycloudflare.com/api'),
      ('https://demo.trycloudflare.com', 'https://demo.trycloudflare.com/api'),
      ('', null), ('bureau', null), ('192.168.1.999', null), ('ftp://192.168.1.20', null),
    ]) {
      test('« $typed » -> $wanted', () => expect(normalizeServer(typed), wanted));
    }
  });

  testWidgets('sans réponse du bureau, la connexion propose de corriger l\'adresse', (tester) async {
    for (final (size, scale) in [(const Size(390, 844), 1.0), (const Size(360, 640), 2.0), (const Size(1280, 800), 1.3)]) {
      tester.view
        ..physicalSize = size
        ..devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      final api = FakeApi()..unreachable = true;
      await tester.pumpWidget(ProviderScope(
        key: UniqueKey(),
        overrides: [
          storeProvider.overrideWithValue(FakeStore()), apiProvider.overrideWithValue(api),
          accessServiceProvider.overrideWithValue(FakeAccess({for (final a in Access.values) a: AccessState.granted})),
        ],
        child: const ConvoiApp(),
      ));
      await tester.pumpAndSettle();
      Future<void> tap(String label) async {
        await tester.ensureVisible(find.text(label));
        await tester.pumpAndSettle();
        await tester.tap(find.text(label));
        await tester.pumpAndSettle();
      }

      expect(find.text('Adresse du serveur'), findsOneWidget);
      await tester.enterText(find.byType(TextFormField).first, 'm.martin@convoi.example');
      await tester.enterText(find.byType(TextFormField).last, 'Demo1234!');
      await tap('Me connecter');
      await tap("Vérifier l'adresse du serveur");
      await tester.enterText(find.byType(TextField), 'bureau');
      await tap('Vérifier et enregistrer');
      expect(find.textContaining("n'est pas complète"), findsOneWidget);
      await tester.enterText(find.byType(TextField), '192.168.1.21');
      await tap('Vérifier et enregistrer');
      expect(find.textContaining('ne répond pas'), findsOneWidget);
      await tester.enterText(find.byType(TextField), '192.168.1.20');
      await tap('Vérifier et enregistrer');
      expect(find.text('Connexion'), findsOneWidget);
      expect(api.address, 'http://192.168.1.20:3001/api');
    }
  });
}
