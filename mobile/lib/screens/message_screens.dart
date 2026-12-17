import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../format.dart';
import '../main.dart';
import '../messages.dart';
import '../models.dart';
import '../sos_button.dart';
import '../widgets.dart';

const _readLabel = "J'ai lu et compris";

/// Message du bureau en plein écran (M18), par-dessus l'écran en cours, qui est gardé tel quel dessous.
class MessageAlert extends ConsumerStatefulWidget {
  const MessageAlert(this.message, {super.key});
  final Message message;

  @override
  ConsumerState<MessageAlert> createState() => _MessageAlertState();
}

class _MessageAlertState extends ConsumerState<MessageAlert> {
  bool _pending = false, _silent = false;

  /// Cet écran est hors du navigateur : sans cela, la touche Retour agirait sur l'écran caché dessous.
  late final _back = ref.read(routerProvider).backButtonDispatcher.createChildBackButtonDispatcher()
    ..addCallback(_onBack)
    ..takePriority();

  @override
  void initState() {
    super.initState();
    _back;
  }

  @override
  void dispose() {
    _back.removeCallback(_onBack);
    super.dispose();
  }

  Future<bool> _onBack() async {
    _later();
    return true;
  }

  void _later() => ref.read(laterProvider.notifier).add(widget.message.id);

  Future<void> _read() async {
    setState(() => _pending = true);
    final ok = await attempt(context, () => ref.read(messagesProvider.notifier).read(widget.message.id));
    if (ok) HapticFeedback.mediumImpact();
    if (mounted) setState(() => _pending = false);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final message = widget.message;
    return TaskPage(
      top: Padding(
        padding: const EdgeInsets.fromLTRB(24, 8, 16, 0),
        child: Row(children: [Expanded(child: Text('Message du bureau', style: text.titleLarge)), const SosButton()]),
      ),
      picture: const RoundIcon(LucideIcons.messageSquareText, size: 96),
      content: Column(children: [
        if (message.subject case final subject?) ...[Text(subject, style: text.headlineMedium, textAlign: TextAlign.center), const SizedBox(height: 12)],
        Text(message.body, style: text.bodyLarge!.copyWith(fontSize: 20), textAlign: TextAlign.center),
        const SizedBox(height: 12),
        Text('Reçu ${moment(message.sentAt)}', style: text.bodySmall),
      ]),
      actions: [
        ActionButton(_readLabel, onPressed: _read, pending: _pending),
        Row(children: [
          if (!_silent)
            Expanded(
              child: TextButton(
                onPressed: () {
                  ref.read(ringerProvider).stop();
                  setState(() => _silent = true);
                },
                child: const Text('Couper le son'),
              ),
            ),
          Expanded(child: TextButton(onPressed: _later, child: const Text('Plus tard'))),
        ]),
      ],
    );
  }
}

/// Tous les messages reçus (M17).
class MessagesScreen extends ConsumerWidget {
  const MessagesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final text = Theme.of(context).textTheme;
    return StepPage(title: 'Messages du bureau', children: [
      Loaded(ref.watch(messagesProvider), retry: () => ref.invalidate(messagesProvider), builder: (messages) {
        if (messages.isEmpty) {
          return EmptyNote('Aucun message pour le moment. Le bureau vous écrira ici.', icon: LucideIcons.messageSquareText, actionLabel: 'Retour à Ma journée', onAction: () => context.go('/'));
        }
        return Column(children: [
          for (final message in messages)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: AppCard(selected: message.readAt == null, onTap: () => context.push('/message/${message.id}'), children: [
                Text(message.subject ?? message.body, style: text.titleLarge, maxLines: 2, overflow: TextOverflow.ellipsis),
                if (message.subject != null) Text(message.body, maxLines: 2, overflow: TextOverflow.ellipsis),
                const SizedBox(height: 12),
                Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [_ReadTag(message), Text(moment(message.sentAt), style: text.bodySmall)]),
              ]),
            ),
        ]);
      }),
    ]);
  }
}

class _ReadTag extends StatelessWidget {
  const _ReadTag(this.message);
  final Message message;

  @override
  Widget build(BuildContext context) => switch (message.readAt) {
        null => const StatusTag('À lire', LucideIcons.mail, Tone.blue),
        final at => StatusTag('Lu et compris ${moment(at)}', LucideIcons.check, Tone.green),
      };
}

/// Un message relu depuis la liste.
class MessageScreen extends ConsumerStatefulWidget {
  const MessageScreen(this.id, {super.key});
  final String id;

  @override
  ConsumerState<MessageScreen> createState() => _MessageScreenState();
}

class _MessageScreenState extends ConsumerState<MessageScreen> {
  bool _pending = false;

  Future<void> _read() async {
    setState(() => _pending = true);
    final ok = await attempt(context, () => ref.read(messagesProvider.notifier).read(widget.id));
    if (!mounted) return;
    setState(() => _pending = false);
    if (ok) say(context, 'Le bureau sait que vous avez lu ce message');
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final messages = ref.watch(messagesProvider);
    final message = messages.value?.where((m) => m.id == widget.id).firstOrNull;
    return StepPage(
      title: 'Message du bureau',
      actions: [if (message != null && message.readAt == null) ActionButton(_readLabel, onPressed: _read, pending: _pending)],
      children: [
        Loaded(messages, retry: () => ref.invalidate(messagesProvider), builder: (_) {
          if (message == null) return const Notice("Ce message n'est plus dans votre liste.");
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (message.subject case final subject?) ...[Text(subject, style: text.headlineMedium), const SizedBox(height: 12)],
            Text(message.body, style: text.bodyLarge!.copyWith(fontSize: 20)),
            const SizedBox(height: 16),
            Text('Reçu ${moment(message.sentAt)}', style: text.bodySmall),
            const SizedBox(height: 12),
            _ReadTag(message),
          ]);
        }),
      ],
    );
  }
}
