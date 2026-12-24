import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../api.dart';
import '../app_name.dart';
import '../errors.dart';
import '../format.dart';
import '../session.dart';
import '../sos.dart';
import '../theme.dart';
import '../widgets.dart';

/// Même règle que le bureau (`passwordProblem` dans l'API) : 8 signes au moins, avec trois des quatre sortes.
const passwordHint = '8 caractères au moins, avec trois de ces quatre sortes : minuscule, majuscule, chiffre, signe';
bool strongPassword(String value) {
  final families = [RegExp(r'\p{Ll}', unicode: true), RegExp(r'\p{Lu}', unicode: true), RegExp(r'\d'), RegExp(r'[^\p{L}\d]', unicode: true)];
  return value.length >= 8 && families.where((family) => family.hasMatch(value)).length >= 3;
}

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
  bool _pending = false;
  String? _error;

  /// Le bureau n'a pas répondu : l'adresse du serveur est peut-être à corriger.
  bool _unreachable = false;

  @override
  void dispose() {
    for (final field in [_email, _code, _password]) {
      field.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (_pending || !_form.currentState!.validate()) return;
    setState(() { _pending = true; _error = null; _unreachable = false; });
    final session = ref.read(sessionProvider.notifier);
    try {
      widget.activation
          ? await session.activate(_email.text, _code.text, _password.text)
          : await session.login(_email.text, _password.text);
    } catch (error) {
      if (mounted) setState(() { _error = humanError(error); _unreachable = error is ApiException && error.unreachable; });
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
                      child: Image.asset(dark ? 'assets/logo-convoi-blanc.png' : 'assets/logo-convoi.png', height: 96, semanticLabel: appName),
                    ),
                    const SizedBox(height: 32),
                    Text(activation ? 'Activer mon compte' : 'Connexion', style: text.headlineMedium),
                    const SizedBox(height: 4),
                    Text(
                      activation ? "Le bureau vous a remis un code d'activation. Choisissez ensuite votre mot de passe." : "Avec l'adresse e-mail donnée par le bureau.",
                      style: text.bodySmall,
                    ),
                    const SizedBox(height: 24),
                    if (ref.watch(sosCallProvider) case final call?) ...[
                      Notice("Votre SOS de ${hour(call.at)} n'est pas parti. Appelez le 112 ou le bureau. Il repartira si vous vous reconnectez.", tone: NoticeTone.red, icon: LucideIcons.siren, onClose: ref.read(sosCallProvider.notifier).cancel),
                      const SizedBox(height: 16),
                    ],
                    if (_error != null) ...[Notice(_error!, tone: NoticeTone.red), const SizedBox(height: 16)],
                    if (_unreachable) ...[
                      if (!production) OutlinedButton.icon(onPressed: () => context.push('/serveur'), icon: const Icon(LucideIcons.server), label: const Text("Vérifier l'adresse du serveur", textAlign: TextAlign.center)),
                      const SizedBox(height: 16),
                    ],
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
                    PasswordField(
                      controller: _password,
                      label: activation ? 'Nouveau mot de passe' : 'Mot de passe',
                      helper: activation ? passwordHint : null,
                      isNew: activation,
                      onSubmitted: _submit,
                      validator: (v) => v!.isEmpty
                          ? 'Saisissez votre mot de passe'
                          : activation && !strongPassword(v) ? passwordHint : null,
                    ),
                    const SizedBox(height: 24),
                    ActionButton(activation ? 'Activer mon compte' : 'Me connecter', onPressed: _submit, pending: _pending),
                    const SizedBox(height: 12),
                    TextButton(
                      onPressed: () => context.go(activation ? '/connexion' : '/activation'),
                      child: Text(activation ? "J'ai déjà un mot de passe" : 'Première connexion ? Activer mon compte', textAlign: TextAlign.center),
                    ),
                    if (!_unreachable && !production) TextButton(onPressed: () => context.push('/serveur'), child: Text('Adresse du serveur', style: text.bodySmall, textAlign: TextAlign.center)),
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

/// Mot de passe masqué, avec un œil pour le relire.
class PasswordField extends StatefulWidget {
  const PasswordField({super.key, required this.controller, required this.label, required this.onSubmitted, this.helper, this.validator, this.isNew = false});
  final TextEditingController controller;
  final String label;
  final String? helper;
  final VoidCallback onSubmitted;
  final FormFieldValidator<String>? validator;
  final bool isNew;

  @override
  State<PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<PasswordField> {
  bool _hidden = true;

  @override
  Widget build(BuildContext context) => TextFormField(
        controller: widget.controller,
        obscureText: _hidden,
        autofillHints: [widget.isNew ? AutofillHints.newPassword : AutofillHints.password],
        onFieldSubmitted: (_) => widget.onSubmitted(),
        decoration: InputDecoration(
          labelText: widget.label,
          helperText: widget.helper, helperMaxLines: 5, errorMaxLines: 5,
          suffixIcon: IconButton(
            tooltip: _hidden ? 'Afficher le mot de passe' : 'Masquer le mot de passe',
            constraints: const BoxConstraints(minWidth: 56, minHeight: 56),
            icon: Icon(_hidden ? LucideIcons.eye : LucideIcons.eyeOff, color: Convoi.of(context).ink2),
            onPressed: () => setState(() => _hidden = !_hidden),
          ),
        ),
        validator: widget.validator,
      );
}
