import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'format.dart';
import 'outbox.dart';
import 'session.dart';
import 'widgets.dart';

/// Ce qui attend le retour du réseau. Les positions et les gestes du service repartent seuls (`outbox.dart`) ;
/// le SOS aussi, tant que l'application est ouverte (`sos.dart`).
class Waiting {
  const Waiting({this.positions = 0, this.steps = const [], this.sos = false});
  final int positions;
  final List<PendingStep> steps;
  final bool sos;

  bool get any => positions > 0 || steps.isNotEmpty || sos;

  /// « Hors ligne : positions et fin de service de 17:42 en attente. L'envoi partira seul, application ouverte. »
  String get label {
    final parts = [
      if (positions > 0) 'positions',
      if (steps.length > 2) '${steps.length} changements de service' else for (final item in steps) '${item.step.label} de ${hour(item.at)}',
      if (sos) 'SOS',
    ];
    final list = parts.length < 2 ? parts.join() : '${parts.take(parts.length - 1).join(', ')} et ${parts.last}';
    return "Hors ligne : $list en attente${steps.isEmpty ? '' : ". L'envoi partira seul, application ouverte."}";
  }
}

final waitingProvider = NotifierProvider<WaitingState, Waiting>(WaitingState.new);

class WaitingState extends Notifier<Waiting> {
  @override
  Waiting build() {
    // Un autre conducteur se connecte : rien de ce qui attendait ne le concerne
    ref.watch(sessionProvider.select((s) => s.value?.user?.id));
    return const Waiting();
  }

  void service(int positions, List<PendingStep> steps) {
    if (ref.mounted) state = Waiting(positions: positions, steps: steps, sos: state.sos);
  }

  void sos(bool waiting) {
    if (ref.mounted) state = Waiting(positions: state.positions, steps: state.steps, sos: waiting);
  }
}

/// Bandeau visible tant que quelque chose n'a pas pu partir. Disparaît seul à la reprise.
class OfflineBanner extends ConsumerWidget {
  const OfflineBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final waiting = ref.watch(waitingProvider);
    if (!waiting.any) return const SizedBox.shrink();
    return Padding(padding: const EdgeInsets.fromLTRB(24, 12, 24, 0), child: Notice(waiting.label, icon: LucideIcons.cloudOff));
  }
}

/// Avis sur le service, à lire puis à fermer : suivi coupé, service terminé par le bureau. Le dernier remplace le précédent.
final noticeProvider = NotifierProvider<ServiceNotice, String?>(ServiceNotice.new);

class ServiceNotice extends Notifier<String?> {
  @override
  String? build() {
    ref.watch(sessionProvider.select((s) => s.value?.user?.id));
    return null;
  }

  void show(String message) => ref.mounted ? state = message : null;
  void close() => state = null;
}

/// L'avis en cours, avec sa croix.
class NoticeBanner extends ConsumerWidget {
  const NoticeBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final message = ref.watch(noticeProvider);
    if (message == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 0),
      child: Notice(message, onClose: ref.read(noticeProvider.notifier).close),
    );
  }
}
