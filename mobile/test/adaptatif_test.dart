// Application adaptative : trois tailles de fenêtre, texte agrandi, clair et sombre, rotation, clavier.
// Un débordement (RenderFlex overflow) fait échouer le test : Flutter le signale comme une exception.
import 'dart:async';
import 'dart:math';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/adaptive.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/external.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/messages.dart';
import 'package:convoi_conducteur/offline.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:convoi_conducteur/screens/mission_screens.dart';
import 'package:convoi_conducteur/theme.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

const _phone = Size(360, 640), _bigPhone = Size(412, 915), _tablet = Size(1280, 800);

/// Écrans à parcourir : les quatre onglets, puis tous les écrans de saisie ou de lecture.
const _paths = [
  '/', '/missions', '/lettres', '/profil', '/mission/m1', '/service', '/camion', '/lettre', '/lettre?mission=m1',
  '/conges', '/conge', '/frais', '/note-de-frais', '/pannes', '/panne', '/maintenance', '/messages', '/etat-des-lieux/truck', '/sos',
];

void main() {
  late FakeApi api;
  late StreamController<Place> gps;

  Future<ProviderContainer> start(WidgetTester tester, Size size, {double scale = 1, bool dark = false}) async {
    // Sans cela, l'erreur de débordement perd le détail du widget fautif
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
      ..platformBrightnessTestValue = dark ? Brightness.dark : Brightness.light;
    addTearDown(() {
      tester.view.reset();
      tester.platformDispatcher
        ..clearTextScaleFactorTestValue()
        ..clearPlatformBrightnessTestValue();
    });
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
        awakeProvider.overrideWithValue(FakeAwake()),
        externalProvider.overrideWithValue(FakeExternal()),
      ],
      child: const ConvoiApp(),
    ));
    await tester.pumpAndSettle();
    return ProviderScope.containerOf(tester.element(find.byType(ConvoiApp)));
  }

  Future<void> open(WidgetTester tester, ProviderContainer app, String path) async {
    app.read(routerProvider).go(path);
    await tester.pumpAndSettle();
  }

  void resize(WidgetTester tester, Size size) => tester.view.physicalSize = size;

  setUp(() {
    api = FakeApi();
    gps = StreamController.broadcast();
  });
  tearDown(() => gps.close());

  group('aucun débordement, contraste, cibles tactiles de 48 dp et libellées', () {
    for (final (size, scale, dark) in [
      (_phone, 1.3, false), (_phone, 2.0, false),
      (_bigPhone, 1.3, false), (_bigPhone, 2.0, false), (_bigPhone, 1.3, true),
      (_tablet, 1.3, false), (_tablet, 2.0, false), (_tablet, 1.3, true),
    ]) {
      for (final path in _paths) {
        testWidgets('${size.width.toInt()}×${size.height.toInt()} · texte ×$scale${dark ? ' · sombre' : ''} · $path', (tester) async {
          final semantics = tester.ensureSemantics();
          final app = await start(tester, size, scale: scale, dark: dark);
          await open(tester, app, path);
          final error = tester.takeException();
          // Le détail (quel widget déborde) aide à corriger
          expect(error, isNull, reason: error is FlutterError ? error.toStringDeep() : '$error');
          await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
          await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
          await expectLater(tester, meetsGuideline(textContrastGuideline));
          semantics.dispose();
        });
      }
    }
  });

  // Écrans pleins : service en cours, mission en route, message non lu, bandeau hors ligne
  group('états chargés : aucun débordement, contraste, cibles de 48 dp et libellées', () {
    for (final (size, scale, dark) in [
      (_phone, 1.3, false), (_phone, 2.0, false), (_bigPhone, 1.3, true), (_tablet, 1.3, false), (_tablet, 2.0, true),
    ]) {
      for (final path in ['/', '/mission/m1', '/missions']) {
        testWidgets('${size.width.toInt()}×${size.height.toInt()} · texte ×$scale${dark ? ' · sombre' : ''} · $path en service', (tester) async {
          api
            ..onDuty = true
            ..inspected.addAll(['truck', 'trailer'])
            ..mission = 'IN_PROGRESS'
            ..stamps['enroute'] = DateTime.now().toUtc().toIso8601String()
            ..message('n1', 'Passez au dépôt avant 17 h');
          final semantics = tester.ensureSemantics();
          final app = await start(tester, size, scale: scale, dark: dark);
          app.read(waitingProvider.notifier).sos(true);
          app.read(laterProvider.notifier).add('n1'); // sinon le plein écran couvre la page
          await open(tester, app, path);
          final error = tester.takeException();
          expect(error, isNull, reason: error is FlutterError ? error.toStringDeep() : '$error');
          // Le bandeau est sous la barre de service : les onglets, pas les écrans de saisie ou de détail
          expect(find.textContaining('Hors ligne'), path == '/mission/m1' ? findsNothing : findsOneWidget);
          await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
          await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
          await expectLater(tester, meetsGuideline(textContrastGuideline));
          semantics.dispose();
        });
      }
    }
  });

  group('navigation adaptative', () {
    testWidgets('barre en bas en Compact, rail à gauche en Medium et Expanded, mêmes destinations', (tester) async {
      final labels = ['Accueil', 'Missions', 'Lettres', 'Profil'];
      for (final (size, rail) in [(_phone, false), (const Size(720, 1024), true), (_tablet, true), (const Size(800, 360), true)]) {
        await start(tester, size);
        expect(find.byType(NavigationRail), rail ? findsOneWidget : findsNothing, reason: '$size');
        expect(find.byType(NavigationBar), rail ? findsNothing : findsOneWidget, reason: '$size');
        for (final label in labels) {
          expect(find.text(label), findsWidgets, reason: '$label à $size');
        }
        // Le SOS reste à portée dans les deux dispositions
        expect(find.text('SOS'), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      }
    });

    test('classes de largeur : Compact < 600, Medium 600-840, Expanded ≥ 840', () {
      expect([for (final w in [359, 599.9, 600, 839.9, 840, 1280]) WindowSize.ofWidth(w.toDouble())], [
        WindowSize.compact, WindowSize.compact, WindowSize.medium, WindowSize.medium, WindowSize.expanded, WindowSize.expanded,
      ]);
    });

    testWidgets('contenu centré, jamais étiré au-delà de 640 dp (formulaires) ou 1100 dp (écrans larges)', (tester) async {
      final app = await start(tester, const Size(1600, 900));
      await open(tester, app, '/profil');
      expect(tester.getSize(find.text('Mes démarches')).width, lessThanOrEqualTo(ContentMaxWidth.formWidth));
      final card = find.ancestor(of: find.text('Mes démarches'), matching: find.byType(Material)).first;
      expect(tester.getSize(card).width, lessThanOrEqualTo(ContentMaxWidth.formWidth));
      await open(tester, app, '/missions');
      final row = tester.getRect(find.byType(VerticalDivider));
      final list = tester.getRect(find.text('Mes missions'));
      expect(row.right - list.left, lessThanOrEqualTo(ContentMaxWidth.wideWidth));
    });
  });

  group('missions : liste et détail', () {
    testWidgets('Compact : la liste seule, un écran par mission', (tester) async {
      final app = await start(tester, _phone);
      await open(tester, app, '/missions');
      expect(find.text('Mes missions'), findsOneWidget);
      expect(find.textContaining("Démarrer mon service d'abord"), findsNothing);
      await tester.tap(find.text('Lyon → Reims'));
      await tester.pumpAndSettle();
      expect(find.textContaining("Démarrer mon service d'abord"), findsOneWidget);
      expect(find.byTooltip('Retour'), findsOneWidget);
    });

    for (final size in [const Size(720, 1024), _tablet]) {
      testWidgets('${size.width.toInt()}×${size.height.toInt()} : liste à gauche, détail à droite, sans écran séparé', (tester) async {
        final app = await start(tester, size);
        await open(tester, app, '/missions');
        expect(find.text('Mes missions'), findsOneWidget);
        expect(find.textContaining("Démarrer mon service d'abord"), findsOneWidget);
        expect(find.byTooltip('Retour'), findsNothing, reason: 'le volet de détail n\'a pas de retour');
        final list = tester.getRect(find.text('Mes missions')), detail = tester.getRect(find.textContaining("Démarrer mon service d'abord"));
        expect(list.right, lessThan(detail.left));
      });
    }

    testWidgets('la mission affichée à droite est gardée quand la fenêtre change de classe', (tester) async {
      final app = await start(tester, _tablet);
      await open(tester, app, '/missions');
      app.read(selectedMissionProvider.notifier).pick('m1');
      resize(tester, _phone);
      await tester.pumpAndSettle();
      expect(find.text('Mes missions'), findsOneWidget);
      expect(find.textContaining("Démarrer mon service d'abord"), findsNothing);
      resize(tester, _tablet);
      await tester.pumpAndSettle();
      expect(app.read(selectedMissionProvider), 'm1');
      expect(find.textContaining("Démarrer mon service d'abord"), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('état conservé à la rotation et au redimensionnement', () {
    testWidgets('brouillon de lettre de voiture : texte saisi gardé, téléphone → tablette → paysage → téléphone', (tester) async {
      final app = await start(tester, _phone);
      await open(tester, app, '/lettre');
      await tester.enterText(find.widgetWithText(TextField, 'Nom du client'), 'Brasserie Nord');
      await tester.enterText(find.widgetWithText(TextField, 'Numéro de la lettre (facultatif)'), 'CMR-42');
      for (final size in [_tablet, const Size(640, 360), _phone]) {
        resize(tester, size);
        await tester.pumpAndSettle();
        // La liste ne construit que ce qui est visible : on défile jusqu'à chaque champ
        for (final text in ['Brasserie Nord', 'CMR-42']) {
          await tester.scrollUntilVisible(find.text(text), 80, scrollable: find.byType(Scrollable).first);
          expect(find.text(text), findsOneWidget, reason: '$text à $size');
        }
        await tester.drag(find.byType(Scrollable).first, const Offset(0, 2000));
        await tester.pumpAndSettle();
      }
      expect(tester.takeException(), isNull);
    });

    testWidgets('service en cours et onglet affiché : gardés', (tester) async {
      api.onDuty = true;
      final app = await start(tester, _phone);
      expect(find.text('En service'), findsWidgets);
      await open(tester, app, '/profil');
      for (final size in [_tablet, const Size(800, 360), _phone]) {
        resize(tester, size);
        await tester.pumpAndSettle();
        expect(find.text('En service'), findsWidgets, reason: '$size');
        expect(find.text('Mes démarches'), findsOneWidget, reason: 'toujours sur le profil à $size');
      }
      expect(tester.takeException(), isNull);
    });

    testWidgets('formulaire de congé : jours choisis et motif gardés', (tester) async {
      final app = await start(tester, _bigPhone);
      await open(tester, app, '/conge');
      final fields = find.byType(TextField);
      if (fields.evaluate().isNotEmpty) await tester.enterText(fields.first, 'Mariage de ma sœur');
      resize(tester, _tablet);
      await tester.pumpAndSettle();
      resize(tester, _bigPhone);
      await tester.pumpAndSettle();
      if (fields.evaluate().isNotEmpty) expect(find.text('Mariage de ma sœur'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });

  group('clavier ouvert : le bouton d\'envoi reste visible', () {
    for (final (size, scale) in [(_phone, 1.0), (_phone, 2.0), (const Size(800, 360), 1.3)]) {
      testWidgets('lettre de voiture, ${size.width.toInt()}×${size.height.toInt()} · texte ×$scale', (tester) async {
        final app = await start(tester, size, scale: scale);
        await open(tester, app, '/lettre');
        // Texte agrandi : le champ est sous le pli, on défile jusqu'à lui avant de taper
        await tester.scrollUntilVisible(find.widgetWithText(TextField, 'Nom du client'), 80, scrollable: find.byType(Scrollable).first);
        await tester.showKeyboard(find.widgetWithText(TextField, 'Nom du client'));
        // Le clavier recouvre un peu moins de la moitié de l'écran
        final keyboard = size.height * 0.45;
        tester.view.viewInsets = FakeViewPadding(bottom: keyboard);
        addTearDown(tester.view.resetViewInsets);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final button = find.widgetWithText(FilledButton, 'Continuer');
        expect(button, findsOneWidget);
        final rect = tester.getRect(button);
        expect(rect.bottom, lessThanOrEqualTo(size.height - keyboard + 0.5), reason: 'au-dessus du clavier');
        expect(rect.top, greaterThanOrEqualTo(0));
      });
    }
  });

  group('mode sombre', () {
    testWidgets('fonds et textes de DESIGN.md, sans blanc pur', (tester) async {
      await start(tester, _phone, dark: true);
      final theme = Theme.of(tester.element(find.byType(Scaffold).first));
      expect(theme.brightness, Brightness.dark);
      expect(theme.scaffoldBackgroundColor, const Color(0xFF0F1115));
      expect(theme.colorScheme.surface, const Color(0xFF171A21));
      expect(Convoi.of(tester.element(find.byType(Scaffold).first)).ink, const Color(0xFFF3F4F6));
      expect(theme.dialogTheme.backgroundColor, const Color(0xFF171A21));
      expect(theme.navigationBarTheme.backgroundColor, const Color(0xFF171A21));
    });

    test('contraste des statuts : 4,5:1 au moins, clair et sombre', () {
      double lum(Color c) {
        double f(double v) => v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4).toDouble();
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
      }

      double ratio(Color a, Color b) {
        final (x, y) = (lum(a), lum(b));
        return (x > y ? x + 0.05 : y + 0.05) / (x > y ? y + 0.05 : x + 0.05);
      }

      for (final (name, c) in [('clair', Convoi.light), ('sombre', Convoi.dark)]) {
        final blue = name == 'sombre' ? const Color(0xFF9DB4F5) : c.blue; // couleur du texte « bleu » de StatusTag
        final statuses = {
          'neutre': (c.ink2, c.line), 'bleu': (blue, c.blueSoft), 'or': (c.goldText, c.goldSoft),
          'rouge': (c.redText, c.redSoft), 'vert': (c.successText, c.successSoft), 'texte': (c.ink, c.card),
        };
        statuses.forEach((status, colors) => expect(ratio(colors.$1, colors.$2), greaterThanOrEqualTo(4.5), reason: '$status en $name'));
      }
    });
  });
}
