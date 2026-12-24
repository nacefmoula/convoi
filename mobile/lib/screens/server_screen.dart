import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../errors.dart';
import '../widgets.dart';

/// Adresse du serveur du bureau, réglable avant la connexion : l'ordinateur peut changer d'adresse sans qu'il faille réinstaller l'application.
class ServerScreen extends ConsumerStatefulWidget {
  const ServerScreen({super.key});

  @override
  ConsumerState<ServerScreen> createState() => _ServerScreenState();
}

class _ServerScreenState extends ConsumerState<ServerScreen> {
  final _address = TextEditingController();
  bool _pending = false, _changed = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final current = await ref.read(apiProvider).server();
    if (!mounted) return;
    _address.text = current.replaceFirst(RegExp(r'/api$'), '');
    setState(() => _changed = current != apiUrl);
  }

  @override
  void dispose() {
    _address.dispose();
    super.dispose();
  }

  Future<void> _save(String? address) async {
    if (_pending) return;
    setState(() { _pending = true; _error = null; });
    try {
      await ref.read(apiProvider).setServer(address);
      if (!mounted) return;
      say(context, address == null ? "Adresse d'origine rétablie" : 'Le serveur répond : vous pouvez vous connecter');
      context.pop();
    } catch (error) {
      if (mounted) setState(() => _error = humanError(error));
    } finally {
      if (mounted) setState(() => _pending = false);
    }
  }

  void _submit() {
    final address = normalizeServer(_address.text);
    if (address == null) return setState(() => _error = "Cette adresse n'est pas complète. Exemple : 192.168.1.20:3001");
    unawaited(_save(address));
  }

  @override
  Widget build(BuildContext context) => StepPage(
        title: 'Adresse du serveur',
        sos: false,
        actions: [
          ActionButton("Vérifier et enregistrer", onPressed: _submit, pending: _pending),
          if (_changed) TextButton(onPressed: _pending ? null : () => _save(null), child: const Text("Revenir à l'adresse d'origine", textAlign: TextAlign.center)),
        ],
        children: [
          TextField(
            controller: _address,
            keyboardType: TextInputType.url,
            autocorrect: false,
            enableSuggestions: false,
            onSubmitted: (_) => _submit(),
            decoration: InputDecoration(labelText: 'Adresse', helperText: 'Exemple : 192.168.1.20:3001', errorText: _error, errorMaxLines: 6),
          ),
          const SizedBox(height: 24),
          Text("À changer seulement si le bureau vous le demande. Le téléphone doit être sur le même Wi-Fi que l'ordinateur du bureau.", style: Theme.of(context).textTheme.bodyMedium),
        ],
      );
}
