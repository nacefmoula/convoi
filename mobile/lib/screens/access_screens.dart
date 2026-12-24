import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../access.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// Première ouverture : une autorisation par écran. Celles déjà données sont sautées.
class FirstAccessScreen extends ConsumerStatefulWidget {
  const FirstAccessScreen({super.key});

  @override
  ConsumerState<FirstAccessScreen> createState() => _FirstAccessScreenState();
}

class _FirstAccessScreenState extends ConsumerState<FirstAccessScreen> {
  Access? _current;

  @override
  void initState() {
    super.initState();
    unawaited(_advance(0));
  }

  Future<void> _advance(int from) async {
    final service = ref.read(accessServiceProvider);
    for (final access in Access.firstRun.skip(from)) {
      if (await service.status(access) == AccessState.granted) continue;
      if (mounted) setState(() => _current = access);
      return;
    }
    if (mounted) await ref.read(sessionProvider.notifier).finishAccess();
  }

  @override
  Widget build(BuildContext context) {
    final current = _current;
    if (current == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    return AccessPage(key: ValueKey(current), access: current, onDone: () => _advance(Access.firstRun.indexOf(current) + 1));
  }
}

/// Explique une autorisation, la demande, puis guide vers les réglages si elle est refusée.
class AccessPage extends ConsumerStatefulWidget {
  const AccessPage({super.key, required this.access, required this.onDone});
  final Access access;
  final VoidCallback onDone;

  @override
  ConsumerState<AccessPage> createState() => _AccessPageState();
}

class _AccessPageState extends ConsumerState<AccessPage> {
  AccessState? _answer;
  bool _pending = false;
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    // Retour des réglages du téléphone : l'autorisation a pu être donnée
    _lifecycle = AppLifecycleListener(onResume: () async {
      if (_answer != null && !_pending) _receive(await ref.read(accessServiceProvider).status(widget.access));
    });
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  void _receive(AccessState answer) {
    if (!mounted) return;
    if (answer == AccessState.granted) return widget.onDone();
    setState(() { _answer = answer; _pending = false; });
  }

  Future<void> _request() async {
    setState(() => _pending = true);
    _receive(await ref.read(accessServiceProvider).request(widget.access));
  }

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    final access = widget.access;
    final refused = _answer != null;
    return TaskPage(
      picture: RoundIcon(access.icon, size: 160, color: refused ? c.goldText : null, background: refused ? c.goldSoft : null),
      content: Column(children: [
        Text(access.title, style: text.headlineMedium, textAlign: TextAlign.center),
        const SizedBox(height: 16),
        if (!refused) ...[
          Text(access.why, textAlign: TextAlign.center),
          if (access.hint != null) ...[const SizedBox(height: 16), Text(access.hint!, style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600), textAlign: TextAlign.center)],
        ] else ...[
          Notice(_answer == AccessState.partial
              ? "La position est autorisée seulement quand l'application est ouverte. Écran éteint, le bureau ne vous verrait plus."
              : access.refused),
          const SizedBox(height: 16),
          Text('Pour changer d\'avis :\n${access.path}', textAlign: TextAlign.center),
        ],
      ]),
      actions: refused
          ? [
              FilledButton(onPressed: ref.read(accessServiceProvider).openSettings, child: const Text('Ouvrir les réglages')),
              OutlinedButton(onPressed: widget.onDone, child: const Text('Continuer sans')),
            ]
          : [ActionButton(access.action, onPressed: _request, pending: _pending)],
    );
  }
}
