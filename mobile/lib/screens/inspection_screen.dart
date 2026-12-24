import 'dart:convert';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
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
import '../theme.dart';
import '../sos_button.dart';
import '../widgets.dart';

enum _Step { photos, checklist, counters, damage, signature }

/// État des lieux de départ, en étapes courtes : 4 photos, contrôles, compteur, dégâts, signature.
class InspectionScreen extends ConsumerStatefulWidget {
  const InspectionScreen({super.key, required this.truck});

  /// Faux : remorque.
  final bool truck;

  @override
  ConsumerState<InspectionScreen> createState() => _InspectionScreenState();
}

class _InspectionScreenState extends ConsumerState<InspectionScreen> {
  static const _levels = {10: '10 %', 25: '25 %', 50: '50 %', 75: '75 %', 100: 'Plein'};

  late final _steps = [for (final step in _Step.values) if (widget.truck || step != _Step.counters) step];
  int _index = 0;

  /// Champ du formulaire => photo, dans l'ordre du tour du véhicule.
  final _photos = <String, Uint8List>{};
  String _view = 'front';
  final _answers = <String, bool>{};
  final _mileage = TextEditingController();
  int? _fuel, _adBlue;
  bool? _hasDamage;
  final _damage = <Uint8List>[];
  final _sendId = SendId(); // renvoyé après une coupure : enregistré une seule fois
  final _comment = TextEditingController();
  final _signature = SignatureController();
  bool _pending = false;

  /// Relevé inhabituel que le conducteur a confirmé.
  int? _confirmedKm;

  /// Affectation et véhicule de cet état des lieux : si le bureau en change pendant la saisie, les photos ne sont plus les bonnes.
  String? _subject;

  late final _views = {
    'front': widget.truck ? 'Face avant du camion' : 'Face avant de la remorque',
    'left': 'Côté gauche',
    'rear': 'Arrière',
    'right': 'Côté droit',
  };

  String get _route => '/etat-des-lieux/${widget.truck ? 'truck' : 'trailer'}';

  @override
  void initState() {
    super.initState();
    if (ref.read(draftsProvider).claim(_route) case final draft?) _restore(draft);
  }

  Draft _draft(String slot) => Draft(
        route: _route,
        slot: slot,
        fields: {
          'step': _index, 'view': _view, 'answers': _answers, 'mileage': _mileage.text, 'confirmedKm': _confirmedKm,
          'fuel': _fuel, 'adBlue': _adBlue, 'hasDamage': _hasDamage, 'comment': _comment.text, 'subject': _subject,
        },
        photos: {for (final MapEntry(:key, :value) in _photos.entries) key: [value], 'damage': _damage},
      );

  void _restore(Draft draft) {
    final fields = draft.fields;
    _index = fields['step'] as int;
    _view = fields['view'] as String;
    _answers.addAll((fields['answers'] as Json).cast());
    _mileage.text = fields['mileage'] as String;
    _comment.text = fields['comment'] as String;
    _confirmedKm = fields['confirmedKm'] as int?;
    _fuel = fields['fuel'] as int?;
    _adBlue = fields['adBlue'] as int?;
    _hasDamage = fields['hasDamage'] as bool?;
    _subject = fields['subject'] as String?;
    for (final MapEntry(:key, :value) in draft.photos.entries) {
      key == 'damage' ? _damage.addAll(value) : _photos[key] = value.single;
    }
    if (draft.taken case final photo?) _keep(draft.slot, photo);
  }

  void _keep(String slot, Uint8List photo) {
    if (slot == 'damage') return _damage.add(photo);
    _photos[slot] = photo;
    _view = _views.keys.firstWhere((v) => !_photos.containsKey(v), orElse: () => slot);
  }

  Future<void> _shoot(String slot) async {
    final photo = await takePhoto(context, ref, draft: () => _draft(slot));
    if (photo != null && mounted) setState(() => _keep(slot, photo));
  }

  /// « affectation véhicule » : ce que le bureau attend en ce moment.
  String? _current(DutyChecks? checks) {
    final assignment = checks?.assignment, vehicle = widget.truck ? assignment?.truck : assignment?.trailer;
    return vehicle == null ? null : '${assignment!.id} ${vehicle.id}';
  }

  @override
  void dispose() {
    _mileage.dispose();
    _comment.dispose();
    _signature.dispose();
    super.dispose();
  }

