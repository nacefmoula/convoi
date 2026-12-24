import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'feel.dart';
import 'main.dart';
import 'sos.dart';
import 'theme.dart';
import 'widgets.dart';

/// Ouvre l'écran SOS, une seule fois, même par-dessus l'écran réduit de conduite. [follow] : pour suivre celui déjà envoyé.
void openSos(WidgetRef ref, {bool follow = false}) {
  if (!ref.read(sosOpenProvider)) unawaited(ref.read(routerProvider).push(follow ? '/sos?suivi=oui' : '/sos'));
}

/// Quitte un écran dont l'envoi est fini. Si le conducteur a ouvert le SOS pendant l'attente, seulement quand il l'a refermé :
/// changer d'écran fermerait le SOS à la place.
void whenSosClosed(BuildContext context, WidgetRef ref, VoidCallback leave) {
  if (!ref.read(sosOpenProvider)) return leave();
  late final ProviderSubscription<bool> waiting;
  waiting = ref.listenManual(sosOpenProvider, (_, open) {
    if (open) return;
    waiting.close();
    WidgetsBinding.instance.addPostFrameCallback((_) => context.mounted ? leave() : null);
  });
}

/// SOS que le bureau n'a pas encore reçu : rappelé sur l'accueil et sur les formulaires. Rien s'il n'y en a pas.
class SosPending extends ConsumerWidget {
  const SosPending({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final call = ref.watch(sosCallProvider);
    if (call == null) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 12, 24, 0),
      child: Notice('SOS ${call.nature.label} pas encore envoyé. Danger immédiat : appelez le 112.', tone: NoticeTone.red, icon: LucideIcons.siren, onTap: () => openSos(ref)),
    );
  }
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
    Feel.sos();
    openSos(ref);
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
