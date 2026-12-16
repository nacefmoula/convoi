import 'dart:async';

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

/// Mission à faire maintenant : celle en cours, sinon la prochaine prévue.
Mission? nextMission(List<Mission> missions) =>
    missions.where((m) => m.status == MissionStatus.inProgress).firstOrNull ?? missions.where((m) => m.status == MissionStatus.planned).firstOrNull;
