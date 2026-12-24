import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../access.dart';
import '../adaptive.dart';
import '../data.dart';
import '../feel.dart';
import '../format.dart';
import '../messages.dart';
import '../models.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// « Ma journée » : la prochaine mission en tête, puis mon service, les alertes et les messages à lire.
/// Expanded : la mission et le service à gauche, les alertes et les messages à droite.
class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    final duty = ref.watch(dutyProvider);
    final off = duty.hasValue && duty.value == null;
    final size = WindowSize.of(context);

    final today = [
      Text('Prochaine mission', style: text.titleLarge),
      const SizedBox(height: 12),
      const _NextMission(),
      const SizedBox(height: 24),
      Loaded(duty, retry: () => ref.invalidate(dutyProvider), skeleton: const SkeletonCard(lines: 2), builder: (duty) => duty == null ? const _OffDuty() : _OnDuty(duty)),
    ];
    final alerts = _alerts(context, ref);
    final hasAlerts = alerts.isNotEmpty;

    final body = size == WindowSize.expanded
        ? Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: today)),
            const SizedBox(width: 24),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text('À savoir', style: text.titleLarge),
                const SizedBox(height: 12),
                if (hasAlerts) ...alerts else const AppCard(children: [Text('Aucune alerte, aucun message à lire.')]),
              ]),
            ),
          ])
        : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [...today, if (hasAlerts) ...[const SizedBox(height: 24), ...alerts]]);

    return (size == WindowSize.expanded ? ContentMaxWidth.wide : ContentMaxWidth.new)(child: Column(children: [
      Expanded(
        child: RefreshIndicator(
          onRefresh: () async {
            ref..invalidate(dutyProvider)..invalidate(checksProvider)..invalidate(missionsProvider);
            await ref.read(missionsProvider.future).then((_) {}, onError: (_) {});
          },
          child: ListView(padding: const EdgeInsets.all(24), children: [
            Text('Bonjour ${ref.watch(sessionProvider).value?.user?.firstName ?? ''}', style: text.headlineMedium),
            const SizedBox(height: 16),
            body,
          ]),
        ),
      ),
      if (off)
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
          child: FilledButton(onPressed: () => context.push('/service'), child: const Text('Démarrer mon service')),
        ),
    ]));
  }

  /// Autorisations manquantes, documents à renouveler, puis messages non lus. Vide si tout va bien.
  List<Widget> _alerts(BuildContext context, WidgetRef ref) {
    final access = ref.watch(accessProvider).value ?? const {};
    final expired = [
      for (final d in ref.watch(checksProvider).value?.documents ?? const <DocumentCheck>[]) if (d.status == 'EXPIRED' || d.status == 'MISSING') d.label,
    ];
    final unread = ref.watch(unreadProvider).length;

    Future<void> open(Access item) async {
      await context.push('/autorisation/${item.index}');
      if (context.mounted) ref.invalidate(accessProvider);
    }

    bool missing(Access item) => access[item] != null && access[item] != AccessState.granted;

    final notices = <Widget>[
      if (missing(Access.location))
        Notice(
          access[Access.location] == AccessState.partial ? 'Localisation à passer sur « Toujours autoriser »' : 'Localisation à autoriser avant de démarrer un service',
          icon: LucideIcons.locateOff, onTap: () => open(Access.location),
        ),
      if (missing(Access.notifications)) Notice('Notifications désactivées', icon: LucideIcons.bellOff, onTap: () => open(Access.notifications)),
      if (expired.isNotEmpty) Notice('${expired.join(', ')} : à renouveler. Contactez le bureau.', tone: NoticeTone.red, onTap: () => context.go('/profil')),
      if (unread > 0) Notice(unread == 1 ? '1 message du bureau à lire' : '$unread messages du bureau à lire', icon: LucideIcons.messageSquareText, onTap: () => context.push('/messages')),
    ];
    return [for (final (i, notice) in notices.indexed) ...[if (i > 0) const SizedBox(height: 12), notice]];
  }
}

/// La mission en cours, sinon la prochaine prévue.
class _NextMission extends ConsumerWidget {
  const _NextMission();

  @override
  Widget build(BuildContext context, WidgetRef ref) => Loaded(ref.watch(missionsProvider), retry: () => ref.invalidate(missionsProvider), skeleton: const SkeletonCard(), builder: (missions) {
        final mission = nextMission(missions);
        if (mission == null) return const AppCard(children: [Text('Aucune mission prévue. Le bureau vous enverra la prochaine ici.')]);
        return MissionCard(mission, onTap: () => context.push('/mission/${mission.id}'));
      });
}

class _OffDuty extends ConsumerWidget {
  const _OffDuty();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final assignment = ref.watch(checksProvider).value?.assignment;
    return AppCard(children: [
      Text('Mon service', style: Theme.of(context).textTheme.titleLarge),
      const SizedBox(height: 8),
      Text(assignment == null
          ? "Vous n'êtes pas en service : votre position n'est pas suivie."
          : 'Camion ${assignment.truck.code}${assignment.trailer == null ? '' : ' · Remorque ${assignment.trailer!.code}'}'),
    ]);
  }
}

