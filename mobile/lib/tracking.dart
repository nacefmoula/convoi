import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'clock.dart';
import 'data.dart';
import 'format.dart';
import 'location.dart';
import 'offline.dart';
import 'outbox.dart';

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

  DateTime _now() => ref.read(clockProvider)();

  DateTime _kept = DateTime(0);
  DateTime _seen = DateTime(0);

  /// Dernière mesure du service en cours.
  Place? last;

  /// Signe de vie du suivi, gardé sur le téléphone : si l'application est fermée ou arrêtée pendant le service,
  /// le conducteur apprend à la réouverture depuis quand le suivi était coupé.
  static const _pulse = 'suivi', _pulseEvery = Duration(minutes: 1);
  DateTime? _alive;

  @override
  Gps build() {
    final on = ref.watch(dutyProvider.select((d) => d.value != null && d.value!.active && d.value!.thisDevice));
    last = null;
    if (!on) return const Gps(GpsStatus.off);

    _kept = DateTime(0);
    _seen = _now();
    final store = ref.read(storeProvider), duty = ref.read(dutyProvider).value!.id;
    unawaited(_checkGap(store, duty));
    StreamSubscription<Place>? positions;
    void listen() {
      unawaited(positions?.cancel());
      positions = ref.read(locationProvider).watch().listen(_receive, onError: (Object error) => debugPrint('Suivi GPS : $error'));
    }

    listen();
    var ticks = 0;
    final watchdog = Timer.periodic(const Duration(seconds: 20), (_) {
      _beat(store, duty);
      if (_seen.isAfter(_now())) _seen = _now(); // heure du téléphone reculée
      final silence = _now().difference(_seen);
      if (silence < const Duration(seconds: 50)) return;
      // GPS coupé puis rallumé : le flux du système ne revient pas toujours seul
      if (++ticks % 3 == 0) listen();
      unawaited(ref.read(locationProvider).current().then(_receive, onError: (_) {}));
      state = Gps(silence > _lostAfter ? GpsStatus.lost : state.status);
    });
    ref.onDispose(() {
      unawaited(positions?.cancel());
      watchdog.cancel();
      // Pause ou fin : ce silence-là est voulu
      _alive = null;
      store.delete(_pulse).ignore();
    });
    return const Gps(GpsStatus.searching);
  }

  /// Au départ du suivi : le même service était-il suivi, puis plus rien ?
  Future<void> _checkGap(Store store, String duty) async {
    final saved = await store.read(_pulse).catchError((_) => null);
    final from = switch (saved?.split(' ')) { [final id, final at] when id == duty => DateTime.tryParse(at), _ => null };
    if (!ref.mounted || state.status == GpsStatus.off) return;
    _alive = from ?? _now();
    _beat(store, duty, reason: "l'application était fermée", force: true);
  }

  void _beat(Store store, String duty, {String reason = 'le téléphone avait arrêté l\'application', bool force = false}) {
    final before = _alive, now = _now();
    if (before == null) return; // le signe de vie précédent n'est pas encore lu
    final silence = now.difference(before);
    if (silence > _lostAfter) {
      ref.read(noticeProvider.notifier).show('Suivi coupé de ${hour(before)} à ${hour(now)} : $reason. Pendant le service, ne la fermez pas.');
    }
    if (!silence.isNegative && silence < _pulseEvery && !force) return;
    _alive = now;
    store.write(_pulse, '$duty ${now.toUtc().toIso8601String()}').ignore();
  }

  void _receive(Place place) {
    // Mesure demandée avant « Pause » ou « Terminer », arrivée après : elle ne compte plus
    if (!ref.mounted || state.status == GpsStatus.off) return;
    _seen = _now();
    last = place;
    state = Gps(GpsStatus.active, place.speedKmh);
    final wait = place.speedKmh > _moving ? LocationSource.every : _whenStopped;
    // Une seconde de marge : le téléphone ne donne pas l'heure exacte
    final since = _seen.difference(_kept);
    if (!since.isNegative && since < wait - const Duration(seconds: 1)) return; // négatif : heure du téléphone reculée
    _kept = _seen;
    ref.read(outboxProvider)?.addPlace(place);
  }
}
