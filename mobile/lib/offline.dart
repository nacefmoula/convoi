import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'tracking.dart';
import 'widgets.dart';

/// Ce qui attend le retour du réseau. Les positions restent en mémoire et partent seules à la reprise ;
/// le SOS se renvoie seul tant que son écran est ouvert.
class Waiting {
  const Waiting({this.positions = 0, this.sos = false});
  final int positions;
  final bool sos;

  bool get any => positions > 0 || sos;

  @override
  bool operator ==(Object other) => other is Waiting && other.positions == positions && other.sos == sos;
  @override
  int get hashCode => Object.hash(positions, sos);
}

final waitingProvider = NotifierProvider<WaitingState, Waiting>(WaitingState.new);

class WaitingState extends Notifier<Waiting> {
  @override
  Waiting build() => const Waiting();

  void positions(int count) {
    if (ref.mounted) state = Waiting(positions: count, sos: state.sos);
  }

  void sos(bool waiting) {
    if (ref.mounted) state = Waiting(positions: state.positions, sos: waiting);
  }
}

/// Bandeau visible tant que des positions ou un SOS n'ont pas pu partir. Disparaît seul à la reprise.
class OfflineBanner extends ConsumerWidget {
  const OfflineBanner({super.key});

  static const label = 'Hors ligne : positions et SOS en attente';

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Des positions en attente d'un service déjà terminé ne comptent plus
    final tracking = ref.watch(gpsProvider.select((g) => g.status != GpsStatus.off));
    final waiting = ref.watch(waitingProvider);
    if (!(waiting.sos || tracking && waiting.positions > 0)) return const SizedBox.shrink();
    return const Padding(padding: EdgeInsets.fromLTRB(24, 12, 24, 0), child: Notice(label, icon: LucideIcons.cloudOff));
  }
}
