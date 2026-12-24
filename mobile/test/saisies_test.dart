// Une saisie n'est ni perdue, ni envoyée deux fois, ni envoyée pour le mauvais véhicule.
import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/data.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/screens/inspection_screen.dart';
import 'package:convoi_conducteur/session.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:convoi_conducteur/theme.dart';
import 'package:convoi_conducteur/widgets.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app.dart';

void main() {
  late Phone phone;
  setUp(() => phone = Phone());
  tearDown(() => phone.gps.close());

  Future<void> show(WidgetTester tester, String path) async {
    final app = await phone.open(tester);
    unawaited(app.read(routerProvider).push(path));
    await tester.pumpAndSettle();
  }

  Future<void> back(WidgetTester tester) async {
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
  }

  Future<void> write(WidgetTester tester, String label, String value) async {
    await tester.enterText(find.widgetWithText(TextField, label), value);
    await tester.pumpAndSettle();
  }

  testWidgets('note corrigée après une coupure : c\'est un autre envoi, la correction n\'est pas ignorée', (tester) async {
    await show(tester, '/note-de-frais');
    await phone.tap(tester, 'Photographier le justificatif');
    await phone.tap(tester, 'Péage');
    await write(tester, 'Montant TTC', '38,40');
    phone.api.offline = true;
    await phone.tap(tester, 'Envoyer la note');
    await phone.wait(tester, const Duration(seconds: 10));
    await write(tester, 'Montant TTC', '83,40');
    phone.api.offline = false;
    await phone.tap(tester, 'Envoyer la note');
    final sent = [for (final upload in phone.api.uploads) upload.$2];
    expect(sent.map((s) => s['amountTtc']), ['38.40', '83.40']);
    expect(sent[0]['requestId'], isNot(sent[1]['requestId']));
  });

  test('même contenu : même identifiant d\'envoi ; contenu changé : un nouveau', () {
    final id = SendId(), first = id.forContent(['a', 1]);
    expect(id.forContent(['a', 1]), first);
    final second = id.forContent(['a', 2]);
    expect(second, isNot(first));
    expect(id.forContent(['a', 2]), second);
  });

  testWidgets('texte sans photo : le retour demande confirmation', (tester) async {
    phone.inService();
    await show(tester, '/panne');
    await write(tester, 'Description', 'Fuite d\'air');
    await back(tester);
    expect(find.text('Quitter sans envoyer ?'), findsOneWidget);
    await phone.tap(tester, 'Continuer');
    expect(find.text('Fuite d\'air'), findsOneWidget);
  });

  testWidgets('pendant l\'envoi, le retour attend : on doit savoir si c\'est arrivé', (tester) async {
    await show(tester, '/note-de-frais');
    await phone.tap(tester, 'Photographier le justificatif');
    await phone.tap(tester, 'Péage');
    await write(tester, 'Montant TTC', '12');
    phone.api.sending = Completer();
    await tester.ensureVisible(find.text('Envoyer la note'));
    await tester.tap(find.text('Envoyer la note'));
    await tester.pump(const Duration(milliseconds: 300));
    unawaited(tester.binding.handlePopRoute());
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.text('Quitter sans envoyer ?'), findsNothing);
    expect(find.textContaining('Envoi en cours'), findsOneWidget);
    phone.api.sending!.complete();
    await tester.pumpAndSettle();
    expect(phone.api.expenses, hasLength(1));
    expect(find.text('Envoyer la note'), findsNothing);
  });

  testWidgets('affectation changée pendant l\'état des lieux : rien ne part pour le mauvais véhicule', (tester) async {
    await show(tester, '/etat-des-lieux/trailer');
    for (var i = 0; i < 4; i++) {
      await phone.tap(tester, 'Prendre la photo');
    }
    await phone.tap(tester, 'Continuer');
    await phone.tap(tester, 'OK');
    await phone.tap(tester, 'Continuer');
    await phone.tap(tester, 'Non');
    await phone.tap(tester, 'Continuer');
    await tester.drag(find.byType(SignaturePad), const Offset(80, 40));
    await tester.pumpAndSettle();
    phone.api.assignment = 'a2';
    ProviderScope.containerOf(tester.element(find.byType(SignaturePad))).invalidate(checksProvider);
    await tester.pumpAndSettle();
    await phone.tap(tester, 'Signer et envoyer');
    expect(phone.api.uploads, isEmpty);
    expect(find.textContaining('Le bureau a changé votre affectation'), findsOneWidget);
  });

  test('signature effacée pendant que le doigt trace : le trait repart', () {
    final signature = SignatureController()
      ..down(Offset.zero)
      ..clear()
      ..move(const Offset(5, 5))
      ..move(const Offset(9, 9));
    addTearDown(signature.dispose);
    expect(signature.isEmpty, isFalse);
  });

  testWidgets('session fermée par le bureau pendant l\'écran SOS : le bouton SOS remarche ensuite', (tester) async {
    final app = await phone.open(tester);
    Future<void> press() async {
      final finger = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
      await tester.pump(const Duration(milliseconds: 1100));
      await finger.up();
      await tester.pumpAndSettle();
    }

    await press();
    expect(find.text('Quelle urgence ?'), findsOneWidget);
    phone.api.onExpired!();
    await tester.pumpAndSettle();
    expect(app.read(sosOpenProvider), isFalse);
    await app.read(sessionProvider.notifier).login('m.martin@convoi.example', 'Demo1234!');
    await tester.pumpAndSettle();
    await press();
    expect(find.text('Quelle urgence ?'), findsOneWidget);
  });

  testWidgets('erreur imprévue pendant une action : une phrase simple, et le bouton revient', (tester) async {
    late BuildContext page;
    await tester.pumpWidget(MaterialApp(theme: convoiTheme(Brightness.light), home: Scaffold(body: Builder(builder: (context) {
      page = context;
      return const SizedBox();
    }))));
    expect(await attempt(page, () async => throw StateError('interne')), isFalse);
    await tester.pump();
    expect(find.byType(SnackBar), findsOneWidget);
    expect(find.textContaining('interne'), findsNothing);
  });
}
