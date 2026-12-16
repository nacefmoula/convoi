import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

import 'access.dart';

/// Appareil photo du téléphone : JPEG qualité 70, 1600 px au plus. Remplacé par un faux dans les tests.
class Camera {
  Future<Uint8List?> take() async {
    final photo = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 1600, maxHeight: 1600, imageQuality: 70);
    return photo?.readAsBytes();
  }
}

final cameraProvider = Provider((ref) => Camera());

/// Prend une photo ; la première fois, explique d'abord l'autorisation. `null` : refusée ou annulée.
Future<Uint8List?> takePhoto(BuildContext context, WidgetRef ref) async {
  final access = ref.read(accessServiceProvider), camera = ref.read(cameraProvider);
  if (await access.status(Access.camera) != AccessState.granted) {
    if (!context.mounted) return null;
    await context.push('/autorisation/${Access.camera.index}');
    if (await access.status(Access.camera) != AccessState.granted) return null;
  }
  return camera.take();
}
