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

import 'fakes.dart';

/// L'application entière sur un téléphone simulé, face à un bureau simulé. Le stockage survit à la fermeture de l'application.
class Phone {
  Phone() {
    login('u1', 'Marc', 'm.martin@convoi.example');
  }

  final api = FakeApi(), store = FakeStore(), bio = FakeBiometrics(), ringer = FakeRinger();
  final camera = FakeCamera(), drafts = FakeDrafts();

  /// Toutes les autorisations sont déjà données ; `access.asked.clear()` : aucune n'a encore été demandée.
  final access = FakeAccess({for (final a in Access.values) a: AccessState.granted})..asked.addAll(Access.values);

  /// Nombre de fois où le suivi GPS a démarré.
  int listened = 0;
  late final gps = StreamController<Place>.broadcast(onListen: () => listened++);

  /// Avance sur l'heure réelle.
  Duration ahead = Duration.zero;
  DateTime get now => DateTime.now().add(ahead);

  void login(String id, String firstName, String email) => store.data.addAll({
        'user': '{"id":"$id","firstName":"$firstName","email":"$email"}', 'accessToken': 'a', 'refreshToken': 'r', 'trained.$id': 'oui', 'access.$id': 'oui',
      });

  /// En service sur ce téléphone, camion et remorque déjà contrôlés.
  void inService() => api
    ..onDuty = true
    ..inspected.addAll(['truck', 'trailer']);

  Future<ProviderContainer> open(WidgetTester tester, {Size size = const Size(412, 915), double scale = 1, bool settle = true}) async {
    tester.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(tester.view.reset);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(ProviderScope(
      // Une clé neuve : l'application repart vraiment de zéro
      key: UniqueKey(),
      overrides: [
        storeProvider.overrideWithValue(store),
        apiProvider.overrideWithValue(api),
        biometricServiceProvider.overrideWithValue(bio),
        clockProvider.overrideWithValue(() => now),
        accessServiceProvider.overrideWithValue(access),
        cameraProvider.overrideWithValue(camera),
        draftsProvider.overrideWithValue(drafts),
        locationProvider.overrideWithValue(FakeLocation(gps.stream)),
        ringerProvider.overrideWithValue(ringer),
        awakeProvider.overrideWithValue(FakeAwake()),
        externalProvider.overrideWithValue(FakeExternal()),
      ],
      child: const ConvoiApp(),
    ));
    if (settle) await tester.pumpAndSettle();
    return ProviderScope.containerOf(tester.element(find.byType(ConvoiApp)));
  }

  /// L'application est balayée ou arrêtée par le téléphone : la mémoire est perdue, seul le stockage reste, tel quel.
  Future<void> kill(WidgetTester tester) async {
    final kept = Map.of(store.data), form = drafts.kept;
    await tester.pumpWidget(const SizedBox());
    await tester.pump();
    store.data
      ..clear()
      ..addAll(kept);
    drafts
      ..kept = form
      ..restored = null;
  }

  Future<void> place(WidgetTester tester, {double speed = 0}) async {
    gps.add(Place(latitude: 45, longitude: 4, at: now, speedKmh: speed));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String label) async {
    final target = find.text(label).last;
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  /// Laisse passer du temps pour les minuteries (nouvel essai, relecture).
  Future<void> wait(WidgetTester tester, Duration time) async {
    await tester.pump(time);
    await tester.pumpAndSettle();
  }

  /// L'application passe derrière une autre, puis revient.
  void hide(WidgetTester tester) {
    for (final state in [AppLifecycleState.inactive, AppLifecycleState.hidden, AppLifecycleState.paused]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
  }

  void show(WidgetTester tester) {
    for (final state in [AppLifecycleState.hidden, AppLifecycleState.inactive, AppLifecycleState.resumed]) {
      tester.binding.handleAppLifecycleStateChanged(state);
    }
  }
}
