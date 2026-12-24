import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'clock.dart';
import 'format.dart';
import 'location.dart';
import 'models.dart';
import 'outbox.dart';
import 'session.dart';

/// Le bureau peut changer une mission ou clôturer un service : on relit régulièrement (pas de push en démo).
const _refresh = Duration(seconds: 30);

/// Conducteur connecté, ou `null` si personne. Change quand un autre se connecte : toutes ses données sont relues.
/// On attend que la session soit lue : répondre « rien » avant ferait afficher « Hors service » ou « Aucune mission »
/// au lieu de l'erreur, quand l'application s'ouvre sans réseau.
Future<String?> connectedUser(Ref ref) => ref.watch(sessionProvider.selectAsync((s) => s.user?.id));

void _repeat(Ref ref) {
  final timer = Timer(_refresh, ref.invalidateSelf);
  ref.onDispose(timer.cancel);
}

/// Ce qui empêche de déconnecter ce téléphone, en clair ; `null` : rien.
Future<String?> logoutBlocker(WidgetRef ref) async {
  // Sans cela, le service resterait ouvert et le bureau verrait « GPS coupé »
  if (ref.read(dutyProvider).value?.thisDevice ?? false) return 'Terminez votre service avant de vous déconnecter.';
  // Une fin de service pas encore partie serait bloquée ici jusqu'à la prochaine connexion
  final outbox = ref.read(outboxProvider);
  await outbox?.flush();
  final waiting = outbox?.lastStep;
  if (waiting == null) return null;
  return 'Votre ${waiting.step.label} de ${hour(waiting.at)} n’est pas encore arrivée au bureau. Déconnectez-vous quand le réseau sera revenu.';
}

/// Service en cours, ou `null` hors service.
final dutyProvider = AsyncNotifierProvider<DutyController, Duty?>(DutyController.new);

class DutyController extends AsyncNotifier<Duty?> {
  Api get _api => ref.read(apiProvider);

  /// Numéro de la dernière lecture lancée : une réponse en retard ne remplace pas une plus récente.
  int _reads = 0;

  @override
  Future<Duty?> build() async {
    if (await connectedUser(ref) == null) return null;
    final outbox = ref.watch(outboxProvider)!;
    outbox.onChanged = _reread;
    _repeat(ref);
    final api = _api, current = ++_reads;
    await outbox.ready;
    while (true) {
      final seen = outbox.revision;
      try {
        final session = _session(await api.get('/me/duty/current'));
        // Un geste est parti ou s'est ajouté pendant la lecture : elle est déjà dépassée
        if (seen != outbox.revision) continue;
        if (current == _reads) outbox.remember(session);
      } on ApiException catch (error) {
        // Sans réseau (application rouverte en zone blanche) : dernier état connu, gestes en attente compris
        if (!error.temporary || error.status == 401 || !outbox.reliable) rethrow;
      }
      return outbox.duty;
    }
  }

  static Json? _session(dynamic answer) => (answer as Json)['session'] as Json?;

  void _reread() {
    if (!ref.mounted) return;
    ref
      ..invalidateSelf()
      ..invalidate(checksProvider);
  }

  /// Démarrer demande le réseau : le bureau vérifie le camion et la position.
  Future<void> start(Place place) async {
    final outbox = ref.read(outboxProvider);
    if (outbox == null) return;
    await outbox.flush();
    if (outbox.lastStep case final waiting?) {
      throw ApiException('Votre ${waiting.step.label} de ${hour(waiting.at)} n’est pas encore arrivée au bureau. Réessayez quand le réseau sera revenu.');
    }
    final answer = await _api.post('/me/duty/start', {
      'latitude': place.latitude,
      'longitude': place.longitude,
      if (place.accuracyM != null) 'accuracyM': place.accuracyM,
    });
    _settle(outbox, _session(answer));
  }

  Future<void> pause() => _step(DutyStep.pause);
  Future<void> resume() => _step(DutyStep.resume);
  Future<void> end() => _step(DutyStep.end);

  Future<void> _step(DutyStep step) async {
    final outbox = ref.read(outboxProvider), duty = state.value;
    if (outbox == null || duty == null) return;
    if (duty.thisDevice) {
      // Vie privée : le relevé GPS s'arrête ici, au toucher, avant tout échange avec le bureau
      outbox.addStep(step, duty.id);
      state = AsyncData(outbox.duty);
      return;
    }
    // Un autre appareil relève la position : seul le bureau peut l'arrêter, il faut donc le réseau
    final answer = await _api.post('/me/duty/${step.name}', {'at': ref.read(clockProvider)().toUtc().toIso8601String()});
    _settle(outbox, step == DutyStep.end ? null : _session(answer));
  }

