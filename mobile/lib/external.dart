import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'data.dart';

/// Ce que l'application demande au téléphone : composer un numéro, ouvrir l'application de navigation.
/// Remplacé par un faux dans les tests.
class External {
  /// Compose le numéro dans l'application Téléphone. Faux si l'appareil ne peut pas appeler (tablette sans SIM).
  Future<bool> call(String phone) => _open(Uri(scheme: 'tel', path: phone.replaceAll(RegExp(r'[^0-9+]'), '')));

  /// Ouvre l'application de navigation du téléphone vers l'adresse, au choix du conducteur.
  Future<bool> navigate(String address) => _open(
        defaultTargetPlatform == TargetPlatform.iOS
            ? Uri.https('maps.apple.com', '/', {'daddr': address, 'dirflg': 'd'})
            : Uri(scheme: 'geo', host: '0,0', queryParameters: {'q': address}),
      );

  Future<bool> _open(Uri uri) async {
    try {
      return await launchUrl(uri, mode: LaunchMode.externalApplication);
    } on Object {
      return false;
    }
  }
}

final externalProvider = Provider((ref) => External());

/// Écran allumé : pendant le service, le téléphone en support ne doit pas s'éteindre. Remplacé par un faux dans les tests.
class Awake {
  Future<void> set(bool on) async {
    try {
      await (on ? WakelockPlus.enable() : WakelockPlus.disable());
    } on Object catch (error) {
      debugPrint('Écran allumé : $error');
    }
  }
}

final awakeProvider = Provider((ref) => Awake());

/// Écran allumé pendant tout le service, pause comprise : le téléphone reste en support dans la cabine.
final keepAwakeProvider = Provider<void>((ref) => ref.read(awakeProvider).set(ref.watch(dutyProvider.select((d) => d.value != null))));
