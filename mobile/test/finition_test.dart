// Finition : lancement, squelettes, états vides, haptique, étapes de mission, écran de livraison, erreurs en clair.
// Les tailles et échelles de texte sont celles de adaptatif_test.dart ; un débordement fait échouer le test.
import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/errors.dart';
import 'package:convoi_conducteur/external.dart';
import 'package:convoi_conducteur/feel.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/messages.dart';
import 'package:convoi_conducteur/models.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:convoi_conducteur/screens/delivered_screen.dart';
import 'package:convoi_conducteur/screens/launch_screen.dart';
import 'package:convoi_conducteur/screens/leave_screens.dart';
import 'package:convoi_conducteur/screens/mission_screens.dart';
import 'package:convoi_conducteur/theme.dart';
import 'package:convoi_conducteur/widgets.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

const _phone = Size(360, 640), _bigPhone = Size(412, 915), _tabletPortrait = Size(720, 1024), _tablet = Size(1280, 800);

/// Magasin dont la lecture attend : la session est « en cours de lecture », comme à l'ouverture de l'application.
class _GatedStore extends FakeStore {
  final gate = Completer<void>();
  @override
  Future<String?> read(String key) async {
    await gate.future;
    return super.read(key);
  }
}

/// La roue qui tourne sans fin (la jauge du bouton SOS, elle, a une valeur : elle reste).
final spinner = find.byWidgetPredicate((w) => w is CircularProgressIndicator && w.value == null);

/// Rapport de contraste WCAG entre deux couleurs.
double contrast(Color a, Color b) {
  final (hi, lo) = (a.computeLuminance(), b.computeLuminance());
  return (hi > lo ? hi + .05 : lo + .05) / (hi > lo ? lo + .05 : hi + .05);
}

