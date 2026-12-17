import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

/// Retour haptique : léger sur une validation, marqué sur le SOS et la fin de service (DESIGN_PREMIUM.md § 3).
/// « Réduire les animations » ne le coupe pas : une vibration n'est pas une animation.
abstract final class Feel {
  /// Service démarré, étape de mission, lettre de voiture envoyée.
  static void light() => HapticFeedback.lightImpact();

  /// Fin de service.
  static void strong() => HapticFeedback.heavyImpact();

  /// SOS déclenché : la vibration la plus longue.
  static void sos() => HapticFeedback.vibrate();
}

/// Durée d'une animation d'interface (150 à 250 ms) ; nulle si « réduire les animations » est actif.
Duration motion(
  BuildContext context, [
  Duration normal = const Duration(milliseconds: 200),
]) => MediaQuery.disableAnimationsOf(context) ? Duration.zero : normal;

/// Entrée en fondu avec un léger glissement (200 ms). Sans animation, le contenu est là tout de suite.
class Appear extends StatefulWidget {
  const Appear({super.key, required this.child, this.animate = true});
  final Widget child;

  /// Faux : déjà là avant l'écran (rien à animer).
  final bool animate;

  @override
  State<Appear> createState() => _AppearState();
}

class _AppearState extends State<Appear> with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 200),
  );
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (!widget.animate || MediaQuery.disableAnimationsOf(context)) {
      _controller.value = 1;
    } else {
      _controller.forward();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final curve = CurvedAnimation(
      parent: _controller,
      curve: Curves.easeOutCubic,
    );
    return FadeTransition(
      opacity: curve,
      child: SlideTransition(
        position: Tween(
          begin: const Offset(0, .25),
          end: Offset.zero,
        ).animate(curve),
        child: widget.child,
      ),
    );
  }
}
