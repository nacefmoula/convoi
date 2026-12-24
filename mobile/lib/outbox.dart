import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show AppLifecycleListener;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'clock.dart';
import 'format.dart';
import 'location.dart';
import 'models.dart';
import 'offline.dart';
import 'session.dart';

/// Gestes du service possibles sans réseau. Le nom est celui de la route de l'API.
enum DutyStep {
  pause('pause'),
  resume('reprise'),
  end('fin de service');

  const DutyStep(this.label);
  final String label;

  /// Le service tel qu'il est après ce geste ; `null` : terminé.
  Json? applyTo(Json session) => switch (this) {
        pause => {...session, 'status': 'PAUSED'},
        resume => {...session, 'status': 'ACTIVE'},
        end => null,
      };
}

sealed class _Item {
  const _Item();
}

class _Position extends _Item {
  const _Position(this.place);
  final Place place;
}

/// Un geste fait sur ce téléphone, que le bureau n'a pas encore reçu.
class PendingStep extends _Item {
  const PendingStep(this.step, this.at, this.duty);
  final DutyStep step;

  /// Heure réelle du geste : c'est elle que le bureau enregistre.
  final DateTime at;

  /// Service concerné : le geste ne doit jamais toucher un service démarré depuis.
  final String duty;
}

/// File d'envoi du compte connecté ; `null` sans compte. Une file par compte : rien ne part au nom d'un autre conducteur.
final outboxProvider = Provider<Outbox?>((ref) {
  final user = ref.watch(sessionProvider.select((s) => s.value?.user?.id));
  if (user == null) return null;
  final outbox = Outbox(ref, user);
  ref.onDispose(outbox.close);
  return outbox;
});

/// Positions et gestes du service (pause, reprise, fin) en attente d'envoi, dans l'ordre où ils ont eu lieu :
/// les positions relevées avant une pause partent avant elle. Un seul envoi à la fois.
///
/// Les gestes sont gardés sur le téléphone (chiffrés) : ils survivent à la fermeture de l'application, et repartent
/// seuls au retour du réseau. L'état du service affiché = dernier état connu du bureau + gestes en attente.
class Outbox {
  Outbox(this._ref, this._user)
      : _store = _ref.read(storeProvider),
        _api = _ref.read(apiProvider),
        _now = _ref.read(clockProvider) {
    ready = _load();
    _lifecycle = AppLifecycleListener(onResume: () => unawaited(flush()), onPause: () => unawaited(_save()));
    unawaited(flush());
  }

  static const _maxBatch = 300; // l'API en accepte 500, dans 100 Ko au plus

  /// Sans réseau, positions gardées seulement en mémoire : perdues si le téléphone arrête l'application.
  static const _maxUnsaved = 10;
  static const _wait = Duration(seconds: 20);

  /// Au-delà, un service connu seulement par le téléphone n'est plus cru sans réseau : le suivi ne doit pas repartir à tort.
  static const _trusted = Duration(hours: 24);

  final Ref _ref;
  final String _user;
  final Store _store;
  final Api _api;
  final DateTime Function() _now;
  late final AppLifecycleListener _lifecycle;

  /// La file gardée sur le téléphone est lue.
  late final Future<void> ready;

  /// Le bureau a reçu ou refusé quelque chose : l'état du service est à relire.
  void Function()? onChanged;

  final _items = <_Item>[];

  /// Service en cours, tel que le bureau l'a donné en dernier.
  Json? _session;

  /// Change à chaque geste ajouté, envoyé ou abandonné : une lecture du service commencée avant ne vaut plus.
  int revision = 0;

  Future<void>? _running;
  Timer? _retry;

  /// Le bureau a demandé d'attendre : même une nouvelle position ne relance pas l'envoi.
  bool _held = false;
  bool _closed = false;

  String get _key => 'envois.$_user';
  Iterable<PendingStep> get _steps => _items.whereType<PendingStep>();

  bool get hasSteps => _steps.isNotEmpty;

  /// Dernier geste que le bureau n'a pas encore reçu.
  PendingStep? get lastStep => _steps.lastOrNull;

  /// Le service, gestes en attente compris.
  Duty? get duty {
    var session = _session;
    for (final item in _steps) {
      if (session != null && session['id'] == item.duty) session = item.step.applyTo(session);
    }
    return session == null ? null : Duty.fromJson(session);
  }

  /// Sans réseau, l'état gardé sur le téléphone suffit-il pour continuer ?
  bool get reliable {
    final session = _session;
    return hasSteps || session != null && _now().difference(Duty.fromJson(session).startedAt) < _trusted;
  }

  /// Dernier état donné par le bureau.
  void remember(Json? session) {
    if (_closed || jsonEncode(session) == jsonEncode(_session)) return;
    _session = session;
    unawaited(_save());
  }

  /// Un service vient de démarrer, ou de changer en ligne.
  void restart(Json? session) {
    revision++;
    remember(session);
  }

  void addPlace(Place place) {
    _items.add(_Position(place));
    _unsaved++;
    if (_retry != null) _saveOften();
    unawaited(flush());
  }

  /// Le geste compte tout de suite sur le téléphone ; il part au bureau dès que possible, avec son heure réelle.
  void addStep(DutyStep step, String duty) {
    _items.add(PendingStep(step, _now(), duty));
    revision++;
    unawaited(_save());
    // Déjà hors ligne : le bandeau le dit sans attendre l'échec de l'envoi
    if (_ref.read(waitingProvider).any) _publish();
    unawaited(flush());
  }

