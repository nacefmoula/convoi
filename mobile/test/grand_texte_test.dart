// Texte du téléphone au double et petit écran : les écrans d'avant l'accueil, et ceux qui se posent par-dessus l'application.
import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/screens/access_screens.dart';
import 'package:convoi_conducteur/screens/message_screens.dart';
import 'package:convoi_conducteur/screens/shell.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app.dart';

void main() {
  for (final (size, scale) in [(const Size(360, 640), 2.0), (const Size(640, 360), 1.3), (const Size(1280, 800), 2.0)]) {
    group('${size.width.toInt()}×${size.height.toInt()}, texte ×$scale', () {
      late Phone phone;
      setUp(() => phone = Phone());
      tearDown(() => phone.gps.close());

      Future<void> readable(WidgetTester tester) async {
        final error = tester.takeException();
        expect(error, isNull, reason: error is FlutterError ? error.toStringDeep() : '$error');
        await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        await expectLater(tester, meetsGuideline(textContrastGuideline));
      }

      testWidgets('connexion et activation, avec leurs erreurs', (tester) async {
        phone.store.data.clear();
        phone.api.unreachable = true;
        final app = await phone.open(tester, size: size, scale: scale);
        await tester.enterText(find.byType(TextField).first, 'm@convoi.fr');
        await tester.enterText(find.byType(TextField).last, 'x');
        await phone.tap(tester, 'Me connecter');
        await readable(tester);
        app.read(routerProvider).go('/activation');
        await tester.pumpAndSettle();
        await phone.tap(tester, 'Activer mon compte');
        await readable(tester);
      });

      testWidgets('formation, puis autorisations', (tester) async {
        phone.store.data
          ..remove('trained.u1')
          ..remove('access.u1');
        phone.access.asked.clear();
        await phone.open(tester, size: size, scale: scale);
        for (var page = 1; page <= 5; page++) {
          expect(find.bySemanticsLabel('Écran $page sur 5'), findsOneWidget);
          await readable(tester);
          if (page < 5) await tester.fling(find.byType(PageView), Offset(-size.width / 2, 0), 1000);
          await tester.pumpAndSettle();
        }
        await tester.tap(find.text('Passer'));
        await tester.pumpAndSettle();
        expect(find.byType(FirstAccessScreen), findsOneWidget);
        await readable(tester);
      });

      testWidgets('message plein écran, puis écran réduit de conduite', (tester) async {
        phone
          ..inService()
          ..api.mission = 'IN_PROGRESS'
          ..api.message('b1', 'Quai 4 au lieu du quai 2, demandez M. Lambert à la barrière avant 15 h.', subject: 'Changement de quai');
        await phone.open(tester, size: size, scale: scale);
        expect(find.byType(MessageAlert), findsOneWidget);
        await readable(tester);
        await phone.place(tester, speed: 60);
        expect(find.byType(DrivingScreen), findsOneWidget);
        await readable(tester);
      });

      testWidgets('SOS : choix, échec, puis envoyé', (tester) async {
        final app = await phone.open(tester, size: size, scale: scale);
        unawaited(app.read(routerProvider).push('/sos'));
        await tester.pumpAndSettle();
        phone.api.broken['/me/sos'] = ApiException('Pas de connexion avec le bureau. Vérifiez votre réseau, puis réessayez.', unreachable: true);
        await readable(tester);
        await tester.dragUntilVisible(find.text('Accident'), find.byType(ListView).last, const Offset(0, -100));
        await phone.tap(tester, 'Accident');
        await readable(tester);
        phone.api.broken.clear();
        await phone.wait(tester, const Duration(seconds: 6));
        expect(find.text('SOS envoyé'), findsOneWidget);
        await readable(tester);
      });
    });
  }
}
