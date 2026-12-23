import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../adaptive.dart';
import '../api.dart';
import '../data.dart';
import '../feel.dart';
import '../photos.dart';
import '../widgets.dart';
import 'mission_screens.dart';

/// Lettres déjà envoyées au bureau.
class WaybillsScreen extends ConsumerWidget {
  const WaybillsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ContentMaxWidth(child: Column(children: [
        Expanded(
          child: RefreshIndicator(
            onRefresh: () => ref.refresh(waybillsProvider.future).then((_) {}, onError: (_) {}),
            child: ListView(padding: const EdgeInsets.all(24), children: [
              Text('Mes lettres de voiture', style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 12),
              Loaded(ref.watch(waybillsProvider), retry: () => ref.invalidate(waybillsProvider), builder: (letters) {
                if (letters.isEmpty) return const AppCard(children: [Text('Aucune lettre envoyée pour le moment.')]);
                return Column(children: [for (final letter in letters) Padding(padding: const EdgeInsets.only(bottom: 12), child: WaybillCard(letter))]);
              }),
            ]),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 8, 24, 16),
          child: FilledButton.icon(onPressed: () => context.push('/lettre'), icon: const Icon(LucideIcons.scanLine), label: const Text('Scanner une lettre')),
        ),
      ]));
}

/// Scan en 3 étapes : pages, chargement, réserve. Tout part en une fois.
class ScanScreen extends ConsumerStatefulWidget {
  const ScanScreen({super.key, this.missionId});

  /// Absente : le conducteur écrit le nom du client.
  final String? missionId;

  @override
  ConsumerState<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends ConsumerState<ScanScreen> {
  int _index = 0;
  final _pages = <Uint8List>[], _cargo = <Uint8List>[], _reserve = <Uint8List>[];
  final _number = TextEditingController(), _client = TextEditingController(), _reason = TextEditingController();
  bool? _hasReserve;
  bool _pending = false;
  // Le même identifiant pour réessayer après une coupure : le bureau ne crée pas une seconde lettre.
  // Si le conducteur change quelque chose entre deux essais, c'est une autre lettre : sa correction ne doit pas être ignorée.
  String _requestId = newRequestId();
  int? _tried;

  @override
  void dispose() {
    for (final field in [_number, _client, _reason]) {
      field.dispose();
    }
    super.dispose();
  }

  Widget _photos(List<Uint8List> photos, int max, String first, String more) => PhotoStrip(
        photos: photos, addLabel: photos.isEmpty ? first : more,
        onAdd: () async {
          if (photos.length >= max) return say(context, '$max photos au maximum.', error: true);
          final photo = await takePhoto(context, ref);
          if (photo != null && mounted) setState(() => photos.add(photo));
        },
        onRemove: (i) => setState(() => photos.removeAt(i)),
      );

  void _next() {
    FocusScope.of(context).unfocus();
    setState(() => _index++);
  }

  Future<void> _send() async {
    setState(() => _pending = true);
    final reserve = _hasReserve!;
    final content = Object.hashAll([_number.text, _client.text, reserve, _reason.text, for (final list in [_pages, _cargo, _reserve]) ...[list.length, ...list.map(identityHashCode)]]);
    if (_tried != null && _tried != content) _requestId = newRequestId();
    _tried = content;
    final ok = await attempt(context, () => ref.read(apiProvider).upload('/me/waybills', {
          'missionId': widget.missionId,
          'number': _number.text.trim(),
          'clientHint': _client.text.trim(),
          'hasReserve': reserve,
          if (reserve) 'reserveReason': _reason.text.trim(),
          'requestId': _requestId,
        }, [
          for (final photo in _pages) Upload('pages', photo),
          for (final photo in _cargo) Upload('cargo', photo),
          if (reserve) for (final photo in _reserve) Upload('reserve', photo),
        ]));
    if (!mounted) return;
    setState(() => _pending = false);
    if (!ok) return;
    ref.invalidate(waybillsProvider);
    Feel.light();
    say(context, 'Lettre de voiture envoyée');
    context.pop();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final mission = ref.watch(missionsProvider).value?.where((m) => m.id == widget.missionId).firstOrNull;
    final reserveReady = _hasReserve == false || (_hasReserve == true && _reason.text.trim().isNotEmpty && _reserve.isNotEmpty);
    void changed(String _) => setState(() {});

    final (List<Widget> children, List<Widget> actions) = switch (_index) {
      0 => (
          [
            Text(mission == null ? 'Photographiez chaque page, bien à plat.' : '${mission.client} · ${mission.route}\nPhotographiez chaque page, bien à plat.'),
            const SizedBox(height: 16),
            _photos(_pages, 20, 'Photographier la lettre', '+ Page'),
            const SizedBox(height: 24),
            if (widget.missionId == null) ...[
              TextField(controller: _client, onChanged: changed, maxLength: 200, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(labelText: 'Nom du client')),
              const SizedBox(height: 12),
            ],
            TextField(controller: _number, maxLength: 60, decoration: const InputDecoration(labelText: 'Numéro de la lettre (facultatif)')),
          ],
          [FilledButton(onPressed: _pages.isEmpty || (widget.missionId == null && _client.text.trim().isEmpty) ? null : _next, child: const Text('Continuer'))],
        ),
      1 => (
          [
            Text('Photos du chargement', style: text.headlineMedium),
            const SizedBox(height: 8),
            const Text('Facultatif : montrez la marchandise à la livraison.'),
            const SizedBox(height: 16),
            _photos(_cargo, 10, 'Photographier le chargement', '+ Photo'),
          ],
          [FilledButton(onPressed: _next, child: Text(_cargo.isEmpty ? 'Passer' : 'Continuer'))],
        ),
      _ => (
          [
            Text('Une réserve ?', style: text.headlineMedium),
            const SizedBox(height: 8),
            const Text('Le destinataire a noté un dégât ou un manque sur la lettre.'),
            const SizedBox(height: 16),
            Choices(options: const {false: 'Non', true: 'Oui, réserve'}, value: _hasReserve, onChanged: (v) => setState(() => _hasReserve = v)),
            if (_hasReserve ?? false) ...[
              const SizedBox(height: 24),
              TextField(
                controller: _reason, onChanged: changed, maxLength: 1000, minLines: 2, maxLines: 5, textCapitalization: TextCapitalization.sentences,
                decoration: const InputDecoration(labelText: 'Motif de la réserve', hintText: 'Ex. : 2 palettes abîmées', alignLabelWithHint: true),
              ),
              const SizedBox(height: 12),
              _photos(_reserve, 10, 'Photographier le dégât', '+ Photo'),
            ],
          ],
          [
            if (_hasReserve == true && !reserveReady) Text('Motif et photo obligatoires.', style: text.bodySmall),
            FilledButton(
              onPressed: reserveReady && !_pending ? _send : null,
              child: _pending ? const SizedBox.square(dimension: 24, child: CircularProgressIndicator(strokeWidth: 3)) : const Text('Envoyer la lettre'),
            ),
          ],
        ),
    };

    return KeepWork(
      dirty: _pages.isNotEmpty,
      onStepBack: _index == 0 ? null : () => _pending ? null : setState(() => _index--),
      child: StepPage(title: 'Lettre de voiture', step: '${_index + 1} / 3', actions: actions, children: children),
    );
  }
}
