// Photos : aucune ne reste sur le téléphone, et aucune n'est perdue si Android ferme l'application pendant la prise de vue.
import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart' show Scrollable, TextField;
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:convoi_conducteur/photos.dart';
import 'package:convoi_conducteur/sos_button.dart';

import 'support/app.dart';
import 'support/fakes.dart';

const _uuid = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

/// Dépose ses fichiers comme `image_picker` sur Android : l'original, puis la version réduite.
class _Picker extends ImagePicker {
  _Picker(this.folder);
  final Directory folder;
  Completer<void>? open;
  final lost = <LostDataResponse>[];

  @override
  Future<XFile?> pickImage({required ImageSource source, double? maxWidth, double? maxHeight, int? imageQuality, CameraDevice preferredCameraDevice = CameraDevice.rear, bool requestFullMetadata = true}) async {
    expect((source, maxWidth, maxHeight, imageQuality), (ImageSource.camera, 1600, 1600, 70));
    final original = File('${folder.path}/${_uuid}123456.jpg')..createSync();
    await open?.future;
    if (!original.existsSync()) return null; // effacée pendant la prise de vue
    original.writeAsBytesSync([1, 2, 3, 4]);
    return XFile((File('${folder.path}/scaled_${_uuid}123456.jpg')..writeAsBytesSync([1, 2])).path);
  }

  @override
  Future<LostDataResponse> retrieveLostData() async => lost.isEmpty ? LostDataResponse.empty() : lost.removeAt(0);
}

