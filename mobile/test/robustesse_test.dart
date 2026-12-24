// Pannes du téléphone, longues coupures et gestes trop rapides : l'application se remet seule, et parle simplement.
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/data.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/screens/delivered_screen.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app.dart';

const _bug = "Quelque chose s’est mal passé sur le téléphone";

void main() {
  late Phone phone;
  setUp(() => phone = Phone());
  tearDown(() => phone.gps.close());

  Future<void> pressSos(WidgetTester tester) async {
    final finger = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
    await tester.pump(const Duration(milliseconds: 1100));
    await finger.up();
    await tester.pumpAndSettle();
  }

  group('SOS', () {
    testWidgets('erreur imprévue : jamais bloqué sur « Envoi du SOS… », les essais continuent', (tester) async {
      await phone.open(tester);
      await pressSos(tester);
      phone.api.broken['/me/sos'] = StateError('réponse illisible');
      await phone.tap(tester, 'Accident');
      expect(find.text('SOS pas encore envoyé'), findsOneWidget);
      expect(find.textContaining(_bug), findsOneWidget);
      phone.api.broken.clear();
      await phone.wait(tester, const Duration(seconds: 6));
      expect(find.text('SOS envoyé'), findsOneWidget);
      expect(phone.api.sosCalls.map((c) => c['requestId']).toSet(), hasLength(1));
    });

    testWidgets('nouvel essai automatique : l\'écran ne clignote pas, et un seul appel à la fois', (tester) async {
      await phone.open(tester);
      await pressSos(tester);
      phone.api.offline = true;
      await phone.tap(tester, 'Accident');
      phone.api.sending = Completer();
      await tester.pump(const Duration(seconds: 5));
      await tester.pump(const Duration(milliseconds: 300));
      expect(phone.api.sosCalls, hasLength(2));
      expect(find.text('SOS pas encore envoyé'), findsOneWidget);
      await tester.pump(const Duration(seconds: 20));
      expect(phone.api.sosCalls, hasLength(2), reason: 'le deuxième appel attend toujours sa réponse');
      phone.api.offline = false;
      phone.api.sending!.complete();
      await tester.pumpAndSettle();
      expect(find.text('SOS envoyé'), findsOneWidget);
    });

    testWidgets('longue coupure : la réponse du bureau finit par s\'afficher', (tester) async {
      phone.api.sos = {'id': 's1', 'sosNature': 'ACCIDENT', 'status': 'OPEN', 'createdAt': DateTime.now().toIso8601String(), 'photos': <dynamic>[]};
      await phone.open(tester);
      phone.api.broken['/me/sos/current'] = ApiException('Pas de connexion avec le bureau.', unreachable: true);
      for (var i = 0; i < 20; i++) {
        await phone.wait(tester, const Duration(seconds: 30));
      }
      phone.api
        ..broken.clear()
        ..sos!['status'] = 'IN_PROGRESS';
      for (var i = 0; i < 4; i++) {
        await phone.wait(tester, const Duration(seconds: 10));
      }
      expect(find.textContaining('pris en charge par le bureau'), findsOneWidget);
    });
  });

  testWidgets('lettres illisibles pendant une longue coupure : relues seules au retour du réseau', (tester) async {
    phone.api.broken['/me/waybills'] = ApiException('Pas de connexion avec le bureau.', unreachable: true);
    final app = await phone.open(tester);
    app.listen(waybillsProvider, (_, _) {});
    for (var i = 0; i < 20; i++) {
      await phone.wait(tester, const Duration(seconds: 30));
    }
    expect(app.read(waybillsProvider).hasError, isTrue);
    phone.api.broken.clear();
    await phone.wait(tester, const Duration(seconds: 31));
    expect(app.read(waybillsProvider).hasError, isFalse);
  });

  testWidgets('message lu pendant une relecture : il ne revient pas et ne sonne plus', (tester) async {
    phone.api.message('b1', 'Quai 4 au lieu du quai 2');
    await phone.open(tester);
    final late = phone.api.late['/me/messages'] = Completer();
    await tester.pump(const Duration(seconds: 10)); // cette relecture part maintenant, avec le message encore non lu
    await phone.tap(tester, "J'ai lu et compris");
    expect(phone.ringer.ringing, isFalse);
    late.complete();
    await tester.pumpAndSettle();
    expect(find.text('Quai 4 au lieu du quai 2'), findsNothing);
    expect(phone.ringer.ringing, isFalse);
  });

  testWidgets('heure du téléphone reculée pendant le service : le suivi continue', (tester) async {
    phone.inService();
    await phone.open(tester);
    await phone.place(tester, speed: 50);
    final sent = phone.api.positions.length;
    expect(sent, greaterThan(0));
    phone.ahead = const Duration(minutes: -30);
    await phone.place(tester, speed: 50);
    expect(phone.api.positions, hasLength(sent + 1));
  });

  testWidgets("activation restée sans réponse : le second essai ouvre la session, le code ayant déjà servi", (tester) async {
    phone.store.data.clear();
    phone.api.onDuty = false;
    await phone.open(tester);
    await phone.tap(tester, 'Première connexion ? Activer mon compte');
    for (final (i, text) in ['m.martin@convoi.example', 'ABCD', 'Demo1234!'].indexed) {
      await tester.enterText(find.byType(TextFormField).at(i), text);
    }
    const refused = "Code d'activation invalide ou expiré";
    phone.api.refusals['/auth/activate'] = [ApiException(refused, status: 400), ApiException('Pas de connexion avec le bureau.', unreachable: true), ApiException(refused, status: 400)];
    // Vrai mauvais code : le refus, sans essai de connexion
    await phone.tap(tester, 'Activer mon compte');
    expect(find.text(refused), findsOneWidget);
    expect(phone.api.logins, isEmpty);
    await phone.tap(tester, 'Activer mon compte');
    expect(find.textContaining('Pas de connexion'), findsOneWidget);
    await phone.tap(tester, 'Activer mon compte');
    expect(phone.api.logins, hasLength(1));
    expect(find.text('Activer mon compte'), findsNothing);
  });

  group('stockage du téléphone', () {
    testWidgets('occupé un instant : la session est retrouvée', (tester) async {
      phone.store.failures = 1;
      await phone.open(tester);
      await phone.wait(tester, const Duration(seconds: 1));
      expect(find.text('Bonjour Marc'), findsOneWidget);
    });

    testWidgets('illisible ou abîmé : la connexion, pas un écran de lancement sans fin', (tester) async {
      phone.store.failures = 6; // trois essais pour la session, trois pour un SOS resté en attente
      await phone.open(tester);
      await phone.wait(tester, const Duration(seconds: 1));
      expect(find.text('Me connecter'), findsOneWidget);
      phone.store.data['user'] = '{abîmé';
      await phone.open(tester);
      await phone.wait(tester, const Duration(seconds: 1));
      expect(find.text('Me connecter'), findsOneWidget);
    });

    testWidgets('plein à la connexion : une phrase simple, et on peut réessayer', (tester) async {
      phone.store.data.clear();
      await phone.open(tester);
      await tester.enterText(find.byType(TextField).first, 'm.martin@convoi.example');
      await tester.enterText(find.byType(TextField).last, 'Demo1234!');
      phone.store.failures = 1;
      await phone.tap(tester, 'Me connecter');
      expect(find.textContaining(_bug), findsOneWidget);
      await phone.tap(tester, 'Me connecter');
      expect(find.text('Me connecter'), findsNothing);
    });
  });

  group('démarrer le service', () {
    testWidgets('double toucher : un seul démarrage', (tester) async {
      phone.api.inspected.addAll(['truck', 'trailer']);
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/service'));
      await tester.pumpAndSettle();
      final button = find.widgetWithText(FilledButton, 'Démarrer mon service');
      phone.api.sending = Completer();
      await tester.tap(button);
      await tester.tap(button);
      phone.api.sending!.complete();
      await tester.pumpAndSettle();
      expect(phone.api.starts, 1);
    });

    testWidgets('véhicules illisibles : aucune erreur technique à l\'écran', (tester) async {
      phone.api.broken['/me/available-vehicles'] = const FormatException('Unexpected character');
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/camion'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Unexpected'), findsNothing);
      expect(find.textContaining(_bug), findsOneWidget);
    });
  });

  testWidgets('lecteur d\'écran : l\'écran de livraison ne part pas tout seul', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(accessibleNavigation: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    final app = await phone.open(tester);
    unawaited(app.read(routerProvider).push('/mission/m1/livree'));
    await tester.pumpAndSettle();
    await phone.wait(tester, DeliveredScreen.wait * 2);
    expect(find.text('Mission livrée'), findsOneWidget);
    expect(find.textContaining('Retour automatique'), findsNothing);
  });

  testWidgets('écran impossible à construire : une phrase simple', (tester) async {
    await tester.pumpWidget(const BrokenView());
    expect(find.textContaining("n'a pas pu s'afficher"), findsOneWidget);
  });
}
