import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'clock.dart';
import 'data.dart';
import 'errors.dart';
import 'feel.dart';
import 'location.dart';
import 'models.dart';
import 'offline.dart';
import 'session.dart';
import 'tracking.dart';

/// Un SOS que le bureau n'a pas encore reçu.
@immutable
class SosCall {
  const SosCall({required this.user, required this.nature, required this.requestId, required this.at, this.trying = false, this.old = false, this.error});

  /// Conducteur qui a appelé : rien ne part au nom d'un autre.
  final String user;
  final SosNature nature;

  /// Le même à chaque essai : le bureau ne verra qu'un SOS.
  final String requestId;
  final DateTime at;
  final bool trying;

  /// Retrouvé longtemps après (réouverture, nouvelle connexion) : on demande avant d'alerter le bureau.
  final bool old;

  /// Pourquoi le dernier essai a échoué ; `null` pendant le premier.
  final String? error;

  SosCall next({bool? trying, bool? old, String? error}) => SosCall(
        user: user, nature: nature, requestId: requestId, at: at, trying: trying ?? this.trying, old: old ?? this.old, error: error ?? this.error,
      );
}

/// L'appel en attente, `null` s'il n'y en a pas. Indépendant des écrans : fermer l'écran SOS, finir un autre envoi ou perdre la
/// session n'arrête rien. Gardé sur le téléphone, il reprend si l'application est arrêtée.
final sosCallProvider = NotifierProvider<SosCaller, SosCall?>(SosCaller.new);

class SosCaller extends Notifier<SosCall?> {
  static const _key = 'sos';
  static const _wait = Duration(seconds: 5);

  /// Au-delà, un SOS retrouvé à la réouverture ou à la connexion ne repart pas sans demander. Application restée ouverte et
  /// connectée : les essais continuent sans rien demander, le conducteur est peut-être seul, blessé, dans une zone sans réseau.
  static const _fresh = Duration(minutes: 30);

  Store get _store => ref.read(storeProvider);
  Timer? _retry;

  /// Identifiant du dernier appel vraiment reçu par le bureau : un appel qui disparaît a pu être abandonné.
  String? sentId;

  /// Identifiant du dernier appel écrit sur le téléphone.
  String? _savedId;

  String? get _user => ref.read(sessionProvider).value?.user?.id;

  /// L'appel gardé sur le téléphone est lu.
  late Future<void> ready;

  @override
  SosCall? build() {
    ref.onDispose(() => _retry?.cancel());
    ready = _load();
    ref.listen(sessionProvider.select((s) => s.value?.user?.id), (_, user) async {
      await ready;
      _connected(user);
    });
    return null;
  }

  Future<void> _load() async {
    for (var tries = 1; ; tries++) {
      try {
        final saved = await _store.read(_key);
        if (saved == null || !ref.mounted || state != null) return;
        state = _parse(jsonDecode(saved) as Json);
        break;
      } catch (error) {
        debugPrint('SOS gardé illisible : $error');
        if (tries == 3) return;
        // Le stockage du téléphone peut être occupé un instant
        await Future<void>.delayed(const Duration(milliseconds: 300));
      }
    }
    _savedId = state?.requestId;
    _connected(_user);
  }

  SosCall _parse(Json json) => SosCall(
        user: json['user'] as String,
        nature: SosNature.values.byName(json['nature'] as String),
        requestId: json['requestId'] as String,
        at: DateTime.parse(json['at'] as String).toLocal(),
      );

  /// Le conducteur est de retour (ouverture, nouvelle connexion) : son appel repart. Un autre a pris le téléphone : il est oublié.
  void _connected(String? user) {
    if (!ref.mounted) return;
    final call = state;
    if (call == null || user == null) return;
    if (call.user != user) return cancel();
    if (ref.read(clockProvider)().difference(call.at).abs() > _fresh) {
      state = call.next(old: true);
    } else {
      unawaited(_try());
    }
  }

  /// Un appel qui attend encore est remplacé : la situation a changé. Même urgence touchée deux fois : le même appel.
  Future<void> send(SosNature nature) async {
    final user = _user, waiting = state;
    if (user == null) return;
    if (waiting == null || waiting.old || waiting.nature != nature) {
      state = SosCall(user: user, nature: nature, requestId: newRequestId(), at: ref.read(clockProvider)());
    }
    await _try();
  }

  /// Sans attendre : l'envoi passe avant l'écriture. Refusée par le téléphone, elle est retentée à chaque essai.
  Future<void> _save(SosCall call) async {
    if (_savedId == call.requestId) return;
    try {
      await _store.write(_key, jsonEncode({'user': call.user, 'nature': call.nature.name, 'requestId': call.requestId, 'at': call.at.toUtc().toIso8601String()}));
      _savedId = call.requestId;
      // Reçu ou abandonné pendant l'écriture : il ne doit pas revenir à la réouverture
      if (ref.mounted && state == null) await _store.delete(_key);
    } catch (error) {
      debugPrint('SOS non gardé : $error');
    }
  }

  /// Tout de suite, sans attendre les 5 secondes.
  Future<void> retry() => _try();

  /// Abandon voulu par le conducteur.
  void cancel() => _close();

  void _close() {
    _retry?.cancel();
    state = null;
    ref.read(waitingProvider.notifier).sos(false);
    _store.delete(_key).ignore();
  }

  Future<void> _try() async {
    final call = state;
    if (call == null || call.trying || call.old || _user != call.user) return;
    _retry?.cancel();
    state = call.next(trying: true);
    unawaited(_save(call));
    bool current() => ref.mounted && state?.requestId == call.requestId;
    try {
      final place = await _place();
      // Pendant la recherche GPS : abandonné, remplacé, ou session fermée. Rien ne part au nom d'un autre.
      if (!current()) return;
      if (_user != call.user) {
        state = state!.next(trying: false);
        return;
      }
      await ref.read(sosProvider.notifier).send(call.nature, call.requestId, place);
      if (!ref.mounted) return;
      sentId = call.requestId;
      if (current()) _close();
      Feel.sos();
    } catch (error) {
      if (!current()) return;
      if (error is! ApiException) debugPrint('SOS : $error');
      state = state!.next(trying: false, error: humanError(error));
      ref.read(waitingProvider.notifier).sos(true);
      _retry = Timer(_wait, () => unawaited(_try()));
    }
  }

  /// La position du suivi si elle est fraîche, sinon 5 secondes d'attente au plus : l'appel passe avant.
  Future<Place?> _place() async {
    final last = ref.read(gpsProvider.notifier).last;
    if (last != null && DateTime.now().difference(last.at).abs() < const Duration(minutes: 1)) return last;
    try {
      return await ref.read(locationProvider).current(limit: const Duration(seconds: 5));
    } catch (_) {
      return null; // le bureau reprend alors la dernière position du service
    }
  }
}
