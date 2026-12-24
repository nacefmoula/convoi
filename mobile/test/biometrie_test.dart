import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/biometrics.dart';
import 'package:convoi_conducteur/clock.dart';
import 'package:convoi_conducteur/external.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/messages.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

/// Déverrouillage par empreinte ou visage : le plugin du système est simulé, l'application n'en reçoit que oui ou non.
void main() {
  late FakeApi api;
  late FakeStore store;
  late FakeBiometrics bio;
  late StreamController<Place> gps;
  late DateTime now;

  Future<void> start(WidgetTester tester, {bool option = true}) async {
    tester.view
      ..physicalSize = const Size(390, 844)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    store.data.addAll({'user': '{"id":"u1","firstName":"Marc","email":"m.martin@convoi.example"}', 'trained.u1': 'oui', 'access.u1': 'oui'});
    if (option) store.data['biometric.u1'] = 'oui';
    final access = FakeAccess({for (final a in Access.values) a: AccessState.granted})..asked.addAll(Access.firstRun);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        storeProvider.overrideWithValue(store),
        apiProvider.overrideWithValue(api),
        biometricServiceProvider.overrideWithValue(bio),
        clockProvider.overrideWithValue(() => now),
        accessServiceProvider.overrideWithValue(access),
        cameraProvider.overrideWithValue(FakeCamera()),
        draftsProvider.overrideWithValue(FakeDrafts()),
        locationProvider.overrideWithValue(FakeLocation(gps.stream)),
        ringerProvider.overrideWithValue(FakeRinger()),
        awakeProvider.overrideWithValue(FakeAwake()),
        externalProvider.overrideWithValue(FakeExternal()),
      ],
      child: const ConvoiApp(),
    ));
    // Fenêtre du système ouverte : l'indicateur d'attente tourne sans fin, on n'attend pas le calme
    bio.pending == null ? await tester.pumpAndSettle() : await tester.pump(const Duration(milliseconds: 500));
  }

  Future<void> tap(WidgetTester tester, String label) async {
    final target = find.text(label).last;
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  /// Le téléphone passe en arrière-plan, puis revient [away] plus tard.
  Future<void> background(WidgetTester tester, Duration away) async {
    for (final state in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    now = now.add(away);
    for (final state in [AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
    await tester.pumpAndSettle();
  }

  setUp(() {
    api = FakeApi();
    store = FakeStore();
    bio = FakeBiometrics();
    gps = StreamController.broadcast();
    now = DateTime(2026, 12, 19, 8);
  });
  tearDown(() => gps.close());

  group('ouverture de l\'application', () {
    testWidgets('option active et reconnu : on arrive directement sur Ma journée', (tester) async {
      await start(tester);
      expect(bio.asked, 1);
      expect(find.text('Application verrouillée'), findsNothing);
      expect(find.text('Démarrer mon service'), findsOneWidget);
    });

    testWidgets('option active et refusé ou annulé : retour à la connexion par mot de passe, option gardée', (tester) async {
      bio.recognized = false;
      await start(tester);
      expect(find.text('Me connecter'), findsWidgets);
      expect(find.text('Démarrer mon service'), findsNothing);
      expect(api.logouts, 1, reason: 'la session de cet appareil est fermée côté bureau');
      expect(store.data.containsKey('accessToken'), isFalse);
      expect(store.data['biometric.u1'], 'oui', reason: "l'option sert à la prochaine ouverture");
    });

    testWidgets('option coupée : aucune demande, aucun écran de verrouillage', (tester) async {
      await start(tester, option: false);
      expect(bio.asked, 0);
      expect(find.text('Démarrer mon service'), findsOneWidget);
    });

    testWidgets("plus d'empreinte ni de visage sur le téléphone : l'application s'ouvre sans demander", (tester) async {
      bio.enrolled = false;
      await start(tester);
      expect(bio.asked, 0);
      expect(find.text('Démarrer mon service'), findsOneWidget);
    });

    testWidgets("fenêtre du système encore ouverte : l'écran verrouillé recouvre l'application", (tester) async {
      bio.pending = Completer();
      await start(tester);
      expect(find.text('Application verrouillée'), findsOneWidget);
      bio.pending!.complete(true);
      bio.pending = null;
      await tester.pumpAndSettle();
      expect(find.text('Application verrouillée'), findsNothing);
      expect(find.text('Démarrer mon service'), findsOneWidget);
    });

    testWidgets('« Utiliser mon mot de passe » ouvre la connexion', (tester) async {
      bio.pending = Completer();
      await start(tester);
      await tester.tap(find.text('Utiliser mon mot de passe'));
      await tester.pumpAndSettle();
      expect(find.text('Application verrouillée'), findsNothing);
      expect(find.text('Démarrer mon service'), findsNothing);
      expect(store.data['biometric.u1'], 'oui');
    });

    testWidgets('mot de passe saisi après un refus : connecté sans nouveau verrou, option encore active', (tester) async {
      bio.recognized = false;
      await start(tester);
      await tester.enterText(find.byType(TextFormField).first, 'm.martin@convoi.example');
      await tester.enterText(find.byType(TextFormField).last, 'Demo1234!');
      await tap(tester, 'Me connecter');
      expect(bio.asked, 1, reason: "la connexion par mot de passe n'appelle pas l'empreinte");
      expect(find.text('Application verrouillée'), findsNothing);
      expect(store.data['biometric.u1'], 'oui');
    });
  });

  group('verrouillage en cours d\'usage', () {
    testWidgets('5 minutes en arrière-plan : on redemande', (tester) async {
      await start(tester);
      expect(bio.asked, 1);
      await background(tester, const Duration(minutes: 5, seconds: 1));
      expect(bio.asked, 2);
    });

    testWidgets("moins de 5 minutes en arrière-plan : pas de nouvelle demande", (tester) async {
      await start(tester);
      await background(tester, const Duration(minutes: 4));
      expect(bio.asked, 1);
    });

    testWidgets('5 minutes sans toucher : on redemande ; un toucher repousse le délai', (tester) async {
      await start(tester);
      await tester.pump(const Duration(minutes: 4));
      await tester.tapAt(const Offset(5, 5));
      await tester.pump(const Duration(minutes: 4));
      expect(bio.asked, 1, reason: 'le toucher a repoussé le verrou');
      await tester.pump(const Duration(minutes: 2));
      await tester.pumpAndSettle();
      expect(bio.asked, 2);
    });

    testWidgets('jamais pendant un service : ni arrière-plan long, ni inactivité', (tester) async {
      await start(tester);
      await tap(tester, 'Démarrer mon service');
      await tap(tester, "Faire l'état des lieux du camion");
      // Le service en cours est simulé directement côté bureau
      api.onDuty = true;
      await tester.pump(const Duration(seconds: 31));
      await tester.pumpAndSettle();
      final before = bio.asked;
      await background(tester, const Duration(minutes: 30));
      await tester.pump(const Duration(minutes: 10));
      await tester.pumpAndSettle();
      expect(bio.asked, before);
      expect(find.text('Application verrouillée'), findsNothing);
    }, skip: false);

    testWidgets("option coupée : jamais de verrou, même après une longue absence", (tester) async {
      await start(tester, option: false);
      await background(tester, const Duration(hours: 3));
      await tester.pump(const Duration(minutes: 30));
      expect(bio.asked, 0);
    });
  });

  group('option dans le profil', () {
    Future<void> openProfile(WidgetTester tester) async {
      await tap(tester, 'Profil');
      // La carte « Sécurité » est sous les autorisations : on fait défiler la liste jusqu'à elle
      final option = find.byType(SwitchListTile);
      await tester.dragUntilVisible(option, find.byType(Scrollable).first, const Offset(0, -200)).catchError((_) {});
      await tester.pumpAndSettle();
    }

    testWidgets('invisible si le téléphone n\'a ni empreinte ni visage enregistré', (tester) async {
      bio.enrolled = false;
      await start(tester, option: false);
      await openProfile(tester);
      expect(find.text("Déverrouiller avec l'empreinte ou le visage"), findsNothing);
    });

    testWidgets("désactivée par défaut ; l'activer demande d'abord une empreinte ou un visage", (tester) async {
      await start(tester, option: false);
      await openProfile(tester);
      expect(find.text("Déverrouiller avec l'empreinte ou le visage"), findsOneWidget);
      expect(tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value, isFalse);

      bio.recognized = false;
      await tester.tap(find.byType(SwitchListTile));
      await tester.pumpAndSettle();
      expect(bio.asked, 1);
      expect(store.data.containsKey('biometric.u1'), isFalse, reason: "non reconnu : l'option reste coupée");
      expect(find.textContaining('non reconnu'), findsOneWidget);

      bio.recognized = true;
      await tester.tap(find.byType(SwitchListTile));
      await tester.pumpAndSettle();
      expect(store.data['biometric.u1'], 'oui');
      expect(tester.widget<SwitchListTile>(find.byType(SwitchListTile)).value, isTrue);
    });

    testWidgets("la couper ne demande rien", (tester) async {
      await start(tester);
      bio.asked = 0;
      await openProfile(tester);
      await tester.tap(find.byType(SwitchListTile));
      await tester.pumpAndSettle();
      expect(bio.asked, 0);
      expect(store.data.containsKey('biometric.u1'), isFalse);
    });

    testWidgets('déconnexion voulue : l\'option est coupée', (tester) async {
      await start(tester);
      await tap(tester, 'Profil');
      await tester.scrollUntilVisible(find.text('Me déconnecter'), 200, scrollable: find.byType(Scrollable).first);
      await tap(tester, 'Me déconnecter');
      expect(store.data.containsKey('biometric.u1'), isFalse);
      expect(store.data.containsKey('user'), isFalse);
    });

    testWidgets("appareil révoqué par le bureau : l'option est coupée", (tester) async {
      await start(tester);
      api.onExpired!();
      await tester.pumpAndSettle();
      expect(store.data.containsKey('biometric.u1'), isFalse);
      expect(find.text('Me connecter'), findsWidgets);
    });
  });
}
