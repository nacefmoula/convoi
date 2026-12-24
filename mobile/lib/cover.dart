import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'main.dart';

/// Écran posé par-dessus l'application, hors du navigateur : message, écran réduit de conduite, verrou.
/// L'écran caché dessous n'est ni lu à voix haute par le téléphone, ni atteint par la touche Retour.
class CoverScreen extends ConsumerStatefulWidget {
  const CoverScreen({super.key, this.onBack, required this.child});

  /// Touche Retour ; sans effet par défaut.
  final VoidCallback? onBack;
  final Widget child;

  @override
  ConsumerState<CoverScreen> createState() => _CoverScreenState();
}

class _CoverScreenState extends ConsumerState<CoverScreen> {
  late final ChildBackButtonDispatcher _back;

  @override
  void initState() {
    super.initState();
    _back = ref.read(routerProvider).backButtonDispatcher.createChildBackButtonDispatcher()
      ..addCallback(_onBack)
      ..takePriority();
  }

  @override
  void dispose() {
    _back.removeCallback(_onBack);
    super.dispose();
  }

  Future<bool> _onBack() async {
    widget.onBack?.call();
    return true;
  }

  @override
  Widget build(BuildContext context) => BlockSemantics(child: widget.child);
}
