import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'data.dart';
import 'main.dart';
import 'models.dart';
import 'session.dart';
import 'tracking.dart';

/// Messages du bureau, du plus récent au plus ancien. Relus toutes les 10 secondes (pas de push en démo).
final messagesProvider = AsyncNotifierProvider<MessagesController, List<Message>>(MessagesController.new);

class MessagesController extends AsyncNotifier<List<Message>> {
  Api get _api => ref.read(apiProvider);

  /// Déjà signalés « reçus » au bureau.
  final _received = <String>{};

  /// Lus sur ce téléphone : une relecture partie juste avant ne doit pas les faire réapparaître et sonner.
  final _read = <String, Message>{};

  @override
  Future<List<Message>> build() async {
    if (await connectedUser(ref) == null) return const [];
    final timer = Timer(const Duration(seconds: 10), ref.invalidateSelf);
    ref.onDispose(timer.cancel);
    final api = _api;
    final messages = [for (final m in listOf((await api.get('/me/messages') as Json)['items'], Message.fromJson)) m.readAt == null ? _read[m.id] ?? m : m];
    unawaited(_confirm(api, [for (final m in messages) if (m.readAt == null && !_received.contains(m.id)) m.id]));
    return messages;
  }

  Future<void> _confirm(Api api, List<String> ids) async {
    if (ids.isEmpty) return;
    try {
      await api.post('/me/messages/received', {'ids': ids});
      _received.addAll(ids);
    } on ApiException {
      // Sans réseau : à la prochaine lecture
    }
  }

  /// « J'ai lu et compris ».
  Future<void> read(String id) async {
    final read = _read[id] = Message.fromJson(await _api.post('/me/messages/$id/read') as Json);
    if (ref.mounted) state = AsyncData([for (final m in state.value ?? const <Message>[]) m.id == id ? read : m]);
  }
}

final unreadProvider = Provider<List<Message>>((ref) => [for (final m in ref.watch(messagesProvider).value ?? const <Message>[]) if (m.readAt == null) m]);

/// Mis de côté avec « Plus tard » : ils restent non lus, mais ne reviennent pas en plein écran.
final laterProvider = NotifierProvider<Later, Set<String>>(Later.new);

class Later extends Notifier<Set<String>> {
  @override
  Set<String> build() => const {};
  void add(String id) => state = {...state, id};
}

/// Message à montrer en plein écran, le plus ancien d'abord. Aucun en roulant, pendant un SOS, avant la fin de la formation
/// ou sur l'écran verrouillé (il attend, sans sonner).
final messageToShowProvider = Provider<Message?>((ref) {
  final ready = ref.watch(sessionProvider.select((s) => s.value?.user != null && s.value!.trained && s.value!.accessDone && !s.value!.locked));
  if (!ready || ref.watch(sosOpenProvider) || ref.watch(gpsProvider.select((g) => g.driving))) return null;
  final later = ref.watch(laterProvider);
  return ref.watch(unreadProvider).where((m) => !later.contains(m.id)).lastOrNull;
});

/// Son des messages. Remplacé par un faux dans les tests.
class Ringer {
  AudioPlayer? _player;
  Timer? _repeat;

  Future<void> once() async {
    try {
      final player = _player ??= AudioPlayer();
      await player.play(
        AssetSource('message.wav'),
        ctx: AudioContext(
          android: const AudioContextAndroid(
            contentType: AndroidContentType.sonification, usageType: AndroidUsageType.notificationRingtone, audioFocus: AndroidAudioFocus.gainTransientMayDuck,
          ),
          iOS: AudioContextIOS(options: const {AVAudioSessionOptions.duckOthers}),
        ),
      );
    } catch (error) {
      debugPrint('Son du message : $error'); // le message s'affiche tout de même
    }
  }

  /// Répété toutes les 4 secondes, une minute au plus.
  void start() {
    stop();
    unawaited(once());
    _repeat = Timer.periodic(const Duration(seconds: 4), (timer) => timer.tick >= 15 ? stop() : unawaited(once()));
  }

  void stop() {
    _repeat?.cancel();
    _repeat = null;
    _player?.stop().ignore();
  }
}

final ringerProvider = Provider((ref) => Ringer());

/// Ce qui relance ou arrête le son. Le nombre compte : un second message peut arriver pendant que le premier est affiché.
final _bellInput = Provider((ref) => (ref.watch(messageToShowProvider)?.id, ref.watch(unreadProvider).length, ref.watch(gpsProvider.select((g) => g.driving))));

/// Sonnerie, écoutée à la racine : elle marche aussi écran éteint pendant le service.
/// En roulant, un seul son par message ; à l'arrêt, répété jusqu'à la lecture ou « Couper le son ».
final bellProvider = Provider<void>((ref) {
  final ringer = ref.watch(ringerProvider);
  ref.onDispose(ringer.stop);
  var heard = <String>{};
  void update() {
    final unread = ref.read(unreadProvider).map((m) => m.id).toSet();
    final fresh = unread.difference(heard).isNotEmpty;
    if (ref.read(gpsProvider).driving) {
      ringer.stop();
      if (fresh) unawaited(ringer.once());
      heard = unread;
    } else if (ref.read(messageToShowProvider) == null) {
      ringer.stop();
    } else {
      ringer.start();
      heard = unread;
    }
  }

  ref.listen(_bellInput, (_, _) => update(), fireImmediately: true);
});