  void _next() {
    FocusScope.of(context).unfocus();
    setState(() => _index++);
  }

  /// Compteur : jamais sous le dernier relevé ; plus de 5 000 km d'écart, on demande confirmation.
  Future<void> _checkMileage() async {
    final entered = int.parse(_mileage.text), last = ref.read(checksProvider).value?.assignment?.truck.mileageKm ?? 0;
    if (entered < last) return say(context, 'Kilométrage inférieur au dernier relevé (${kilometers(last)}).', error: true);
    if (last > 0 && entered - last > 5000 && !await _confirmMileage(entered, last)) return;
    if (mounted) _next();
  }

  Future<bool> _confirmMileage(int entered, int last) async {
    if (_confirmedKm == entered) return true;
    FocusScope.of(context).unfocus();
    final yes = await confirm(
      context,
      title: 'Kilométrage inhabituel : vérifiez la saisie',
      message: 'Vous avez saisi ${kilometers(entered)}. Le dernier relevé est de ${kilometers(last)}.\n\nSi vous confirmez, le parc sera prévenu.',
      yes: 'Confirmer', no: 'Corriger',
    );
    if (yes) _confirmedKm = entered;
    return yes;
  }

  Future<void> _send() async {
    setState(() => _pending = true);
    final checks = ref.read(checksProvider).value;
    var wrongMileage = false;
    final ok = await attempt(context, () async {
      final assignment = checks?.assignment;
      if (assignment == null || _current(checks) != _subject) {
        throw ApiException('Le bureau a changé votre affectation pendant la saisie. Revenez en arrière et recommencez avec le bon véhicule.');
      }
      final signature = await _signature.png();
      final requestId = _sendId.forContent([
        assignment.id, for (final MapEntry(:key, :value) in _answers.entries) ...[key, value], _mileage.text, _confirmedKm, _fuel, _adBlue, _hasDamage, _comment.text, //
        ..._photos.values.map(identityHashCode), ..._damage.map(identityHashCode),
      ]);
      final send = ref.read(apiProvider).upload('/me/inspections', {
        'assignmentId': assignment.id,
        'requestId': requestId,
        'target': widget.truck ? 'truck' : 'trailer',
        'checklist': jsonEncode([for (final MapEntry(:key, :value) in _answers.entries) {'code': key, 'ok': value}]),
        if (widget.truck) ...{'mileageKm': _mileage.text, 'mileageConfirmed': _confirmedKm == int.parse(_mileage.text), 'fuelPercent': _fuel, 'adBluePercent': _adBlue},
        'hasDamage': _hasDamage,
        'comment': _comment.text.trim(),
      }, [
        for (final MapEntry(:key, :value) in _photos.entries) Upload(key, value),
        if (_hasDamage!) for (final photo in _damage) Upload('damage', photo),
        Upload('signature', signature, png: true),
      ]);
      try {
        await send;
      } on ApiException catch (error) {
        // Le relevé de référence a changé depuis la saisie
        wrongMileage = error.message.startsWith('Kilométrage');
        if (wrongMileage) ref.invalidate(checksProvider);
        rethrow;
      }
    });
    if (!mounted) return;
    setState(() {
      _pending = false;
      // Le compteur est refusé : on revient à l'étape à corriger
      if (wrongMileage) _index = _steps.indexOf(_Step.counters);
    });
    if (!ok) return;
    say(context, 'État des lieux envoyé');
    whenSosClosed(context, ref, context.pop);
  }

