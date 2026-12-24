import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app_name.dart';
import '../biometrics.dart';
import '../clock.dart';
import '../data.dart';
import '../session.dart';
import '../widgets.dart';

/// Surveille l'inactivité et le retour d'arrière-plan : au bout de 5 minutes, la session déjà enregistrée
/// se reverrouille (si l'option est active). Jamais pendant un service ni un SOS : le suivi GPS ne s'interrompt pas.
class LockWatcher extends ConsumerStatefulWidget {
  const LockWatcher({super.key, required this.child});
  final Widget child;

  @override
  ConsumerState<LockWatcher> createState() => _LockWatcherState();
}

class _LockWatcherState extends ConsumerState<LockWatcher> with WidgetsBindingObserver {
  Timer? _idle;
  DateTime? _leftAt;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _idle?.cancel();
    super.dispose();
  }

  bool get _exempt => ref.read(dutyProvider).value != null || ref.read(sosOpenProvider);

  void _lockIfAllowed() {
    if (!_exempt) ref.read(sessionProvider.notifier).lock();
  }

  /// Chaque toucher repousse l'échéance ; sans l'option, aucun minuteur n'existe.
  void _touched() {
    final armed = ref.read(sessionProvider).value?.biometric ?? false;
    _idle?.cancel();
    _idle = armed ? Timer(ref.read(lockDelayProvider), _lockIfAllowed) : null;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final now = ref.read(clockProvider);
    if (state == AppLifecycleState.paused) _leftAt = now();
    if (state == AppLifecycleState.resumed) {
      final left = _leftAt;
      _leftAt = null;
      if (left != null && now().difference(left) >= ref.read(lockDelayProvider)) _lockIfAllowed();
      _touched();
    }
  }

  @override
  Widget build(BuildContext context) {
    // Option activée ou coupée : le minuteur suit
    ref.listen(sessionProvider.select((s) => s.value?.biometric ?? false), (_, _) => _touched());
    return Listener(behavior: HitTestBehavior.translucent, onPointerDown: (_) => _touched(), child: widget.child);
  }
}

/// Recouvre l'application tant que l'empreinte ou le visage n'est pas reconnu.
/// Refus, annulation ou échec : retour à la connexion par mot de passe, sans rien bloquer.
class LockScreen extends ConsumerStatefulWidget {
  const LockScreen({super.key});

  @override
  ConsumerState<LockScreen> createState() => _LockScreenState();
}

class _LockScreenState extends ConsumerState<LockScreen> {
  bool _asking = false;

  @override
  void initState() {
    super.initState();
    // La fenêtre du système s'ouvre seule, dès que l'écran est affiché
    WidgetsBinding.instance.addPostFrameCallback((_) => _ask());
  }

  Future<void> _ask() async {
    if (_asking) return;
    setState(() => _asking = true);
    final session = ref.read(sessionProvider.notifier);
    final known = await ref.read(biometricServiceProvider).authenticate('Déverrouiller $appName');
    if (!mounted) return;
    setState(() => _asking = false);
    known ? session.unlock() : await session.passwordInstead();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Image.asset(dark ? 'assets/logo-convoi-blanc.png' : 'assets/logo-convoi.png', width: 180, height: 80, fit: BoxFit.contain),
                const SizedBox(height: 32),
                Text('Application verrouillée', style: text.headlineSmall, textAlign: TextAlign.center),
                const SizedBox(height: 8),
                Text("Posez votre doigt ou regardez l'écran pour continuer.", style: text.bodyLarge, textAlign: TextAlign.center),
                const SizedBox(height: 24),
                ActionButton('Déverrouiller', pending: _asking, onPressed: _ask),
                const SizedBox(height: 12),
                TextButton.icon(onPressed: _asking ? null : () => ref.read(sessionProvider.notifier).passwordInstead(), icon: const Icon(LucideIcons.keyRound), label: const Text('Utiliser mon mot de passe')),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
