import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'data.dart';
import 'location.dart';
import 'offline.dart';

enum GpsStatus { off, searching, active, lost }

class Gps {
  const Gps(this.status, [this.speedKmh = 0]);
  final GpsStatus status;
  final double speedKmh;

  /// Sécurité routière : écran réduit au-delà de 10 km/h.
  bool get driving => status == GpsStatus.active && speedKmh > 10;

  @override
  bool operator ==(Object other) => other is Gps && other.status == status && other.speedKmh == speedKmh;
  @override
  int get hashCode => Object.hash(status, speedKmh);
}

/// Suivi GPS : seulement pendant le service, hors pause, et sur l'appareil qui l'a démarré.
/// Une position toutes les 10 s en roulant, toutes les 60 s à l'arrêt.
final gpsProvider = NotifierProvider<GpsTracker, Gps>(GpsTracker.new);

class GpsTracker extends Notifier<Gps> {
  static const _moving = 5; // km/h
  static const _whenStopped = Duration(seconds: 60);
  static const _lostAfter = Duration(minutes: 3); // même seuil que le bureau
  static const _maxBatch = 500; // limite de l'API

  /// Gardées en mémoire tant que le réseau manque.
  final _queue = <Place>[];
  DateTime _kept = DateTime(0);
  DateTime _seen = DateTime(0);
  bool _sending = false;

  /// Dernière mesure du service en cours.
  Place? last;

  @override
  Gps build() {
    final on = ref.watch(dutyProvider.select((d) => d.value != null && d.value!.active && d.value!.thisDevice));
    last = null;
    if (!on) return const Gps(GpsStatus.off);

    _kept = DateTime(0);
    _seen = DateTime.now();
    StreamSubscription<Place>? positions;
    void listen() {
      positions?.cancel();
      positions = ref.read(locationProvider).watch().listen(_receive, onError: (Object error) => debugPrint('Suivi GPS : $error'));
    }

    listen();
    var ticks = 0;
    final watchdog = Timer.periodic(const Duration(seconds: 20), (_) {
      unawaited(_flush());
      final silence = DateTime.now().difference(_seen);
      if (silence < const Duration(seconds: 50)) return;
      // GPS coupé puis rallumé : le flux du système ne revient pas toujours seul
      if (++ticks % 3 == 0) listen();
      unawaited(ref.read(locationProvider).current().then(_receive, onError: (_) {}));
      state = Gps(silence > _lostAfter ? GpsStatus.lost : state.status);
    });
    ref.onDispose(() {
      positions?.cancel();
      watchdog.cancel();
    });
    return const Gps(GpsStatus.searching);
  }

  void _receive(Place place) {
    if (!ref.mounted || state.status == GpsStatus.off) return;
    _seen = DateTime.now();
    last = place;
    state = Gps(GpsStatus.active, place.speedKmh);
    final wait = place.speedKmh > _moving ? LocationSource.every : _whenStopped;
    // Une seconde de marge : le téléphone ne donne pas l'heure exacte
    if (_seen.difference(_kept) < wait - const Duration(seconds: 1)) return;
    _kept = _seen;
    _queue.add(place);
    unawaited(_flush());
  }

  Future<void> _flush() async {
    if (_sending || _queue.isEmpty) return;
    _sending = true;
    final batch = _queue.take(_maxBatch).toList();
    try {
      await ref.read(apiProvider).post('/me/positions', {'positions': [for (final place in batch) place.toJson()]});
      _queue.removeRange(0, batch.length);
    } on ApiException catch (error) {
      if (error.status case final status? when status < 500 && status != 401) {
        // Refus du bureau (service clôturé, autre appareil) : renvoyer ne servirait à rien
        _queue.removeRange(0, batch.length);
        if (ref.mounted) ref.invalidate(dutyProvider);
      }
    } finally {
      _sending = false;
      // Ce qui reste n'a pas pu partir : le bandeau « hors ligne » le dit, et se vide à la reprise
      if (ref.mounted) ref.read(waitingProvider.notifier).positions(_queue.length);
    }
  }
}