  @override
  Widget build(BuildContext context) {
    // Gardé actif pendant toute la saisie : il donne la liste des contrôles et l'affectation
    final checks = ref.watch(checksProvider).value;
    _subject ??= _current(checks);
    // Liste du bureau ; celle d'origine si l'API n'a pas répondu ou n'en renvoie aucune
    final listed = (widget.truck ? checks?.truckList : checks?.trailerList) ?? const <CheckItem>[];
    final items = listed.isNotEmpty ? listed : (widget.truck ? fallbackTruckChecklist : fallbackTrailerChecklist);
    final text = Theme.of(context).textTheme;
    final c = Convoi.of(context);

    final (List<Widget> children, List<Widget> actions) = switch (_steps[_index]) {
      _Step.photos => _photoStep(text, c),
      _Step.checklist => (
          [
            for (final item in items) ...[
              Text(item.label, style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600)),
              const SizedBox(height: 8),
              Choices(options: const {true: 'OK', false: 'Problème'}, value: _answers[item.code], onChanged: (ok) => setState(() => _answers[item.code] = ok)),
              const SizedBox(height: 24),
            ],
          ],
          [FilledButton(onPressed: items.isEmpty || items.any((i) => !_answers.containsKey(i.code)) ? null : _next, child: const Text('Continuer'))],
        ),
      _Step.counters => (
          [
            TextField(
              controller: _mileage, onChanged: (_) => setState(() {}),
              keyboardType: TextInputType.number, inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
              decoration: const InputDecoration(labelText: 'Kilométrage au compteur', suffixText: 'km'),
            ),
            const SizedBox(height: 24),
            Text('Gasoil', style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            Choices(options: _levels, value: _fuel, onChanged: (v) => setState(() => _fuel = v)),
            const SizedBox(height: 24),
            Text('AdBlue', style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 8),
            Choices(options: _levels, value: _adBlue, onChanged: (v) => setState(() => _adBlue = v)),
          ],
          [FilledButton(onPressed: _mileage.text.isEmpty || _fuel == null || _adBlue == null ? null : _checkMileage, child: const Text('Continuer'))],
        ),
      _Step.damage => (
          [
            Text('Avez-vous vu un dégât ?', style: text.headlineMedium),
            const SizedBox(height: 16),
            Choices(options: const {false: 'Non', true: 'Oui'}, value: _hasDamage, onChanged: (v) => setState(() => _hasDamage = v)),
            if (_hasDamage ?? false) ...[
              const SizedBox(height: 24),
              PhotoStrip(
                photos: _damage, addLabel: _damage.isEmpty ? 'Photographier le dégât' : '+ Photo',
                onAdd: () => _damage.length >= 10 ? say(context, '10 photos au maximum.', error: true) : _shoot('damage'),
                onRemove: (i) => setState(() => _damage.removeAt(i)),
              ),
            ],
            const SizedBox(height: 24),
            TextField(controller: _comment, maxLength: 1000, minLines: 2, maxLines: 5, decoration: const InputDecoration(labelText: 'Remarque (facultatif)', alignLabelWithHint: true)),
          ],
          [FilledButton(onPressed: _hasDamage == null || (_hasDamage! && _damage.isEmpty) ? null : _next, child: const Text('Continuer'))],
        ),
      _Step.signature => (
          [
            const Text("Je confirme l'état du véhicule décrit dans cet état des lieux."),
            const SizedBox(height: 16),
            SignaturePad(_signature),
          ],
          [
            ListenableBuilder(
              listenable: _signature,
              builder: (_, _) => FilledButton(
                onPressed: _pending || _signature.isEmpty ? null : _send,
                child: _pending ? const SizedBox.square(dimension: 24, child: CircularProgressIndicator(strokeWidth: 3)) : const Text('Signer et envoyer'),
              ),
            ),
            TextButton(onPressed: _pending ? null : _signature.clear, child: const Text('Effacer la signature')),
          ],
        ),
    };

    return KeepWork(
      dirty: _photos.isNotEmpty,
      sending: _pending,
      onStepBack: _index == 0 ? null : () => setState(() => _index--),
      child: StepPage(title: widget.truck ? 'État des lieux du camion' : 'État des lieux de la remorque', step: '${_index + 1} / ${_steps.length}', actions: actions, children: children),
    );
  }

