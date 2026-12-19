import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'location.dart';
import 'models.dart';
import 'session.dart';

/// Le bureau peut changer une mission ou clôturer un service : on relit régulièrement (pas de push en démo).
const _refresh = Duration(seconds: 30);

/// Change de valeur quand un autre conducteur se connecte : toutes ses données sont relues.
String? _user(Ref ref) => ref.watch(sessionProvider.select((s) => s.value?.user?.id));

void _repeat(Ref ref) {
  final timer = Timer(_refresh, ref.invalidateSelf);
  ref.onDispose(timer.cancel);
}

/// Service en cours, ou `null` hors service.
final dutyProvider = AsyncNotifierProvider<DutyController, Duty?>(DutyController.new);

class DutyController extends AsyncNotifier<Duty?> {
  Api get _api => ref.read(apiProvider);

  @override
  Future<Duty?> build() async {
    if (_user(ref) == null) return null;
    _repeat(ref);
    return _read(await _api.get('/me/duty/current'));
  }

  Duty? _read(dynamic answer) => switch ((answer as Json)['session']) { final Json session => Duty.fromJson(session), _ => null };

  Future<void> start(Place place) => _change('start', {
        'latitude': place.latitude,
        'longitude': place.longitude,
        if (place.accuracyM != null) 'accuracyM': place.accuracyM,
      });
  Future<void> pause() => _change('pause');
  Future<void> resume() => _change('resume');
  Future<void> end() => _change('end');

  Future<void> _change(String step, [Json? body]) async {
    final answer = await _api.post('/me/duty/$step', body);
    if (!ref.mounted) return;
    state = AsyncData(step == 'end' ? null : _read(answer));
    ref.invalidate(checksProvider);
  }
}

final checksProvider = FutureProvider.autoDispose<DutyChecks>((ref) async {
  _user(ref);
  return DutyChecks.fromJson(await ref.watch(apiProvider).get('/me/duty/checks') as Json);
});

final missionsProvider = FutureProvider<List<Mission>>((ref) async {
  if (_user(ref) == null) return const [];
  _repeat(ref);
  return listOf(await ref.watch(apiProvider).get('/me/missions'), Mission.fromJson);
});

final waybillsProvider = FutureProvider<List<Waybill>>((ref) async {
  if (_user(ref) == null) return const [];
  return listOf((await ref.watch(apiProvider).get('/me/waybills') as Json)['items'], Waybill.fromJson);
});

/// Congés : solde et demandes, les mêmes sur tous les appareils du conducteur.
final leavesProvider = FutureProvider.autoDispose<Leaves>((ref) async {
  _user(ref);
  _repeat(ref);
  return Leaves.fromJson(await ref.watch(apiProvider).get('/me/leaves') as Json);
});

final expensesProvider = FutureProvider.autoDispose<List<Expense>>((ref) async {
  _user(ref);
  _repeat(ref);
  return listOf(await ref.watch(apiProvider).get('/me/expenses'), Expense.fromJson);
});

/// Catégories de note de frais proposées par le bureau ; la liste d'origine sert de secours si l'API ne répond pas.
final expenseChoicesProvider = FutureProvider.autoDispose<List<ExpenseChoice>>((ref) async {
  _user(ref);
  try {
    final choices = listOf(await ref.watch(apiProvider).get('/me/expense-categories'), ExpenseChoice.fromJson);
    return choices.isEmpty ? ExpenseChoice.fallback : choices;
  } catch (_) {
    return ExpenseChoice.fallback;
  }
});

/// Pannes et demandes de maintenance, de la plus récente à la plus ancienne.
final repairsProvider = FutureProvider.autoDispose<List<Repair>>((ref) async {
  _user(ref);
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
    if (_user(ref) == null) return null;
    final sos = switch ((await _api.get('/me/sos/current') as Json)['sos']) { final Json sos => Sos.fromJson(sos), _ => null };
    final timer = Timer(Duration(seconds: sos == null ? 30 : 5), ref.invalidateSelf);
    ref.onDispose(timer.cancel);
    return sos;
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

/// L'écran SOS passe devant l'écran réduit de conduite.
final sosOpenProvider = NotifierProvider<SosOpen, bool>(SosOpen.new);

class SosOpen extends Notifier<bool> {
  @override
  bool build() => false;
  void set(bool open) => ref.mounted ? state = open : null;
}

/// Mission à faire maintenant : celle en cours, sinon la prochaine prévue.
Mission? nextMission(List<Mission> missions) =>
    missions.where((m) => m.status == MissionStatus.inProgress).firstOrNull ?? missions.where((m) => m.status == MissionStatus.planned).firstOrNull;
