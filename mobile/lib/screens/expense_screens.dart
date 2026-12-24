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

/// Mes notes de frais (M12) : ce qui est en attente, refusé ou remboursé.
class ExpensesScreen extends ConsumerWidget {
  const ExpensesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    return StepPage(
      title: 'Mes notes de frais',
      actions: [FilledButton(onPressed: () => context.push('/note-de-frais'), child: const Text('Ajouter une note'))],
      children: [
        Loaded(ref.watch(expensesProvider), retry: () => ref.invalidate(expensesProvider), builder: (expenses) {
          if (expenses.isEmpty) return const AppCard(children: [Text('Aucune note pour le moment. Gardez vos tickets : une photo suffit.')]);
          final due = expenses.where((e) => e.status == ExpenseStatus.pending || e.status == ExpenseStatus.approved);
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            AppCard(children: [
              Text('À vous rembourser', style: text.bodySmall),
              Text(euros(due.fold(0, (sum, e) => sum + e.amount)), style: text.headlineMedium!.copyWith(fontSize: 40)),
            ]),
            const SizedBox(height: 24),
            for (final expense in expenses)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: AppCard(children: [
                  Row(children: [Expanded(child: Text(expense.label, style: text.titleLarge)), Text(euros(expense.amount), style: text.titleLarge)]),
                  Text(fullDay(expense.day)),
                  const SizedBox(height: 12),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: switch (expense.status) {
                      ExpenseStatus.pending => const StatusTag('En attente', LucideIcons.clock, Tone.gold),
                      ExpenseStatus.approved => const StatusTag('Validée', LucideIcons.check, Tone.blue),
                      ExpenseStatus.reimbursed => const StatusTag('Remboursée', LucideIcons.circleCheck, Tone.green),
                      ExpenseStatus.rejected => const StatusTag('Refusée', LucideIcons.x, Tone.red),
                    },
                  ),
                  if (expense.reason case final reason?) ...[const SizedBox(height: 8), Text('Motif : $reason')],
                ]),
              ),
          ]);
        }),
      ],
    );
  }
}

/// Nouvelle note : photo du justificatif d'abord, puis catégorie, montant et date.
class AddExpenseScreen extends ConsumerStatefulWidget {
  const AddExpenseScreen({super.key});

  @override
  ConsumerState<AddExpenseScreen> createState() => _AddExpenseScreenState();
}

class _AddExpenseScreenState extends ConsumerState<AddExpenseScreen> {
  static const _route = '/note-de-frais';
  final _sendId = SendId();
  final _amount = TextEditingController(), _comment = TextEditingController();
  Uint8List? _receipt;
  String? _category;
  DateTime _day = DateUtils.dateOnly(DateTime.now());
  bool _pending = false;

  @override
  void initState() {
    super.initState();
    if (ref.read(draftsProvider).claim(_route) case final draft?) {
      _amount.text = draft.fields['amount'] as String;
      _comment.text = draft.fields['comment'] as String;
      _category = draft.fields['category'] as String?;
      _day = DateTime.parse(draft.fields['day'] as String);
      _receipt = draft.taken ?? draft.photos['file']!.firstOrNull;
    }
  }

  Draft _draft() => Draft(
        route: _route, slot: 'file', photos: {'file': [?_receipt]},
        fields: {'amount': _amount.text, 'comment': _comment.text, 'category': _category, 'day': isoDay(_day)},
      );

  @override
  void dispose() {
    _amount.dispose();
    _comment.dispose();
    super.dispose();
  }

  double get _value => double.tryParse(_amount.text.trim().replaceAll(',', '.')) ?? 0;

  Future<void> _photo() async {
    final photo = await takePhoto(context, ref, draft: _draft);
    if (photo != null && mounted) setState(() => _receipt = photo);
  }

  Future<void> _send() async {
    FocusScope.of(context).unfocus();
    setState(() => _pending = true);
    final requestId = _sendId.forContent([_category, _value, _day, _comment.text, identityHashCode(_receipt)]);
    final ok = await attempt(context, () => ref.read(apiProvider).upload('/me/expenses', {
          'category': _category!,
          'amountTtc': _value.toStringAsFixed(2),
          'spentAt': isoDay(_day),
          'comment': _comment.text.trim(),
          'requestId': requestId,
        }, [Upload('file', _receipt!)]));
    if (!mounted) return;
    setState(() => _pending = false);
    if (!ok) return;
    ref.invalidate(expensesProvider);
    say(context, 'Note de frais envoyée');
    whenSosClosed(context, ref, context.pop);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final today = DateUtils.dateOnly(DateTime.now());
    final ready = _receipt != null && _category != null && _value > 0 && _value <= 5000;
    return KeepWork(
      dirty: _receipt != null || _category != null || _amount.text.isNotEmpty || _comment.text.isNotEmpty,
      sending: _pending,
      onStepBack: null,
      child: StepPage(
        title: 'Note de frais',
        actions: [if (ready) ActionButton('Envoyer la note', onPressed: _send, pending: _pending) else const FilledButton(onPressed: null, child: Text('Envoyer la note'))],
        children: [
          Text('Justificatif', style: text.titleLarge),
          const SizedBox(height: 12),
          if (_receipt case final photo?)
            PhotoStrip(photos: [photo], addLabel: 'Reprendre la photo', onAdd: _photo, onRemove: (_) => setState(() => _receipt = null))
          else
            OutlinedButton.icon(onPressed: _photo, icon: const Icon(LucideIcons.camera), label: const Text('Photographier le justificatif')),
          const SizedBox(height: 24),
          Text('Catégorie', style: text.titleLarge),
          const SizedBox(height: 12),
          Options(options: {for (final choice in ref.watch(expenseChoicesProvider).value ?? ExpenseChoice.fallback) choice.code: choice.label}, value: _category, onChanged: (category) => setState(() => _category = category)),
          const SizedBox(height: 24),
          TextField(
            controller: _amount, onChanged: (_) => setState(() {}), keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'^\d{0,4}([.,]\d{0,2})?'))],
            style: text.titleLarge, decoration: const InputDecoration(labelText: 'Montant TTC', suffixText: '€'),
          ),
          if (_value > 5000) const Padding(padding: EdgeInsets.only(top: 12), child: Notice('5 000 € au maximum par note. Contactez le bureau.')),
          const SizedBox(height: 12),
          DayField(label: 'Date', value: _day, first: DateUtils.addDaysToDate(today, -365), last: today, onChanged: (day) => setState(() => _day = day)),
          const SizedBox(height: 12),
          TextField(controller: _comment, onChanged: (_) => setState(() {}), maxLength: 500, minLines: 1, maxLines: 3, textCapitalization: TextCapitalization.sentences, decoration: const InputDecoration(labelText: 'Commentaire (facultatif)')),
        ],
      ),
    );
  }
}