class _OnDuty extends ConsumerStatefulWidget {
  const _OnDuty(this.duty);
  final Duty duty;

  @override
  ConsumerState<_OnDuty> createState() => _OnDutyState();
}

class _OnDutyState extends ConsumerState<_OnDuty> {
  late final Timer _clock;
  Timer? _guard;
  bool _pending = false;

  /// « Reprendre » prend aussitôt la place de « Pause » : pendant une seconde, un double toucher ne doit pas faire les deux.
  bool _guarded = false;

  @override
  void initState() {
    super.initState();
    _clock = Timer.periodic(const Duration(seconds: 30), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _clock.cancel();
    _guard?.cancel();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action, String done, {bool strong = false}) async {
    if (_pending) return;
    setState(() => _pending = true);
    final ok = await attempt(context, action);
    if (!mounted) return;
    setState(() {
      _pending = false;
      _guarded = ok;
    });
    if (!ok) return;
    _guard?.cancel();
    _guard = Timer(const Duration(seconds: 1), () => setState(() => _guarded = false));
    // Fin de service : retour marqué ; pause et reprise : léger
    strong ? Feel.strong() : Feel.light();
    say(context, done);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final duty = widget.duty, controller = ref.read(dutyProvider.notifier);
    final compact = OutlinedButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8), minimumSize: const Size(0, 64));

    Future<void> end() async {
      if (await confirm(context, title: 'Terminer votre service ?', message: 'Le suivi de votre position s\'arrête tout de suite.', yes: 'Terminer') && mounted) {
        await _run(controller.end, 'Service terminé', strong: true);
      }
    }

    return Column(children: [
      AppCard(children: [
        Row(children: [
          Expanded(child: Text('Mon service', style: text.titleLarge)),
          Text(lasted(DateTime.now().difference(duty.startedAt)), style: text.titleLarge),
        ]),
        const SizedBox(height: 8),
        Text('Camion ${duty.truck.code} · ${duty.truck.plate}'),
        if (duty.trailer case final trailer?) Text('Remorque ${trailer.code} · ${trailer.plate}'),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(
            child: duty.active
                ? OutlinedButton.icon(style: compact, onPressed: _pending || _guarded ? null : () => _run(controller.pause, 'Pause : suivi suspendu'), icon: const Icon(LucideIcons.pause), label: const Text('Pause'))
                : FilledButton.icon(style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8), minimumSize: const Size(0, 64)), onPressed: _pending || _guarded ? null : () => _run(controller.resume, 'Service repris'), icon: const Icon(LucideIcons.play), label: const Text('Reprendre')),
          ),
          const SizedBox(width: 12),
          Expanded(child: OutlinedButton.icon(style: compact, onPressed: _pending ? null : end, icon: const Icon(LucideIcons.square), label: const Text('Terminer'))),
        ]),
        if (duty.thisDevice) ...[
          const SizedBox(height: 12),
          Text(
            duty.active
                ? "Ne fermez pas l'application : le suivi s'arrêterait. Écran éteint, il continue."
                : "En pause : votre position n'est pas relevée.",
            style: text.bodySmall,
          ),
        ],
      ]),
      const SizedBox(height: 12),
      OutlinedButton.icon(onPressed: () => context.push('/panne'), icon: const Icon(LucideIcons.wrench), label: const Text('Déclarer une panne')),
      if (!duty.thisDevice) ...[
        const SizedBox(height: 12),
        const Notice("Service démarré sur un autre appareil : c'est lui qui envoie votre position.", icon: LucideIcons.smartphone),
      ],
    ]);
  }
}

/// Mission en résumé : trajet, client, heures et statut.
class MissionCard extends StatelessWidget {
  const MissionCard(this.mission, {super.key, required this.onTap, this.selected = false});
  final Mission mission;
  final VoidCallback onTap;

  /// Liste-détail : la mission affichée à droite.
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final going = mission.status == MissionStatus.inProgress;
    return AppCard(onTap: onTap, selected: selected, children: [
      Wrap(spacing: 12, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [Text(mission.route, style: text.titleLarge), StatusTag.mission(mission.status)]),
      const SizedBox(height: 8),
      Text(mission.client),
      const SizedBox(height: 4),
      Text(
        switch (mission.status) {
          MissionStatus.delivered => 'Livrée ${moment(mission.deliveredAt ?? mission.deliveryAt)}',
          _ when going && !mission.toLoad => 'Livraison ${moment(mission.deliveryAt)}',
          _ => 'Chargement ${moment(mission.pickupAt)}',
        },
        style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600, color: Convoi.of(context).ink),
      ),
    ]);
  }
}
