// Écran verrouillé : un refus ne déconnecte pas, le mot de passe suffit, le SOS reste possible, et rien d'autre ne se voit.
import 'dart:async';
import 'dart:io';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/biometrics.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/screens/sos_screen.dart';
import 'package:convoi_conducteur/session.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:local_auth/local_auth.dart';
import 'package:material_ui/material_ui.dart';

import 'support/app.dart';

class _System implements LocalAuthentication {
  _System(this.answer);
  final Object answer;
  Iterable<Object> texts = const [];

  @override
  Future<bool> authenticate({
    required String localizedReason, Iterable<Object> authMessages = const [], bool biometricOnly = false,
    bool sensitiveTransaction = true, bool persistAcrossBackgrounding = false,
  }) async {
    texts = authMessages;
    expect(biometricOnly, isTrue);
    return answer is bool ? answer as bool : Error.throwWithStackTrace(answer, StackTrace.current);
  }

  @override
  dynamic noSuchMethod(Invocation call) => super.noSuchMethod(call);
}

void main() {
  late Phone phone;
  setUp(() => phone = Phone()..store.data['biometric.u1'] = 'oui');
  tearDown(() => phone.gps.close());

  final locked = find.text('Application verrouillée');

  Future<void> refused(WidgetTester tester, {Size size = const Size(412, 915), double scale = 1}) async {
    phone.bio.answer = Recognition.no;
    await phone.open(tester, size: size, scale: scale);
    expect(locked, findsOneWidget);
  }

  Future<void> sos(WidgetTester tester) async {
    final finger = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
    await tester.pump(const Duration(milliseconds: 1100));
    await finger.up();
  }

  testWidgets('refusé ou annulé : toujours connecté ; « Réessayer » ouvre l\'application', (tester) async {
    await refused(tester);
    expect(find.textContaining('non reconnu'), findsOneWidget);
    expect(find.text('Utiliser le mot de passe'), findsOneWidget);
    expect((phone.api.logouts, phone.store.data['accessToken']), (0, 'a'));
    await phone.tap(tester, 'Réessayer');
    expect((phone.bio.asked, locked.evaluate().length), (2, 1));
    phone.bio.answer = Recognition.yes;
    await phone.tap(tester, 'Réessayer');
    expect(locked, findsNothing);
    expect(find.text('Démarrer mon service'), findsOneWidget);
  });

  testWidgets('mot de passe : faux, sans réseau, puis bon ; jamais de déconnexion, l\'option reste active', (tester) async {
    await refused(tester);
    await phone.tap(tester, 'Utiliser le mot de passe');
    Future<void> open(String password) async {
      await tester.enterText(find.byType(TextField), password);
      await phone.tap(tester, 'Ouvrir avec le mot de passe');
    }

    await open('');
    expect(find.text('Saisissez votre mot de passe.'), findsOneWidget);
    await open('faux');
    expect(find.textContaining('Mot de passe incorrect'), findsOneWidget);
    phone.api.unreachable = true;
    await open('Demo1234!');
    expect(find.textContaining('Sans réseau, seuls'), findsOneWidget);
    expect(locked, findsOneWidget);
    expect((phone.store.data['accessToken'], phone.store.data['refreshToken']), ('a', 'r'));
    phone.api.unreachable = false;
    await open('Demo1234!');
    expect(locked, findsNothing);
    expect(find.text('Démarrer mon service'), findsOneWidget);
    expect(phone.api.logins.toSet(), {'m.martin@convoi.example'});
    expect((phone.api.logouts, phone.store.data['biometric.u1']), (0, 'oui'));
  });

  testWidgets('trop d\'essais : c\'est dit ; « Mot de passe » dans la fenêtre de l\'iPhone ouvre le champ', (tester) async {
    phone.bio.answer = Recognition.tooMany;
    await phone.open(tester);
    expect(find.textContaining("Trop d'essais"), findsOneWidget);
    expect(find.byType(TextField), findsNothing);
    phone.bio.answer = Recognition.password;
    await phone.tap(tester, 'Réessayer');
    expect(find.byType(TextField), findsOneWidget);
  });

  testWidgets('SOS sans déverrouiller : l\'appel part, puis le verrou revient, sans une image de l\'application entre les deux', (tester) async {
    await refused(tester);
    final choice = find.text('Quelle urgence ?'), home = find.text('Démarrer mon service'), screen = find.byType(SosScreen);
    // À chaque image : le verrou, ou l'écran SOS entièrement en place (une transition laisserait voir l'application dessous)
    void hidden(String when) => expect(locked.evaluate().isNotEmpty || ModalRoute.of(tester.element(screen))!.animation!.isCompleted, isTrue, reason: when);

    await sos(tester);
    for (var i = 0; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 16));
      hidden('ouverture, image $i');
      expect(home.hitTestable(), findsNothing);
    }
    expect(choice, findsOneWidget);
    await phone.tap(tester, 'Accident');
    expect(phone.api.sosCalls.single['nature'], 'ACCIDENT');
    await phone.tap(tester, 'Ajouter une photo');
    expect(phone.api.uploads.single.$1, '/me/sos/s1/photos');
    phone.bio.pending = Completer(); // le verrou redemande l'empreinte : la fenêtre du système reste ouverte
    await tester.tap(find.text('Fermer'));
    for (var i = 0; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 16));
      hidden('fermeture, image $i');
      expect(home.hitTestable(), findsNothing);
    }
    expect(locked, findsOneWidget);
    expect(phone.api.logouts, 0);
  });

  testWidgets('SOS verrouillé, première photo : l\'accès à l\'appareil photo se demande aussi', (tester) async {
    await refused(tester);
    final app = ProviderScope.containerOf(tester.element(locked));
    await sos(tester);
    await tester.pumpAndSettle();
    unawaited(app.read(routerProvider).push('/autorisation/${Access.camera.index}'));
    await tester.pumpAndSettle();
    expect(locked, findsNothing);
    // Depuis un autre écran, la même demande ne lève pas le verrou
    app.read(routerProvider).go('/profil');
    await tester.pumpAndSettle();
    unawaited(app.read(routerProvider).push('/autorisation/${Access.camera.index}'));
    await tester.pumpAndSettle();
    expect(locked, findsOneWidget);
  });

  testWidgets('sous le verrou : rien n\'est lu à voix haute, et la touche Retour ne change rien', (tester) async {
    final handle = tester.ensureSemantics();
    final app = await phone.open(tester);
    unawaited(app.read(routerProvider).push('/messages'));
    await tester.pumpAndSettle();
    expect(find.semantics.byLabel(RegExp('Aucun message')), findsOne);
    phone.bio.answer = Recognition.no;
    app.read(sessionProvider.notifier).lock();
    await tester.pumpAndSettle();
    expect(find.semantics.byLabel(RegExp('Aucun message')), findsNothing);
    expect(find.semantics.byLabel(RegExp('SOS, appui long')), findsOne);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(locked, findsOneWidget);
    phone.bio.answer = Recognition.yes;
    await phone.tap(tester, 'Réessayer');
    expect(find.text('Messages du bureau'), findsOneWidget, reason: 'l\'écran quitté est toujours là');
    handle.dispose();
  });

  testWidgets('message du bureau : il attend le déverrouillage, sans sonner', (tester) async {
    phone.api.message('b1', 'Quai 4 au lieu du quai 2');
    await refused(tester);
    expect((find.text('Quai 4 au lieu du quai 2').evaluate().length, phone.ringer.ringing), (0, false));
    phone.bio.answer = Recognition.yes;
    await phone.tap(tester, 'Réessayer');
    expect((find.text('Quai 4 au lieu du quai 2').evaluate().length, phone.ringer.ringing), (1, true));
  });

  testWidgets('« Changer de compte » : après confirmation seulement', (tester) async {
    await refused(tester);
    await phone.tap(tester, 'Changer de compte');
    expect(phone.api.logouts, 0);
    await phone.tap(tester, 'Annuler');
    await phone.tap(tester, 'Changer de compte');
    await phone.tap(tester, 'Déconnecter');
    expect(find.text('Me connecter'), findsOneWidget);
    expect((phone.api.logouts, phone.store.data['accessToken']), (1, null));
  });

  testWidgets('« Changer de compte » pendant un service sur ce téléphone : refusé, le suivi continue', (tester) async {
    phone.inService();
    await refused(tester);
    await phone.tap(tester, 'Changer de compte');
    await phone.tap(tester, 'Déconnecter');
    expect(find.textContaining('Terminez votre service'), findsOneWidget);
    expect(locked, findsOneWidget);
    expect((phone.api.logouts, phone.listened), (0, 1));
  });

  for (final (size, scale) in [(const Size(360, 640), 2.0), (const Size(640, 360), 1.3), (const Size(1280, 800), 1.0)]) {
    testWidgets('tout tient à l\'écran : ${size.width.toInt()}×${size.height.toInt()}, texte ×$scale', (tester) async {
      phone.api.unreachable = true;
      await refused(tester, size: size, scale: scale);
      await phone.tap(tester, 'Utiliser le mot de passe');
      await tester.enterText(find.byType(TextField), 'Demo1234!');
      await phone.tap(tester, 'Ouvrir avec le mot de passe');
      await phone.tap(tester, 'Changer de compte');
      expect(tester.takeException(), isNull);
      expect(find.byType(SosButton).hitTestable(), findsOneWidget);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      await tester.longPress(find.byType(TextField)); // menu de saisie : il lui faut un calque
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    });
  }

  test('réponses du système, et fenêtre en français', () async {
    for (final (answer, expected) in [
      (true, Recognition.yes),
      (false, Recognition.no),
      (const LocalAuthException(code: LocalAuthExceptionCode.userCanceled), Recognition.no),
      (const LocalAuthException(code: LocalAuthExceptionCode.temporaryLockout), Recognition.tooMany),
      (const LocalAuthException(code: LocalAuthExceptionCode.biometricLockout), Recognition.tooMany),
      (const LocalAuthException(code: LocalAuthExceptionCode.userRequestedFallback), Recognition.password),
      (StateError('panne'), Recognition.no),
    ]) {
      final system = _System(answer);
      expect(await LocalBiometrics(system).authenticate('Déverrouiller'), expected, reason: '$answer');
      final [android, iphone] = [for (final texts in system.texts) (texts as dynamic).args as Map<String, String>];
      expect(android, {'biometricHint': 'Empreinte ou visage', 'cancelButton': 'Annuler', 'signInTitle': 'Convoi'});
      expect(iphone['localizedFallbackTitle'], 'Mot de passe');
    }
  });

  test('iPhone : sans cette phrase, le système ferme l\'application à la première demande de visage', () {
    expect(File('ios/Runner/Info.plist').readAsStringSync(), contains('<key>NSFaceIDUsageDescription</key>'));
  });
}
