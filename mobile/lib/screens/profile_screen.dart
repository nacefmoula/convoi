import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../access.dart';
import '../api.dart';
import '../adaptive.dart';
import '../biometrics.dart';
import '../data.dart';
import '../format.dart';
import '../outbox.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// Profil : papiers du conducteur, autorisations du téléphone et aide.
class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  // Retour des réglages du téléphone : relire les autorisations
  late final _lifecycle = AppLifecycleListener(onResume: () => ref.invalidate(accessProvider));

  @override
  void initState() {
    super.initState();
    _lifecycle;
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    final access = ref.watch(accessProvider).value ?? const {};
    final session = ref.read(sessionProvider.notifier);

    Future<void> open(Access item) async {
      await context.push('/autorisation/${item.index}');
      ref.invalidate(accessProvider);
    }

    bool missing(Access item) => access[item] != null && access[item] != AccessState.granted;
    final documents = ref.watch(checksProvider).value?.documents ?? const [];

    Future<void> logout() async {
      // Sans cela, le service resterait ouvert et le bureau verrait « GPS coupé »
      if (ref.read(dutyProvider).value?.thisDevice ?? false) return say(context, 'Terminez votre service avant de vous déconnecter.', error: true);
      // Une fin de service pas encore partie serait bloquée ici jusqu'à la prochaine connexion
      final outbox = ref.read(outboxProvider);
      await outbox?.flush();
      if (outbox?.lastStep case final waiting? when context.mounted) {
        return say(context, 'Votre ${waiting.step.label} de ${hour(waiting.at)} n’est pas encore arrivée au bureau. Déconnectez-vous quand le réseau sera revenu.', error: true);
      }
      await session.logout();
    }

    return ContentMaxWidth(child: ListView(padding: const EdgeInsets.all(24), children: [
      Text('Profil', style: text.headlineMedium),
      Text(ref.watch(sessionProvider).value?.user?.email ?? '', style: text.bodySmall),
      const SizedBox(height: 16),
      AppCard(children: [
        Text('Mes démarches', style: text.titleLarge),
        for (final (icon, label, path) in const [(LucideIcons.palmtree, 'Mes congés', '/conges'), (LucideIcons.receiptEuro, 'Mes notes de frais', '/frais'), (LucideIcons.wrench, 'Pannes et maintenance', '/pannes')])
          InkWell(
            onTap: () => context.push(path),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Row(children: [Icon(icon, color: c.ink2), const SizedBox(width: 12), Expanded(child: Text(label)), Icon(LucideIcons.chevronRight, color: c.ink2)]),
            ),
          ),
      ]),
      if (documents.isNotEmpty) ...[
        const SizedBox(height: 16),
        AppCard(children: [
          Text('Mes documents', style: text.titleLarge),
          for (final document in documents)
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Row(children: [
                Expanded(child: Text(document.label)),
                switch (document.status) {
                  'VALID' => const StatusTag('Valide', LucideIcons.check, Tone.green),
                  'EXPIRING' => const StatusTag('Bientôt expiré', LucideIcons.clock, Tone.gold),
                  'EXPIRED' => const StatusTag('Expiré', LucideIcons.triangleAlert, Tone.red),
                  _ => const StatusTag('Manquant', LucideIcons.triangleAlert, Tone.red),
                },
              ]),
            ),
        ]),
      ],
      const SizedBox(height: 16),
      AppCard(children: [
        Text('Autorisations du téléphone', style: text.titleLarge),
        for (final item in Access.all)
          InkWell(
            onTap: missing(item) ? () => open(item) : null,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Row(children: [
                Icon(item.icon, color: c.ink2),
                const SizedBox(width: 12),
                Expanded(child: Text(item.name)),
                Flexible(child: _AccessLabel(item, access[item])),
              ]),
            ),
          ),
      ]),
      // Proposé seulement si le téléphone a une empreinte ou un visage enregistré
      if (ref.watch(biometricAvailableProvider).value ?? false) ...[
        const SizedBox(height: 16),
        AppCard(children: [
          Text('Sécurité', style: text.titleLarge),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            secondary: Icon(LucideIcons.fingerprintPattern, color: c.ink2),
            title: const Text("Déverrouiller avec l'empreinte ou le visage"),
            subtitle: const Text("Demandé à l'ouverture et après 5 minutes sans toucher l'écran. Jamais pendant un service."),
            value: ref.watch(sessionProvider).value?.biometric ?? false,
            onChanged: (on) async {
              final done = await session.setBiometric(on);
              if (!done && context.mounted) say(context, "Empreinte ou visage non reconnu : l'option reste désactivée.", error: true);
            },
          ),
        ]),
      ],
      const SizedBox(height: 24),
      OutlinedButton.icon(onPressed: session.replayTraining, icon: const Icon(LucideIcons.graduationCap), label: const Text('Revoir la formation')),
      const SizedBox(height: 12),
      TextButton.icon(onPressed: logout, icon: const Icon(LucideIcons.logOut), label: const Text('Me déconnecter')),
      if (appVersion.isNotEmpty) Text('Version $appVersion', style: text.bodySmall, textAlign: TextAlign.center),
    ]));
  }
}

/// Couleur, icône et texte : jamais la couleur seule.
class _AccessLabel extends StatelessWidget {
  const _AccessLabel(this.access, this.state);
  final Access access;
  final AccessState? state;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final (icon, label, color) = switch (state) {
      null => (LucideIcons.clock, '…', c.ink2),
      AccessState.granted => (LucideIcons.check, 'Autorisé', c.successText),
      AccessState.partial => (LucideIcons.triangleAlert, 'Partiel', c.goldText),
      // La caméra n'est demandée qu'au premier scan : ce n'est pas un problème
      AccessState.missing when access == Access.camera => (LucideIcons.clock, 'Au premier scan', c.ink2),
      AccessState.missing => (LucideIcons.triangleAlert, 'À autoriser', c.goldText),
    };
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Icon(icon, size: 18, color: color),
      const SizedBox(width: 6),
      Flexible(child: Text(label, style: Theme.of(context).textTheme.bodySmall!.copyWith(color: color, fontWeight: FontWeight.w600))),
    ]);
  }
}
