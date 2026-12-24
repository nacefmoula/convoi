// Le SOS part toujours, ou le dit : ni un autre envoi, ni la session, ni l'arrêt de l'application ne le font oublier.
import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/outbox.dart';
import 'package:convoi_conducteur/screens/sos_screen.dart';
import 'package:convoi_conducteur/session.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app.dart';

void main() {
  late Phone phone;
  setUp(() => phone = Phone()..inService());
  tearDown(() => phone.gps.close());

  // Des images une à une : la roue de l'envoi ne s'arrête jamais
  Future<void> few(WidgetTester tester) async {
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> hold(WidgetTester tester) async {
    final finger = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
    await tester.pump(const Duration(milliseconds: 1200));
    await finger.up();
    await few(tester);
  }

  Future<void> cut(WidgetTester tester, String nature) async {
    phone.api.broken['/me/sos'] = ApiException('Pas de connexion avec le bureau.', unreachable: true);
    await tester.tap(find.text(nature));
    await few(tester);
    expect(find.text('SOS pas encore envoyé'), findsOneWidget);
  }

  Future<void> back(WidgetTester tester) async {
    phone.api.broken.clear();
    await tester.pump(const Duration(seconds: 6));
    await few(tester);
    expect(phone.api.sos, isNotNull);
    expect(phone.api.sosCalls.map((c) => c['requestId']).toSet(), hasLength(1));
  }

  Map<String, dynamic> open(Duration ago) =>
      {'id': 's1', 'sosNature': 'PANNE', 'status': 'IN_PROGRESS', 'createdAt': DateTime.now().subtract(ago).toIso8601String(), 'photos': <dynamic>[]};

  group("un autre envoi se termine pendant le SOS : l'écran SOS reste, puis le formulaire se ferme", () {
    testWidgets('lettre de voiture', (tester) async {
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/lettre?mission=m1'));
      await tester.pumpAndSettle();
      for (final step in ['Photographier la lettre', 'Continuer', 'Passer', 'Non']) {
        await phone.tap(tester, step);
      }
      final gate = phone.api.sending = Completer();
      await tester.tap(find.text('Envoyer la lettre'));
      await few(tester);
      await hold(tester);
      phone.api.sending = null;
      await cut(tester, 'Agression');
      gate.complete();
      await few(tester);
      expect(phone.api.letters, hasLength(1));
      expect(find.byType(SosScreen), findsOneWidget);
      await back(tester);
      expect(find.text('SOS envoyé'), findsOneWidget);
      await phone.tap(tester, 'Fermer');
      expect(find.text('Envoyer la lettre'), findsNothing);
    });

    testWidgets('démarrage du service', (tester) async {
      phone.api.onDuty = false;
      await phone.open(tester);
      await phone.tap(tester, 'Démarrer mon service');
      final gate = phone.api.sending = Completer();
      await tester.tap(find.text('Démarrer mon service').last);
      await few(tester);
      await hold(tester);
      phone.api.sending = null;
      await cut(tester, 'Accident');
      gate.complete();
      await few(tester);
      expect(find.byType(SosScreen), findsOneWidget);
      await back(tester);
    });

    testWidgets('livraison : son écran de réussite attend la fermeture du SOS', (tester) async {
      phone.api.mission = 'IN_PROGRESS';
      for (final step in ['enroute', 'arrived', 'loaded']) {
        phone.api.stamps[step] = DateTime.now().toUtc().toIso8601String();
      }
      phone.api.letters.add({'id': 'w', 'number': '1', 'missionId': 'm1', 'hasReserve': false, 'reserveReason': null, 'scannedAt': DateTime.now().toIso8601String(), 'pages': [{'kind': 'DOCUMENT'}]});
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/mission/m1'));
      await tester.pumpAndSettle();
      final gate = phone.api.late['/me/missions'] = Completer();
      await tester.tap(find.text('Livré').last);
      await few(tester);
      await hold(tester);
      await cut(tester, 'Accident');
      gate.complete();
      await few(tester);
      expect(find.byType(SosScreen), findsOneWidget);
      await back(tester);
      await phone.tap(tester, 'Fermer');
      expect(find.text('Mission livrée'), findsOneWidget);
      expect(find.byType(SosButton).hitTestable(), findsWidgets);
    });
  });

  testWidgets("écran SOS refermé avant l'envoi : l'appel continue, et l'accueil le dit", (tester) async {
    await phone.open(tester);
    await hold(tester);
    await cut(tester, 'Panne');
    await tester.tap(find.text("Fermer, l'envoi continue"));
    await few(tester);
    expect(find.textContaining('SOS Panne pas encore envoyé'), findsOneWidget);
    await back(tester);
    expect(find.textContaining('SOS Panne envoyé à'), findsOneWidget);
  });

  testWidgets("pendant l'envoi, réseau très lent : le 112 est affiché et l'écran se ferme", (tester) async {
    await phone.open(tester);
    await hold(tester);
    phone.api.sending = Completer();
    await tester.tap(find.text('Malaise'));
    await few(tester);
    expect(find.text('Envoi du SOS…'), findsOneWidget);
    expect(find.textContaining('112'), findsOneWidget);
    expect(find.text("Fermer, l'envoi continue"), findsOneWidget);
    phone.api.sending!.complete();
    await few(tester);
    expect(find.text('SOS envoyé'), findsOneWidget);
  });

  testWidgets("abandonné : rien ne repart, même à la réouverture", (tester) async {
    await phone.open(tester);
    await hold(tester);
    await cut(tester, 'Malaise');
    await tester.tap(find.text('Abandonner le SOS'));
    await few(tester);
    final calls = phone.api.sosCalls.length;
    phone.api.broken.clear();
    await phone.kill(tester);
    await phone.open(tester);
    await phone.wait(tester, const Duration(seconds: 6));
    expect(phone.api.sosCalls, hasLength(calls));
  });

  group("l'application est arrêtée avant l'envoi", () {
    Future<void> reopen(WidgetTester tester, Duration later) async {
      await phone.open(tester);
      await hold(tester);
      await cut(tester, 'Agression');
      await phone.kill(tester);
      phone.ahead += later;
      await phone.open(tester, settle: false);
      await few(tester);
    }

    testWidgets('rouverte peu après : le même appel repart seul', (tester) async {
      await reopen(tester, const Duration(minutes: 5));
      expect(find.text('SOS pas encore envoyé'), findsOneWidget);
      await back(tester);
      expect(phone.store.data, isNot(contains('sos')));
    });

    testWidgets('rouverte des heures après : on demande avant', (tester) async {
      await reopen(tester, const Duration(hours: 3));
      phone.api.broken.clear();
      final calls = phone.api.sosCalls.length;
      await tester.pump(const Duration(seconds: 6));
      expect(find.text("Toujours besoin d'aide ?"), findsOneWidget);
      expect(phone.api.sosCalls, hasLength(calls));
      await phone.tap(tester, "Oui, choisir l'urgence");
      await phone.tap(tester, 'Agression');
      expect(find.text('SOS envoyé'), findsOneWidget);
    });
  });

  testWidgets('session refusée pendant le SOS : la connexion le dit ; reconnecté, il repart', (tester) async {
    await phone.open(tester);
    await hold(tester);
    await cut(tester, 'Agression');
    phone.api.onExpired!();
    await few(tester);
    expect(find.textContaining("n'est pas parti. Appelez le 112 ou le bureau"), findsOneWidget);
    phone.api.broken.clear();
    await tester.enterText(find.byType(TextFormField).at(0), 'm.martin@convoi.example');
    await tester.enterText(find.byType(TextFormField).at(1), 'Demo1234!');
    await tester.ensureVisible(find.text('Me connecter'));
    await tester.tap(find.text('Me connecter'));
    await few(tester);
    expect(phone.api.sosCalls.map((c) => c['requestId']).toSet(), hasLength(1));
    expect(phone.api.sos, isNotNull);
  });

  testWidgets("le SOS d'un autre conducteur ne part jamais sous mon nom", (tester) async {
    phone.store.data['sos'] = jsonEncode({'user': 'u9', 'nature': 'accident', 'requestId': 'x', 'at': DateTime.now().toUtc().toIso8601String()});
    await phone.open(tester);
    await phone.wait(tester, const Duration(seconds: 6));
    expect(phone.api.sosCalls, isEmpty);
    expect(phone.store.data, isNot(contains('sos')));
  });

  testWidgets("ancien SOS pas encore clos : un nouvel appel montre d'abord le choix", (tester) async {
    phone.api.sos = open(const Duration(hours: 6));
    await phone.open(tester);
    await hold(tester);
    expect(find.text('Quelle urgence ?'), findsOneWidget);
    expect(find.textContaining('pas encore clos'), findsOneWidget);
    await phone.tap(tester, 'Accident');
    expect(phone.api.sosCalls.single['nature'], 'ACCIDENT');
  });

  testWidgets('« Revoir la formation » en service : le SOS reste possible en roulant', (tester) async {
    final app = await phone.open(tester);
    await app.read(sessionProvider.notifier).replayTraining();
    await tester.pumpAndSettle();
    await phone.place(tester, speed: 60);
    await hold(tester);
    expect(find.byType(SosScreen), findsOneWidget);
    expect(find.text('Quelle urgence ?'), findsOneWidget);
  });

  for (final (size, scale) in [(const Size(800, 360), 1.0), (const Size(853, 384), 1.0), (const Size(915, 412), 1.3), (const Size(1280, 800), 1.0)]) {
    testWidgets('écran couché $size, texte ×$scale : le bouton SOS est entier à l\'écran', (tester) async {
      tester.view.padding = const FakeViewPadding(top: 24);
      await phone.open(tester, size: size, scale: scale);
      final button = tester.getRect(find.byType(SosButton).last);
      expect(button.bottom, lessThanOrEqualTo(size.height));
      await hold(tester);
      expect(find.text('Quelle urgence ?'), findsOneWidget);
    });
  }

  testWidgets('deux heures sans réseau, puis arrêt : au plus dix positions perdues', (tester) async {
    final app = await phone.open(tester);
    phone.api.offline = true;
    final outbox = app.read(outboxProvider)!, start = phone.now;
    for (var i = 0; i < 725; i++) {
      outbox.addPlace(Place(latitude: 45, longitude: 4, at: start.add(Duration(seconds: 10 * i)), speedKmh: 80));
      if (i % 50 == 0) await tester.pump(const Duration(milliseconds: 10));
    }
    await tester.pump(const Duration(milliseconds: 10));
    await phone.kill(tester);
    phone.api.offline = false;
    await phone.open(tester);
    await phone.wait(tester, const Duration(seconds: 21));
    expect(phone.api.positions.length, greaterThanOrEqualTo(715));
  });
}