  void _settle(Outbox outbox, Json? session) {
    if (!ref.mounted || ref.read(outboxProvider) != outbox) return;
    outbox.restart(session);
    state = AsyncData(outbox.duty);
    ref.invalidate(checksProvider);
  }
}

final checksProvider = FutureProvider.autoDispose<DutyChecks>((ref) async {
  await connectedUser(ref);
  return DutyChecks.fromJson(await ref.watch(apiProvider).get('/me/duty/checks') as Json);
});

final missionsProvider = FutureProvider<List<Mission>>((ref) async {
  if (await connectedUser(ref) == null) return const [];
  _repeat(ref);
  return listOf(await ref.watch(apiProvider).get('/me/missions'), Mission.fromJson);
});

final waybillsProvider = FutureProvider<List<Waybill>>((ref) async {
  if (await connectedUser(ref) == null) return const [];
  try {
    return listOf((await ref.watch(apiProvider).get('/me/waybills') as Json)['items'], Waybill.fromJson);
  } catch (_) {
    if (ref.mounted) _repeat(ref); // la mission doit finir par savoir que sa lettre est partie
    rethrow;
  }
});

/// Congés : solde et demandes, les mêmes sur tous les appareils du conducteur.
final leavesProvider = FutureProvider.autoDispose<Leaves>((ref) async {
  await connectedUser(ref);
  _repeat(ref);
  return Leaves.fromJson(await ref.watch(apiProvider).get('/me/leaves') as Json);
});

final expensesProvider = FutureProvider.autoDispose<List<Expense>>((ref) async {
  await connectedUser(ref);
  _repeat(ref);
  return listOf(await ref.watch(apiProvider).get('/me/expenses'), Expense.fromJson);
});

/// Catégories de note de frais proposées par le bureau ; la liste d'origine sert de secours si l'API ne répond pas.
final expenseChoicesProvider = FutureProvider.autoDispose<List<ExpenseChoice>>((ref) async {
  await connectedUser(ref);
  try {
    final choices = listOf(await ref.watch(apiProvider).get('/me/expense-categories'), ExpenseChoice.fromJson);
    return choices.isEmpty ? ExpenseChoice.fallback : choices;
  } catch (_) {
    return ExpenseChoice.fallback;
  }
});

/// Pannes et demandes de maintenance, de la plus récente à la plus ancienne.
final repairsProvider = FutureProvider.autoDispose<List<Repair>>((ref) async {
  await connectedUser(ref);
  _repeat(ref);
  final answer = await ref.watch(apiProvider).get('/me/repairs') as Json;
  return [...listOf(answer['breakdowns'], Repair.fromJson), ...listOf(answer['requests'], Repair.fromJson)]..sort((a, b) => b.sentAt.compareTo(a.sentAt));
});

/// SOS non clos, ou `null`. Relu plus souvent tant que le bureau n'a pas clos : le conducteur attend une réponse.
final sosProvider = AsyncNotifierProvider<SosController, Sos?>(SosController.new);

class SosController extends AsyncNotifier<Sos?> {
  Api get _api => ref.read(apiProvider);

  @override
  Future<Sos?> build() async {
    if (await connectedUser(ref) == null) return null;
    var again = const Duration(seconds: 10);
    try {
      final sos = switch ((await _api.get('/me/sos/current') as Json)['sos']) { final Json sos => Sos.fromJson(sos), _ => null };
      again = Duration(seconds: sos == null ? 30 : 5);
      return sos;
    } finally {
      // Même après un échec : une longue coupure laisserait sinon « SOS envoyé » affiché alors que le bureau a répondu
      if (ref.mounted) {
        final timer = Timer(again, ref.invalidateSelf);
        ref.onDispose(timer.cancel);
      }
    }
  }

  /// [requestId] : garder le même pour réessayer après une coupure, le bureau ne verra qu'un SOS.
  Future<void> send(SosNature nature, String requestId, Place? place) async {
    _set(await _api.post('/me/sos', {
      'nature': nature.code,
      'requestId': requestId,
      if (place != null) ...{'latitude': place.latitude, 'longitude': place.longitude},
    }));
  }

  Future<void> addPhoto(String id, Uint8List photo) async => _set(await _api.upload('/me/sos/$id/photos', {}, [Upload('photos', photo)]));

  void _set(dynamic sos) {
    if (!ref.mounted) return;
    state = AsyncData(Sos.fromJson(sos as Json));
    ref.invalidateSelf(); // lance le suivi rapproché
  }
}

/// Mission à faire maintenant : celle en cours, sinon la prochaine prévue.
Mission? nextMission(List<Mission> missions) =>
    missions.where((m) => m.status == MissionStatus.inProgress).firstOrNull ?? missions.where((m) => m.status == MissionStatus.planned).firstOrNull;
