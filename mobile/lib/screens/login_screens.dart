import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// Connexion, ou activation du compte avec le code remis par le bureau.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key, this.activation = false});
  final bool activation;

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _code = TextEditingController();
  final _password = TextEditingController();
  bool _pending = false, _hidden = true;
  String? _error;

  @override
  void dispose() {
    for (final field in [_email, _code, _password]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (_pending || !_form.currentState!.validate()) return;
    setState(() { _pending = true; _error = null; });
    final session = ref.read(sessionProvider.notifier);
    try {
      widget.activation
          ? await session.activate(_email.text, _code.text, _password.text)
          : await session.login(_email.text, _password.text);
    } on ApiException catch (error) {
      if (mounted) setState(() => _error = error.message);
    } finally {
      if (mounted) setState(() => _pending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final activation = widget.activation;
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 480),
              child: AutofillGroup(
                child: Form(
                  key: _form,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Align(
                      alignment: Alignment.centerLeft,
                      child: Image.asset(dark ? 'assets/logo-convoi-blanc.png' : 'assets/logo-convoi.png', height: 96, semanticLabel: 'Convoi'),
                    ),
                    const SizedBox(height: 32),
                    Text(activation ? 'Activer mon compte' : 'Connexion', style: text.headlineMedium),
                    const SizedBox(height: 4),
                    Text(
                      activation ? "Le bureau vous a remis un code d'activation. Choisissez ensuite votre mot de passe." : "Avec l'adresse e-mail donnée par le bureau.",
                      style: text.bodySmall,
                    ),
                    const SizedBox(height: 24),
                    if (_error != null) ...[Notice(_error!, tone: NoticeTone.red), const SizedBox(height: 16)],
                    TextFormField(
                      controller: _email,
                      keyboardType: TextInputType.emailAddress,
                      textInputAction: TextInputAction.next,
                      autocorrect: false,
                      autofillHints: const [AutofillHints.username],
                      decoration: const InputDecoration(labelText: 'Adresse e-mail'),
                      validator: (v) => v!.contains('@') ? null : 'Saisissez votre adresse e-mail',
                    ),
                    const SizedBox(height: 16),
                    if (activation) ...[
                      TextFormField(
                        controller: _code,
                        textCapitalization: TextCapitalization.characters,
                        textInputAction: TextInputAction.next,
                        autocorrect: false,
                        decoration: const InputDecoration(labelText: "Code d'activation"),
                        validator: (v) => v!.trim().isEmpty ? 'Saisissez le code remis par le bureau' : null,
                      ),
                      const SizedBox(height: 16),
                    ],
                    TextFormField(
                      controller: _password,
                      obscureText: _hidden,
                      autofillHints: [activation ? AutofillHints.newPassword : AutofillHints.password],
                      onFieldSubmitted: (_) => _submit(),
                      decoration: InputDecoration(
                        labelText: activation ? 'Nouveau mot de passe' : 'Mot de passe',
                        helperText: activation ? '8 caractères au minimum' : null,
                        suffixIcon: IconButton(
                          tooltip: _hidden ? 'Afficher le mot de passe' : 'Masquer le mot de passe',
                          constraints: const BoxConstraints(minWidth: 56, minHeight: 56),
                          icon: Icon(_hidden ? LucideIcons.eye : LucideIcons.eyeOff, color: Convoi.of(context).ink2),
                          onPressed: () => setState(() => _hidden = !_hidden),
                        ),
                      ),
                      validator: (v) => v!.isEmpty
                          ? 'Saisissez votre mot de passe'
                          : activation && v.length < 8 ? 'Choisissez au moins 8 caractères' : null,
                    ),
                    const SizedBox(height: 24),
                    ActionButton(activation ? 'Activer mon compte' : 'Me connecter', onPressed: _submit, pending: _pending),
                    const SizedBox(height: 12),
                    TextButton(
                      onPressed: () => context.go(activation ? '/connexion' : '/activation'),
                      child: Text(activation ? "J'ai déjà un mot de passe" : 'Première connexion ? Activer mon compte', textAlign: TextAlign.center),
                    ),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
