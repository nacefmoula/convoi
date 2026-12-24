import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../theme.dart';
import '../sos_button.dart';
import '../widgets.dart';

/// Après la livraison : coche animée, résumé, heure. Revient seul à « Ma journée » au bout de 5 s ;
/// un toucher annule ce retour, et le bouton « Prochaine mission » marche toujours. Avec un lecteur d'écran, aucun retour
/// automatique : l'écran partirait au milieu de la phrase.
class DeliveredScreen extends ConsumerStatefulWidget {
  const DeliveredScreen(this.id, {super.key});
  final String id;

  /// Délai avant le retour automatique.
  static const wait = Duration(seconds: 5);

  @override
  ConsumerState<DeliveredScreen> createState() => _DeliveredScreenState();
}

class _DeliveredScreenState extends ConsumerState<DeliveredScreen> {
  Timer? _auto;
  bool _stays = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.accessibleNavigationOf(context)) {
      _auto?.cancel();
      _stays = true;
    } else if (!_stays) {
      _auto ??= Timer(DeliveredScreen.wait, _next);
    }
  }

  @override
  void dispose() {
    _auto?.cancel();
    super.dispose();
  }

  void _next() {
    _auto?.cancel();
    if (mounted) whenSosClosed(context, ref, () => context.go('/'));
  }

  /// Un toucher n'importe où : le conducteur lit, il reste.
  void _touched() {
    if (_stays) return;
    _auto?.cancel();
    setState(() => _stays = true);
  }

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    final missions = ref.watch(missionsProvider).value ?? const <Mission>[];
    final mission = missions.where((m) => m.id == widget.id).firstOrNull;
    final next = nextMission(missions.where((m) => m.id != widget.id).toList());

    return Listener(
      behavior: HitTestBehavior.translucent,
      onPointerDown: (_) => _touched(),
      child: TaskPage(
        sos: true,
        picture: const _Tick(),
        content: Column(
          children: [
            Semantics(
              liveRegion: true,
              header: true,
              child: Text(
                'Mission livrée',
                style: text.headlineMedium,
                textAlign: TextAlign.center,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              mission == null
                  ? 'Bien reçu par le bureau.'
                  : 'Livrée à ${hour(mission.deliveredAt ?? DateTime.now())}',
              style: text.titleLarge!.copyWith(color: c.successText),
              textAlign: TextAlign.center,
            ),
            if (mission != null) ...[
              const SizedBox(height: 24),
              AppCard(
                children: [
                  Text(mission.reference, style: text.bodySmall),
                  Text(mission.route, style: text.titleLarge),
                  Text(mission.client),
                ],
              ),
            ],
            const SizedBox(height: 16),
            if (!MediaQuery.accessibleNavigationOf(context)) Text(
              _stays ? 'Retour automatique annulé.' : 'Retour automatique dans quelques secondes. Touchez l’écran pour rester.',
              style: text.bodySmall,
              textAlign: TextAlign.center,
            ),
          ],
        ),
        actions: [
          FilledButton(
            onPressed: _next,
            child: Text(
              next == null ? 'Retour à Ma journée' : 'Prochaine mission',
            ),
          ),
        ],
      ),
    );
  }
}

/// Coche qui se dessine dans un rond (250 ms). Dessinée d'un coup si « réduire les animations » est actif.
class _Tick extends StatefulWidget {
  const _Tick();

  @override
  State<_Tick> createState() => _TickState();
}

class _TickState extends State<_Tick> with SingleTickerProviderStateMixin {
  late final AnimationController _draw = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 250),
  );
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (MediaQuery.disableAnimationsOf(context)) {
      _draw.value = 1;
    } else {
      _draw.forward();
    }
  }

  @override
  void dispose() {
    _draw.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return Semantics(
      label: 'Livraison enregistrée',
      image: true,
      child: ExcludeSemantics(
        child: AnimatedBuilder(
          animation: _draw,
          builder: (_, _) => CustomPaint(
            size: const Size.square(120),
            painter: _TickPainter(_draw.value, c.successSoft, c.success),
          ),
        ),
      ),
    );
  }
}

class _TickPainter extends CustomPainter {
  _TickPainter(this.progress, this.fill, this.stroke);
  final double progress;
  final Color fill, stroke;

  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero), radius = size.width / 2;
    canvas.drawCircle(
      center,
      radius * Curves.easeOut.transform(progress.clamp(0, 1) * 1.0),
      Paint()..color = fill,
    );
    final path = Path()
      ..moveTo(size.width * .30, size.height * .53)
      ..lineTo(size.width * .45, size.height * .67)
      ..lineTo(size.width * .72, size.height * .37);
    final metric = path.computeMetrics().first;
    canvas.drawPath(
      metric.extractPath(
        0,
        metric.length * Curves.easeInOut.transform(progress),
      ),
      Paint()
        ..color = stroke
        ..style = PaintingStyle.stroke
        ..strokeWidth = 9
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_TickPainter old) =>
      old.progress != progress || old.fill != fill || old.stroke != stroke;
}
