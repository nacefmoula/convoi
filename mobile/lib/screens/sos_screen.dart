import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../photos.dart';
import '../sos.dart';
import '../theme.dart';
import '../widgets.dart';

const _icons = {
  SosNature.accident: LucideIcons.carFront,
  SosNature.aggression: LucideIcons.shieldAlert,
  SosNature.breakdown: LucideIcons.wrench,
  SosNature.illness: LucideIcons.heartPulse,
  SosNature.other: LucideIcons.circleAlert,
};

/// SOS : toucher la nature de l'urgence l'envoie tout de suite. Les photos viennent après. L'envoi lui-même vit dans `sos.dart` :
/// fermer cet écran ne l'arrête pas.
class SosScreen extends ConsumerStatefulWidget {
  const SosScreen({super.key, this.follow = false});

  /// Ouvert pour suivre le SOS déjà envoyé. Sinon, c'est un appel : le choix de l'urgence d'abord, même si un ancien SOS n'est pas clos.
  final bool follow;

  @override
  ConsumerState<SosScreen> createState() => _SosScreenState();
}

class _SosScreenState extends ConsumerState<SosScreen> {
  static const _route = '/sos';
  late bool _follow = widget.follow;
  bool _addingPhoto = false;

  /// Le conducteur choisit une autre urgence alors qu'un appel attend encore : celui-ci reste, jusqu'au nouveau choix.
  bool _choosing = false;

