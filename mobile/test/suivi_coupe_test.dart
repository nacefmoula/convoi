// Application fermée pendant le service : le suivi s'arrête, le conducteur doit l'apprendre.
import 'package:flutter/widgets.dart' show PageView;
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/format.dart';

import 'support/app.dart';

void main() {
  late Phone phone;
  setUp(() => phone = Phone()..inService());
  tearDown(() => phone.gps.close());

  testWidgets('balayée puis rouverte 27 minutes après : le conducteur sait depuis quand le suivi était coupé', (tester) async {
    await phone.open(tester);
    final closedAt = phone.now;
    await phone.kill(tester);
    phone.ahead = const Duration(minutes: 27);
    await phone.open(tester);
    expect(find.text("Suivi coupé de ${hour(closedAt)} à ${hour(phone.now)} : l'application était fermée. Pendant le service, ne la fermez pas."), findsOneWidget);
    expect(phone.gps.hasListener, isTrue, reason: 'le suivi a repris');
    await tester.tap(find.byTooltip('Fermer cet avis'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Suivi coupé'), findsNothing);
  });

  testWidgets('le signe de vie avance pendant le service : seule la vraie coupure est annoncée', (tester) async {
    await phone.open(tester);
    phone.ahead = const Duration(minutes: 2);
    await phone.wait(tester, const Duration(seconds: 21));
    final closedAt = phone.now;
    await phone.kill(tester);
    phone.ahead = const Duration(minutes: 4);
    await phone.open(tester);
    expect(find.textContaining('Suivi coupé'), findsNothing, reason: "deux minutes : le bureau n'a rien remarqué");
    await phone.kill(tester);
    phone.ahead = const Duration(minutes: 30);
    await phone.open(tester);
    expect(find.textContaining('Suivi coupé de ${hour(closedAt.add(const Duration(minutes: 2)))}'), findsOneWidget);
  });

  testWidgets("application gelée par le téléphone puis réveillée : c'est dit aussi", (tester) async {
    await phone.open(tester);
    phone.ahead = const Duration(minutes: 40);
    await phone.wait(tester, const Duration(seconds: 21));
    expect(find.textContaining("le téléphone avait arrêté l'application"), findsOneWidget);
  });

  testWidgets("une pause n'est pas une coupure, même application fermée", (tester) async {
    await phone.open(tester);
    await phone.tap(tester, 'Pause');
    await tester.pump(const Duration(milliseconds: 1100));
    await phone.kill(tester);
    phone.ahead = const Duration(hours: 1);
    await phone.open(tester);
    await phone.tap(tester, 'Reprendre');
    expect(phone.gps.hasListener, isTrue);
    expect(find.textContaining('Suivi coupé'), findsNothing);
  });

  testWidgets("la coupure d'un ancien service n'est pas reprochée au suivant", (tester) async {
    await phone.open(tester);
    await phone.kill(tester);
    phone
      ..ahead = const Duration(hours: 20)
      ..api.session = 's2';
    await phone.open(tester);
    expect(phone.gps.hasListener, isTrue);
    expect(find.textContaining('Suivi coupé'), findsNothing);
  });

  testWidgets("l'avertissement est dans la formation et sur la carte du service", (tester) async {
    await phone.open(tester);
    expect(find.textContaining("Ne fermez pas l'application : le suivi s'arrêterait"), findsOneWidget);
    await phone.kill(tester);
    phone.store.data.remove('trained.u1');
    await phone.open(tester);
    await tester.drag(find.byType(PageView), const Offset(-400, 0));
    await tester.pumpAndSettle();
    expect(find.textContaining("ne fermez pas l'application : le suivi s'arrêterait"), findsOneWidget);
  });
}
