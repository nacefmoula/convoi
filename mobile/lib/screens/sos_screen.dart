import 'dart:async';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../data.dart';
import '../errors.dart';
import '../feel.dart';
import '../format.dart';
import '../location.dart';
import '../models.dart';
import '../offline.dart';
import '../photos.dart';
import '../theme.dart';
import '../tracking.dart';
import '../widgets.dart';

const _icons = {
  SosNature.accident: LucideIcons.carFront,
  SosNature.aggression: LucideIcons.shieldAlert,
  SosNature.breakdown: LucideIcons.wrench,
  SosNature.illness: LucideIcons.heartPulse,
  SosNature.other: LucideIcons.circleAlert,
};

/// SOS : toucher la nature de l'urgence l'envoie tout de suite. Les photos viennent après.
class SosScreen extends ConsumerStatefulWidget {
  const SosScreen({super.key});

  @override
  ConsumerState<SosScreen> createState() => _SosScreenState();
}

class _SosScreenState extends ConsumerState<SosScreen> {
  static const _route = '/sos';
  SosNature? _sending;
  String? _error;
  Timer? _retry;

  /// Appel en cours : un seul à la fois.
  bool _trying = false;
  String _requestId = newRequestId(); // le même pour chaque nouvel essai

  /// Nouvel appel alors qu'un SOS est déjà ouvert.
  bool _another = false;
  bool _addingPhoto = false;

  late final WaitingState _queued;

  @override
  void initState() {
    super.initState();
    _queued = ref.read(waitingProvider.notifier);
    // Photo prise juste avant qu'Android ne ferme l'application : elle part au bureau, sans rien demander
    if (ref.read(draftsProvider).claim(_route) case Draft(:final taken?, :final fields)) {
      WidgetsBinding.instance.addPostFrameCallback((_) => mounted ? _sendPhoto(fields['sos'] as String, taken) : null);
    }
  }

  @override
  void dispose() {
    _retry?.cancel();
    // Plus de renvoi automatique : l'appel n'attend plus « en ligne »
    scheduleMicrotask(() => _queued.sos(false));
    super.dispose();
  }

  /// La position du suivi si elle est fraîche, sinon 5 secondes d'attente au plus : l'appel passe avant.
  Future<Place?> _place() async {
    final last = ref.read(gpsProvider.notifier).last;
    if (last != null && DateTime.now().difference(last.at) < const Duration(minutes: 1)) return last;
    try {
      return await ref.read(locationProvider).current(limit: const Duration(seconds: 5));
    } catch (_) {
      return null; // le bureau reprend alors la dernière position du service
    }
  }

  Future<void> _send(SosNature nature) async {
    if (_trying) return;
    _retry?.cancel();
    setState(() {
      _sending = nature;
      _trying = true;
    });
    final controller = ref.read(sosProvider.notifier);
    try {
      await controller.send(nature, _requestId, await _place());
      _queued.sos(false);
      Feel.sos();
      if (mounted) {
        setState(() {
          _sending = _error = null;
          _another = _trying = false;
          _requestId = newRequestId();
        });
      }
    } catch (error) {
      if (!mounted) return;
      if (error is! ApiException) debugPrint('SOS : $error');
      // Gardé affiché pendant les essais suivants : l'écran ne doit pas clignoter
      setState(() {
        _error = humanError(error);
        _trying = false;
      });
      _queued.sos(true);
      // Ne jamais faire croire que c'est parti : on réessaie seul tant que l'écran est ouvert
      _retry = Timer(const Duration(seconds: 5), () => _send(nature));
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
    if (_sending case final nature?) return _waiting(nature);
    if (current != null && !_another) return _sent(current);
    return _choose();
  }

  Widget _choose() {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    return StepPage(
      title: 'SOS', sos: false,
      actions: [OutlinedButton(onPressed: () => context.pop(), child: const Text('Annuler'))],
      children: [
        Text('Quelle urgence ?', style: text.headlineMedium),
        const SizedBox(height: 4),
        const Text('Touchez : votre position et l\'alerte partent tout de suite au bureau.'),
        const SizedBox(height: 16),
        for (final nature in SosNature.values) ...[
          FilledButton(
            onPressed: () => _send(nature),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(72), backgroundColor: Convoi.light.red, foregroundColor: Colors.white, alignment: Alignment.centerLeft, padding: const EdgeInsets.symmetric(horizontal: 24)),
            child: Row(children: [Icon(_icons[nature], size: 28), const SizedBox(width: 16), Expanded(child: Text(nature.label, style: const TextStyle(fontSize: 20)))]),
          ),
          const SizedBox(height: 12),
        ],
        Row(children: [Icon(LucideIcons.phone, color: c.ink2), const SizedBox(width: 12), const Expanded(child: Text('Danger immédiat : appelez le 112.'))]),
      ],
    );
  }

  Widget _waiting(SosNature nature) {
    final c = Convoi.of(context);
    final failed = _error != null;
    return PopScope(
      canPop: failed && !_trying,
      child: TaskPage(
        top: failed ? const OfflineBanner() : null,
        picture: failed
            ? RoundIcon(LucideIcons.cloudOff, size: 160, color: c.red, background: c.redSoft)
            : SizedBox.square(dimension: 160, child: CircularProgressIndicator(strokeWidth: 10, color: c.red)),
        content: Column(children: [
          Semantics(liveRegion: true, child: Text(failed ? 'SOS pas encore envoyé' : 'Envoi du SOS…', style: Theme.of(context).textTheme.headlineMedium, textAlign: TextAlign.center)),
          const SizedBox(height: 16),
          Text(failed ? '$_error\n\nNouvel essai automatique toutes les 5 secondes. Danger immédiat : appelez le 112.' : nature.label, textAlign: TextAlign.center),
        ]),
        actions: failed
            ? [ActionButton('Réessayer maintenant', pending: _trying, onPressed: () => _send(nature)), OutlinedButton(onPressed: _trying ? null : () => context.pop(), child: const Text('Abandonner le SOS'))]
            : const [],
      ),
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
        TextButton(onPressed: () => setState(() => _another = true), child: const Text('Signaler une autre urgence')),
      ]),
      actions: [
        if (sos.photos < 10) ActionButton('Ajouter une photo', onPressed: () => _addPhoto(sos), pending: _addingPhoto),
        OutlinedButton(onPressed: () => context.pop(), child: const Text('Fermer')),
      ],
    );
  }
}
