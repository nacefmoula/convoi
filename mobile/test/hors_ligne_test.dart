// Service sans réseau : pause, reprise et fin comptent au toucher, et partent seules ensuite, avec leur heure réelle.
import 'dart:async';

import 'package:flutter/widgets.dart' show Scrollable;
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/data.dart';
import 'package:convoi_conducteur/format.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/offline.dart';
import 'package:convoi_conducteur/outbox.dart';

import 'support/app.dart';

void main() {
  late Phone phone;
  setUp(() => phone = Phone()..inService());
  tearDown(() => phone.gps.close());

  /// Plus long que l'attente entre deux essais.
  const retry = Duration(seconds: 21);

  /// Reste après un bouton « Pause » ou « Reprendre », qui se garde une seconde du double toucher.
  const guard = Duration(milliseconds: 1100);

  Finder tag(String label) => find.text(label).first;
  DateTime sentAt(Object? at) => DateTime.parse(at! as String);
  Matcher near(DateTime time) => predicate<DateTime>((at) => at.isUtc && at.difference(time).abs() < const Duration(seconds: 30), 'proche de $time');

  Future<void> end(WidgetTester tester) async {
    await phone.tap(tester, 'Terminer');
    await phone.tap(tester, 'Terminer'); // confirmation
  }

  group('sans réseau', () {
    testWidgets('« Pause » coupe le GPS au toucher, le dit, puis part seule après les positions, avec son heure', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await phone.place(tester);
      final pausedAt = phone.now;
      await phone.tap(tester, 'Pause');
      expect(phone.gps.hasListener, isFalse, reason: 'le relevé est vraiment arrêté, sans attendre le bureau');
      expect(find.text('Reprendre'), findsOneWidget);
      expect(find.text('Hors ligne : positions et pause de ${hour(pausedAt)} en attente. L\'envoi partira seul, application ouverte.'), findsOneWidget);
      expect(phone.api.duty, isEmpty);

      phone.ahead = const Duration(minutes: 25);
      await phone.wait(tester, retry);
      expect(phone.api.duty, isEmpty);
      phone.api.offline = false;
      await phone.wait(tester, retry);
      expect([for (final (step, _) in phone.api.duty) step], ['positions', 'pause'], reason: 'les positions relevées avant la pause partent avant elle');
      expect(sentAt(phone.api.duty.last.$2), near(pausedAt.toUtc()), reason: "l'heure du geste, pas celle de l'envoi");
      expect(find.textContaining('Hors ligne'), findsNothing);
      expect(find.text('Reprendre'), findsOneWidget);
      expect(phone.listened, 1);
    });

    testWidgets('pause, reprise, fin : application fermée puis rouverte sans réseau, tout part dans l\'ordre', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      final start = phone.now;
      await phone.tap(tester, 'Pause');
      await tester.pump(guard);
      phone.ahead = const Duration(minutes: 30);
      await phone.tap(tester, 'Reprendre');
      await tester.pump(guard);
      expect(phone.gps.hasListener, isTrue, reason: 'le suivi reprend, même sans réseau');
      await phone.place(tester);
      phone.ahead = const Duration(hours: 2);
      await end(tester);
      expect(find.text('Démarrer mon service'), findsOneWidget);
      expect(phone.gps.hasListener, isFalse);

      await phone.kill(tester);
      final listened = phone.listened;
      await phone.open(tester);
      expect(tag('Hors service'), findsOneWidget);
      expect(find.textContaining('3 changements de service en attente'), findsOneWidget);

      phone.api.offline = false;
      await phone.wait(tester, retry);
      expect([for (final (step, _) in phone.api.duty) step], ['pause', 'resume', 'positions', 'end']);
      final times = [for (final (step, at) in phone.api.duty) if (step != 'positions') sentAt(at)];
      expect(times[0], near(start.toUtc()));
      expect(times[1], near(start.toUtc().add(const Duration(minutes: 30))));
      expect(times[2], near(start.toUtc().add(const Duration(hours: 2))));
      expect(phone.api.onDuty, isFalse);
      expect(phone.listened, listened, reason: 'service terminé : le GPS ne se rallume jamais');
      expect(find.textContaining('Hors ligne'), findsNothing);
      expect(phone.store.data.keys.where((k) => k.startsWith('envois')), isEmpty, reason: 'rien ne reste sur le téléphone');
    });

    testWidgets('le réseau revient application fermée : à la réouverture, la fin part sans rallumer le GPS', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await end(tester);
      await phone.kill(tester);
      phone.api.offline = false;
      final listened = phone.listened;
      await phone.open(tester);
      expect(phone.api.duty.single.$1, 'end');
      expect(phone.listened, listened, reason: 'le bureau croyait encore le service ouvert');
      expect(tag('Hors service'), findsOneWidget);
    });

    testWidgets('retour au premier plan : ce qui attend part tout de suite', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await end(tester);
      phone.hide(tester);
      phone.api.offline = false;
      phone.show(tester);
      await tester.pumpAndSettle();
      expect(phone.api.duty.single.$1, 'end');
    });

    testWidgets('application rouverte en service sans réseau : le service et ses boutons sont là', (tester) async {
      await phone.open(tester);
      await phone.kill(tester);
      phone.api.offline = true;
      await phone.open(tester);
      expect(tag('En service'), findsOneWidget);
      expect(phone.gps.hasListener, isTrue);
      await phone.tap(tester, 'Pause');
      expect(phone.gps.hasListener, isFalse);
    });

    testWidgets('un service vieux de plus d\'un jour n\'est pas repris sans réseau', (tester) async {
      await phone.open(tester);
      await phone.kill(tester);
      phone.api.offline = true;
      phone.ahead = const Duration(hours: 25);
      final listened = phone.listened;
      await phone.open(tester);
      expect(phone.listened, listened);
      expect(find.text('Réessayer'), findsOneWidget);
    });

    testWidgets('première ouverture sans réseau : l\'erreur est dite, jamais « Aucune mission » ni « Démarrer »', (tester) async {
      phone.api
        ..offline = true
        ..refusals['/me/missions'] = List.generate(9, (_) => ApiException('Pas de connexion avec le bureau.'));
      await phone.open(tester);
      expect(find.text('Réessayer'), findsNWidgets(2), reason: 'le service et les missions');
      expect(find.textContaining('Aucune mission'), findsNothing);
      expect(find.text('Démarrer mon service'), findsNothing);
      expect(find.text('Hors service'), findsNothing);
    });

    testWidgets('démarrer et se déconnecter attendent que la fin de service soit partie', (tester) async {
      final app = await phone.open(tester);
      phone.api.offline = true;
      await end(tester);
      final place = Place(latitude: 45, longitude: 4, at: phone.now);
      await expectLater(app.read(dutyProvider.notifier).start(place), throwsA(isA<ApiException>().having((e) => e.message, 'message', contains('fin de service'))));
      await phone.wait(tester, const Duration(seconds: 7));
      await phone.tap(tester, 'Profil');
      await tester.scrollUntilVisible(find.text('Me déconnecter'), 200, scrollable: find.byType(Scrollable).first);
      await phone.tap(tester, 'Me déconnecter');
      expect(find.textContaining("n’est pas encore arrivée au bureau"), findsOneWidget);
      expect(phone.api.logouts, 0);

      phone.api.offline = false;
      await phone.tap(tester, 'Me déconnecter');
      expect(phone.api.duty.single.$1, 'end');
      expect(phone.api.logouts, 1);
    });

    testWidgets('un double toucher sur « Pause » ne reprend pas le service', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await tester.tap(find.text('Pause'));
      await tester.pump(const Duration(milliseconds: 100));
      await tester.tap(find.text('Reprendre'));
      await tester.pumpAndSettle();
      expect(find.text('Reprendre'), findsOneWidget);
      expect(phone.gps.hasListener, isFalse);
    });

    testWidgets('une position arrivée juste après le toucher de « Pause » n\'est pas gardée', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await tester.tap(find.text('Pause'));
      await phone.place(tester); // avant que l'écran n'ait pu se redessiner
      expect(find.textContaining('Hors ligne : pause'), findsOneWidget);
      phone.api.offline = false;
      await phone.wait(tester, retry);
      expect(phone.api.duty.single.$1, 'pause');
      expect(phone.api.positions, isEmpty);
    });

    testWidgets('service suivi par un autre appareil : rien n\'est annoncé sans la réponse du bureau', (tester) async {
      phone.api.thisDevice = false;
      await phone.open(tester);
      phone.api.offline = true;
      await phone.tap(tester, 'Pause');
      expect(find.text('Reprendre'), findsNothing);
      expect(find.textContaining('Pas de connexion'), findsOneWidget);
      phone.api.offline = false;
      await tester.pump(guard);
      await phone.tap(tester, 'Pause');
      expect(phone.api.duty.single.$1, 'pause');
      expect(find.text('Reprendre'), findsOneWidget);
    });
  });

  group('le bureau et le téléphone ne disent pas la même chose', () {
    testWidgets('lecture du service en cours au moment de la pause : la réponse dépassée ne rallume pas le GPS', (tester) async {
      final app = await phone.open(tester);
      phone.api.hold = Completer();
      app.invalidate(dutyProvider);
      await tester.pump();
      await tester.tap(find.text('Pause'));
      await tester.pump(const Duration(milliseconds: 100));
      expect(phone.gps.hasListener, isFalse, reason: 'le bureau n\'a pas encore répondu');
      phone.api.hold!.complete();
      phone.api.hold = null;
      await tester.pumpAndSettle();
      expect(phone.api.duty.single.$1, 'pause');
      expect(find.text('Reprendre'), findsOneWidget);
      expect(phone.listened, 1);
    });

    testWidgets('réponse en retard : partie avant la pause, arrivée après, elle ne rallume pas le GPS', (tester) async {
      final app = await phone.open(tester);
      final late = phone.api.late['/me/duty/current'] = Completer();
      app.invalidate(dutyProvider);
      await tester.pump();
      await phone.tap(tester, 'Pause');
      expect(phone.api.duty.single.$1, 'pause', reason: 'la pause est déjà au bureau');
      late.complete(); // « en service », comme avant la pause
      await tester.pumpAndSettle();
      expect(find.text('Reprendre'), findsOneWidget);
      expect(phone.listened, 1);
    });

    testWidgets('réponse en retard : partie avant le démarrage, elle ne remet pas « Hors service »', (tester) async {
      phone.api.onDuty = false;
      final app = await phone.open(tester);
      final late = phone.api.late['/me/duty/current'] = Completer();
      app.invalidate(dutyProvider);
      await tester.pump();
      await app.read(dutyProvider.notifier).start(Place(latitude: 45, longitude: 4, at: phone.now));
      late.complete();
      await tester.pumpAndSettle();
      expect(tag('En service'), findsOneWidget);
      expect(phone.gps.hasListener, isTrue);
    });

    testWidgets('service terminé par le bureau entre-temps : le conducteur est prévenu', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await phone.tap(tester, 'Pause');
      phone.api
        ..onDuty = false
        ..offline = false;
      await phone.wait(tester, retry);
      expect(phone.api.duty, isEmpty);
      expect(tag('Hors service'), findsOneWidget);
      expect(find.text('Le bureau a terminé votre service.'), findsOneWidget);
      await tester.tap(find.byTooltip('Fermer cet avis'));
      await tester.pumpAndSettle();
      expect(find.text('Le bureau a terminé votre service.'), findsNothing);
    });

    testWidgets('geste déjà fait depuis un autre appareil : rien à renvoyer, aucun message', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await phone.tap(tester, 'Pause');
      phone.api
        ..active = false
        ..offline = false;
      await phone.wait(tester, retry);
      expect(phone.api.duty, isEmpty);
      expect(find.text('Reprendre'), findsOneWidget);
      expect(find.textContaining('Hors ligne'), findsNothing);
    });

    testWidgets('un nouveau service a commencé ailleurs : la fin de l\'ancien ne le termine pas', (tester) async {
      await phone.open(tester);
      phone.api.offline = true;
      await end(tester);
      phone.api
        ..session = 's2'
        ..thisDevice = false
        ..offline = false;
      await phone.wait(tester, retry);
      expect(phone.api.duty, isEmpty);
      expect(phone.api.onDuty, isTrue);
      expect(tag('En service'), findsOneWidget);
      expect(phone.gps.hasListener, isFalse);
    });

    testWidgets('409 au moment de l\'envoi : abandonné, l\'état du bureau est relu', (tester) async {
      await phone.open(tester);
      phone.api.refusals['/me/duty/pause'] = [ApiException('Aucun service en cours', status: 409)];
      await phone.tap(tester, 'Pause');
      expect(phone.api.duty, isEmpty);
      expect(find.textContaining('Hors ligne'), findsNothing);
      expect(tag('En service'), findsOneWidget, reason: "le bureau dit toujours « en service » : c'est lui qui fait foi");
    });
  });

  testWidgets('la file d\'un conducteur ne part jamais au nom d\'un autre', (tester) async {
    await phone.open(tester);
    phone.api.offline = true;
    await phone.place(tester);
    await end(tester);
    await phone.kill(tester);

    // Un autre conducteur se connecte sur le même téléphone, avec du réseau et son propre service
    phone
      ..login('u2', 'Karim', 'k.diallo@convoi.example')
      ..api.session = 's9'
      ..api.offline = false;
    await phone.open(tester);
    await phone.wait(tester, retry);
    expect(phone.api.duty, isEmpty);
    expect(phone.api.onDuty, isTrue);
    await phone.kill(tester);

    // Marc revient : sa fin de service l'attendait
    phone
      ..login('u1', 'Marc', 'm.martin@convoi.example')
      ..api.session = 's1';
    await phone.open(tester);
    await phone.wait(tester, retry);
    expect([for (final (step, _) in phone.api.duty) step], ['positions', 'end']);
  });

  group('positions refusées', () {
    for (final code in [401, 408, 425, 429, 500, 503]) {
      testWidgets('$code : passager, le lot est gardé puis renvoyé', (tester) async {
        await phone.open(tester);
        phone.api.refusals['/me/positions'] = [ApiException('Plus tard', status: code)];
        await phone.place(tester);
        expect(phone.api.positions, isEmpty);
        expect(find.text('Hors ligne : positions en attente'), findsOneWidget);
        await phone.wait(tester, retry);
        expect(phone.api.positions, hasLength(1));
        expect(find.textContaining('Hors ligne'), findsNothing);
      });
    }

    for (final code in [400, 403, 409]) {
      testWidgets('$code : définitif, le lot est abandonné et ne bloque pas la suite', (tester) async {
        final app = await phone.open(tester);
        phone.api.refusals['/me/positions'] = [ApiException('Refusé', status: code)];
        await phone.place(tester);
        await phone.wait(tester, retry);
        expect(phone.api.positions, isEmpty);
        expect(find.textContaining('Hors ligne'), findsNothing);
        app.read(outboxProvider)!.addPlace(Place(latitude: 46, longitude: 5, at: phone.now));
        await tester.pumpAndSettle();
        expect(phone.api.positions.single, containsPair('latitude', 46));
      });
    }

    testWidgets('« Retry-After » : aucun essai avant l\'heure, même avec de nouvelles positions', (tester) async {
      final app = await phone.open(tester);
      phone.api.refusals['/me/positions'] = [ApiException('Trop vite', status: 429, retryAfter: const Duration(seconds: 90))];
      await phone.place(tester);
      final outbox = app.read(outboxProvider)!..addPlace(Place(latitude: 46, longitude: 5, at: phone.now));
      await phone.wait(tester, const Duration(seconds: 80));
      outbox.addPlace(Place(latitude: 47, longitude: 6, at: phone.now));
      await tester.pumpAndSettle();
      expect(phone.api.duty, isEmpty);
      await phone.wait(tester, const Duration(seconds: 11));
      expect(phone.api.duty, [('positions', 3)], reason: 'tout part en une fois, dans le même lot');
    });
  });

  test("iPhone : les jetons se lisent aussi écran verrouillé, sinon rien ne partirait pendant le service", () {
    expect(Store.storage.iOptions.params['accessibility'], 'first_unlock_this_device');
  });

  test('le bandeau dit ce qui attend', () {
    final at = DateTime(2026, 12, 21, 17, 42);
    PendingStep item(DutyStep step) => PendingStep(step, at, 's1');
    expect(const Waiting(positions: 3).label, 'Hors ligne : positions en attente');
    expect(const Waiting(positions: 3, sos: true).label, 'Hors ligne : positions et SOS en attente');
    expect(Waiting(steps: [item(DutyStep.end)]).label, startsWith('Hors ligne : fin de service de 17:42 en attente. '));
    expect(Waiting(positions: 1, steps: [item(DutyStep.pause), item(DutyStep.resume)], sos: true).label, startsWith('Hors ligne : positions, pause de 17:42, reprise de 17:42 et SOS en attente. '));
  });
}
