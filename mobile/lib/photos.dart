import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';

import 'access.dart';
import 'clock.dart';
import 'models.dart';
import 'session.dart';
import 'widgets.dart';

/// Appareil photo du téléphone : JPEG qualité 70, 1600 px au plus. Remplacé par un faux dans les tests.
///
/// Les photos ne vivent qu'en mémoire : le fichier déposé par le téléphone est effacé dès qu'il est lu. L'envoi, l'abandon
/// d'un écran et la déconnexion n'ont donc rien à effacer ; [clean] retire ce qu'une fermeture brutale aurait laissé.
class Camera {
  Camera({ImagePicker? picker, Future<Directory> Function()? folder}) : _picker = picker ?? ImagePicker(), _folder = folder ?? _pickerFolder;
  final ImagePicker _picker;
  final Future<Directory> Function() _folder;

  /// Là où `image_picker` dépose ses fichiers.
  static Future<Directory> _pickerFolder() async => defaultTargetPlatform == TargetPlatform.iOS ? Directory.systemTemp : await getTemporaryDirectory();

  /// Noms donnés par `image_picker` : `scaled_`, un UUID puis des chiffres (Android), `image_picker_…` (iPhone). Rien d'autre n'est touché.
  static final _ours = RegExp(r'^((scaled_)?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-?\d*|image_picker_.*)\.(jpe?g|png)$', caseSensitive: false);

  bool _shooting = false;
  Future<void>? _cleaning;

  /// `null` : prise de vue annulée.
  Future<Uint8List?> take() async {
    await _cleaning;
    _shooting = true;
    try {
      final photo = await _picker.pickImage(source: ImageSource.camera, maxWidth: 1600, maxHeight: 1600, imageQuality: 70);
      return await photo?.readAsBytes();
    } finally {
      _shooting = false;
      await clean();
    }
  }

  /// Photo prise pendant qu'Android fermait l'application, faute de mémoire. L'iPhone ne connaît pas ce cas.
  Future<Uint8List?> lost() async {
    if (defaultTargetPlatform != TargetPlatform.android) return null;
    // Le téléphone la rend parfois un peu après l'ouverture
    for (var i = 0; i < 5; i++) {
      if (i > 0) await Future<void>.delayed(const Duration(milliseconds: 300));
      final found = await _picker.retrieveLostData();
      if (found.file case final file?) return file.readAsBytes();
      if (found.exception != null) return null;
    }
    return null;
  }

  /// Efface les photos oubliées sur le téléphone. Jamais pendant une prise de vue.
  Future<void> clean() => _cleaning = _sweep();

  Future<void> _sweep() async {
    if (_shooting) return;
    try {
      await for (final file in (await _folder()).list()) {
        if (file is File && _ours.hasMatch(file.uri.pathSegments.last)) await file.delete();
      }
    } catch (error) {
      debugPrint('Ménage des photos : $error'); // au prochain passage
    }
  }
}

final cameraProvider = Provider((ref) => Camera());

/// Un formulaire, tel qu'il était au moment d'ouvrir l'appareil photo.
class Draft {
  Draft({required this.route, required this.slot, required this.fields, required this.photos, this.taken});

  /// Écran à rouvrir.
  final String route;

  /// À quoi sert la photo en cours : « front », « pages »…
  final String slot;
  final Json fields;
  final Map<String, List<Uint8List>> photos;

  /// La photo en cours, si le téléphone a pu la rendre.
  final Uint8List? taken;
}

/// Android peut fermer l'application pendant une prise de vue, et le formulaire disparaîtrait avec elle. Il est donc gardé
/// sur le téléphone, le temps de la photo seulement, pour le conducteur connecté.
class Drafts {
  Drafts({Future<Directory> Function()? folder}) : _folder = folder ?? getTemporaryDirectory;
  final Future<Directory> Function() _folder;
  static const _validity = Duration(hours: 12);

  /// Retrouvé à l'ouverture, en attendant que son écran le reprenne.
  Draft? restored;

  /// Le formulaire retrouvé, s'il est pour cet écran. Une seule fois.
  Draft? claim(String route) {
    final draft = restored;
    if (draft?.route != route) return null;
    restored = null;
    return draft;
  }

  Future<Directory> get _place async => Directory('${(await _folder()).path}/brouillon');