  /// Envoie ce qui attend. Se termine quand la file est vide, ou au premier échec passager (nouvel essai automatique ensuite).
  Future<void> flush() => _running ??= _drain().whenComplete(() {
        _running = null;
        // Ajouté pendant que l'envoi se terminait
        if (_items.isNotEmpty && _retry == null && !_closed) unawaited(flush());
      });

  Future<void> _drain() async {
    await ready;
    if (_held || _closed || _items.isEmpty) return;
    _retry?.cancel();
    _retry = null;
    var changed = false;
    while (_items.isNotEmpty && !_closed) {
      final first = _items.first;
      final batch = first is PendingStep ? [first] : _items.takeWhile((item) => item is _Position).take(_maxBatch).toList();
      try {
        if (first is PendingStep) {
          await _sendStep(first);
          changed = true;
        } else {
          await _api.post('/me/positions', {'positions': [for (final item in batch.cast<_Position>()) item.place.toJson()]});
        }
      } on ApiException catch (error) {
        if (error.temporary) {
          _later(error.retryAfter, imposed: !error.offline);
          _saveOften();
          break;
        }
        // Refus définitif (service clos par le bureau, autre appareil) : renvoyer ne servirait à rien
        changed = true;
        if (first is PendingStep) _refused(first, error);
      } catch (error) {
        debugPrint('Envoi en attente : $error');
        _later(null, imposed: true);
        _saveOften();
        break;
      }
      _items.removeRange(0, batch.length);
      if (first is PendingStep) revision++;
      if (first is PendingStep || _kept) await _save();
    }
    _publish();
    if (changed && !_closed) onChanged?.call();
  }

  Future<void> _sendStep(PendingStep item) async {
    // Le bureau, ou un autre appareil, a pu terminer ce service (ou en démarrer un autre) entre-temps
    final session = (await _api.get('/me/duty/current') as Json)['session'] as Json?;
    if (session == null || session['id'] != item.duty) {
      _session = session;
      if (session == null && item.step != DutyStep.end) _say('Le bureau a terminé votre service.');
      return;
    }
    final after = item.step.applyTo(session);
    if (after?['status'] != session['status']) {
      await _api.post('/me/duty/${item.step.name}', {'at': item.at.toUtc().toIso8601String()});
    }
    _session = after;
  }

  void _refused(PendingStep item, ApiException error) {
    // Le suivi ne reprend pas de lui-même après un refus : l'état du bureau va être relu
    if (_session case final session? when item.step != DutyStep.resume) _session = item.step.applyTo(session);
    // 409 : déjà fait, ou service clos par le bureau ; l'état relu suffit
    if (error.status != 409) _say("Le bureau n'a pas accepté votre ${item.step.label} de ${hour(item.at)}. Vérifiez l'état de votre service.");
  }

  void _later(Duration? asked, {required bool imposed}) {
    if (_closed) return;
    _held = imposed;
    _retry = Timer(asked ?? _wait, () {
      _held = false;
      _retry = null;
      unawaited(flush());
    });
  }

  /// L'envoi échoue : écrire de temps en temps, pas à chaque position.
  void _saveOften() {
    if (_unsaved >= _maxUnsaved) unawaited(_save());
  }

  void _publish() {
    if (_closed) return;
    _ref.read(waitingProvider.notifier).service(_items.whereType<_Position>().length, _steps.toList());
  }

  void _say(String message) {
    if (!_closed) _ref.read(noticeProvider.notifier).show(message);
  }

  /// La file enregistrée sur le téléphone contient des envois : elle est à remettre à jour quand ils partent.
  bool _kept = false;
  int _unsaved = 0;
  Future<void> _saving = Future.value();

  /// Écritures l'une après l'autre : la dernière enregistrée est toujours la plus récente.
  Future<void> _save() => _saving = _saving.then((_) async {
        _kept = _items.isNotEmpty;
        _unsaved = 0;
        try {
          if (_session == null && _items.isEmpty) return await _store.delete(_key);
          await _store.write(_key, jsonEncode({
            'session': _session,
            'items': [
              for (final item in _items)
                switch (item) {
                  _Position(:final place) => place.toJson(),
                  PendingStep(:final step, :final at, :final duty) => {'step': step.name, 'at': at.toUtc().toIso8601String(), 'duty': duty},
                },
            ],
          }));
        } catch (error) {
          debugPrint("File d'envoi non enregistrée : $error"); // elle reste en mémoire
        }
      });

  Future<void> _load() async {
    try {
      final saved = await _store.read(_key);
      if (saved == null) return;
      final json = jsonDecode(saved) as Json;
      final items = [
        for (final item in (json['items'] as List<dynamic>).cast<Json>())
          item['step'] == null
              ? _Position(Place.fromJson(item))
              : PendingStep(DutyStep.values.byName(item['step'] as String), DateTime.parse(item['at'] as String), item['duty'] as String),
      ];
      _session = json['session'] as Json?;
      _items.insertAll(0, items);
      _kept = items.isNotEmpty;
    } catch (error) {
      debugPrint("File d'envoi illisible : $error"); // le bureau garde l'état du service
    }
  }

  /// Déconnexion : plus rien ne part. Ce qui reste est gardé pour ce compte, et partira à sa prochaine connexion ici.
  void close() {
    _closed = true;
    _retry?.cancel();
    _lifecycle.dispose();
    if (_items.isNotEmpty) unawaited(_save());
  }
}