  (List<Widget>, List<Widget>) _photoStep(TextTheme text, Convoi c) {
    final photo = _photos[_view];
    final complete = _photos.length == _views.length;
    return (
      [
        Text(_views[_view]!, style: text.headlineMedium),
        Text('Photo ${_views.keys.toList().indexOf(_view) + 1} / ${_views.length}', style: text.bodySmall),
        const SizedBox(height: 12),
        AspectRatio(
          aspectRatio: 4 / 3,
          child: Container(
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(12), border: Border.all(color: c.line, width: 2)),
            child: photo == null
                ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(widget.truck ? LucideIcons.truck : LucideIcons.container, size: 72, color: c.blue),
                    const SizedBox(height: 12),
                    const Text('Cadrez le véhicule en entier'),
                  ])
                : Image.memory(photo, fit: BoxFit.cover, cacheWidth: 1200, gaplessPlayback: true),
          ),
        ),
        const SizedBox(height: 12),
        Row(children: [
          for (final (i, MapEntry(:key, :value)) in _views.entries.indexed) ...[
            if (i > 0) const SizedBox(width: 12),
            Expanded(
              child: Semantics(
                button: true, label: value, selected: key == _view,
                child: GestureDetector(
                  onTap: () => setState(() => _view = key),
                  child: Container(
                    height: 72, clipBehavior: Clip.antiAlias,
                    decoration: BoxDecoration(color: c.card, borderRadius: BorderRadius.circular(8), border: Border.all(color: key == _view ? c.blue : c.line, width: key == _view ? 3 : 1)),
                    child: _photos[key] == null ? Icon(LucideIcons.camera, color: c.ink2) : Image.memory(_photos[key]!, fit: BoxFit.cover, cacheWidth: 240, gaplessPlayback: true),
                  ),
                ),
              ),
            ),
          ],
        ]),
      ],
      [
        if (complete) FilledButton(onPressed: _next, child: const Text('Continuer')),
        if (photo == null)
          FilledButton.icon(onPressed: () => _shoot(_view), icon: const Icon(LucideIcons.camera), label: const Text('Prendre la photo'))
        else
          OutlinedButton.icon(onPressed: () => _shoot(_view), icon: const Icon(LucideIcons.refreshCw), label: const Text('Reprendre cette photo')),
      ],
    );
  }
}

/// Traits de la signature, et leur image PNG.
class SignatureController extends ChangeNotifier {
  final strokes = <List<Offset>>[];
  Size size = Size.zero;

  bool get isEmpty => strokes.every((s) => s.length < 2);

  void down(Offset at) {
    strokes.add([at]);
    notifyListeners();
  }

  void move(Offset at) {
    // « Effacer » pendant que le doigt trace : le trait repart d'ici
    if (strokes.isEmpty) return down(at);
    strokes.last.add(at);
    notifyListeners();
  }

  void clear() {
    strokes.clear();
    notifyListeners();
  }

  void paint(Canvas canvas) {
    final pen = Paint()
      ..color = Colors.black
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    for (final stroke in strokes) {
      canvas.drawPath(Path()..addPolygon(stroke, false), pen);
    }
  }

  /// Encre noire sur fond blanc : lisible dans le back-office comme à l'impression.
  Future<Uint8List> png() async {
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder)
      ..scale(2)
      ..drawRect(Offset.zero & size, Paint()..color = Colors.white);
    paint(canvas);
    final picture = recorder.endRecording();
    final image = await picture.toImage((size.width * 2).ceil(), (size.height * 2).ceil());
    try {
      return (await image.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
    } finally {
      image.dispose();
      picture.dispose();
    }
  }
}

class SignaturePad extends StatelessWidget {
  const SignaturePad(this.controller, {super.key});
  final SignatureController controller;

  @override
  Widget build(BuildContext context) => Container(
        // Visible en entier même sur un petit téléphone
        height: (MediaQuery.sizeOf(context).height * 0.32).clamp(160, 280), clipBehavior: Clip.antiAlias,
        // Trait noir sur fond clair, mais pas de blanc pur qui éblouit la nuit ; l'image envoyée reste sur fond blanc
        decoration: BoxDecoration(color: Theme.of(context).brightness == Brightness.dark ? const Color(0xFFE5E7EB) : Colors.white, borderRadius: BorderRadius.circular(12), border: Border.all(color: Convoi.of(context).ink2, width: 2)),
        child: LayoutBuilder(builder: (context, box) {
          controller.size = box.biggest;
          return Semantics(
            label: 'Zone de signature',
            // Prioritaire sur le défilement de la page
            child: RawGestureDetector(
              gestures: {
                _Pen: GestureRecognizerFactoryWithHandlers<_Pen>(_Pen.new, (pen) => pen
                  ..onDown = ((d) => controller.down(d.localPosition))
                  ..onUpdate = (d) => controller.move(d.localPosition)),
              },
              child: CustomPaint(painter: _Ink(controller), size: Size.infinite),
            ),
          );
        }),
      );
}

class _Pen extends PanGestureRecognizer {
  @override
  void addAllowedPointer(PointerDownEvent event) {
    super.addAllowedPointer(event);
    resolve(GestureDisposition.accepted);
  }
}

class _Ink extends CustomPainter {
  _Ink(this.controller) : super(repaint: controller);
  final SignatureController controller;

  @override
  void paint(Canvas canvas, Size size) => controller.paint(canvas);
  @override
  bool shouldRepaint(_Ink old) => false;
}
