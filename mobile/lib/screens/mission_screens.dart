import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../adaptive.dart';
import '../api.dart';
import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../theme.dart';
import '../widgets.dart';
import 'home_screen.dart';

/// Mission affichée à droite de la liste (Medium et Expanded). Gardée au changement de taille de fenêtre.
class SelectedMission extends Notifier<String?> {
  @override
  String? build() => null;

  void pick(String id) => state = id;
}

final selectedMissionProvider = NotifierProvider<SelectedMission, String?>(SelectedMission.new);

/// Missions à faire, puis celles livrées dans les 7 derniers jours.
/// Compact : la liste, et un écran par mission. Medium et Expanded : liste à gauche, détail à droite.
class MissionsScreen extends ConsumerWidget {
  const MissionsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    if (WindowSize.of(context).isCompact) {
      return ContentMaxWidth(child: _MissionList(onOpen: (mission) => context.push('/mission/${mission.id}')));
    }
    final missions = ref.watch(missionsProvider).value ?? const <Mission>[];
    final picked = ref.watch(selectedMissionProvider);
    // Sans choix (ou mission disparue), la première à faire est montrée
    final shown = missions.where((m) => m.id == picked).firstOrNull ?? missions.where((m) => m.open).firstOrNull ?? missions.firstOrNull;
    return ContentMaxWidth.wide(
      child: LayoutBuilder(builder: (context, box) {
        final listWidth = (box.maxWidth * 0.4).clamp(280.0, 420.0);
        return Row(children: [
          SizedBox(width: listWidth, child: _MissionList(selectedId: shown?.id, onOpen: (mission) => ref.read(selectedMissionProvider.notifier).pick(mission.id))),
          VerticalDivider(width: 1, color: Convoi.of(context).line),
          Expanded(
            child: shown == null
                ? const Padding(padding: EdgeInsets.all(24), child: Notice('Choisissez une mission dans la liste.', icon: LucideIcons.info))
                : MissionScreen(shown.id, embedded: true, key: ValueKey(shown.id)),
          ),
        ]);
      }),
    );
  }
}

class _MissionList extends ConsumerWidget {
  const _MissionList({required this.onOpen, this.selectedId});
  final ValueChanged<Mission> onOpen;
  final String? selectedId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    Widget card(Mission mission) => Padding(
          padding: const EdgeInsets.only(top: 12),
          child: MissionCard(mission, selected: mission.id == selectedId, onTap: () => onOpen(mission)),
        );
    return RefreshIndicator(
      onRefresh: () => ref.refresh(missionsProvider.future).then((_) {}, onError: (_) {}),
      child: ListView(padding: const EdgeInsets.all(24), children: [
        Text('Mes missions', style: text.headlineMedium),
        Loaded(ref.watch(missionsProvider), retry: () => ref.invalidate(missionsProvider), builder: (missions) {
          final open = missions.where((m) => m.open), delivered = missions.where((m) => m.status == MissionStatus.delivered).toList().reversed;
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            if (open.isEmpty) const Padding(padding: EdgeInsets.only(top: 12), child: AppCard(children: [Text('Aucune mission prévue. Le bureau vous enverra la prochaine ici.')])),
            ...open.map(card),
            if (delivered.isNotEmpty) ...[const SizedBox(height: 32), Text('Livrées cette semaine', style: text.titleLarge), ...delivered.map(card)],
          ]);
        }),
      ]),
    );
  }
}

/// Une mission : adresses, heures, et la prochaine action en bas.
class MissionScreen extends ConsumerStatefulWidget {
  const MissionScreen(this.id, {super.key, this.embedded = false});
  final String id;

  /// Volet de droite de la liste-détail : sans retour ni SOS (le rail les porte).
  final bool embedded;

  @override
  ConsumerState<MissionScreen> createState() => _MissionScreenState();
}

class _MissionScreenState extends ConsumerState<MissionScreen> {
  bool _pending = false;

