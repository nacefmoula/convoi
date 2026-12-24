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

  /// Retrouvé longtemps après, à la réouverture : on demande avant d'alerter le bureau.
  final bool old;

  /// Pourquoi le dernier essai a échoué ; `null` pendant le premier.
  final String? error;

  SosCall next({required bool trying, String? error}) => SosCall(user: user, nature: nature, requestId: requestId, at: at, trying: trying, error: error ?? this.error);
}

/// L'appel en attente, `null` s'il n'y en a pas. Indépendant des écrans : fermer l'écran SOS, finir un autre envoi ou perdre la
/// session n'arrête rien. Gardé sur le téléphone, il reprend si l'application est arrêtée.
final sosCallProvider = NotifierProvider<SosCaller, SosCall?>(SosCaller.new);

class SosCaller extends Notifier<SosCall?> {
  static const _key = 'sos';
  static const _wait = Duration(seconds: 5);

  /// Au-delà, un SOS retrouvé à la réouverture ne repart pas sans demander.
  static const _fresh = Duration(minutes: 30);

  Store get _store => ref.read(storeProvider);
  Timer? _retry;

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
    _connected(ref.read(sessionProvider).value?.user?.id);
  }

  SosCall _parse(Json json) {
    final at = DateTime.parse(json['at'] as String);
    return SosCall(
      user: json['user'] as String,
      nature: SosNature.values.byName(json['nature'] as String),
      requestId: json['requestId'] as String,
      at: at.toLocal(),
      old: ref.read(clockProvider)().difference(at).abs() > _fresh,
    );
  }

  /// Le conducteur est de retour (ouverture, nouvelle connexion) : son appel repart. Un autre a pris le téléphone : il est oublié.
  void _connected(String? user) {
    if (!ref.mounted) return;
    final call = state;
    if (call == null || user == null) return;
    if (call.user != user) return cancel();
    if (!call.old) unawaited(_try());
  }

  Future<void> send(SosNature nature) async {
    final user = ref.read(sessionProvider).value?.user?.id;
    if (user == null || state != null) return;
    final call = state = SosCall(user: user, nature: nature, requestId: newRequestId(), at: ref.read(clockProvider)());
    // Sans attendre : l'envoi passe avant l'écriture
    _store.write(_key, jsonEncode({'user': user, 'nature': nature.name, 'requestId': call.requestId, 'at': call.at.toUtc().toIso8601String()}))
        .catchError((Object error) => debugPrint('SOS non gardé : $error')).ignore();
    await _try();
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
    if (call == null || call.trying || ref.read(sessionProvider).value?.user?.id != call.user) return;
    _retry?.cancel();
    state = call.next(trying: true);
    try {
      await ref.read(sosProvider.notifier).send(call.nature, call.requestId, await _place());
      if (!ref.mounted) return;
      if (state?.requestId == call.requestId) _close();
      Feel.sos();
    } catch (error) {
      if (!ref.mounted || state?.requestId != call.requestId) return;
      if (error is! ApiException) debugPrint('SOS : $error');
      state = call.next(trying: false, error: humanError(error));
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