  @override
  void initState() {
    super.initState();
    // Photo prise juste avant qu'Android ne ferme l'application : elle part au bureau, sans rien demander
    if (ref.read(draftsProvider).claim(_route) case Draft(:final taken?, :final fields)) {
      _follow = true;
      WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? _sendPhoto(fields['sos'] as String, taken) : null);
    }
  }

  Future<void> _addPhoto(Sos sos) async {
    final photo = await takePhoto(context, ref, draft: () => Draft(route: _route, slot: 'photos', fields: {'sos': sos.id}, photos: const {}));
    if (photo != null && mounted) await _sendPhoto(sos.id, photo);
  }

  Future<void> _sendPhoto(String id, Uint8List photo) async {
    setState(() => _addingPhoto = true);
    final ok = await attempt(context, () => ref.read(sosProvider.notifier).addPhoto(id, photo));
    if (!mounted) return;
    setState(() => _addingPhoto = false);
    if (ok) say(context, 'Photo envoyée au bureau');
  }

  @override
  Widget build(BuildContext context) {
    final current = ref.watch(sosProvider).value;
    // Le bureau a vraiment reçu l'appel (et non : abandonné) : on montre sa suite
    ref.listen(sosCallProvider, (before, now) {
      if (now == null && before != null && before.requestId == ref.read(sosCallProvider.notifier).sentId) setState(() => _follow = true);
    });
    final call = ref.watch(sosCallProvider);
    if (_choosing) return _choose(current);
    if (call != null) return call.old ? _ask(call) : _waiting(call);
    return current != null && _follow ? _sent(current) : _choose(current);
  }

  void _call(SosNature nature) {
    setState(() => _choosing = false);
    unawaited(ref.read(sosCallProvider.notifier).send(nature));
  }

  void _abandon() {
    ref.read(sosCallProvider.notifier).cancel();
    context.pop();
  }

  /// SOS retrouvé longtemps après l'arrêt de l'application.
  Widget _ask(SosCall call) => TaskPage(
        picture: RoundIcon(LucideIcons.siren, size: 160, color: Colors.white, background: Convoi.light.red),
        content: Column(children: [
          Text("Toujours besoin d'aide ?", style: Theme.of(context).textTheme.headlineMedium, textAlign: TextAlign.center),
          const SizedBox(height: 16),
          Text('Votre SOS « ${call.nature.label} » du ${moment(call.at)} n\'est peut-être pas arrivé au bureau : l\'envoi a été interrompu avant sa réponse.\n\nDanger immédiat : appelez le 112.', textAlign: TextAlign.center),
        ]),
        actions: [
          ActionButton('Oui, choisir l\'urgence', onPressed: () => setState(() => _choosing = true)),
          OutlinedButton(onPressed: _abandon, child: const Text("Non, tout va bien")),
        ],
      );

  Widget _choose(Sos? current) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    return StepPage(
      title: 'SOS', sos: false,
      actions: [OutlinedButton(onPressed: () => _choosing ? setState(() => _choosing = false) : context.pop(), child: const Text('Annuler'))],
      children: [
        Text('Quelle urgence ?', style: text.headlineMedium),
        const SizedBox(height: 4),
        const Text('Touchez : votre position et l\'alerte partent tout de suite au bureau.'),
        const SizedBox(height: 16),
        if (current != null) ...[
          Notice('SOS ${current.nature.label} de ${hour(current.sentAt)} : ${current.taken ? 'pris en charge' : 'reçu'} par le bureau, pas encore clos', icon: LucideIcons.siren, onTap: () => setState(() {
            _follow = true;
            _choosing = false;
          })),
          const SizedBox(height: 16),
        ],
        for (final nature in SosNature.values) ...[
          FilledButton(
            onPressed: () => _call(nature),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(72), backgroundColor: Convoi.light.red, foregroundColor: Colors.white, alignment: Alignment.centerLeft, padding: const EdgeInsets.symmetric(horizontal: 24)),
            child: Row(children: [Icon(_icons[nature], size: 28), const SizedBox(width: 16), Expanded(child: Text(nature.label, style: const TextStyle(fontSize: 20)))]),
          ),
          const SizedBox(height: 12),
        ],
        Row(children: [Icon(LucideIcons.phone, color: c.ink2), const SizedBox(width: 12), const Expanded(child: Text('Danger immédiat : appelez le 112.'))]),
      ],
    );
  }

  Widget _waiting(SosCall call) {
    final c = Convoi.of(context);
    final failed = call.error != null;
    return TaskPage(
      // Petit écran ou texte agrandi : pas d'image, le 112 se lit sans défiler
      picture: !isTall(context, MediaQuery.sizeOf(context).height - 200)
          ? const SizedBox.shrink()
          : failed
              ? RoundIcon(LucideIcons.cloudOff, size: 160, color: c.red, background: c.redSoft)
              : SizedBox.square(dimension: 160, child: CircularProgressIndicator(strokeWidth: 10, color: c.red)),
      content: Column(children: [
        Semantics(liveRegion: true, child: Text(failed ? 'SOS pas encore envoyé' : 'Envoi du SOS…', style: Theme.of(context).textTheme.headlineMedium, textAlign: TextAlign.center)),
        const SizedBox(height: 8),
        Text('Danger immédiat : appelez le 112.', style: Theme.of(context).textTheme.titleLarge, textAlign: TextAlign.center),
        const SizedBox(height: 16),
        Text(call.nature.label, textAlign: TextAlign.center),
        if (failed) ...[const SizedBox(height: 8), Text(call.error!, textAlign: TextAlign.center)],
        const SizedBox(height: 8),
        const Text("Gardez l'application ouverte : elle réessaie toutes les 5 secondes.", textAlign: TextAlign.center),
      ]),
      actions: [
        if (failed) ActionButton('Réessayer maintenant', pending: call.trying, onPressed: ref.read(sosCallProvider.notifier).retry),
        OutlinedButton(onPressed: () => context.pop(), child: const Text('Fermer cet écran')),
        TextButton(onPressed: () => setState(() => _choosing = true), child: const Text("Changer l'urgence")),
        if (failed) TextButton(onPressed: _abandon, child: const Text('Abandonner le SOS')),
      ],
    );
  }

  Widget _sent(Sos sos) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    return TaskPage(
      picture: RoundIcon(sos.taken ? LucideIcons.headset : LucideIcons.siren, size: 160, color: sos.taken ? c.success : Colors.white, background: sos.taken ? c.successSoft : Convoi.light.red),
      content: Column(children: [
        Semantics(liveRegion: true, child: Text(sos.taken ? 'Le bureau prend en charge votre SOS' : 'SOS envoyé', style: text.headlineMedium, textAlign: TextAlign.center)),
        const SizedBox(height: 8),
        Text('${sos.nature.label}, ${moment(sos.sentAt)}', textAlign: TextAlign.center),
        const SizedBox(height: 16),
        Text(
          sos.photos == 0 ? 'Ajoutez des photos dès que possible, sans vous mettre en danger.' : '${sos.photos} photo${sos.photos > 1 ? 's' : ''} envoyée${sos.photos > 1 ? 's' : ''} au bureau.',
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 16),
        const Text('Danger immédiat : appelez le 112.', textAlign: TextAlign.center),
        const SizedBox(height: 8),
        TextButton(onPressed: () => setState(() => _follow = false), child: const Text('Signaler une autre urgence')),
      ]),
      actions: [
        if (sos.photos < 10) ActionButton('Ajouter une photo', onPressed: () => _addPhoto(sos), pending: _addingPhoto),
        OutlinedButton(onPressed: () => context.pop(), child: const Text('Fermer')),
      ],
    );
  }
}
