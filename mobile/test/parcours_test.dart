import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/data.dart';
import 'package:convoi_conducteur/external.dart';
import 'package:convoi_conducteur/format.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/messages.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:convoi_conducteur/screens/inspection_screen.dart';
import 'package:convoi_conducteur/sos_button.dart';
import 'package:material_ui/material_ui.dart';

import 'support/fakes.dart';

void main() {
  late FakeApi api;
  late StreamController<Place> gps;
  late FakeRinger ringer;

  Future<void> start(WidgetTester tester, {Size size = const Size(390, 844)}) async {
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
        ringerProvider.overrideWithValue(ringer),
        awakeProvider.overrideWithValue(FakeAwake()),
        externalProvider.overrideWithValue(FakeExternal()),
      ],
      child: const ConvoiApp(),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String label) async {
    if (find.text(label).evaluate().isEmpty) {
      // Plus bas dans une liste, pas encore construit
      await tester.scrollUntilVisible(find.text(label), 100, scrollable: find.byType(Scrollable).first);
      await tester.pumpAndSettle();
    }
    final target = find.text(label).last;
    if (target.hitTestable().evaluate().isEmpty) {
      await tester.ensureVisible(target);
      await tester.pumpAndSettle();
    }
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  Future<void> inspect(WidgetTester tester, {required bool truck}) async {
    await tap(tester, truck ? "Faire l'état des lieux du camion" : "Faire l'état des lieux de la remorque");
    for (var i = 0; i < 4; i++) {
      await tap(tester, 'Prendre la photo');
      // La première fois, l'écran d'explication vient avant l'appareil photo
      if (truck && i == 0) await tap(tester, "Autoriser l'appareil photo");
    }
    await tap(tester, 'Continuer');
    await tap(tester, 'OK');
    await tap(tester, 'Continuer');
    if (truck) {
      await tester.enterText(find.byType(TextField), '412500');
      await tester.pumpAndSettle();
      await tester.tap(find.text('75 %').first);
      await tester.tap(find.text('50 %').last);
      await tester.pumpAndSettle();
      await tap(tester, 'Continuer');
    }
    await tap(tester, 'Non');
    await tap(tester, 'Continuer');
    await tester.ensureVisible(find.byType(SignaturePad));
    await tester.pumpAndSettle();
    await tester.drag(find.byType(SignaturePad), const Offset(80, 30));
    await tester.pumpAndSettle();
    // La signature devient une vraie image : il faut du temps réel
    await tester.runAsync(() async {
      await tester.tap(find.text('Signer et envoyer'));
      await Future<void>.delayed(const Duration(milliseconds: 300));
    });
    await tester.pumpAndSettle();
  }

  setUp(() {
    api = FakeApi();
    ringer = FakeRinger();
    gps = StreamController.broadcast();
  });
  tearDown(() => gps.close());

  for (final byOffice in const [false, true]) {
    testWidgets('affectation ${byOffice ? 'fixée par le bureau : pas de changement de véhicule' : 'choisie par le conducteur : changement possible'}', (tester) async {
      api.byOffice = byOffice;
      await start(tester);
      await tap(tester, 'Démarrer mon service');
      expect(find.text('Changer de véhicule'), byOffice ? findsNothing : findsOneWidget);
      expect(find.textContaining('fixés par le bureau'), byOffice ? findsOneWidget : findsNothing);
    });
  }

  for (final (name, size) in const [('téléphone', Size(390, 844)), ('petit téléphone', Size(320, 568)), ('tablette en paysage', Size(1280, 800))]) {
    testWidgets('parcours de démonstration complet sur $name', (tester) async {
      await start(tester, size: size);
      await tap(tester, 'Démarrer mon service');
      await inspect(tester, truck: true);
      await inspect(tester, truck: false);
      expect(api.uploads.first.$2['mileageKm'], '412500');
      expect(api.uploads.first.$3, ['front', 'left', 'rear', 'right', 'signature']);

      await tap(tester, 'Démarrer mon service');
      expect(api.onDuty, isTrue);
      expect(find.text('En service'), findsOneWidget);

      await tap(tester, 'Lyon → Reims');
      await tap(tester, 'Commencer la mission');
      for (final step in ['Je suis en route', 'Je suis arrivé', 'Camion chargé']) {
        await tap(tester, step);
      }
      await tap(tester, 'Scanner la lettre');
      await tap(tester, 'Photographier la lettre');
      await tap(tester, '+ Page');
      await tap(tester, 'Continuer');
      await tap(tester, 'Passer');
      await tap(tester, 'Oui, réserve');
      await tap(tester, 'Envoyer la lettre');
      expect(api.letters, isEmpty, reason: 'motif et photo obligatoires');
      await tester.scrollUntilVisible(find.byType(TextField), 100, scrollable: find.byType(Scrollable).first);
      await tester.enterText(find.byType(TextField), '2 palettes abîmées');
      await tester.pumpAndSettle();
      await tap(tester, 'Photographier le dégât');
      await tap(tester, 'Envoyer la lettre');
      expect(api.uploads.last.$3, ['pages', 'pages', 'reserve']);
      expect(api.uploads.last.$2['missionId'], 'm1');

      await tester.scrollUntilVisible(find.text('Réserve'), 100, scrollable: find.byType(Scrollable).first);
      await tap(tester, 'Livré');
      expect(api.mission, 'DELIVERED');
    });
  }

  testWidgets('GPS : 10 s en roulant, 60 s à l\'arrêt, rien en pause, écran réduit au-delà de 10 km/h', (tester) async {
    api
      ..onDuty = true
      ..inspected.addAll(['truck', 'trailer']);
    await start(tester);
    Future<void> at(double speed) async {
      gps.add(Place(latitude: 45, longitude: 4, at: DateTime.now(), speedKmh: speed));
      await tester.pumpAndSettle();
    }

    await at(0);
    await at(0);
    expect(api.positions, hasLength(1), reason: 'à l\'arrêt, une seule position par minute');
    expect(find.text('GPS actif'), findsOneWidget);

    await at(50);
    expect(find.text('Lyon'), findsOneWidget, reason: 'le chargement, tant que la marchandise n\'est pas à bord');
    expect(find.textContaining("revient à l'arrêt"), findsOneWidget);
    await at(0);
    expect(find.textContaining("revient à l'arrêt"), findsNothing);

    await tap(tester, 'Pause');
    final before = api.positions.length;
    await at(0);
    expect(gps.hasListener, isFalse, reason: 'le GPS est vraiment arrêté en pause');
    expect(api.positions, hasLength(before));
  });

  testWidgets('quitter un état des lieux commencé demande confirmation', (tester) async {
    await start(tester);
    await tap(tester, 'Démarrer mon service');
    await tap(tester, "Faire l'état des lieux du camion");
    await tap(tester, 'Prendre la photo');
    await tap(tester, "Autoriser l'appareil photo");
    await tester.tap(find.byTooltip('Retour'));
    await tester.pumpAndSettle();
    expect(find.text('Quitter sans envoyer ?'), findsOneWidget);
    await tap(tester, 'Quitter');
    expect(find.text("Faire l'état des lieux du camion"), findsOneWidget);
  });

  /// Appui d'une seconde sur le bouton SOS.
  Future<void> holdSos(WidgetTester tester, {Duration hold = const Duration(milliseconds: 1100)}) async {
    final press = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
    await tester.pump(hold);
    await press.up();
    await tester.pumpAndSettle();
  }

  testWidgets('SOS : un appui court ne fait rien, une seconde ouvre le choix, l\'envoi est immédiat', (tester) async {
    await start(tester); // hors service
    await holdSos(tester, hold: const Duration(milliseconds: 400));
    expect(find.text('Quelle urgence ?'), findsNothing);
    expect(find.textContaining('gardez le doigt'), findsOneWidget);

    await holdSos(tester);
    expect(find.text('Quelle urgence ?'), findsOneWidget);
    await tap(tester, 'Accident');
    expect(api.sosCalls.single, containsPair('nature', 'ACCIDENT'));
    expect(api.sosCalls.single, containsPair('latitude', 45.764));
    expect(find.text('SOS envoyé'), findsOneWidget);
    expect(find.textContaining('Ajoutez des photos'), findsOneWidget);

    await tap(tester, 'Ajouter une photo');
    await tap(tester, "Autoriser l'appareil photo");
    expect(find.textContaining('1 photo envoyée'), findsOneWidget);

    // Le bureau prend en charge, puis clôt
    api.sos = {...api.sos!, 'status': 'IN_PROGRESS'};
    await tester.pump(const Duration(seconds: 6));
    await tester.pumpAndSettle();
    expect(find.textContaining('prend en charge'), findsOneWidget);
    await tap(tester, 'Fermer');
    expect(find.textContaining('pris en charge par le bureau'), findsOneWidget);
    api.sos = null;
    await tester.pump(const Duration(seconds: 6));
    await tester.pumpAndSettle();
    expect(find.textContaining('pris en charge par le bureau'), findsNothing);
  });

  testWidgets('SOS sans réseau : jamais annoncé comme envoyé, renvoyé seul avec le même identifiant', (tester) async {
    await start(tester);
    api.offline = true;
    await holdSos(tester);
    await tap(tester, 'Malaise');
    expect(find.text('SOS pas encore envoyé'), findsOneWidget);
    api.offline = false;
    await tester.pump(const Duration(seconds: 6));
    await tester.pumpAndSettle();
    expect(find.text('SOS envoyé'), findsOneWidget);
    expect(api.sosCalls.map((c) => c['requestId']).toSet(), hasLength(1));
  });

  testWidgets('SOS accessible en roulant, par-dessus l\'écran réduit, et sur chaque écran', (tester) async {
    api
      ..onDuty = true
      ..inspected.addAll(['truck', 'trailer']);
    await start(tester);
    await tap(tester, 'Lyon → Reims');
    expect(find.byType(SosButton).hitTestable(), findsOneWidget);
    gps.add(Place(latitude: 45, longitude: 4, at: DateTime.now(), speedKmh: 80));
    await tester.pumpAndSettle();
    await holdSos(tester);
    expect(find.text('Quelle urgence ?').hitTestable(), findsOneWidget);
    await tap(tester, 'Annuler');
    expect(find.textContaining("revient à l'arrêt").hitTestable(), findsOneWidget);
    expect(api.sosCalls, isEmpty);
  });

  testWidgets('message : plein écran et son, « lu et compris », ou plus tard', (tester) async {
    await start(tester);
    await tap(tester, 'Démarrer mon service');
    api
      ..message('1', 'Verglas sur l\'A6, ralentissez', subject: 'Météo')
      ..message('2', 'Passez au bureau vendredi');
    await tester.pump(const Duration(seconds: 11));
    await tester.pumpAndSettle();
    expect(find.text('Verglas sur l\'A6, ralentissez').hitTestable(), findsOneWidget, reason: 'le plus ancien d\'abord');
    expect(ringer.ringing, isTrue);
    expect(api.received, unorderedEquals(['1', '2']));
    await tap(tester, 'Couper le son');
    expect(ringer.ringing, isFalse);

    api.offline = true;
    await tap(tester, "J'ai lu et compris");
    expect(find.text('Verglas sur l\'A6, ralentissez').hitTestable(), findsOneWidget, reason: 'sans réseau, jamais marqué comme lu');
    api.offline = false;
    await tap(tester, "J'ai lu et compris");
    expect(api.messages.last['readAt'], isNotNull);

    expect(find.text('Passez au bureau vendredi').hitTestable(), findsOneWidget);
    expect(ringer.ringing, isTrue);
    await tester.binding.handlePopRoute(); // touche Retour : comme « Plus tard »
    await tester.pumpAndSettle();
    expect(ringer.ringing, isFalse);
    expect(api.messages.first['readAt'], isNull);
    expect(find.text("Faire l'état des lieux du camion").hitTestable(), findsOneWidget, reason: 'l\'écran du dessous est intact');

    await tester.tap(find.byTooltip('Retour'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Messages du bureau, 1 à lire'));
    await tester.pumpAndSettle();
    await tap(tester, 'Passez au bureau vendredi');
    await tap(tester, "J'ai lu et compris");
    expect(api.messages.first['readAt'], isNotNull);
  });

  testWidgets('message en roulant : un son et un bandeau, lecture à l\'arrêt', (tester) async {
    api
      ..onDuty = true
      ..inspected.addAll(['truck', 'trailer']);
    await start(tester);
    Future<void> at(double speed) async {
      gps.add(Place(latitude: 45, longitude: 4, at: DateTime.now(), speedKmh: speed));
      await tester.pumpAndSettle();
    }

    await at(70);
    api.message('1', 'Livraison avancée à 14 h');
    await tester.pump(const Duration(seconds: 11));
    await tester.pumpAndSettle();
    expect(find.text('Nouveau message, lisible à l\'arrêt').hitTestable(), findsOneWidget);
    expect(find.text('Livraison avancée à 14 h'), findsNothing);
    expect((ringer.single, ringer.ringing), (1, false));
    await tester.pump(const Duration(seconds: 11));
    expect(ringer.single, 1, reason: 'un seul son par message en roulant');

    await at(0);
    expect(find.text('Livraison avancée à 14 h').hitTestable(), findsOneWidget);
    expect(ringer.ringing, isTrue);
    await holdSos(tester);
    expect(find.text('Quelle urgence ?').hitTestable(), findsOneWidget, reason: 'le SOS passe devant');
    expect(ringer.ringing, isFalse);
  });

  testWidgets('congés : demande hors service, décompte du bureau, retrait, motif du refus', (tester) async {
    api.leaves.add({'id': 'old', 'type': 'CONGES_PAYES', 'status': 'REJECTED', 'startDate': '2026-11-02T00:00:00.000Z', 'endDate': '2026-11-06T00:00:00.000Z', 'days': '5', 'decisionNote': 'Trop de conducteurs absents'});
    await start(tester);
    await tap(tester, 'Profil');
    await tap(tester, 'Mes congés');
    expect(find.text('14 jours'), findsOneWidget);
    expect(find.text('Acquis au 30/11/2026'), findsOneWidget);
    expect(find.text('26,5 jours'), findsOneWidget);
    expect(find.text('12,5 jours'), findsOneWidget);
    expect(find.text('Jours ouvrables. Estimation, le bulletin de paie fait foi.'), findsOneWidget);
    expect(find.textContaining('Trop de conducteurs absents'), findsOneWidget);

    await tap(tester, 'Demander un congé');
    await tap(tester, 'Congés payés');
    for (final label in ['Premier jour : choisir', 'Dernier jour : choisir']) {
      await tap(tester, label);
      await tap(tester, 'OK');
    }
    expect(find.textContaining('4 jours ouvrables'), findsOneWidget);
    expect(find.textContaining('dépasse votre solde'), findsNothing);
    await tap(tester, 'Envoyer la demande');
    final sent = api.leaves.first;
    expect((sent['type'], sent['startDate'], sent['endDate']), ('CONGES_PAYES', isoDay(DateTime.now()), isoDay(DateTime.now())));
    expect(find.text('En attente'), findsOneWidget);
    await tap(tester, 'Retirer ma demande');
    await tap(tester, 'Retirer');
    expect(sent['status'], 'CANCELLED');
  });

  testWidgets('congés : au-delà du solde, la demande est signalée mais part quand même', (tester) async {
    api.excess = 2.5;
    await start(tester);
    await tap(tester, 'Profil');
    await tap(tester, 'Mes congés');
    await tap(tester, 'Demander un congé');
    await tap(tester, 'Congés payés');
    for (final label in ['Premier jour : choisir', 'Dernier jour : choisir']) {
      await tap(tester, label);
      await tap(tester, 'OK');
    }
    expect(find.textContaining('dépasse votre solde de 2,5 jours'), findsOneWidget);
    await tap(tester, 'Envoyer la demande');
    expect(api.leaves.single['status'], 'PENDING');
    expect(find.text('10 jours'), findsOneWidget, reason: 'la demande en attente est déduite du restant');
  });

  testWidgets('congés : compteur à confirmer, sans date d\'entrée, ou ancien serveur', (tester) async {
    api.toVerify = true;
    await start(tester);
    await tap(tester, 'Profil');
    await tap(tester, 'Mes congés');
    expect(find.textContaining('Compteur à confirmer par le bureau'), findsOneWidget);
    Future<void> refresh() async {
      ProviderScope.containerOf(tester.element(find.text('Mes congés').first)).invalidate(leavesProvider);
      await tester.pumpAndSettle();
    }

    api.hired = false;
    await refresh();
    expect(find.textContaining("n'est pas disponible"), findsOneWidget);
    expect(find.text('Demander un congé'), findsOneWidget);
    api.counter = false;
    await refresh();
    expect(find.text('Solde de congés payés'), findsOneWidget);
    expect(find.text('14 jours'), findsOneWidget);
  });

  testWidgets('lettre de voiture : envoi repris sans doublon, sauf si le conducteur la corrige entre-temps', (tester) async {
    await start(tester);
    unawaited(GoRouter.of(tester.element(find.byType(Scaffold).first)).push('/lettre'));
    await tester.pumpAndSettle();
    await tap(tester, 'Photographier la lettre');
    if (find.text("Autoriser l'appareil photo").evaluate().isNotEmpty) await tap(tester, "Autoriser l'appareil photo");
    await tester.enterText(find.widgetWithText(TextField, 'Nom du client'), 'Durand');
    await tester.pumpAndSettle();
    await tap(tester, 'Continuer');
    await tap(tester, 'Passer');
    await tap(tester, 'Non');
    api.offline = true;
    await tap(tester, 'Envoyer la lettre');
    await tap(tester, 'Envoyer la lettre');
    await tester.pump(const Duration(seconds: 15)); // le message d'erreur s'efface
    await tester.pumpAndSettle();
    expect(api.uploads.map((u) => u.$2['requestId']).toSet(), hasLength(1));
    await tap(tester, 'Oui, réserve');
    await tester.scrollUntilVisible(find.byType(TextField), 100, scrollable: find.byType(Scrollable).first);
    await tester.enterText(find.byType(TextField), '2 palettes abîmées');
    await tester.pumpAndSettle();
    await tap(tester, 'Photographier le dégât');
    api.offline = false;
    await tap(tester, 'Envoyer la lettre');
    expect(api.letters.last['reserveReason'], '2 palettes abîmées');
    final sent = api.uploads.map((u) => u.$2['requestId']).toList();
    expect(sent, hasLength(3));
    expect(sent[2], isNot(sent[0]), reason: 'la réserve ajoutée ne doit pas être ignorée par le bureau');
  });

  testWidgets('état des lieux : renvoyé après une coupure, il garde le même identifiant ; corrigé entre-temps, il en change', (tester) async {
    Future<void> settle() async { // le message d'erreur s'efface, minuteries réelles comprises
      await tester.pump(const Duration(seconds: 15));
      await tester.pumpAndSettle();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
      await tester.pumpAndSettle();
    }

    Future<void> sign() async {
      await tester.runAsync(() async {
        await tester.tap(find.text('Signer et envoyer'));
        await Future<void>.delayed(const Duration(milliseconds: 300));
      });
      await settle();
    }

    await start(tester);
    await tap(tester, 'Démarrer mon service');
    api.offline = true;
    await inspect(tester, truck: true);
    await settle();
    await sign();
    await tester.binding.handlePopRoute(); // retour à l'étape des dégâts
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, 'Rétroviseur rayé');
    await tester.pumpAndSettle();
    await tap(tester, 'Continuer');
    api.offline = false;
    await sign();
    final sent = api.uploads.map((u) => u.$2['requestId']).toList();
    expect(sent, hasLength(3));
    expect(sent[1], sent[0]);
    expect(sent[2], isNot(sent[0]));
    expect(api.inspected, ['truck']);
  });

  testWidgets('note de frais : photo d\'abord, envoi repris sans doublon', (tester) async {
    await start(tester);
    await tap(tester, 'Profil');
    await tap(tester, 'Mes notes de frais');
    await tap(tester, 'Ajouter une note');
    await tap(tester, 'Photographier le justificatif');
    await tap(tester, "Autoriser l'appareil photo");
    await tap(tester, 'Péage');
    Future<void> amount(String value) async {
      await tester.enterText(find.byType(TextField).first, value);
      await tester.pumpAndSettle();
    }

    await amount('0');
    await tap(tester, 'Envoyer la note');
    expect(api.uploads, isEmpty, reason: 'montant nul');
    await amount('38,40');
    api.offline = true;
    await tap(tester, 'Envoyer la note');
    expect(api.expenses, isEmpty);
    api.offline = false;
    await tap(tester, 'Envoyer la note');
    final sent = api.uploads.map((u) => u.$2).toList();
    expect(sent, hasLength(2));
    expect(sent.map((s) => s['requestId']).toSet(), hasLength(1));
    expect((sent.last['category'], sent.last['amountTtc'], sent.last['spentAt']), ('PEAGE', '38.40', isoDay(DateTime.now())));
    expect(api.uploads.last.$3, ['file']);
    expect(find.text('38,40\u00A0€'), findsNWidgets(2), reason: 'la note et le total à rembourser');
  });

  testWidgets('note de frais : les catégories du bureau remplacent la liste d\'origine', (tester) async {
    api.expenseCategories = [
      {'code': 'PEAGE', 'label': 'Péage autoroute'},
      {'code': 'X_LAVAGE', 'label': 'Lavage du camion'},
    ];
    await start(tester);
    await tap(tester, 'Profil');
    await tap(tester, 'Mes notes de frais');
    await tap(tester, 'Ajouter une note');
    await tap(tester, 'Photographier le justificatif');
    await tap(tester, "Autoriser l'appareil photo");
    expect(find.text('Parking'), findsNothing, reason: 'catégorie désactivée par le bureau');
    expect(find.text('Péage'), findsNothing, reason: 'renommée');
    await tap(tester, 'Lavage du camion');
    await tester.enterText(find.byType(TextField).first, '12,50');
    await tester.pumpAndSettle();
    await tap(tester, 'Envoyer la note');
    expect(api.uploads.single.$2['category'], 'X_LAVAGE');
    expect(find.text('Lavage du camion'), findsOneWidget, reason: 'libellé du bureau dans la liste');
  });

  testWidgets('état des lieux : sans liste du bureau, les points d\'origine restent proposés', (tester) async {
    api.emptyChecklists = true;
    await start(tester);
    await tap(tester, 'Démarrer mon service');
    await tap(tester, "Faire l'état des lieux du camion");
    for (var i = 0; i < 4; i++) {
      await tap(tester, 'Prendre la photo');
      if (i == 0) await tap(tester, "Autoriser l'appareil photo");
    }
    await tap(tester, 'Continuer');
    for (final label in ['Pneus et feux OK', 'Cabine propre', 'Niveaux vérifiés', 'Extincteur et gilet présents']) {
      expect(find.text(label), findsOneWidget);
    }
  });

  testWidgets('panne : véhicule immobilisé confirmé, photos ; puis demande de maintenance', (tester) async {
    api
      ..onDuty = true
      ..inspected.addAll(['truck', 'trailer']);
    await start(tester);
    await tap(tester, 'Déclarer une panne');
    await tap(tester, 'Freins');
    await tester.enterText(find.byType(TextField).first, 'Perte de pression');
    await tester.pumpAndSettle();
    await tap(tester, 'Ajouter une photo');
    await tap(tester, "Autoriser l'appareil photo");
    await tap(tester, 'Non, il ne peut plus rouler');
    await tap(tester, 'Envoyer la déclaration');
    expect(api.uploads, isEmpty, reason: 'immobiliser un camion se confirme');
    await tap(tester, 'Envoyer');
    final sent = api.uploads.single;
    expect((sent.$2['target'], sent.$2['category'], sent.$2['immobilized']), ('truck', 'FREINS', true));
    expect(sent.$3, ['photos']);

    await tap(tester, 'Profil');
    await tap(tester, 'Pannes et maintenance');
    expect(find.text('Véhicule immobilisé'), findsOneWidget);
    await tap(tester, 'Demander une maintenance');
    await tap(tester, 'Remorque R-1180');
    await tester.enterText(find.byType(TextField).first, 'Bâche déchirée');
    await tester.pumpAndSettle();
    await tap(tester, 'Envoyer la demande');
    expect(api.requests.single['target'], 'trailer');
    expect(find.textContaining('Bâche déchirée'), findsOneWidget);
  });

  testWidgets('kilométrage : inférieur refusé ; inhabituel à confirmer ; confirmation transmise', (tester) async {
    await start(tester);
    await tap(tester, 'Démarrer mon service');
    await tap(tester, "Faire l'état des lieux du camion");
    for (var i = 0; i < 4; i++) {
      await tap(tester, 'Prendre la photo');
      if (i == 0) await tap(tester, "Autoriser l'appareil photo");
    }
    await tap(tester, 'Continuer');
    await tap(tester, 'OK');
    await tap(tester, 'Continuer');
    await tester.tap(find.text('75 %').first);
    await tester.tap(find.text('50 %').last);
    Future<void> enter(String km) async {
      await tester.enterText(find.byType(TextField), km);
      await tester.pumpAndSettle();
      await tap(tester, 'Continuer');
    }

    const question = 'Kilométrage inhabituel : vérifiez la saisie', next = 'Avez-vous vu un dégât ?';
    await enter('412000');
    expect(find.textContaining('inférieur au dernier relevé'), findsOneWidget);
    expect(find.text(next), findsNothing);

    await enter('4120001');
    expect(find.text(question), findsOneWidget);
    await tap(tester, 'Corriger');
    expect(find.text(next), findsNothing);

    await enter('417380'); // 5 000 km pile
    expect(find.text(question), findsNothing);
    expect(find.text(next), findsOneWidget);
    await tester.tap(find.byTooltip('Retour'));
    await tester.pumpAndSettle();

    await enter('417381');
    await tap(tester, 'Confirmer');
    await tap(tester, 'Non');
    await tap(tester, 'Continuer');
    await tester.drag(find.byType(SignaturePad), const Offset(80, 30));
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      await tester.tap(find.text('Signer et envoyer'));
      await Future<void>.delayed(const Duration(milliseconds: 300));
    });
    await tester.pumpAndSettle();
    expect(api.uploads.single.$2, allOf(containsPair('mileageKm', '417381'), containsPair('mileageConfirmed', true)));
  });

  test('dates en français', () {
    final now = DateTime(2026, 12, 16, 12);
    expect(moment(DateTime(2026, 12, 16, 14), now: now), "aujourd'hui 14:00");
    expect(moment(DateTime(2026, 12, 17, 7, 30), now: now), 'demain 07:30');
    expect(moment(DateTime(2026, 12, 22, 8), now: now), 'mar. 22/12 08:00');
    expect(lasted(const Duration(hours: 3, minutes: 5)), '3 h 05');
  });
}
