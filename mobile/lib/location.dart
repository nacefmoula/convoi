import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

/// Une mesure GPS, aux unités de l'API.
class Place {
  const Place({required this.latitude, required this.longitude, required this.at, this.speedKmh = 0, this.heading, this.accuracyM});
  final double latitude, longitude, speedKmh;
  final double? heading, accuracyM;
  final DateTime at;

  Map<String, dynamic> toJson() => {
        'latitude': latitude,
        'longitude': longitude,
        'speedKmh': speedKmh,
        if (heading != null) 'heading': heading,
        if (accuracyM != null) 'accuracyM': accuracyM,
        'recordedAt': at.toUtc().toIso8601String(),
      };
}

/// GPS éteint, refusé ou sans signal.
class NoLocation implements Exception {
  const NoLocation();
}

/// Accès au GPS du téléphone. Remplacé par un faux dans les tests.
///
/// Sur Android, `forceLocationManager` lit le GPS du système : les services Google ouvriraient leur propre
/// fenêtre (« Précision de la localisation »), et un refus empêcherait de démarrer alors que le GPS marche.
class LocationSource {
  static const every = Duration(seconds: 10);

  Place _place(Position p) => Place(
        latitude: p.latitude,
        longitude: p.longitude,
        at: p.timestamp,
        speedKmh: (p.speed * 3.6).clamp(0, 300).toDouble(),
        heading: p.heading >= 0 && p.heading <= 360 ? p.heading : null,
        accuracyM: p.accuracy.clamp(0, 10000).toDouble(),
      );

  Future<Place> current() async {
    try {
      const limit = Duration(seconds: 20);
      return _place(await Geolocator.getCurrentPosition(
        locationSettings: defaultTargetPlatform == TargetPlatform.android
            ? AndroidSettings(accuracy: LocationAccuracy.high, forceLocationManager: true, timeLimit: limit)
            : const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: limit),
      ));
    } catch (error) {
      debugPrint('Position indisponible : $error');
      throw const NoLocation();
    }
  }

  /// Suivi pendant le service : continue écran éteint, avec une notification visible sur Android.
  Stream<Place> watch() {
    final settings = switch (defaultTargetPlatform) {
      TargetPlatform.android => AndroidSettings(
          accuracy: LocationAccuracy.high,
          forceLocationManager: true,
          intervalDuration: every,
          foregroundNotificationConfig: const ForegroundNotificationConfig(
            notificationTitle: 'Service en cours',
            notificationText: 'Votre position est partagée avec le bureau. « Pause » suspend le suivi.',
            notificationChannelName: 'Suivi pendant le service',
            enableWakeLock: true,
            setOngoing: true,
          ),
        ),
      TargetPlatform.iOS => AppleSettings(
          accuracy: LocationAccuracy.high,
          activityType: ActivityType.automotiveNavigation,
          pauseLocationUpdatesAutomatically: false,
          allowBackgroundLocationUpdates: true,
          showBackgroundLocationIndicator: true,
        ),
      _ => const LocationSettings(accuracy: LocationAccuracy.high),
    };
    return Geolocator.getPositionStream(locationSettings: settings).map(_place);
  }

  Future<void> openSettings() => Geolocator.openLocationSettings();
}

final locationProvider = Provider((ref) => LocationSource());
