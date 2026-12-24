// Le SOS part toujours, ou le dit : ni un autre envoi, ni la session, ni l'arrêt de l'application ne le font oublier.
import 'dart:async';
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/clock.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/models.dart';
import 'package:convoi_conducteur/outbox.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:convoi_conducteur/screens/sos_screen.dart';
import 'package:convoi_conducteur/session.dart';
import 'package:convoi_conducteur/sos.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app.dart';
import 'support/fakes.dart';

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
    await tester.scrollUntilVisible(find.text(nature), 80, scrollable: find.descendant(of: find.byType(SosScreen), matching: find.byType(Scrollable)).first);
    await tester.ensureVisible(find.text(nature));
    await tester.pump();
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
    await tester.tap(find.text("Fermer cet écran"));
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
    expect(find.text("Fermer cet écran"), findsOneWidget);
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

  for (final (size, scale) in [(const Size(360, 640), 1.0), (const Size(360, 640), 1.3), (const Size(360, 740), 1.0), (const Size(412, 915), 2.0), (const Size(800, 360), 1.0)]) {
    testWidgets('SOS pas encore envoyé, $size, texte ×$scale : le 112 se lit sans défiler', (tester) async {
      tester.view.padding = const FakeViewPadding(top: 24);
      await phone.open(tester, size: size, scale: scale);
      await hold(tester);
      await cut(tester, 'Panne');
      final line = find.text('Danger immédiat : appelez le 112.');
      final page = tester.getRect(find.ancestor(of: line, matching: find.byType(SingleChildScrollView)).first);
      expect(tester.getRect(line).bottom, lessThanOrEqualTo(page.bottom));
      expect(tester.takeException(), isNull);
    });
  }

  for (final (size, keyboard, scale) in [(const Size(800, 360), 200.0, 1.0), (const Size(915, 412), 200.0, 1.0), (const Size(360, 640), 260.0, 1.3), (const Size(360, 640), 0.0, 2.0), (const Size(412, 915), 0.0, 1.0)]) {
    testWidgets('rappel du SOS en attente, $size, clavier $keyboard, texte ×$scale : rien ne déborde', (tester) async {
      final app = await phone.open(tester, size: size, scale: scale);
      await hold(tester);
      await cut(tester, 'Panne');
      await tester.ensureVisible(find.text('Fermer cet écran'));
      await tester.tap(find.text('Fermer cet écran'));
      await few(tester);
      expect(tester.takeException(), isNull);
      for (final path in ['/panne', '/note-de-frais', '/conge', '/lettre', '/pannes', '/localisation']) {
        unawaited(app.read(routerProvider).push(path));
        await few(tester);
        tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
        await few(tester);
        expect(tester.takeException(), isNull, reason: path);
        expect(find.textContaining('SOS Panne pas encore envoyé'), findsWidgets, reason: path);
        tester.view.viewInsets = FakeViewPadding.zero;
        app.read(routerProvider).pop();
        await few(tester);
      }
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

  void stored(Duration ago, {String user = 'u1', String nature = 'accident'}) =>
      phone.store.data['sos'] = jsonEncode({'user': user, 'nature': nature, 'requestId': 'r1', 'at': DateTime.now().subtract(ago).toUtc().toIso8601String()});

  group('vieux SOS retrouvé, un autre pas encore clos au bureau', () {
    setUp(() {
      stored(const Duration(hours: 2));
      phone.api.sos = open(const Duration(hours: 6));
    });

    testWidgets("« Oui » montre le choix, jamais l'ancien SOS ; rien n'est annoncé parti", (tester) async {
      await phone.open(tester);
      expect(find.textContaining("n'est peut-être pas arrivé"), findsOneWidget);
      await phone.tap(tester, "Oui, choisir l'urgence");
      expect(find.text('Quelle urgence ?'), findsOneWidget);
      expect(phone.api.sosCalls, isEmpty);
      await phone.tap(tester, 'Accident');
      expect(phone.api.sosCalls.single['requestId'], isNot('r1'));
      expect(find.text('SOS envoyé'), findsOneWidget);
    });

    testWidgets("« Oui » puis « Annuler » : la question revient, l'appel n'est pas oublié", (tester) async {
      await phone.open(tester);
      await phone.tap(tester, "Oui, choisir l'urgence");
      await phone.tap(tester, 'Annuler');
      expect(find.text("Toujours besoin d'aide ?"), findsOneWidget);
      expect(phone.store.data, contains('sos'));
    });
  });

  group('un long moment sans réseau', () {
    Future<void> late(WidgetTester tester, {required bool signedOut}) async {
      await phone.open(tester);
      await hold(tester);
      await cut(tester, 'Panne');
      if (signedOut) phone.api.onExpired!();
      await few(tester);
      phone.ahead = const Duration(hours: 20);
      phone.api.broken.clear();
    }

    testWidgets('application restée ouverte et connectée : les essais continuent sans rien demander', (tester) async {
      await late(tester, signedOut: false);
      await back(tester);
      expect(find.text('SOS envoyé'), findsOneWidget);
    });

    testWidgets('session fermée, reconnecté 20 h après : on demande avant', (tester) async {
      await late(tester, signedOut: true);
      final calls = phone.api.sosCalls.length;
      await tester.enterText(find.byType(TextFormField).at(0), 'm.martin@convoi.example');
      await tester.enterText(find.byType(TextFormField).at(1), 'Demo1234!');
      await tester.ensureVisible(find.text('Me connecter'));
      await tester.tap(find.text('Me connecter'));
      await few(tester);
      await tester.pump(const Duration(seconds: 6));
      await few(tester);
      expect(phone.api.sosCalls, hasLength(calls));
      expect(find.text("Toujours besoin d'aide ?"), findsOneWidget);
    });
  });

  test("un autre conducteur se connecte pendant la recherche GPS : rien ne part à son nom", () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    final gps = _SlowGps(), api = _OtherDriver()..onDuty = false;
    final app = ProviderContainer(overrides: [
      storeProvider.overrideWithValue(phone.store), apiProvider.overrideWithValue(api), locationProvider.overrideWithValue(gps),
      clockProvider.overrideWithValue(() => phone.now), draftsProvider.overrideWithValue(phone.drafts), cameraProvider.overrideWithValue(phone.camera),
    ]);
    addTearDown(app.dispose);
    Future<void> pause() => Future<void>.delayed(const Duration(milliseconds: 30));
    app.listen(sosCallProvider, (_, _) {});
    await app.read(sessionProvider.future);
    unawaited(app.read(sosCallProvider.notifier).send(SosNature.accident));
    await pause();
    expect(app.read(sosCallProvider)?.trying, isTrue);
    api.onExpired!();
    await pause();
    await app.read(sessionProvider.notifier).login('k.diallo@convoi.example', 'Demo1234!');
    await pause();
    gps.found.complete();
    await pause();
    expect(app.read(sessionProvider).value?.user?.id, 'u2');
    expect(api.sosCalls, isEmpty);
    expect(app.read(sosCallProvider), isNull);
  });

  testWidgets("SOS refermé pendant l'envoi : le formulaire le rappelle, puis dit qu'il est parti", (tester) async {
    final app = await phone.open(tester);
    unawaited(app.read(routerProvider).push('/lettre'));
    await few(tester);
    await hold(tester);
    phone.api.sending = Completer();
    await tester.tap(find.text('Malaise'));
    await few(tester);
    await tester.tap(find.text('Fermer cet écran'));
    await few(tester);
    expect(find.textContaining('SOS Malaise pas encore envoyé').hitTestable(), findsOneWidget);
    phone.api.sending!.complete();
    phone.api.sending = null;
    await few(tester);
    expect(find.text('SOS envoyé au bureau'), findsOneWidget);
    expect(find.textContaining('pas encore envoyé'), findsNothing);
  });

  testWidgets("la situation s'aggrave pendant l'envoi : une autre urgence part tout de suite", (tester) async {
    await phone.open(tester);
    await hold(tester);
    await cut(tester, 'Panne');
    await tester.tap(find.text("Changer l'urgence"));
    await few(tester);
    phone.api.broken.clear();
    await tester.tap(find.text('Accident'));
    await few(tester);
    expect(phone.api.sosCalls.last['nature'], 'ACCIDENT');
    expect(phone.api.sosCalls.last['requestId'], isNot(phone.api.sosCalls.first['requestId']));
    expect(find.text('SOS envoyé'), findsOneWidget);
    final calls = phone.api.sosCalls.length;
    await tester.pump(const Duration(seconds: 6));
    expect(phone.api.sosCalls, hasLength(calls));
  });

  testWidgets("« Changer l'urgence » puis « Annuler » : le premier appel continue", (tester) async {
    await phone.open(tester);
    await hold(tester);
    await cut(tester, 'Panne');
    await tester.tap(find.text("Changer l'urgence"));
    await few(tester);
    await tester.tap(find.text('Annuler'));
    await few(tester);
    expect(find.text('SOS pas encore envoyé'), findsOneWidget);
    await back(tester);
  });

  testWidgets("abandonné pendant un essai : l'écran se ferme, rien n'est annoncé parti", (tester) async {
    await phone.open(tester);
    await hold(tester);
    await cut(tester, 'Panne');
    phone.api.broken.clear();
    final gate = phone.api.sending = Completer();
    await tester.pump(const Duration(seconds: 6));
    await few(tester);
    await tester.ensureVisible(find.text('Abandonner le SOS'));
    await tester.tap(find.text('Abandonner le SOS'));
    await few(tester);
    expect(find.byType(SosScreen), findsNothing);
    gate.complete();
    await few(tester);
    expect(find.text('SOS envoyé au bureau'), findsNothing);
  });

  testWidgets("écriture refusée par le téléphone : retentée à l'essai suivant", (tester) async {
    await phone.open(tester);
    await hold(tester);
    phone.store.failures = 1;
    await cut(tester, 'Agression');
    expect(phone.store.data, isNot(contains('sos')));
    await tester.pump(const Duration(seconds: 6));
    await few(tester);
    expect(phone.store.data, contains('sos'));
    await back(tester);
    expect(phone.store.data, isNot(contains('sos')));
  });
}

class _SlowGps implements LocationSource {
  final found = Completer<void>();

  @override
  Future<Place> current({Duration limit = Duration.zero}) async {
    await found.future;
    return Place(latitude: 45, longitude: 4, at: DateTime.now());
  }

  @override
  Stream<Place> watch() => const Stream.empty();

  @override
  Future<void> openSettings() async {}
}

class _OtherDriver extends FakeApi {
  @override
  Future<Map<String, dynamic>> login(Map<String, dynamic> body) async =>
      {'accessToken': 'a2', 'refreshToken': 'r2', 'user': {'id': 'u2', 'email': body['email'], 'firstName': 'Karim', 'role': 'CONDUCTEUR'}};
}
