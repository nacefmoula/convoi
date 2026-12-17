import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../widgets.dart';

/// Mes congés (M13) : solde, suivi des demandes. Consultable hors service.
class LeavesScreen extends ConsumerWidget {
  const LeavesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;

    Future<void> withdraw(Leave leave) async {
      final yes = await confirm(context, title: 'Retirer cette demande ?', message: 'Le bureau ne la traitera pas.', yes: 'Retirer', no: 'Garder');
      if (!yes || !context.mounted) return;
      final ok = await attempt(context, () => ref.read(apiProvider).post('/me/leaves/${leave.id}/cancel'));
      ref.invalidate(leavesProvider);
      if (ok && context.mounted) say(context, 'Demande retirée');
    }

    return StepPage(
      title: 'Mes congés',
      // Sans demande, l'action est dans l'état vide : pas deux boutons identiques
      actions: [if (ref.watch(leavesProvider).value?.items.isNotEmpty ?? true) FilledButton(onPressed: () => context.push('/conge'), child: const Text('Demander un congé'))],
      children: [
        Loaded(ref.watch(leavesProvider), retry: () => ref.invalidate(leavesProvider), builder: (leaves) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              AppCard(children: [
                Text('Solde de congés payés', style: text.bodySmall),
                Text(dayCount(leaves.balance), style: text.headlineMedium!.copyWith(fontSize: 40)),
                if (leaves.pendingDays > 0) Text('dont ${dayCount(leaves.pendingDays)} en attente de réponse', style: text.bodySmall),
              ]),
              const SizedBox(height: 24),
              Text('Mes demandes', style: text.titleLarge),
              const SizedBox(height: 12),
              if (leaves.items.isEmpty)
                EmptyNote('Aucune demande de congé pour le moment. Votre solde est ci-dessus.', icon: LucideIcons.calendar, actionLabel: 'Demander un congé', onAction: () => context.push('/conge')),
              for (final leave in leaves.items)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: AppCard(children: [
                    Text(leave.from == leave.to ? fullDay(leave.from) : '${fullDay(leave.from)} → ${fullDay(leave.to)}', style: text.titleLarge),
                    Text('${leave.type.label}, ${dayCount(leave.days)}'),
                    const SizedBox(height: 12),
                    Align(alignment: Alignment.centerLeft, child: _tag(leave.status)),
                    if (leave.note case final note?) ...[const SizedBox(height: 8), Text('Réponse du bureau : $note')],
                    if (leave.status == LeaveStatus.pending) ...[
                      const SizedBox(height: 4),
                      Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: () => withdraw(leave), child: const Text('Retirer ma demande'))),
                    ],
                  ]),
                ),
            ])),
      ],
    );
  }

  static StatusTag _tag(LeaveStatus status) => switch (status) {
        LeaveStatus.pending => const StatusTag('En attente', LucideIcons.clock, Tone.gold),
        LeaveStatus.approved => const StatusTag('Validé', LucideIcons.check, Tone.green),
        LeaveStatus.rejected => const StatusTag('Refusé', LucideIcons.x, Tone.red),
        LeaveStatus.cancelled => const StatusTag('Annulé', LucideIcons.x, Tone.neutral),
      };
}

/// Demande : type, dates, et le nombre de jours compté par le bureau avant l'envoi.
class AskLeaveScreen extends ConsumerStatefulWidget {
  const AskLeaveScreen({super.key});

  @override
  ConsumerState<AskLeaveScreen> createState() => _AskLeaveScreenState();
}

class _AskLeaveScreenState extends ConsumerState<AskLeaveScreen> {
  LeaveType? _type;
  DateTime? _from, _to;
  num? _days;
  bool _pending = false;
  final _comment = TextEditingController();

  static DateTime get _today => DateUtils.dateOnly(DateTime.now());

  /// Un arrêt maladie peut se déclarer après coup.
  DateTime get _first => _type == LeaveType.sick ? DateUtils.addDaysToDate(_today, -30) : _today;

  @override
  void dispose() {
    _comment.dispose();
    super.dispose();
  }

  Map<String, String> get _period => {'startDate': isoDay(_from!), 'endDate': isoDay(_to!)};

  Future<void> _set(VoidCallback change) async {
    setState(() {
      change();
      if (_from != null && _from!.isBefore(_first)) _from = null;
      if (_from == null || (_to != null && _to!.isBefore(_from!))) _to = null;
      _days = null;
    });
    if (_from == null || _to == null) return;
    final asked = _period;
    try {
      final answer = await ref.read(apiProvider).get('/me/leaves/days', query: asked) as Json;
      // Les dates ont pu changer pendant la réponse
      if (mounted && _from != null && _to != null && '$asked' == '$_period') setState(() => _days = answer['days'] as num);
    } on ApiException {
      // Simple indication : l'envoi dira ce qui ne va pas
    }
  }

  Future<void> _send() async {
    setState(() => _pending = true);
    final ok = await attempt(context, () => ref.read(apiProvider).post('/me/leaves', {'type': _type!.code, ..._period, 'comment': _comment.text.trim()}));
    ref.invalidate(leavesProvider);
    if (!mounted) return;
    setState(() => _pending = false);
    if (!ok) return;
    say(context, 'Demande envoyée au bureau');
    context.pop();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final leaves = ref.watch(leavesProvider).value;
    final available = leaves == null ? null : leaves.balance - leaves.pendingDays;
    final tooMany = _type == LeaveType.paid && _days != null && available != null && _days! > available;
    final ready = _type != null && _from != null && _to != null && _days != 0 && !tooMany;
    final last = DateUtils.addMonthsToMonthDate(_today, 18);
    return StepPage(
      title: 'Demander un congé',
      actions: [if (ready) ActionButton('Envoyer la demande', onPressed: _send, pending: _pending) else const FilledButton(onPressed: null, child: Text('Envoyer la demande'))],
      children: [
        Text('Quel congé ?', style: text.titleLarge),
        const SizedBox(height: 12),
        Options(options: {for (final type in LeaveType.values) type: type.label}, value: _type, onChanged: (type) => _set(() => _type = type)),
        const SizedBox(height: 24),
        Text('Quand ?', style: text.titleLarge),
        const SizedBox(height: 12),
        DayField(label: 'Premier jour', value: _from, first: _first, last: last, onChanged: (day) => _set(() => _from = day)),
        const SizedBox(height: 12),
        DayField(label: 'Dernier jour', value: _to, first: _from ?? _first, last: last, onChanged: (day) => _set(() => _to = day)),
        if (_days case final days?) ...[
          const SizedBox(height: 16),
          if (days == 0)
            const Notice('Ces jours ne sont pas travaillés : rien à demander.')
          else if (tooMany)
            Notice('${dayCount(days)} demandés, ${dayCount(available.clamp(0, double.infinity))} disponibles. Réduisez la période ou choisissez « Sans solde ».', tone: NoticeTone.red)
          else
            Text('${dayCount(days)} ouvrés, week-ends et jours fériés non comptés.', style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600)),
        ],
        const SizedBox(height: 24),
        TextField(controller: _comment, maxLength: 500, minLines: 2, maxLines: 4, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Commentaire (facultatif)', alignLabelWithHint: true)),
      ],
    );
  }
}
