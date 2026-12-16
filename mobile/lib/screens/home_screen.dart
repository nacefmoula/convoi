import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../access.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// Accueil provisoire : autorisations du téléphone et aide. Le service, les missions et le SOS viendront s'y ajouter.
class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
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
    Widget card(List<Widget> children) => Container(
          margin: const EdgeInsets.only(top: 16),
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(12), border: Border.all(color: c.line)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
        );

    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640),
            child: ListView(padding: const EdgeInsets.all(24), children: [
              Text('Bonjour ${ref.watch(sessionProvider).value?.user?.firstName ?? ''}', style: text.headlineMedium),
              if (missing(Access.location)) ...[
                const SizedBox(height: 16),
                Notice('Localisation à autoriser avant de démarrer un service', icon: LucideIcons.locateOff, onTap: () => open(Access.location)),
              ],
              if (missing(Access.notifications)) ...[
                const SizedBox(height: 12),
                Notice('Notifications désactivées', icon: LucideIcons.bellOff, onTap: () => open(Access.notifications)),
              ],
              card([
                Text('Votre compte est prêt', style: text.titleLarge),
                const SizedBox(height: 8),
                const Text("Le service, les missions et les lettres de voiture arrivent dans la prochaine version de l'application."),
              ]),
              card([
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
                        _AccessLabel(item, access[item]),
                      ]),
                    ),
                  ),
              ]),
              const SizedBox(height: 24),
              OutlinedButton.icon(onPressed: session.replayTraining, icon: const Icon(LucideIcons.graduationCap), label: const Text('Revoir la formation')),
              const SizedBox(height: 12),
              TextButton.icon(onPressed: session.logout, icon: const Icon(LucideIcons.logOut), label: const Text('Me déconnecter')),
            ]),
          ),
        ),
      ),
    );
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
      AccessState.granted => (LucideIcons.check, 'Autorisé', c.success),
      AccessState.partial => (LucideIcons.triangleAlert, 'Partiel', c.goldText),
      // La caméra n'est demandée qu'au premier scan : ce n'est pas un problème
      AccessState.missing when access == Access.camera => (LucideIcons.clock, 'Au premier scan', c.ink2),
      AccessState.missing => (LucideIcons.triangleAlert, 'À autoriser', c.goldText),
    };
    return Row(children: [
      Icon(icon, size: 18, color: color),
      const SizedBox(width: 6),
      Text(label, style: Theme.of(context).textTheme.bodySmall!.copyWith(color: color, fontWeight: FontWeight.w600)),
    ]);
  }
}