  Future<void> keep(Draft draft, String user, DateTime now) async {
    final place = await (await _place).create(recursive: true);
    final names = <String, List<String>>{};
    for (final MapEntry(:key, value: photos) in draft.photos.entries) {
      for (final (i, photo) in photos.indexed) {
        final name = '$key-$i.jpg';
        await File('${place.path}/$name').writeAsBytes(photo);
        (names[key] ??= []).add(name);
      }
    }
    // En dernier : sans ce fichier, le brouillon n'existe pas
    await File('${place.path}/formulaire.json').writeAsString(
      jsonEncode({'user': user, 'at': now.toUtc().toIso8601String(), 'route': draft.route, 'slot': draft.slot, 'fields': draft.fields, 'photos': names}),
      flush: true,
    );
  }

  /// Lit et efface le brouillon. `null` : aucun, trop ancien, ou celui d'un autre conducteur.
  Future<Draft?> recover(String user, DateTime now, Future<Uint8List?> Function() lost) async {
    final place = await _place, file = File('${place.path}/formulaire.json');
    if (!await file.exists()) return null;
    try {
      final json = jsonDecode(await file.readAsString()) as Json;
      if (json['user'] != user || now.difference(DateTime.parse(json['at'] as String)) > _validity) return null;
      return Draft(
        route: json['route'] as String,
        slot: json['slot'] as String,
        fields: json['fields'] as Json,
        photos: {
          for (final MapEntry(:key, :value) in (json['photos'] as Json).entries)
            key: [for (final name in value as List<dynamic>) await File('${place.path}/$name').readAsBytes()],
        },
        taken: await lost(),
      );
    } finally {
      await clear();
    }
  }

  Future<void> clear() async {
    final place = await _place;
    if (await place.exists()) await place.delete(recursive: true);
  }
}

final draftsProvider = Provider((ref) => Drafts());

/// Prend une photo ; la première fois, explique d'abord l'autorisation. `null` : refusée ou annulée.
/// [draft] : le formulaire en cours, à retrouver si Android ferme l'application pendant la prise de vue.
Future<Uint8List?> takePhoto(BuildContext context, WidgetRef ref, {required Draft Function() draft}) async {
  final access = ref.read(accessServiceProvider), camera = ref.read(cameraProvider), drafts = ref.read(draftsProvider);
  final user = ref.read(sessionProvider).value?.user?.id, now = ref.read(clockProvider)();
  if (await access.status(Access.camera) != AccessState.granted) {
    if (!context.mounted) return null;
    await context.push('/autorisation/${Access.camera.index}');
    if (await access.status(Access.camera) != AccessState.granted) return null;
  }
  try {
    // Un brouillon impossible à garder (mémoire pleine) n'empêche pas de prendre la photo
    if (user != null) await drafts.keep(draft(), user, now).catchError((Object error) => debugPrint('Brouillon : $error'));
    return await camera.take();
  } catch (error) {
    debugPrint('Appareil photo : $error');
    if (context.mounted) say(context, "L'appareil photo ne s'est pas ouvert. Fermez les autres applications qui l'utilisent, puis réessayez.", error: true);
    return null;
  } finally {
    await drafts.clear().catchError((Object error) => debugPrint('Brouillon : $error'));
  }
}

/// À l'ouverture : rouvre le formulaire interrompu par une prise de vue, avec sa photo, puis efface les photos oubliées.
Future<void> recoverPhoto(BuildContext context, WidgetRef ref) async {
  final camera = ref.read(cameraProvider), drafts = ref.read(draftsProvider), now = ref.read(clockProvider)();
  final user = ref.read(sessionProvider).value?.user?.id;
  try {
    final draft = user == null ? null : await drafts.recover(user, now, () => camera.lost().catchError((_) => null));
    if (draft != null && context.mounted) {
      drafts.restored = draft;
      unawaited(context.push(draft.route));
      // Le nouvel écran retire d'abord les messages du précédent
      await WidgetsBinding.instance.endOfFrame;
      await WidgetsBinding.instance.endOfFrame;
      if (context.mounted) say(context, draft.taken == null ? 'Vos réponses sont retrouvées. Reprenez la dernière photo.' : 'Photo et réponses retrouvées : vous pouvez continuer.');
    }
  } catch (error) {
    debugPrint('Brouillon illisible : $error');
  }
  await camera.clean();
}
