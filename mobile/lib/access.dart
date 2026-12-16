import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:permission_handler/permission_handler.dart';

/// Autorisations demandées au conducteur, chacune expliquée avant la fenêtre du système (ONBOARDING.md, A3).
enum Access {
  location(
    icon: LucideIcons.mapPin,
    name: 'Localisation',
    title: 'Votre position pendant le service',
    why: 'Pour que le bureau vous voie sur la carte pendant votre service, même écran éteint. Jamais hors service.',
    hint: 'Choisissez « Toujours autoriser » quand le téléphone vous le demande.',
    action: 'Autoriser la localisation',
    refused: 'Sans la localisation, vous ne pourrez pas démarrer votre service. Vos missions et vos documents restent consultables.',
    android: 'Réglages > Applications > Convoi Conducteur > Autorisations > Position > Toujours autoriser',
    ios: 'Réglages > Convoi Conducteur > Position > Toujours',
  ),
  notifications(
    icon: LucideIcons.bell,
    name: 'Notifications',
    title: 'Les messages du bureau',
    why: 'Pour recevoir les messages du bureau avec un son, même téléphone verrouillé.',
    action: 'Autoriser les notifications',
    refused: "Vous ne serez pas prévenu des messages du bureau. Pensez à ouvrir l'application régulièrement.",
    android: 'Réglages > Applications > Convoi Conducteur > Notifications',
    ios: 'Réglages > Convoi Conducteur > Notifications',
  ),
  battery(
    icon: LucideIcons.batteryCharging,
    name: 'Économie de batterie',
    title: 'Un suivi qui ne coupe pas en route',
    why: "Pour que le suivi ne s'arrête pas en route, autorisez Convoi à fonctionner en arrière-plan.",
    action: "Autoriser l'arrière-plan",
    refused: "Le téléphone pourra couper le suivi pendant votre service. Le bureau verrait alors « GPS coupé ».",
    android: 'Réglages > Applications > Convoi Conducteur > Batterie > Sans restriction',
    ios: '',
  ),

  /// Demandée au premier scan ou état des lieux, pas à la première ouverture.
  camera(
    icon: LucideIcons.camera,
    name: 'Caméra',
    title: "L'appareil photo",
    why: 'Pour photographier le camion et scanner les lettres de voiture.',
    action: "Autoriser l'appareil photo",
    refused: "Sans l'appareil photo, vous ne pourrez ni faire l'état des lieux ni scanner une lettre de voiture.",
    android: 'Réglages > Applications > Convoi Conducteur > Autorisations > Appareil photo',
    ios: 'Réglages > Convoi Conducteur > Appareil photo',
  );

  const Access({
    required this.icon, required this.name, required this.title, required this.why, this.hint,
    required this.action, required this.refused, required this.android, required this.ios,
  });

  final IconData icon;
  final String name, title, why, action, refused, android, ios;
  final String? hint;

  String get path => defaultTargetPlatform == TargetPlatform.iOS ? ios : android;

  /// iOS gère seul la batterie : rien à demander.
  bool get exists => this != battery || defaultTargetPlatform != TargetPlatform.iOS;

  /// Présentées à la première ouverture.
  static List<Access> get firstRun => [location, notifications, battery].where((a) => a.exists).toList();
  static List<Access> get all => values.where((a) => a.exists).toList();
}

/// `partial` : position autorisée seulement quand l'application est ouverte.
enum AccessState { granted, partial, missing }

/// Lecture et demande des autorisations du système. Remplacé par un faux dans les tests.
class AccessService {
  Permission _permission(Access access) => switch (access) {
        Access.location => Permission.locationAlways,
        Access.notifications => Permission.notification,
        Access.battery => Permission.ignoreBatteryOptimizations,
        Access.camera => Permission.camera,
      };

  /// Une autorisation illisible compte comme absente : le conducteur ne doit jamais rester bloqué ici.
  Future<AccessState> _safely(Access access, Future<AccessState> Function() read) async {
    try {
      return await read();
    } catch (error) {
      debugPrint('Autorisation « ${access.name} » illisible : $error');
      return AccessState.missing;
    }
  }

  Future<AccessState> status(Access access) => _safely(access, () async {
        if (await _permission(access).isGranted) return AccessState.granted;
        if (access == Access.location && await Permission.locationWhenInUse.isGranted) return AccessState.partial;
        return AccessState.missing;
      });

  Future<AccessState> request(Access access) => _safely(access, () async {
        // Android et iOS exigent d'obtenir d'abord « pendant l'utilisation », puis « toujours »
        if (access == Access.location && !await Permission.locationWhenInUse.request().isGranted) return AccessState.missing;
        await _permission(access).request();
        return status(access);
      });

  Future<void> openSettings() => openAppSettings();
}

final accessServiceProvider = Provider((ref) => AccessService());

/// État de toutes les autorisations ; à relire au retour des réglages.
final accessProvider = FutureProvider.autoDispose<Map<Access, AccessState>>((ref) async {
  final service = ref.watch(accessServiceProvider);
  return {for (final access in Access.all) access: await service.status(access)};
});
