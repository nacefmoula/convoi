import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../data.dart';
import '../format.dart';
import '../messages.dart';
import '../sos_button.dart';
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
      const _SosNotice(),
      Expanded(child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 720), child: tabs))),
    ]);
    return Scaffold(
      body: SafeArea(
        child: wide
            ? Row(children: [
                NavigationRail(
                  backgroundColor: c.card, labelType: NavigationRailLabelType.all, indicatorColor: c.blueSoft, minWidth: 96,
                  selectedIndex: tabs.currentIndex, onDestinationSelected: go,
                  trailing: const Padding(padding: EdgeInsets.only(top: 24), child: SosButton(size: 72)),
                  destinations: [for (final (icon, label) in _items) NavigationRailDestination(icon: Icon(icon), label: Text(label), padding: const EdgeInsets.symmetric(vertical: 8))],
                ),
                Expanded(child: body),
              ])
            : body,
      ),
      bottomNavigationBar: wide
          ? null
          : ColoredBox(
              color: c.card,
              // Le SOS a sa place en bas à droite, sans recouvrir de bouton
              child: SafeArea(
                top: false,
                child: Row(children: [
                  Expanded(
                    child: NavigationBar(
                      backgroundColor: c.card, indicatorColor: c.blueSoft, elevation: 0,
                      selectedIndex: tabs.currentIndex, onDestinationSelected: go,
                      destinations: [for (final (icon, label) in _items) NavigationDestination(icon: Icon(icon), label: label)],
                    ),
                  ),
                  const Padding(padding: EdgeInsets.fromLTRB(4, 4, 12, 4), child: SosButton(size: 68)),
                ]),
              ),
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
      padding: const EdgeInsets.fromLTRB(24, 4, 12, 4),
      decoration: BoxDecoration(color: Convoi.of(context).card, border: Border(bottom: BorderSide(color: Convoi.of(context).line))),
      child: Row(children: [
        Expanded(child: Wrap(spacing: 8, runSpacing: 8, children: [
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
    if (sos == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 0),
      child: Notice(
        sos.taken ? 'SOS ${sos.nature.label} : pris en charge par le bureau' : 'SOS ${sos.nature.label} envoyé à ${hour(sos.sentAt)}',
        tone: NoticeTone.red, icon: LucideIcons.siren, onTap: () => openSos(context, ref),
      ),
    );
  }
}

/// Au-delà de 10 km/h : statut, destination, heure et SOS. Rien d'autre.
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
              if (ref.watch(unreadProvider).isNotEmpty) ...[
                const Notice("Nouveau message, lisible à l'arrêt", icon: LucideIcons.messageSquareText),
                const SizedBox(height: 40),
              ],
              Text("L'application revient à l'arrêt.", style: text.bodyLarge, textAlign: TextAlign.center),
              const SizedBox(height: 40),
              const SosButton(size: 112),
            ]),
          ),
        ),
      ),
    );
  }
}
