// Écrans adaptatifs : Ma journée, détail de mission (appel, navigation, étapes), conduite, écran allumé, hors ligne.
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/data.dart';
import 'package:convoi_conducteur/external.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/messages.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

void main() {
  late FakeApi api;
  late FakeExternal external;
  late FakeAwake awake;
  late StreamController<Place> gps;

  Future<ProviderContainer> start(WidgetTester tester, {Size size = const Size(412, 915)}) async {
    tester.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final store = FakeStore()
      ..data.addAll({'user': '{"id":"u1","firstName":"Marc","email":"m.martin@convoi.example"}', 'trained.u1': 'oui', 'access.u1': 'oui'});
    final access = FakeAccess({for (final a in Access.values) a: AccessState.granted})..asked.addAll(Access.firstRun);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        storeProvider.overrideWithValue(store),
        apiProvider.overrideWithValue(api),
        accessServiceProvider.overrideWithValue(access),
        cameraProvider.overrideWithValue(FakeCamera()),
        draftsProvider.overrideWithValue(FakeDrafts()),
        locationProvider.overrideWithValue(FakeLocation(gps.stream)),
        ringerProvider.overrideWithValue(FakeRinger()),
        awakeProvider.overrideWithValue(awake),
        externalProvider.overrideWithValue(external),
      ],
      child: const ConvoiApp(),
    ));
    await tester.pumpAndSettle();
    return ProviderScope.containerOf(tester.element(find.byType(ConvoiApp)));
  }

  void inService() => api
    ..onDuty = true
    ..inspected.addAll(['truck', 'trailer']);

  Future<void> tapText(WidgetTester tester, String label) async {
    final target = find.text(label).last;
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  /// « Plus tard » : le message reste non lu, mais ne couvre plus l'écran.
  Future<void> later(WidgetTester tester, ProviderContainer app) async {
    app.read(laterProvider.notifier).add('n1');
    await tester.pumpAndSettle();
  }

  setUp(() {
    api = FakeApi();
    external = FakeExternal();
    awake = FakeAwake();
    gps = StreamController.broadcast();
  });
  tearDown(() => gps.close());

  group('Ma journée', () {
    testWidgets('Compact : la mission en tête, puis le service, puis les alertes et les messages', (tester) async {
      inService();
      api.message('n1', 'Passez au dépôt');
      final app = await start(tester);
      await later(tester, app);
      final y = [for (final label in ['Prochaine mission', 'Mon service', '1 message du bureau à lire']) tester.getTopLeft(find.text(label)).dy];
      expect(y, orderedEquals([...y]..sort()), reason: 'mission, service, messages dans cet ordre');
      expect(tester.getTopLeft(find.text('Lyon → Reims')).dy, lessThan(tester.getTopLeft(find.text('Mon service')).dy));
    });

    testWidgets('Expanded : deux colonnes, mission et service à gauche, alertes et messages à droite', (tester) async {
      inService();
      api.message('n1', 'Passez au dépôt');
      final app = await start(tester, size: const Size(1280, 800));
      await later(tester, app);
      final left = tester.getTopLeft(find.text('Prochaine mission')).dx;
      expect(tester.getTopLeft(find.text('Mon service')).dx, closeTo(left, 24), reason: 'dans la colonne de gauche');
      final right = tester.getTopLeft(find.text('À savoir')).dx;
      expect(right, greaterThan(left + 300));
      expect(tester.getTopLeft(find.text('1 message du bureau à lire')).dx, greaterThan(left + 300));
      expect(tester.getTopLeft(find.text('FIMO / FCO : à renouveler. Contactez le bureau.')).dx, greaterThan(left + 300));
    });

    testWidgets('Compact : tout ce qui est en deux colonnes reste atteignable', (tester) async {
      inService();
      api.message('n1', 'Passez au dépôt');
      final app = await start(tester);
      await later(tester, app);
      expect(find.textContaining('à renouveler'), findsOneWidget);
      await tapText(tester, '1 message du bureau à lire');
      expect(find.text('Messages du bureau'), findsWidgets);
    });
  });

  group('détail de mission', () {
    testWidgets('appel d\'un tap au contact du chargement ; pas de bouton sans téléphone', (tester) async {
      inService();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      expect(find.textContaining('Appeler'), findsOneWidget, reason: 'le contact de livraison n\'a pas de numéro');
      expect(find.text('Contact : Mme Garnier'), findsOneWidget);
      expect(find.text('Contact : M. Lambert'), findsOneWidget);
      await tapText(tester, 'Appeler 01 99 00 12 01');
      expect(external.calls, ['01 99 00 12 01']);
    });

    testWidgets('navigation : l\'adresse part vers l\'application GPS ; un échec est dit', (tester) async {
      inService();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      expect(find.text('Lancer la navigation'), findsNWidgets(2));
      await tapText(tester, 'Lancer la navigation'); // la dernière : la livraison
      expect(external.routes, ['4 boulevard des Malteries, Reims']);
      external.works = false;
      await tapText(tester, 'Appeler 01 99 00 12 01');
      expect(find.textContaining('Appel impossible depuis cet appareil. Numéro : 01 99 00 12 01'), findsOneWidget);
    });

    testWidgets('étapes en un geste, dans l\'ordre, avec leur heure', (tester) async {
      inService();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      await tapText(tester, 'Commencer la mission');
      expect(find.text('Avancement'), findsOneWidget);
      // Actions de conduite et de cabine : 56 dp au moins (gants, secousses)
      for (final label in ['Je suis en route', 'Lancer la navigation', 'Appeler 01 99 00 12 01']) {
        final button = find.ancestor(of: find.text(label), matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)).first;
        expect(tester.getSize(button).height, greaterThanOrEqualTo(56), reason: label);
      }
      expect(find.text('à faire'), findsNWidgets(4));

      for (final (i, (button, route)) in [('Je suis en route', 'enroute'), ('Je suis arrivé', 'arrived'), ('Camion chargé', 'loaded')].indexed) {
        // Une seule action d'étape à la fois : celle d'après n'est pas encore proposée
        expect(find.text(button), findsOneWidget);
        await tapText(tester, button);
        expect(api.stamps.keys, contains(route));
        expect(find.text('à faire'), findsNWidgets(3 - i), reason: 'chaque étape faite affiche son heure');
        expect(find.text(button), findsNothing);
      }
      // Le geste suivant est « Livré »
      expect(find.text('Scanner la lettre'), findsOneWidget);
      expect(api.stamps.keys, isNot(contains('deliver')));
    });

    testWidgets('mission livrée sans passer par les étapes : rien ne reste « à faire »', (tester) async {
      inService();
      api.mission = 'DELIVERED';
      api.stamps['deliver'] = DateTime.now().toUtc().toIso8601String();
      await start(tester);
      ProviderScope.containerOf(tester.element(find.byType(ConvoiApp))).read(routerProvider).go('/mission/m1');
      await tester.pumpAndSettle();
      expect(find.text('à faire'), findsNothing);
      expect(find.text('heure non notée'), findsNWidgets(3));
    });
  });

  group('conduite', () {
    testWidgets('au-delà de 10 km/h : grosses informations, saisie bloquée, écran allumé', (tester) async {
      inService();
      api.mission = 'IN_PROGRESS';
      api.stamps['enroute'] = DateTime.now().toUtc().toIso8601String();
      await start(tester);
      expect(awake.on, isTrue, reason: 'écran allumé pendant le service');
      gps.add(Place(latitude: 45, longitude: 4, at: DateTime.now(), speedKmh: 70));
      await tester.pumpAndSettle();
      // Pas encore chargé : c'est le chargement que le conducteur doit rejoindre
      expect(find.text('Chargement'), findsOneWidget);
      expect(find.text('Lyon'), findsOneWidget);
      expect(find.text('80 avenue de la Carrière'), findsOneWidget);
      expect(find.text('Ensuite : Je suis arrivé'), findsOneWidget);
      expect(find.text('Reims'), findsNothing);
      expect(tester.widget<Text>(find.text('Lyon')).style!.fontSize, greaterThanOrEqualTo(40));
      // Rien de ce qui est dessous ne reçoit un toucher : ni saisie, ni photo
      expect(find.text('Mon service').hitTestable(), findsNothing);
      expect(find.text('Accueil').hitTestable(), findsNothing);
      expect(find.byType(SosButton).hitTestable(), findsOneWidget);
    });

    testWidgets('camion chargé : l\'écran réduit montre la livraison', (tester) async {
      inService();
      api.mission = 'IN_PROGRESS';
      for (final step in ['enroute', 'arrived', 'loaded']) {
        api.stamps[step] = DateTime.now().toUtc().toIso8601String();
      }
      await start(tester);
      gps.add(Place(latitude: 45, longitude: 4, at: DateTime.now(), speedKmh: 70));
      await tester.pumpAndSettle();
      expect(find.text('Livraison'), findsOneWidget);
      expect(find.text('Reims'), findsOneWidget);
      expect(find.text('4 boulevard des Malteries'), findsOneWidget);
      expect(find.text('Ensuite : Livré'), findsOneWidget);
      expect(find.text('Lyon'), findsNothing);
    });

    testWidgets('l\'écran peut s\'éteindre hors service', (tester) async {
      await start(tester);
      expect(awake.on, isFalse);
      inService();
      final app = ProviderScope.containerOf(tester.element(find.byType(ConvoiApp)));
      app.invalidate(dutyProvider);
      await tester.pumpAndSettle();
      expect(awake.on, isTrue);
    });
  });

  group('hors ligne', () {
    testWidgets('bandeau tant que des positions n\'ont pas pu partir, puis reprise automatique', (tester) async {
      inService();
      await start(tester);
      expect(find.textContaining('Hors ligne'), findsNothing);

      api.offline = true;
      gps.add(Place(latitude: 45, longitude: 4, at: DateTime.now(), speedKmh: 0));
      await tester.pumpAndSettle();
      expect(find.text('Hors ligne : positions en attente'), findsOneWidget);
      expect(api.positions, isEmpty);

      // Le réseau revient : la file repart seule, sans geste du conducteur
      api.offline = false;
      await tester.pump(const Duration(seconds: 21));
      await tester.pumpAndSettle();
      expect(api.positions, hasLength(1));
      expect(find.textContaining('Hors ligne'), findsNothing);
    });

    testWidgets('un SOS qui n\'est pas parti met le bandeau, et il part au retour du réseau', (tester) async {
      await start(tester);
      api.offline = true;
      final app = ProviderScope.containerOf(tester.element(find.byType(ConvoiApp)));
      app.read(routerProvider).go('/sos');
      await tester.pumpAndSettle();
      await tester.tap(find.text('Accident'));
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pumpAndSettle();
      expect(find.text('Hors ligne : SOS en attente'), findsOneWidget);
      api.offline = false;
      await tester.pump(const Duration(seconds: 6));
      await tester.pumpAndSettle();
      expect(find.textContaining('Hors ligne'), findsNothing);
      expect(api.sosCalls, isNotEmpty);
    });
  });
}
