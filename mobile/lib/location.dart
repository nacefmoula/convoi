import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

/// Une mesure GPS, aux unités de l'API.
class Place {
  const Place({required this.latitude, required this.longitude, required this.at, this.speedKmh = 0, this.heading, this.accuracyM});
  Place.fromJson(Map<String, dynamic> json)
      : latitude = (json['latitude'] as num).toDouble(),
        longitude = (json['longitude'] as num).toDouble(),
        speedKmh = (json['speedKmh'] as num).toDouble(),
        heading = (json['heading'] as num?)?.toDouble(),
        accuracyM = (json['accuracyM'] as num?)?.toDouble(),
        at = DateTime.parse(json['recordedAt'] as String);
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

  /// Une valeur illisible (« NaN ») ne pourrait pas partir, et bloquerait les positions suivantes.
  @visibleForTesting
  static Place place(Position p) => Place(
        latitude: p.latitude,
        longitude: p.longitude,
        at: p.timestamp,
        speedKmh: p.speed.isFinite ? (p.speed * 3.6).clamp(0, 300).toDouble() : 0,
        heading: p.heading >= 0 && p.heading <= 360 ? p.heading : null,
        accuracyM: p.accuracy.isFinite ? p.accuracy.clamp(0, 10000).toDouble() : null,
      );

  Future<Place> current({Duration limit = const Duration(seconds: 20)}) async {
    try {
      return place(await Geolocator.getCurrentPosition(
        locationSettings: defaultTargetPlatform == TargetPlatform.android
            ? AndroidSettings(accuracy: LocationAccuracy.high, forceLocationManager: true, timeLimit: limit)
            : LocationSettings(accuracy: LocationAccuracy.high, timeLimit: limit),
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
            notificationTitle: 'Service en cours : position partagée',
            notificationText: "Ne fermez pas l'application, le suivi s'arrêterait. « Pause » le suspend.",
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
    return Geolocator.getPositionStream(locationSettings: settings).map(place);
  }

  Future<void> openSettings() => Geolocator.openLocationSettings();
}

final locationProvider = Provider((ref) => LocationSource());
