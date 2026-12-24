import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../photos.dart';
import '../sos_button.dart';
import '../widgets.dart';

/// Pannes et demandes envoyées, avec la réponse du parc.
class RepairsScreen extends ConsumerWidget {
  const RepairsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    return StepPage(
      title: 'Pannes et maintenance',
      actions: [
        FilledButton(onPressed: () => context.push('/panne'), child: const Text('Déclarer une panne')),
        OutlinedButton(onPressed: () => context.push('/maintenance'), child: const Text('Demander une maintenance')),
      ],
      children: [
        Loaded(ref.watch(repairsProvider), retry: () => ref.invalidate(repairsProvider), builder: (repairs) {
          if (repairs.isEmpty) return const AppCard(children: [Text('Aucune panne déclarée.')]);
          return Column(children: [
            for (final repair in repairs)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: AppCard(children: [
                  Text('${repair.title}, ${repair.vehicle}', style: text.titleLarge),
                  Text(repair.description),
                  const SizedBox(height: 4),
                  Text('Envoyée ${moment(repair.sentAt)}', style: text.bodySmall),
                  const SizedBox(height: 12),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    switch (repair.status) {
                      RepairStatus.open => const StatusTag('Envoyée au parc', LucideIcons.clock, Tone.gold),
                      RepairStatus.inProgress => const StatusTag('Prise en charge', LucideIcons.wrench, Tone.blue),
                      RepairStatus.closed => const StatusTag('Réglée', LucideIcons.check, Tone.green),
                    },
                    if (repair.immobilized && repair.status != RepairStatus.closed) const StatusTag('Véhicule immobilisé', LucideIcons.triangleAlert, Tone.red),
                  ]),
                  if (repair.resolution case final resolution?) ...[const SizedBox(height: 8), Text('Réponse du parc : $resolution')],
                ]),
              ),
          ]);
        }),
      ],
    );
  }
}

/// Déclarer une panne (M14) ou demander une maintenance (M15) sur le camion ou la remorque affectés.
class ReportScreen extends ConsumerStatefulWidget {
  const ReportScreen({super.key, this.maintenance = false});

  /// Entretien sans urgence : ni catégorie, ni photos, ni immobilisation.
  final bool maintenance;

  @override
  ConsumerState<ReportScreen> createState() => _ReportScreenState();
}

class _ReportScreenState extends ConsumerState<ReportScreen> {
  static const _maxPhotos = 6;
  static const _route = '/panne';
  final _sendId = SendId();
  final _description = TextEditingController();
  final _photos = <Uint8List>[];
  String _target = 'truck';
  BreakdownCategory? _category;
  bool? _immobilized;
  bool _pending = false;

  @override
  void initState() {
    super.initState();
    if (widget.maintenance) return; // sans photo
    if (ref.read(draftsProvider).claim(_route) case final draft?) {
      _description.text = draft.fields['description'] as String;
      _target = draft.fields['target'] as String;
      _category = BreakdownCategory.values.asNameMap()[draft.fields['category']];
      _immobilized = draft.fields['immobilized'] as bool?;
      _photos.addAll([...draft.photos['photos']!, ?draft.taken]);
    }
  }

  Draft _draft() => Draft(
        route: _route, slot: 'photos', photos: {'photos': _photos},
        fields: {'description': _description.text, 'target': _target, 'category': _category?.name, 'immobilized': _immobilized},
      );

  @override
  void dispose() {
    _description.dispose();
    super.dispose();
  }

  Future<void> _addPhoto() async {
    if (_photos.length >= _maxPhotos) return say(context, '$_maxPhotos photos au maximum.', error: true);
    final photo = await takePhoto(context, ref, draft: _draft);
    if (photo != null && mounted) setState(() => _photos.add(photo));
  }

