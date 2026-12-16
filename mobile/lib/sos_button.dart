import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'data.dart';
import 'main.dart';
import 'theme.dart';
import 'widgets.dart';

/// Ouvre l'écran SOS, une seule fois, même par-dessus l'écran réduit de conduite.
Future<void> openSos(BuildContext context, WidgetRef ref) async {
  final open = ref.read(sosOpenProvider.notifier);
  final router = ref.read(routerProvider);
  if (ref.read(sosOpenProvider)) return;
  open.set(true);
  await router.push('/sos');
  open.set(false);
}

/// Bouton SOS rouge et rond : appui long d'une seconde (un anneau se remplit), puis vibration.
class SosButton extends ConsumerStatefulWidget {
  const SosButton({super.key, this.size = 56});
  final double size;

  @override
  ConsumerState<SosButton> createState() => _SosButtonState();
}

class _SosButtonState extends ConsumerState<SosButton> with SingleTickerProviderStateMixin {
  static const _hold = Duration(seconds: 1);
  late final _progress = AnimationController(vsync: this, duration: _hold);

  @override
  void dispose() {
    _progress.dispose();
    super.dispose();
  }

  void _fire() {
    _progress.reset();
    HapticFeedback.vibrate();
    openSos(context, ref);
  }

  void _tooShort() {
    _progress.reset();
    say(context, 'SOS : gardez le doigt appuyé une seconde.', error: true);
  }

  @override
  Widget build(BuildContext context) => Semantics(
        button: true, label: "SOS, appui long d'une seconde", onLongPress: _fire,
        child: ExcludeSemantics(
          child: RawGestureDetector(
            behavior: HitTestBehavior.opaque,
            gestures: {
              LongPressGestureRecognizer: GestureRecognizerFactoryWithHandlers<LongPressGestureRecognizer>(
                () => LongPressGestureRecognizer(duration: _hold),
                (press) => press
                  ..onLongPressDown = ((_) => _progress.forward(from: 0))
                  ..onLongPressCancel = _tooShort
                  ..onLongPressStart = (_) => _fire(),
              ),
            },
            child: SizedBox.square(
              dimension: widget.size,
              child: Stack(fit: StackFit.expand, children: [
                DecoratedBox(
                  decoration: BoxDecoration(shape: BoxShape.circle, color: Convoi.light.red),
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(LucideIcons.siren, size: widget.size * 0.36, color: Colors.white),
                    Text('SOS', style: TextStyle(fontFamily: 'Inter', fontSize: widget.size * 0.24, height: 1.1, fontWeight: FontWeight.w700, color: Colors.white), textScaler: TextScaler.noScaling),
                  ]),
                ),
                Padding(
                  padding: const EdgeInsets.all(2),
                  child: AnimatedBuilder(
                    animation: _progress,
                    builder: (_, _) => CircularProgressIndicator(value: _progress.value, strokeWidth: 4, color: Colors.white, backgroundColor: Colors.transparent),
                  ),
                ),
              ]),
            ),
          ),
        ),
      );
}
