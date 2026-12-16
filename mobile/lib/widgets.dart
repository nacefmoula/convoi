import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// Icône dans un rond doux.
class RoundIcon extends StatelessWidget {
  const RoundIcon(this.icon, {super.key, this.size = 56, this.color, this.background});
  final IconData icon;
  final double size;
  final Color? color, background;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return Container(
      width: size, height: size,
      decoration: BoxDecoration(shape: BoxShape.circle, color: background ?? c.blueSoft),
      child: Icon(icon, size: size * 0.46, color: color ?? c.blue),
    );
  }
}

/// Écran à une tâche : illustration et texte au centre, actions toujours en bas.
/// Tablette en paysage : illustration à gauche, texte et actions à droite.
class TaskPage extends StatelessWidget {
  const TaskPage({super.key, required this.picture, required this.content, required this.actions, this.top});
  final Widget picture, content;
  final List<Widget> actions;
  final Widget? top;

  @override
  Widget build(BuildContext context) {
    final buttons = Column(
      mainAxisSize: MainAxisSize.min,
      children: [for (final (i, action) in actions.indexed) ...[if (i > 0) const SizedBox(height: 12), action]],
    );
    return Scaffold(
      body: SafeArea(
        child: LayoutBuilder(builder: (context, box) {
          Widget centered(List<Widget> children) => Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(24),
                  child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 560), child: Column(children: children)),
                ),
              );
          final wide = box.maxWidth > box.maxHeight && box.maxWidth >= 700;
          return Column(children: [
            ?top,
            Expanded(
              child: wide
                  ? Row(children: [Expanded(child: centered([picture])), Expanded(child: centered([content, const SizedBox(height: 32), buttons]))])
                  : centered([picture, const SizedBox(height: 32), content]),
            ),
            if (!wide)
              Padding(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
                child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 560), child: buttons),
              ),
          ]);
        }),
      ),
    );
  }
}

enum NoticeTone { gold, red }

/// Bandeau d'attention : couleur, icône et texte.
class Notice extends StatelessWidget {
  const Notice(this.text, {super.key, this.tone = NoticeTone.gold, this.icon = LucideIcons.triangleAlert, this.onTap});
  final String text;
  final NoticeTone tone;
  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final gold = tone == NoticeTone.gold;
    final color = gold ? c.goldText : c.red;
    return Material(
      color: gold ? c.goldSoft : c.redSoft,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Row(children: [
              Icon(icon, color: color),
              const SizedBox(width: 12),
              Expanded(child: Text(text)),
              if (onTap != null) Icon(LucideIcons.chevronRight, color: color),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Bouton principal qui montre son attente.
class ActionButton extends StatelessWidget {
  const ActionButton(this.label, {super.key, required this.onPressed, this.pending = false});
  final String label;
  final VoidCallback onPressed;
  final bool pending;

  @override
  Widget build(BuildContext context) => FilledButton(
        onPressed: pending ? null : onPressed,
        child: pending ? const SizedBox.square(dimension: 24, child: CircularProgressIndicator(strokeWidth: 3)) : Text(label, textAlign: TextAlign.center),
      );
}