void main() {
  group('fichiers sur le téléphone', () {
    late Directory folder;
    late _Picker picker;
    late Camera camera;
    setUp(() {
      folder = Directory.systemTemp.createTempSync('convoi-photos');
      picker = _Picker(folder);
      camera = Camera(picker: picker, folder: () async => folder);
    });
    tearDown(() => folder.deleteSync(recursive: true));
    List<String> names() => [for (final file in folder.listSync()) file.uri.pathSegments.lastWhere((s) => s.isNotEmpty)]..sort();

    test('photo lue : les deux fichiers du téléphone sont effacés aussitôt', () async {
      expect(await camera.take(), [1, 2]);
      expect(names(), isEmpty);
    });

    test('le ménage ne touche qu\'à nos photos', () async {
      const ours = ['scaled_${_uuid}987.jpg', '${_uuid}987.jpg', '$_uuid-55.jpg', 'image_picker_AB12-3.jpg'], others = ['carte.jpg', '$_uuid.pdf', 'photo.png', 'note.txt'];
      for (final name in [...ours, ...others]) {
        File('${folder.path}/$name').createSync();
      }
      await camera.clean();
      expect(names(), [...others]..sort());
    });

    test('jamais de ménage pendant une prise de vue', () async {
      picker.open = Completer();
      final photo = camera.take();
      await Future<void>.delayed(const Duration(milliseconds: 20));
      await camera.clean();
      picker.open!.complete();
      expect(await photo, [1, 2]);
    });

    test('photo perdue : rendue par Android, même un peu en retard ; rien à chercher sur iPhone', () async {
      addTearDown(() => debugDefaultTargetPlatformOverride = null);
      final file = File('${folder.path}/scaled_${_uuid}1.jpg')..writeAsBytesSync([9]);
      picker.lost.addAll([LostDataResponse.empty(), LostDataResponse(file: XFile(file.path), type: RetrieveType.image)]);
      debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
      expect(await camera.lost(), isNull);
      debugDefaultTargetPlatformOverride = TargetPlatform.android;
      expect(await camera.lost(), [9]);
    });

    test('brouillon : gardé pour son conducteur, une seule fois, douze heures au plus', () async {
      final drafts = Drafts(folder: () async => folder), now = DateTime(2026, 12, 21, 8);
      Draft draft() => Draft(route: '/lettre', slot: 'pages', fields: {'step': 0, 'number': 'LV-12'}, photos: {
            'pages': [Uint8List.fromList([1]), Uint8List.fromList([2])],
            'cargo': [],
          });
      Future<Draft?> recover(String user, Duration later) => drafts.recover(user, now.add(later), () async => Uint8List.fromList([3]));

      await drafts.keep(draft(), 'u1', now);
      final found = (await recover('u1', const Duration(minutes: 1)))!;
      expect([found.route, found.slot, found.fields], ['/lettre', 'pages', {'step': 0, 'number': 'LV-12'}]);
      expect(found.photos, {'pages': [[1], [2]]});
      expect(found.taken, [3]);
      expect(names(), isEmpty, reason: 'rien ne reste sur le téléphone');
      expect(await recover('u1', Duration.zero), isNull);

      for (final (user, later) in [('u2', Duration.zero), ('u1', const Duration(hours: 13))]) {
        await drafts.keep(draft(), 'u1', now);
        expect(await recover(user, later), isNull, reason: '$user après $later');
        expect(names(), isEmpty, reason: 'effacé aussi');
      }
    });
  });

  group('Android ferme l\'application pendant la photo', () {
    late Phone phone;
    setUp(() => phone = Phone()..api.inspected.addAll(['truck', 'trailer']));
    tearDown(() => phone.gps.close());

    /// Touche [button], l'appareil photo s'ouvre, l'application meurt, puis se rouvre ; le téléphone rend la photo (ou non).
    Future<void> interrupted(WidgetTester tester, String button, {bool found = true}) async {
      phone.camera.shooting = Completer();
      await phone.tap(tester, button);
      expect(phone.drafts.kept, isNotNull);
      await phone.kill(tester);
      phone.camera
        ..shooting = null
        ..pending = found ? FakeCamera.pixel : null;
      await phone.open(tester);
    }

    testWidgets('état des lieux : les photos déjà prises et la dernière sont là', (tester) async {
      phone.api.inspected.clear();
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/etat-des-lieux/truck'));
      await tester.pumpAndSettle();
      await phone.tap(tester, 'Prendre la photo');
      await phone.tap(tester, 'Prendre la photo');
      expect(phone.drafts.kept, isNull, reason: 'prise normale : aucun brouillon ne reste');
      await interrupted(tester, 'Prendre la photo');
      expect(find.textContaining('Photo et réponses retrouvées'), findsOneWidget);
      expect(find.text('Côté droit'), findsOneWidget, reason: 'trois photos sur quatre : reste la dernière');
      await phone.tap(tester, 'Prendre la photo');
      await phone.tap(tester, 'Continuer');
      expect(find.text('Pneus et feux OK'), findsOneWidget);
    });

    testWidgets('lettre de voiture : pages, client et numéro retrouvés ; photo non rendue : à reprendre', (tester) async {
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/lettre'));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'Nom du client'), 'Durand');
      await phone.tap(tester, 'Photographier la lettre');
      await interrupted(tester, '+ Page', found: false);
      expect(find.textContaining('Reprenez la dernière photo'), findsOneWidget);
      expect(find.text('Durand'), findsOneWidget);
      expect(find.byTooltip('Supprimer la photo 1'), findsOneWidget);
      expect(find.byTooltip('Supprimer la photo 2'), findsNothing);
      await phone.tap(tester, '+ Page');
      expect(find.byTooltip('Supprimer la photo 2'), findsOneWidget);
    });

    testWidgets('lettre d\'une mission : on revient sur la même mission', (tester) async {
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/lettre?mission=m1'));
      await tester.pumpAndSettle();
      await interrupted(tester, 'Photographier la lettre');
      expect(find.textContaining('Brasserie Nord'), findsOneWidget);
      expect(find.byTooltip('Supprimer la photo 1'), findsOneWidget);
    });

    testWidgets('note de frais et panne : la saisie est retrouvée', (tester) async {
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/note-de-frais'));
      await tester.pumpAndSettle();
      await phone.tap(tester, 'Péage');
      await tester.enterText(find.widgetWithText(TextField, 'Montant TTC'), '38,40');
      await interrupted(tester, 'Photographier le justificatif');
      await phone.tap(tester, 'Envoyer la note');
      expect(phone.api.uploads.single.$2, allOf(containsPair('category', 'PEAGE'), containsPair('amountTtc', '38.40')));
      expect(phone.api.uploads.single.$3, ['file']);

      phone.inService();
      final again = await phone.open(tester);
      unawaited(again.read(routerProvider).push('/panne'));
      await tester.pumpAndSettle();
      await phone.tap(tester, 'Freins');
      await tester.enterText(find.widgetWithText(TextField, 'Description'), 'Perte de pression');
      await phone.tap(tester, 'Oui');
      await interrupted(tester, 'Ajouter une photo');
      await phone.tap(tester, 'Envoyer la déclaration');
      expect(phone.api.uploads.last.$2, allOf(containsPair('category', 'FREINS'), containsPair('description', 'Perte de pression'), containsPair('immobilized', false)));
      expect(phone.api.uploads.last.$3, ['photos']);
    });

    testWidgets('SOS : la photo retrouvée part toute seule', (tester) async {
      phone.api.sos = {'id': 's1', 'sosNature': 'ACCIDENT', 'status': 'OPEN', 'createdAt': DateTime.now().toIso8601String(), 'photos': <dynamic>[]};
      await phone.open(tester);
      final press = await tester.startGesture(tester.getCenter(find.byType(SosButton).last));
      await tester.pump(const Duration(milliseconds: 1100));
      await press.up();
      await tester.pumpAndSettle();
      await interrupted(tester, 'Ajouter une photo');
      expect(phone.api.uploads.single.$1, '/me/sos/s1/photos');
      expect(find.textContaining('1 photo envoyée'), findsOneWidget);
    });

    testWidgets('un autre conducteur se connecte : rien ne lui est rouvert', (tester) async {
      final app = await phone.open(tester);
      unawaited(app.read(routerProvider).push('/lettre'));
      await tester.pumpAndSettle();
      phone.camera.shooting = Completer();
      await phone.tap(tester, 'Photographier la lettre');
      await phone.kill(tester);
      phone
        ..camera.shooting = null
        ..login('u2', 'Karim', 'k.diallo@convoi.example');
      await phone.open(tester);
      expect(find.text('Bonjour Karim'), findsOneWidget);
      expect(phone.drafts.kept, isNull);
      expect(phone.camera.cleaned, isPositive, reason: 'ménage au démarrage');
    });
  });

  testWidgets('déconnexion : plus aucune photo sur le téléphone', (tester) async {
    final phone = Phone();
    await phone.open(tester);
    phone.camera.cleaned = 0;
    await phone.tap(tester, 'Profil');
    await tester.scrollUntilVisible(find.text('Me déconnecter'), 200, scrollable: find.byType(Scrollable).first);
    await phone.tap(tester, 'Me déconnecter');
    expect(phone.camera.cleaned, 1);
  });

  testWidgets('appareil photo indisponible : c\'est dit, sans rien bloquer', (tester) async {
    final phone = Phone()..camera.broken = true;
    final app = await phone.open(tester);
    unawaited(app.read(routerProvider).push('/lettre'));
    await tester.pumpAndSettle();
    await phone.tap(tester, 'Photographier la lettre');
    expect(find.textContaining("L'appareil photo ne s'est pas ouvert"), findsOneWidget);
    phone.camera.broken = false;
    await phone.wait(tester, const Duration(seconds: 10)); // le message laisse la place au bouton
    await phone.tap(tester, 'Photographier la lettre');
    expect(find.byTooltip('Supprimer la photo 1'), findsOneWidget);
  });
}