void main() {
  late FakeApi api;
  late StreamController<Place> gps;
  late List<String> haptics;

  Future<ProviderContainer> start(
    WidgetTester tester, {
    Size size = _bigPhone,
    double scale = 1,
    bool dark = false,
    bool still = false,
    _GatedStore? gated,
    bool settle = true,
  }) async {
    final previous = FlutterError.onError;
    FlutterError.onError = (details) {
      debugPrint(details.toString());
      previous?.call(details);
    };
    addTearDown(() => FlutterError.onError = previous);
    tester.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    tester.platformDispatcher
      ..textScaleFactorTestValue = scale
      ..platformBrightnessTestValue = dark ? Brightness.dark : Brightness.light
      ..accessibilityFeaturesTestValue = FakeAccessibilityFeatures(disableAnimations: still);
    addTearDown(() {
      tester.view.reset();
      tester.platformDispatcher
        ..clearTextScaleFactorTestValue()
        ..clearPlatformBrightnessTestValue()
        ..clearAccessibilityFeaturesTestValue();
    });
    final store = gated ?? FakeStore();
    store.data.addAll({'user': '{"id":"u1","firstName":"Marc","email":"m.martin@convoi.example"}', 'trained.u1': 'oui', 'access.u1': 'oui'});
    final access = FakeAccess({for (final a in Access.values) a: AccessState.granted})..asked.addAll([...Access.firstRun, Access.camera]);
    await tester.pumpWidget(ProviderScope(
      overrides: [
        storeProvider.overrideWithValue(store),
        apiProvider.overrideWithValue(api),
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
    if (settle) await tester.pumpAndSettle();
    return ProviderScope.containerOf(tester.element(find.byType(ConvoiApp)));
  }

  /// Un squelette pulse sans fin : on avance le temps par petits pas au lieu d'attendre le calme.
  Future<void> warm(WidgetTester tester) async {
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  Future<void> open(WidgetTester tester, ProviderContainer app, String path) async {
    app.read(routerProvider).go(path);
    await tester.pumpAndSettle();
  }

  Future<void> tapText(WidgetTester tester, String label) async {
    final target = find.text(label).last;
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  void inService() => api
    ..onDuty = true
    ..inspected.addAll(['truck', 'trailer']);

  /// Mission en route, toutes les étapes faites et une lettre déjà scannée : le prochain geste est « Livré ».
  void readyToDeliver() {
    inService();
    final stamp = DateTime.now().toUtc().toIso8601String();
    api
      ..mission = 'IN_PROGRESS'
      ..stamps.addAll({'enroute': stamp, 'arrived': stamp, 'loaded': stamp})
      ..letters.add({
        'id': 'w1', 'number': 'LV-1', 'missionId': 'm1', 'mission': {'reference': 'M-2026-0002'}, 'client': {'name': 'Brasserie Nord'},
        'hasReserve': false, 'scannedAt': stamp, 'pages': [{'kind': 'DOCUMENT'}],
      });
  }

  setUp(() {
    api = FakeApi();
    gps = StreamController.broadcast();
    haptics = [];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'HapticFeedback.vibrate') haptics.add('${call.arguments}');
      return null;
    });
  });
  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null);
    unawaited(gps.close());
  });

  group('1. lancement', () {
    for (final dark in [false, true]) {
      testWidgets('${dark ? 'sombre' : 'clair'} : logo sur le fond de l\'application (jamais de blanc en sombre), puis Ma journée', (tester) async {
        final store = _GatedStore();
        await start(tester, dark: dark, gated: store, settle: false);
        await tester.pump();

        expect(find.byType(LaunchScreen), findsOneWidget);
        expect(spinner, findsNothing, reason: 'un logo, pas une roue');
        final logo = tester.widget<Image>(find.byType(Image));
        expect((logo.image as AssetImage).assetName, dark ? 'assets/logo-convoi-blanc.png' : 'assets/logo-convoi.png');
        final page = Theme.of(tester.element(find.byType(LaunchScreen))).scaffoldBackgroundColor;
        expect(page, dark ? Convoi.dark.page : Convoi.light.page);
        if (dark) expect(page.computeLuminance(), lessThan(.02), reason: 'pas de blanc éclatant la nuit');

        store.gate.complete();
        await tester.pumpAndSettle();
        expect(find.text('Bonjour Marc'), findsOneWidget);
        expect(find.byType(LaunchScreen), findsNothing);
      });
    }

    testWidgets('« réduire les animations » : Ma journée arrive sans transition', (tester) async {
      final store = _GatedStore();
      await start(tester, still: true, gated: store, settle: false);
      store.gate.complete();
      // Quelques images seulement : pas de fondu à attendre
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 16));
      }
      expect(find.text('Bonjour Marc'), findsOneWidget);
    });
  });

  group('2. squelettes de chargement', () {
    testWidgets('Ma journée et Missions : des gabarits, aucune roue, puis le contenu', (tester) async {
      final semantics = tester.ensureSemantics();
      inService();
      api.hold = Completer();
      final app = await start(tester, settle: false);
      await warm(tester);
      expect(find.byType(SkeletonCard), findsWidgets);
      expect(spinner, findsNothing);
      expect(find.bySemanticsLabel('Chargement en cours'), findsWidgets);

      app.read(routerProvider).go('/missions');
      await warm(tester);
      expect(find.byType(SkeletonCard), findsNWidgets(2));
      expect(spinner, findsNothing);

      api.hold!.complete();
      await tester.pumpAndSettle();
      expect(find.byType(SkeletonCard), findsNothing);
      expect(find.text('Lyon → Reims'), findsOneWidget);
      semantics.dispose();
    });

    testWidgets('« réduire les animations » : le squelette reste fixe (rien ne pulse)', (tester) async {
      api.hold = Completer();
      await start(tester, still: true, settle: false);
      // Un écran qui ne bouge pas : pumpAndSettle se termine alors que les squelettes sont là
      await tester.pumpAndSettle();
      expect(find.byType(SkeletonCard), findsWidgets);
      api.hold!.complete();
      await tester.pumpAndSettle();
    });
  });

  group('3. états vides utiles', () {
    testWidgets('Missions : une phrase et « Voir mes congés »', (tester) async {
      api.noMissions = true;
      final app = await start(tester);
      await open(tester, app, '/missions');
      expect(find.textContaining('Aucune mission prévue pour le moment'), findsOneWidget);
      await tapText(tester, 'Voir mes congés');
      expect(find.text('Mes congés'), findsOneWidget);
    });

    testWidgets('Messages : une phrase et « Retour à Ma journée »', (tester) async {
      final app = await start(tester);
      await open(tester, app, '/messages');
      expect(find.textContaining('Le bureau vous écrira ici'), findsOneWidget);
      await tapText(tester, 'Retour à Ma journée');
      expect(find.text('Bonjour Marc'), findsOneWidget);
    });

    testWidgets('Congés : « Demander un congé » une seule fois, dans l\'état vide', (tester) async {
      final app = await start(tester);
      await open(tester, app, '/conges');
      expect(find.textContaining('Aucune demande de congé'), findsOneWidget);
      expect(find.text('Demander un congé'), findsOneWidget, reason: 'pas deux boutons identiques');
      await tapText(tester, 'Demander un congé');
      expect(find.byType(AskLeaveScreen), findsOneWidget);
    });

    testWidgets('Congés avec une demande : le bouton du bas revient', (tester) async {
      api.leaves.add({'id': 'c1', 'type': 'CONGES_PAYES', 'from': '2026-12-21', 'to': '2026-12-24', 'days': '4', 'status': 'PENDING', 'decisionNote': null});
      final app = await start(tester);
      await open(tester, app, '/conges');
      expect(find.text('Demander un congé'), findsOneWidget);
      expect(find.textContaining('Aucune demande de congé'), findsNothing);
    });
  });

  group('4. retour haptique', () {
    for (final still in [false, true]) {
      testWidgets('service démarré, étape de mission : léger${still ? ' (même avec « réduire les animations »)' : ''}', (tester) async {
        api.inspected.addAll(['truck', 'trailer']);
        await start(tester, still: still);
        await tapText(tester, 'Démarrer mon service');
        await tapText(tester, 'Démarrer mon service');
        expect(haptics, ['HapticFeedbackType.lightImpact'], reason: 'service démarré');

        haptics.clear();
        await tapText(tester, 'Lyon → Reims');
        await tapText(tester, 'Commencer la mission');
        expect(haptics, ['HapticFeedbackType.lightImpact'], reason: 'étape de mission');
        await tapText(tester, 'Je suis en route');
        expect(haptics, hasLength(2));
      });
    }

    testWidgets('fin de service : marqué ; pause : léger ; un simple message ne vibre plus', (tester) async {
      inService();
      await start(tester);
      await tapText(tester, 'Pause');
      expect(haptics, ['HapticFeedbackType.lightImpact']);
      haptics.clear();
      await tapText(tester, 'Terminer');
      await tapText(tester, 'Terminer'); // confirmation
      expect(api.onDuty, isFalse);
      expect(haptics, ['HapticFeedbackType.heavyImpact']);
    });

    testWidgets('SOS : la vibration la plus longue', (tester) async {
      await start(tester);
      final press = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
      await tester.pump(const Duration(milliseconds: 1100));
      await press.up();
      await tester.pumpAndSettle();
      expect(haptics, contains('null'), reason: 'HapticFeedback.vibrate() n\'envoie pas de type : vibration longue');
    });

    testWidgets('lettre de voiture envoyée : léger', (tester) async {
      inService();
      api
        ..mission = 'IN_PROGRESS'
        ..stamps.addAll({for (final step in ['enroute', 'arrived', 'loaded']) step: DateTime.now().toUtc().toIso8601String()});
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      await tapText(tester, 'Scanner la lettre');
      await tapText(tester, 'Photographier la lettre');
      await tapText(tester, '+ Page');
      await tapText(tester, 'Continuer');
      await tapText(tester, 'Passer');
      await tapText(tester, 'Non');
      haptics.clear();
      await tapText(tester, 'Envoyer la lettre');
      expect(api.letters, isNotEmpty, reason: 'envoyée');
      expect(haptics, ['HapticFeedbackType.lightImpact']);
    });
  });

  group('5. bouton d\'étape et « Avancement »', () {
    testWidgets('libellé, icône et couleur changent à chaque étape, texte lisible (≥ 4,5:1) en clair et en sombre', (tester) async {
      for (final brightness in Brightness.values) {
        late Map<MissionStep, ButtonLook> looks;
        await tester.pumpWidget(MaterialApp(
          theme: convoiTheme(brightness),
          home: Builder(builder: (context) {
            looks = {for (final step in MissionStep.values) step: stepLook(context, step)};
            return const SizedBox();
          }),
        ));
        await tester.pumpAndSettle(); // le thème se fond d'un réglage à l'autre
        for (final MapEntry(:key, :value) in looks.entries) {
          expect(contrast(value.foreground, value.background), greaterThanOrEqualTo(4.5), reason: '$key en $brightness');
        }
        expect({for (final look in looks.values) look.icon}, hasLength(MissionStep.values.length), reason: 'une icône par étape');
        expect({for (final step in MissionStep.values) step.button}, hasLength(MissionStep.values.length), reason: 'un libellé par étape');
        // L'or n'accepte pas du texte blanc (2,65:1 en clair) : le texte est noir
        final c = brightness == Brightness.light ? Convoi.light : Convoi.dark;
        expect(looks[MissionStep.arrived]!.background, c.gold);
        expect(contrast(Colors.white, c.gold), lessThan(4.5));
        expect(looks[MissionStep.arrived]!.foreground, const Color(0xFF111111));
        // Bleu pour avancer, vert pour livrer
        expect(looks[MissionStep.enRoute]!.background, c.blue);
        expect(looks[MissionStep.deliver]!.background, isNot(c.blue));
      }
    });

    testWidgets('dans l\'écran : la couleur du bouton suit l\'étape', (tester) async {
      inService();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      Color background(String label) {
        final button = tester.widget<ButtonStyleButton>(find.ancestor(of: find.text(label), matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)).first);
        return button.style!.backgroundColor!.resolve({})!;
      }

      final seen = <Color>[];
      for (final label in ['Commencer la mission', 'Je suis en route', 'Je suis arrivé', 'Camion chargé']) {
        seen.add(background(label));
        await tapText(tester, label);
      }
      // En service, l'application est en mode sombre
      expect(seen, [Convoi.dark.blue, Convoi.dark.blue, Convoi.dark.gold, Convoi.dark.blue]);
    });

    for (final still in [false, true]) {
      testWidgets('l\'heure entre en fondu (≤ 250 ms)${still ? ' ; avec « réduire les animations », elle est là tout de suite' : ''}', (tester) async {
        inService();
        api.mission = 'IN_PROGRESS';
        await start(tester, still: still);
        await tapText(tester, 'Lyon → Reims');
        await tester.tap(find.text('Je suis en route'));
        for (var i = 0; i < 12 && find.byType(Appear).evaluate().isEmpty; i++) {
          await tester.pump(const Duration(milliseconds: 5));
        }
        expect(find.byType(Appear), findsOneWidget, reason: 'l\'heure de « En route » vient d\'arriver');
        FadeTransition fade() => tester.widget<FadeTransition>(find.descendant(of: find.byType(Appear), matching: find.byType(FadeTransition)).first);
        if (still) {
          expect(fade().opacity.value, 1);
        } else {
          expect(fade().opacity.value, lessThan(1));
          await tester.pump(const Duration(milliseconds: 250));
          expect(fade().opacity.value, 1, reason: 'terminée en 250 ms');
        }
        await tester.pumpAndSettle();
      });
    }

    testWidgets('les heures déjà enregistrées à l\'ouverture ne rejouent pas l\'animation', (tester) async {
      readyToDeliver();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      final fades = tester.widgetList<FadeTransition>(find.descendant(of: find.byType(Appear), matching: find.byType(FadeTransition)));
      expect(fades, isNotEmpty);
      expect(fades.every((f) => f.opacity.value == 1), isTrue);
    });
  });

  group('6. écran de réussite après livraison', () {
    testWidgets('coche, résumé, heure ; retour seul à « Ma journée » au bout de 5 s', (tester) async {
      readyToDeliver();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      haptics.clear();
      await tapText(tester, 'Livré');
      expect(api.mission, 'DELIVERED');
      expect(find.byType(DeliveredScreen), findsOneWidget);
      expect(find.text('Mission livrée'), findsOneWidget);
      expect(find.textContaining('Livrée à '), findsOneWidget);
      expect(find.text('M-2026-0002'), findsOneWidget);
      expect(find.text('Lyon → Reims'), findsOneWidget);
      expect(find.text('Brasserie Nord'), findsOneWidget);
      expect(find.bySemanticsLabel('Livraison enregistrée'), findsOneWidget);
      expect(haptics, ['HapticFeedbackType.lightImpact']);

      await tester.pump(const Duration(seconds: 4));
      expect(find.byType(DeliveredScreen), findsOneWidget, reason: 'pas avant 5 s');
      await tester.pump(const Duration(seconds: 1, milliseconds: 100));
      await tester.pumpAndSettle();
      expect(find.byType(DeliveredScreen), findsNothing);
      expect(find.text('Mon service'), findsOneWidget);
    });

    testWidgets('un toucher annule le retour automatique ; le bouton marche toujours', (tester) async {
      readyToDeliver();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      await tapText(tester, 'Livré');
      expect(find.textContaining('Retour automatique dans quelques secondes'), findsOneWidget);

      await tester.tapAt(const Offset(200, 120)); // un endroit sans bouton
      await tester.pump();
      expect(find.text('Retour automatique annulé.'), findsOneWidget);
      await tester.pump(const Duration(seconds: 30));
      expect(find.byType(DeliveredScreen), findsOneWidget, reason: 'le conducteur lit : on reste');

      // Une seule mission : il n'y a pas de suivante, le bouton ramène à Ma journée
      await tapText(tester, 'Retour à Ma journée');
      expect(find.byType(DeliveredScreen), findsNothing);
      expect(find.text('Mon service'), findsOneWidget);
    });

    testWidgets('le bouton marche avant les 5 s, et sans minuterie qui traîne', (tester) async {
      readyToDeliver();
      await start(tester);
      await tapText(tester, 'Lyon → Reims');
      await tapText(tester, 'Livré');
      await tapText(tester, 'Retour à Ma journée');
      expect(find.text('Mon service'), findsOneWidget);
      // La minuterie est annulée : rien ne se passe 5 s plus tard
      await tester.pump(const Duration(seconds: 6));
      expect(find.text('Mon service'), findsOneWidget);
    });
  });

  group('7. erreurs en clair : ce qui s\'est passé, et quoi faire', () {
    String message(int? status, {Object? sent, DioExceptionType type = DioExceptionType.badResponse}) => Api.humanMessage(
          DioException(
            requestOptions: RequestOptions(path: '/x'),
            type: type,
            response: status == null ? null : Response(requestOptions: RequestOptions(path: '/x'), statusCode: status),
          ),
          sent,
        );

    test('réseau, délai, session, droits, fichier, trop d\'essais, serveur', () {
      expect(message(null, type: DioExceptionType.connectionError), contains('Vérifiez votre réseau'));
      expect(message(null, type: DioExceptionType.receiveTimeout), allOf(contains('trop lent'), contains('Réessayez')));
      expect(message(401, sent: 'Unauthorized'), contains('Reconnectez-vous'));
      expect(message(401, sent: 'Identifiant ou mot de passe incorrect'), 'Identifiant ou mot de passe incorrect', reason: 'à la connexion, le bureau explique');
      expect(message(403, sent: 'Forbidden resource'), contains('Contactez le bureau'));
      expect(message(404), contains('Revenez en arrière'));
      expect(message(413), contains('Reprenez la photo'));
      expect(message(429), contains('Attendez une minute'));
      expect(message(500), allOf(contains('Réessayez'), contains('appelez le bureau')));
      expect(message(503, sent: 'Service Unavailable'), contains('Réessayez'));
    });

    test('les messages précis du bureau sont gardés, les messages techniques traduits', () {
      expect(message(409, sent: 'Un camion déjà affecté ne peut pas être choisi'), 'Un camion déjà affecté ne peut pas être choisi');
      expect(message(400, sent: ['phone must match /^\\+?[0-9 ().-]{6,20}\$/ regular expression']), allOf(contains('Vérifiez'), isNot(contains('regular'))));
      expect(message(400, sent: 'Bad Request'), contains('Réessayez'));
      expect(message(400), contains('Réessayez'));
    });

    test('jamais de code technique pour une erreur inattendue', () {
      for (final error in [StateError('boom'), const FormatException('nope'), Exception('x')]) {
        final text = humanError(error);
        expect(text, allOf(contains('Réessayez'), contains('bureau')));
        expect(text, isNot(contains('StateError')));
        expect(text, isNot(contains('boom')));
      }
    });

    testWidgets('attempt : une erreur inattendue s\'affiche en clair, sans planter', (tester) async {
      late BuildContext context;
      await tester.pumpWidget(MaterialApp(
        theme: convoiTheme(Brightness.light),
        home: Scaffold(body: Builder(builder: (c) {
          context = c;
          return const SizedBox();
        })),
      ));
      late bool ok;
      await tester.runAsync(() async => ok = await attempt(context, () async => throw const FormatException('Unexpected character')));
      await tester.pump();
      expect(ok, isFalse);
      expect(find.textContaining('Réessayez'), findsOneWidget);
      expect(find.textContaining('Unexpected character'), findsNothing);
      expect(find.textContaining('FormatException'), findsNothing);
    });
  });

  group('multi-tailles : aucun débordement, cibles de 48 dp et libellées', () {
    for (final (size, scale, dark) in [
      (_phone, 1.3, false), (_phone, 2.0, false), (_bigPhone, 1.3, true), (_tabletPortrait, 1.3, false), (_tablet, 1.3, false), (_tablet, 2.0, true),
    ]) {
      final name = '${size.width.toInt()}×${size.height.toInt()} · texte ×$scale${dark ? ' · sombre' : ''}';

      Future<void> check(WidgetTester tester, SemanticsHandle semantics) async {
        final error = tester.takeException();
        expect(error, isNull, reason: error is FlutterError ? error.toStringDeep() : '$error');
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        semantics.dispose();
      }

      testWidgets('$name · lancement', (tester) async {
        final semantics = tester.ensureSemantics();
        await start(tester, size: size, scale: scale, dark: dark, gated: _GatedStore(), settle: false);
        await tester.pump();
        expect(find.byType(LaunchScreen), findsOneWidget);
        await check(tester, semantics);
      });

      testWidgets('$name · squelettes (Ma journée, Missions)', (tester) async {
        final semantics = tester.ensureSemantics();
        inService();
        api.hold = Completer();
        final app = await start(tester, size: size, scale: scale, dark: dark, settle: false);
        await warm(tester);
        expect(find.byType(SkeletonCard), findsWidgets);
        app.read(routerProvider).go('/missions');
        await warm(tester);
        expect(find.byType(SkeletonCard), findsWidgets);
        await check(tester, semantics);
        api.hold!.complete();
        await tester.pumpAndSettle();
      });

      testWidgets('$name · états vides (Missions, Messages, Congés)', (tester) async {
        final semantics = tester.ensureSemantics();
        api.noMissions = true;
        final app = await start(tester, size: size, scale: scale, dark: dark);
        for (final path in ['/missions', '/messages', '/conges']) {
          await open(tester, app, path);
          expect(find.byType(EmptyNote), findsOneWidget, reason: path);
          final error = tester.takeException();
          expect(error, isNull, reason: error is FlutterError ? error.toStringDeep() : '$error');
          await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
          await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        }
        semantics.dispose();
      });

      testWidgets('$name · étapes (une couleur par étape) et écran de réussite', (tester) async {
        final semantics = tester.ensureSemantics();
        readyToDeliver();
        final app = await start(tester, size: size, scale: scale, dark: dark);
        await open(tester, app, '/mission/m1');
        expect(find.text('Livré'), findsWidgets);
        final error = tester.takeException();
        expect(error, isNull, reason: error is FlutterError ? error.toStringDeep() : '$error');
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await tapText(tester, 'Livré');
        expect(find.byType(DeliveredScreen), findsOneWidget);
        await check(tester, semantics);
        await tester.pump(DeliveredScreen.wait + const Duration(seconds: 1));
        await tester.pumpAndSettle();
      });
    }
  });
}