  Future<void> _progress(String step, String done) async {
    setState(() => _pending = true);
    final ok = await attempt(context, () => ref.read(apiProvider).post('/me/missions/${widget.id}/$step'));
    ref.invalidate(missionsProvider);
    if (!mounted) return;
    if (ok) {
      await ref.read(missionsProvider.future).then((_) {}, onError: (_) {});
      if (!mounted) return;
      say(context, done);
    }
    setState(() => _pending = false);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final missions = ref.watch(missionsProvider);
    final mission = missions.value?.where((m) => m.id == widget.id).firstOrNull;
    final onDuty = ref.watch(dutyProvider).value;
    final letters = [for (final w in ref.watch(waybillsProvider).value ?? const <Waybill>[]) if (w.missionId == widget.id) w];

    Widget stop(String kind, IconData icon, String address, String city, DateTime at) => AppCard(children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            RoundIcon(icon),
            const SizedBox(width: 16),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('$kind · ${moment(at)}', style: text.bodySmall),
                Text(city, style: text.titleLarge),
                Text(address),
              ]),
            ),
          ]),
        ]);

    if (mission == null) {
      return StepPage(title: 'Mission', embedded: widget.embedded, children: [
        Loaded(missions, retry: () => ref.invalidate(missionsProvider), builder: (_) => const Notice("Cette mission n'est plus dans votre liste : le bureau l'a modifiée.")),
      ]);
    }

    final going = mission.status == MissionStatus.inProgress;
    final scan = going && letters.isEmpty;
    void openScan() => context.push('/lettre?mission=${mission.id}');

    return StepPage(
      title: mission.reference,
      embedded: widget.embedded,
      actions: [
        if (mission.open && !(onDuty?.active ?? false))
          FilledButton(
            onPressed: () => onDuty == null ? context.push('/service') : context.go('/'),
            child: Text(onDuty == null ? "Démarrer mon service d'abord" : "Reprendre mon service d'abord"),
          )
        else if (mission.status == MissionStatus.planned)
          ActionButton('Commencer la mission', pending: _pending, onPressed: () => _progress('start', 'Mission commencée'))
        else if (going) ...[
          if (scan) FilledButton.icon(onPressed: openScan, icon: const Icon(LucideIcons.scanLine), label: const Text('Scanner la lettre')),
          if (scan)
            OutlinedButton(
              onPressed: _pending
                  ? null
                  : () async {
                      final yes = await confirm(context, title: 'Livrer sans lettre de voiture ?', message: "Le bureau n'a pas encore reçu la lettre signée. Vous pourrez la scanner plus tard.", yes: 'Livré');
                      if (yes) await _progress('deliver', 'Mission livrée');
                    },
              child: const Text('Livré'),
            )
          else ...[
            ActionButton('Livré', pending: _pending, onPressed: () => _progress('deliver', 'Mission livrée')),
            OutlinedButton.icon(onPressed: openScan, icon: const Icon(LucideIcons.scanLine), label: const Text('Scanner une autre lettre')),
          ],
        ] else if (mission.status == MissionStatus.delivered)
          OutlinedButton.icon(onPressed: openScan, icon: const Icon(LucideIcons.scanLine), label: const Text('Scanner une lettre')),
      ],
      children: [
        Wrap(spacing: 12, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [Text(mission.route, style: text.headlineMedium), StatusTag.mission(mission.status)]),
        const SizedBox(height: 4),
        Text(mission.client),
        const SizedBox(height: 16),
        stop('Chargement', LucideIcons.packageOpen, mission.pickupAddress, mission.pickupCity, mission.pickupAt),
        const SizedBox(height: 12),
        stop('Livraison', LucideIcons.mapPin, mission.deliveryAddress, mission.deliveryCity, mission.deliveryAt),
        if (mission.goods != null || mission.weightKg != null) ...[
          const SizedBox(height: 12),
          AppCard(children: [
            Text('Marchandise', style: text.bodySmall),
            Text([?mission.goods, if (mission.weightKg case final kg?) '${(kg / 1000).toStringAsFixed(1).replaceAll('.', ',')} t'].join(' · ')),
          ]),
        ],
        if (mission.instructions?.isNotEmpty ?? false) ...[const SizedBox(height: 12), Notice(mission.instructions!, icon: LucideIcons.info)],
        for (final letter in letters) ...[const SizedBox(height: 12), WaybillCard(letter)],
      ],
    );
  }
}

/// Lettre envoyée, avec sa réserve éventuelle.
class WaybillCard extends StatelessWidget {
  const WaybillCard(this.waybill, {super.key});
  final Waybill waybill;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return AppCard(children: [
      Text('Lettre ${waybill.number == null ? 'sans numéro' : 'n° ${waybill.number}'}', style: text.titleLarge),
      Text([?waybill.client, ?waybill.missionReference, '${waybill.pages} page${waybill.pages > 1 ? 's' : ''}'].join(' · ')),
      const SizedBox(height: 12),
      Wrap(spacing: 8, runSpacing: 8, children: [
        StatusTag('Envoyée ${moment(waybill.scannedAt)}', LucideIcons.check, Tone.green),
        if (waybill.hasReserve) const StatusTag('Réserve', LucideIcons.octagonAlert, Tone.red),
      ]),
      if (waybill.reserveReason != null) ...[const SizedBox(height: 8), Text(waybill.reserveReason!)],
    ]);
  }
}
