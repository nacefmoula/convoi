import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../data.dart';
import '../format.dart';
import '../theme.dart';
import '../tracking.dart';
import '../widgets.dart';

/// Onglets en bas sur téléphone, rail à gauche sur tablette en paysage. L'état du service reste visible en haut.
class Shell extends StatelessWidget {
  const Shell(this.tabs, {super.key});
  final StatefulNavigationShell tabs;

  static const _items = [
    (LucideIcons.house, 'Accueil'),
    (LucideIcons.route, 'Missions'),
    (LucideIcons.fileText, 'Lettres'),
    (LucideIcons.user, 'Profil'),
  ];

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final size = MediaQuery.sizeOf(context);
    final wide = size.width > size.height && size.width >= 700;
    void go(int index) => tabs.goBranch(index, initialLocation: index == tabs.currentIndex);
    final body = Column(children: [
      const _ServiceBar(),
      Expanded(child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 720), child: tabs))),
    ]);
    return Scaffold(
      body: SafeArea(
        child: wide
            ? Row(children: [
                NavigationRail(
                  backgroundColor: c.card, labelType: NavigationRailLabelType.all, indicatorColor: c.blueSoft, minWidth: 96,
                  selectedIndex: tabs.currentIndex, onDestinationSelected: go,
                  destinations: [for (final (icon, label) in _items) NavigationRailDestination(icon: Icon(icon), label: Text(label), padding: const EdgeInsets.symmetric(vertical: 8))],
                ),
                Expanded(child: body),
              ])
            : body,
      ),
      bottomNavigationBar: wide
          ? null
          : NavigationBar(
              backgroundColor: c.card, indicatorColor: c.blueSoft,
              selectedIndex: tabs.currentIndex, onDestinationSelected: go,
              destinations: [for (final (icon, label) in _items) NavigationDestination(icon: Icon(icon), label: label)],
            ),
    );
  }
}

/// Service et GPS, toujours visibles.
class _ServiceBar extends ConsumerWidget {
  const _ServiceBar();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final duty = ref.watch(dutyProvider).value;
    final gps = ref.watch(gpsProvider.select((g) => g.status));
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 10),
      decoration: BoxDecoration(color: Convoi.of(context).card, border: Border(bottom: BorderSide(color: Convoi.of(context).line))),
      child: Wrap(spacing: 8, runSpacing: 8, children: [
        switch (duty?.active) {
          true => const StatusTag('En service', LucideIcons.truck, Tone.blue),
          false => const StatusTag('Pause', LucideIcons.pause, Tone.gold),
          null => const StatusTag('Hors service', LucideIcons.moon, Tone.neutral),
        },
        ...switch (gps) {
          GpsStatus.off => const [],
          GpsStatus.searching => const [StatusTag('Recherche GPS', LucideIcons.locate, Tone.neutral)],
          GpsStatus.active => const [StatusTag('GPS actif', LucideIcons.locateFixed, Tone.green)],
          GpsStatus.lost => const [StatusTag('GPS coupé', LucideIcons.locateOff, Tone.red)],
        },
      ]),
    );
  }
}

/// Au-delà de 10 km/h : statut, destination, heure. Rien d'autre.
class DrivingScreen extends ConsumerWidget {
  const DrivingScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final mission = nextMission(ref.watch(missionsProvider).value ?? const []);
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const StatusTag('En service', LucideIcons.truck, Tone.blue),
              const SizedBox(height: 40),
              if (mission != null) ...[
                Text(mission.deliveryCity, style: text.headlineMedium!.copyWith(fontSize: 44), textAlign: TextAlign.center),
                const SizedBox(height: 12),
                Text(hour(mission.deliveryAt), style: text.headlineMedium!.copyWith(fontSize: 40), textAlign: TextAlign.center),
                const SizedBox(height: 40),
              ],
              Text("L'application revient à l'arrêt.", style: text.bodyLarge, textAlign: TextAlign.center),
            ]),
          ),
        ),
      ),
    );
  }
}
