import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../data.dart';
import '../format.dart';
import '../models.dart';
import '../sos_button.dart';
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
      if (!context.mounted) return;
      ref.invalidate(leavesProvider);
      if (ok) say(context, 'Demande retirée');
    }

    return StepPage(
      title: 'Mes congés',
      // Sans demande, l'action est dans l'état vide : pas deux boutons identiques
      actions: [if (ref.watch(leavesProvider).value?.items.isNotEmpty ?? true) FilledButton(onPressed: () => context.push('/conge'), child: const Text('Demander un congé'))],
      children: [
        Loaded(ref.watch(leavesProvider), retry: () => ref.invalidate(leavesProvider), builder: (leaves) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              _Balance(leaves),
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

/// Compteur de congés payés : acquis, pris, en attente, restant.
class _Balance extends StatelessWidget {
  const _Balance(this.leaves);
  final Leaves leaves;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final counter = leaves.counter;
    if (counter != null && !counter.known) {
      return AppCard(children: [
        Text('Congés payés', style: text.titleMedium),
        const SizedBox(height: 4),
        const Text("Le bureau n'a pas encore rempli votre date d'entrée : le compteur n'est pas disponible. Vous pouvez quand même demander un congé."),
      ]);
    }
    Widget line(String label, double days) => MergeSemantics(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            // Texte agrandi : le nombre passe sous le libellé au lieu de déborder
            child: SizedBox(
              width: double.infinity,
              child: Wrap(alignment: WrapAlignment.spaceBetween, spacing: 12, children: [Text(label), Text(dayCount(days), style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600))]),
            ),
          ),
        );
    return AppCard(children: [
      Text(counter == null ? 'Solde de congés payés' : 'Congés payés restants', style: text.bodySmall),
      Text(dayCount(counter?.remaining ?? leaves.balance), style: text.headlineMedium!.copyWith(fontSize: 40)),
      if (counter == null) ...[
        if (leaves.pendingDays > 0) Text('dont ${dayCount(leaves.pendingDays)} en attente de réponse', style: text.bodySmall),
      ] else ...[
        const SizedBox(height: 8),
        line(counter.countedUntil == null ? 'Acquis' : 'Acquis au ${numericDay(counter.countedUntil!)}', counter.acquired),
        line('Pris ou validés', counter.taken),
        line('En attente de réponse', counter.pending),
        const SizedBox(height: 8),
        if (counter.toVerify) const Padding(padding: EdgeInsets.only(bottom: 8), child: Notice('Compteur à confirmer par le bureau : les congés pris avant cette application ne sont pas encore repris.')),
        Text('Jours ${counter.unit}. Estimation, le bulletin de paie fait foi.', style: text.bodySmall),
      ],
    ]);
  }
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

  /// Unité du décompte, et jours au-delà du solde : signalés, jamais bloquants.
  String _unit = 'ouvrés';
  num? _excess;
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
      _days = _excess = null;
    });
    if (_from == null || _to == null) return;
    final asked = {..._period, if (_type != null) 'type': _type!.code};
    try {
      final answer = await ref.read(apiProvider).get('/me/leaves/days', query: asked) as Json;
      // Les dates ont pu changer pendant la réponse
      final current = _from == null || _to == null ? null : {..._period, if (_type != null) 'type': _type!.code};
      if (!mounted || '$asked' != '$current') return;
      setState(() {
        _days = answer['days'] as num;
        _unit = LeaveCounter.unitLabel(answer['unit']);
        _excess = (answer['excess'] as Json?)?['days'] as num?;
      });
    } catch (_) {
      // Simple indication : l'envoi dira ce qui ne va pas
    }
  }

  Future<void> _send() async {
    setState(() => _pending = true);
    final ok = await attempt(context, () => ref.read(apiProvider).post('/me/leaves', {'type': _type!.code, ..._period, 'comment': _comment.text.trim()}));
    if (!mounted) return;
    ref.invalidate(leavesProvider);
    setState(() => _pending = false);
    if (!ok) return;
    say(context, 'Demande envoyée au bureau');
    whenSosClosed(context, ref, context.pop);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final ready = _type != null && _from != null && _to != null && _days != 0;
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
          else
            Text(
              _unit == 'ouvrables' ? '${dayCount(days)} ouvrables : le samedi compte, pas les dimanches ni les jours fériés.' : '${dayCount(days)} ouvrés, week-ends et jours fériés non comptés.',
              style: text.bodyLarge!.copyWith(fontWeight: FontWeight.w600),
            ),
          if (_excess case final excess?) ...[
            const SizedBox(height: 12),
            Notice('Cette demande dépasse votre solde de ${dayCount(excess)}. Vous pouvez l\'envoyer : le bureau décidera.'),
          ],
        ],
        const SizedBox(height: 24),
        TextField(controller: _comment, maxLength: 500, minLines: 2, maxLines: 4, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Commentaire (facultatif)', alignLabelWithHint: true)),
      ],
    );
  }
}
