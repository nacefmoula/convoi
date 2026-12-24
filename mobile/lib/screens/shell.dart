import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../adaptive.dart';
import '../cover.dart';
import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../messages.dart';
import '../offline.dart';
import '../photos.dart';
import '../sos.dart';
import '../sos_button.dart';
import '../theme.dart';
import '../tracking.dart';
import '../widgets.dart';

/// Onglets en bas en Compact, rail à gauche en Medium et Expanded (`AdaptiveScaffold`).
/// L'état du service reste visible en haut.
class Shell extends ConsumerStatefulWidget {
  const Shell(this.tabs, {super.key});
  final StatefulNavigationShell tabs;

  @override
  ConsumerState<Shell> createState() => _ShellState();
}

class _ShellState extends ConsumerState<Shell> {
  static const _items = [
    (LucideIcons.house, 'Accueil'),
    (LucideIcons.route, 'Missions'),
    (LucideIcons.fileText, 'Lettres'),
    (LucideIcons.user, 'Profil'),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? recoverPhoto(context, ref) : null);
    unawaited(_resumeSos());
  }

  /// SOS resté en attente quand l'application a été fermée, ou la session perdue : le conducteur le voit d'abord.
  Future<void> _resumeSos() async {
    await ref.read(sosCallProvider.notifier).ready;
    if (mounted && ref.read(sosCallProvider) != null) openSos(ref);
  }

  @override
  Widget build(BuildContext context) => AdaptiveScaffold(
        destinations: _items,
        selectedIndex: widget.tabs.currentIndex,
        onSelected: (index) => widget.tabs.goBranch(index, initialLocation: index == widget.tabs.currentIndex),
        action: (size) => SosButton(size: size),
        // Chaque onglet limite lui-même sa largeur (ContentMaxWidth)
        body: LayoutBuilder(
          builder: (context, box) => Column(children: [
            const _ServiceBar(),
            // Petit écran ou texte très grand : les rappels défilent au lieu de recouvrir la page
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: box.maxHeight * 0.4),
              child: const SingleChildScrollView(child: Column(children: [_SosNotice(), OfflineBanner(), NoticeBanner()])),
            ),
            Expanded(child: widget.tabs),
          ]),
        ),
      );
}

/// Service et GPS, toujours visibles.
class _ServiceBar extends ConsumerWidget {
  const _ServiceBar();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final service = ref.watch(dutyProvider), duty = service.value;
    final gps = ref.watch(gpsProvider.select((g) => g.status));
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(24, 4, 12, 4),
      decoration: BoxDecoration(color: Convoi.of(context).card, border: Border(bottom: BorderSide(color: Convoi.of(context).line))),
      child: Row(children: [
        Expanded(child: Wrap(spacing: 8, runSpacing: 8, children: [
        switch (duty?.active) {
          true => const StatusTag('En service', LucideIcons.truck, Tone.blue),
          false => const StatusTag('Pause', LucideIcons.pause, Tone.gold),
          null when service.hasValue => const StatusTag('Hors service', LucideIcons.moon, Tone.neutral),
          // Pas encore lu, ou bureau injoignable : ne rien affirmer
          null => const StatusTag('En attente du bureau', LucideIcons.clock, Tone.neutral),
        },
        ...switch (gps) {
          GpsStatus.off => const [],
          GpsStatus.searching => const [StatusTag('Recherche GPS', LucideIcons.locate, Tone.neutral)],
          GpsStatus.active => const [StatusTag('GPS actif', LucideIcons.locateFixed, Tone.green)],
          GpsStatus.lost => const [StatusTag('GPS coupé', LucideIcons.locateOff, Tone.red)],
        },
        ])),
        const _MessagesButton(),
      ]),
    );
  }
}

/// Messages du bureau, accessibles depuis tous les onglets, avec le nombre à lire.
class _MessagesButton extends ConsumerWidget {
  const _MessagesButton();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref.watch(unreadProvider).length;
    return IconButton(
      onPressed: () => context.push('/messages'),
      tooltip: unread == 0 ? 'Messages du bureau' : 'Messages du bureau, $unread à lire',
      constraints: const BoxConstraints(minWidth: 56, minHeight: 56),
      icon: Badge.count(count: unread, isLabelVisible: unread > 0, backgroundColor: Convoi.light.red, textColor: Colors.white, child: const Icon(LucideIcons.messageSquareText, size: 26)),
    );
  }
}

/// Rappel sur tous les onglets tant que le bureau n'a pas clos le SOS.
class _SosNotice extends ConsumerWidget {
  const _SosNotice();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sos = ref.watch(sosProvider).value;
    if (ref.watch(sosCallProvider) != null) return const SosPending();
    if (sos == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 0),
      child: Notice(
        sos.taken ? 'SOS ${sos.nature.label} : pris en charge par le bureau' : 'SOS ${sos.nature.label} envoyé à ${hour(sos.sentAt)}',
        tone: NoticeTone.red, icon: LucideIcons.siren, onTap: () => openSos(ref, follow: true),
      ),
    );
  }
}

/// Au-delà de 10 km/h : statut, prochaine destination (chargement, puis livraison), heure, étape suivante et SOS. Rien d'autre :
/// l'écran couvre toute l'application, donc ni saisie ni photo tant que le camion roule.
class DrivingScreen extends ConsumerWidget {
  const DrivingScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final mission = nextMission(ref.watch(missionsProvider).value ?? const []);
    final next = mission?.next;
    return CoverScreen(child: Scaffold(
      body: SafeArea(
        // Texte très grand ou petit écran : l'information défile au lieu de déborder
        child: LayoutBuilder(
          builder: (context, box) => SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: box.maxHeight),
              child: Center(
                child: Padding(
                  padding: const EdgeInsets.all(32),
                  child: Column(mainAxisSize: MainAxisSize.min, children: [
                    const StatusTag('En service', LucideIcons.truck, Tone.blue),
                    const OfflineBanner(),
                    const SizedBox(height: 32),
                    if (mission != null) ...[
                      Text(mission.toLoad ? 'Chargement' : 'Livraison', style: text.titleLarge!.copyWith(fontSize: 24), textAlign: TextAlign.center),
                      const SizedBox(height: 4),
                      Text(mission.toLoad ? mission.pickupCity : mission.deliveryCity, style: text.headlineMedium!.copyWith(fontSize: 44), textAlign: TextAlign.center),
                      const SizedBox(height: 8),
                      Text(mission.toLoad ? mission.pickupAddress : mission.deliveryAddress, style: text.titleLarge!.copyWith(fontSize: 24), textAlign: TextAlign.center),
                      const SizedBox(height: 12),
                      Text(hour(mission.toLoad ? mission.pickupAt : mission.deliveryAt), style: text.headlineMedium!.copyWith(fontSize: 40), textAlign: TextAlign.center),
                      if (next != null && next != MissionStep.start) ...[
                        const SizedBox(height: 24),
                        Text('Ensuite : ${next.button}', style: text.titleLarge!.copyWith(fontSize: 24), textAlign: TextAlign.center),
                      ],
                      const SizedBox(height: 32),
                    ],
                    if (ref.watch(unreadProvider).isNotEmpty) ...[
                      const Notice("Nouveau message, lisible à l'arrêt", icon: LucideIcons.messageSquareText),
                      const SizedBox(height: 32),
                    ],
                    Text("L'application revient à l'arrêt.", style: text.bodyLarge, textAlign: TextAlign.center),
                    const SizedBox(height: 32),
                    const SosButton(size: 112),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    ));
  }
}
