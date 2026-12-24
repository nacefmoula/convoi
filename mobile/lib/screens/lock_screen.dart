import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../biometrics.dart';
import '../clock.dart';
import '../cover.dart';
import '../data.dart';
import '../errors.dart';
import '../main.dart';
import '../session.dart';
import '../sos_button.dart';
import '../widgets.dart';
import 'login_screens.dart';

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

/// Recouvre l'application tant que le conducteur n'est pas reconnu : empreinte, visage, ou mot de passe de son compte.
/// Un refus ne déconnecte jamais. Le SOS reste possible, avec la session du téléphone et sans rien montrer d'autre.
class LockScreen extends ConsumerStatefulWidget {
  const LockScreen({super.key});

  @override
  ConsumerState<LockScreen> createState() => _LockScreenState();
}

class _LockScreenState extends ConsumerState<LockScreen> {
  final _password = TextEditingController();

  /// Fenêtre du système ouverte ; mot de passe en cours de vérification ou déconnexion en cours.
  bool _asking = false, _pending = false;

  /// Champ du mot de passe affiché ; confirmation de déconnexion affichée.
  bool _typing = false, _leaving = false;

  /// Ce qui n'a pas marché, et quoi faire.
  String? _problem;

  @override
  void initState() {
    super.initState();
    // La fenêtre du système s'ouvre seule, dès que l'écran est affiché
    WidgetsBinding.instance.addPostFrameCallback((_) => _ask());
  }

  @override
  void dispose() {
    _password.dispose();
    super.dispose();
  }

  Future<void> _ask() async {
    if (_asking || !mounted) return;
    setState(() {
      _asking = true;
      _problem = null;
    });
    final session = ref.read(sessionProvider.notifier);
    final answer = await ref.read(biometricServiceProvider).authenticate("Déverrouiller l'application");
    if (!mounted) return;
    if (answer == Recognition.yes) return session.unlock();
    setState(() {
      _asking = false;
      if (answer == Recognition.password) _typing = true;
      _problem = switch (answer) {
        Recognition.tooMany => "Trop d'essais : le téléphone bloque l'empreinte et le visage un moment. Utilisez votre mot de passe.",
        Recognition.password => null,
        _ => 'Empreinte ou visage non reconnu. Réessayez, ou utilisez votre mot de passe.',
      };
    });
  }

  Future<void> _open() async {
    if (_pending) return;
    if (_password.text.isEmpty) return setState(() => _problem = 'Saisissez votre mot de passe.');
    await _try(() => ref.read(sessionProvider.notifier).unlockWithPassword(_password.text));
  }

  Future<void> _leave() => _try(() async {
        final session = ref.read(sessionProvider.notifier);
        if (await logoutBlocker(ref) case final blocker?) throw ApiException(blocker, status: 409);
        await session.logout();
      });

  Future<void> _try(Future<void> Function() action) async {
    setState(() {
      _pending = true;
      _problem = null;
    });
    String? problem;
    try {
      await action();
    } catch (error) {
      problem = switch (error) {
        ApiException(status: 401) => 'Mot de passe incorrect. En cas de doute, appelez le bureau.',
        ApiException(offline: true, :final message) => "$message Sans réseau, seuls l'empreinte et le visage ouvrent l'application.",
        _ => humanError(error),
      };
    }
    if (!mounted) return;
    setState(() {
      _pending = _leaving = false;
      _problem = problem;
    });
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    const gap = SizedBox(height: 12);
    return CoverScreen(
      // Hors du navigateur : le champ de saisie et les bulles d'aide ont besoin de leur propre calque
      child: Overlay.wrap(
        child: Scaffold(
          body: SafeArea(
            child: Column(children: [
              const Padding(padding: EdgeInsets.fromLTRB(24, 8, 16, 0), child: Align(alignment: Alignment.centerRight, child: SosButton())),
              Expanded(
                child: Center(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(24),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 420),
                      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Image.asset(dark ? 'assets/logo-convoi-blanc.png' : 'assets/logo-convoi.png', width: 180, height: 80, fit: BoxFit.contain, excludeFromSemantics: true),
                        const SizedBox(height: 32),
                        Text('Application verrouillée', style: text.headlineSmall, textAlign: TextAlign.center),
                        const SizedBox(height: 8),
                        Text("Posez votre doigt ou regardez l'écran pour continuer. En cas d'urgence, le SOS marche sans déverrouiller.", style: text.bodyLarge, textAlign: TextAlign.center),
                        const SizedBox(height: 24),
                        if (_problem case final problem?) ...[Semantics(liveRegion: true, child: Notice(problem)), gap],
                        // Un seul bouton bleu à la fois : le mot de passe, une fois son champ ouvert
                        if (_typing)
                          OutlinedButton(onPressed: _asking ? null : _ask, child: const Text('Réessayer'))
                        else
                          ActionButton(_problem == null ? 'Déverrouiller' : 'Réessayer', pending: _asking, onPressed: _ask),
                        gap,
                        if (_typing) ...[
                          PasswordField(controller: _password, label: 'Mot de passe de votre compte', onSubmitted: _open),
                          gap,
                          ActionButton('Ouvrir avec le mot de passe', pending: _pending && !_leaving, onPressed: _open),
                        ] else
                          OutlinedButton.icon(onPressed: () => setState(() => _typing = true), icon: const Icon(LucideIcons.keyRound), label: const Text('Utiliser le mot de passe', textAlign: TextAlign.center)),
                        gap,
                        if (_leaving) ...[
                          const Text('Déconnecter le compte de ce téléphone ? Il faudra une adresse e-mail et un mot de passe pour se reconnecter.', textAlign: TextAlign.center),
                          gap,
                          OutlinedButton(onPressed: _pending ? null : _leave, child: const Text('Déconnecter')),
                          TextButton(onPressed: _pending ? null : () => setState(() => _leaving = false), child: const Text('Annuler')),
                        ] else
                          TextButton(onPressed: _pending ? null : () => setState(() => _leaving = true), child: const Text('Changer de compte')),
                      ]),
                    ),
                  ),
                ),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}