  Future<void> _send(String code) async {
    FocusScope.of(context).unfocus();
    final immobilized = _immobilized ?? false;
    if (immobilized &&
        !await confirm(context, title: '$code ne peut plus rouler ?', message: 'Le bureau est prévenu et le véhicule est bloqué jusqu\'à sa réparation.', yes: 'Envoyer')) {
      return;
    }
    if (!mounted) return;
    setState(() => _pending = true);
    final api = ref.read(apiProvider);
    final requestId = _sendId.forContent([_target, _description.text, _category, immobilized, ..._photos.map(identityHashCode)]);
    final fields = {'target': _target, 'description': _description.text.trim(), 'requestId': requestId};
    final ok = await attempt(
      context,
      () => widget.maintenance
          ? api.post('/me/maintenance-requests', fields)
          : api.upload('/me/breakdowns', {...fields, 'category': _category!.code, 'immobilized': immobilized}, [for (final photo in _photos) Upload('photos', photo)]),
    );
    if (!mounted) return;
    setState(() => _pending = false);
    if (!ok) return;
    ref
      ..invalidate(repairsProvider)
      ..invalidate(checksProvider);
    say(context, widget.maintenance ? 'Demande envoyée au parc' : 'Panne envoyée au parc');
    whenSosClosed(context, ref, context.pop);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final checks = ref.watch(checksProvider);
    final assignment = checks.value?.assignment;
    final label = widget.maintenance ? 'Envoyer la demande' : 'Envoyer la déclaration';
    final ready = assignment != null && _description.text.trim().isNotEmpty && (widget.maintenance || (_category != null && _immobilized != null));
    final vehicle = _target == 'truck' ? assignment?.truck : assignment?.trailer;
    return KeepWork(
      dirty: _photos.isNotEmpty || _description.text.trim().isNotEmpty,
      sending: _pending,
      onStepBack: null,
      child: StepPage(
        title: widget.maintenance ? 'Demander une maintenance' : 'Déclarer une panne',
        actions: [
          if (checks.hasValue && assignment != null)
            if (ready) ActionButton(label, onPressed: () => _send(vehicle!.code), pending: _pending) else FilledButton(onPressed: null, child: Text(label)),
        ],
        children: [
          Loaded(checks, retry: () => ref.invalidate(checksProvider), builder: (_) {
            if (assignment == null) return const Notice("Aucun camion ne vous est affecté aujourd'hui. Appelez le bureau pour signaler la panne.", icon: LucideIcons.truck);
            return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (!widget.maintenance) ...[
                const Notice('En danger ? Utilisez plutôt le bouton SOS.', icon: LucideIcons.siren, tone: NoticeTone.red),
                const SizedBox(height: 24),
              ],
              Text('Quel véhicule ?', style: text.titleLarge),
              const SizedBox(height: 12),
              Options(
                options: {'truck': 'Camion ${assignment.truck.code}', if (assignment.trailer case final trailer?) 'trailer': 'Remorque ${trailer.code}'},
                value: _target, onChanged: (target) => setState(() => _target = target),
              ),
              const SizedBox(height: 24),
              if (!widget.maintenance) ...[
                Text('Quel problème ?', style: text.titleLarge),
                const SizedBox(height: 12),
                Options(options: {for (final category in BreakdownCategory.values) category: category.label}, value: _category, onChanged: (category) => setState(() => _category = category)),
                const SizedBox(height: 16),
              ],
              // Nœud à part : un lecteur d'écran ne doit pas confondre le champ avec les titres autour
              Semantics(
                container: true,
                child: TextField(
                  controller: _description, onChanged: (_) => setState(() {}), maxLength: 1000, minLines: 2, maxLines: 5, textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(labelText: 'Description', hintText: widget.maintenance ? 'Ex. : vidange à prévoir' : 'Ex. : voyant moteur allumé', alignLabelWithHint: true),
                ),
              ),
              if (!widget.maintenance) ...[
                const SizedBox(height: 12),
                PhotoStrip(photos: _photos, addLabel: _photos.isEmpty ? 'Ajouter une photo' : '+ Photo', onAdd: _addPhoto, onRemove: (i) => setState(() => _photos.removeAt(i))),
                const SizedBox(height: 24),
                Text('Le véhicule peut-il rouler ?', style: text.titleLarge),
                const SizedBox(height: 12),
                Options(options: const {false: 'Oui', true: 'Non, il ne peut plus rouler'}, value: _immobilized, onChanged: (value) => setState(() => _immobilized = value)),
              ],
            ]);
          }),
        ],
      ),
    );
  }
}
