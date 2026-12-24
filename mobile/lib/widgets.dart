import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import 'adaptive.dart';
import 'api.dart';
import 'errors.dart';
import 'format.dart';
import 'models.dart';
import 'sos_button.dart';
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
/// Medium et Expanded : illustration à gauche, texte et actions à droite.
/// Assez de hauteur pour garder un rappel fixe en haut (clavier fermé, téléphone droit, texte pas trop grand). Sinon il défile avec la page.
bool isTall(BuildContext context, double height) => height / MediaQuery.textScalerOf(context).scale(1) > 520;

class TaskPage extends StatefulWidget {
  const TaskPage({super.key, required this.picture, required this.content, required this.actions, this.top, this.sos = false});
  final Widget picture, content;
  final List<Widget> actions;
  final Widget? top;

  /// Bouton SOS en haut à droite.
  final bool sos;

  @override
  State<TaskPage> createState() => _TaskPageState();
}

class _TaskPageState extends State<TaskPage> {
  // Les clés gardent l'état du contenu quand la fenêtre change de disposition
  final _picture = GlobalKey(), _content = GlobalKey(), _buttons = GlobalKey();

  @override
  Widget build(BuildContext context) {
    final picture = KeyedSubtree(key: _picture, child: widget.picture);
    final content = KeyedSubtree(key: _content, child: widget.content);
    final buttons = KeyedSubtree(
      key: _buttons,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [for (final (i, action) in widget.actions.indexed) ...[if (i > 0) const SizedBox(height: 12), action]],
      ),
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
          final wide = !WindowSize.of(context).isCompact && box.maxWidth > box.maxHeight;
          final tall = isTall(context, box.maxHeight);
          final scrolled = [if (widget.sos && !tall) const SosPending()];
          return Column(children: [
            ?widget.top,
            if (widget.sos) const Padding(padding: EdgeInsets.fromLTRB(24, 8, 16, 0), child: Align(alignment: Alignment.centerRight, child: SosButton())),
            if (widget.sos && tall) const SosPending(),
            Expanded(
              child: wide
                  ? Row(children: [Expanded(child: centered([picture])), Expanded(child: centered([...scrolled, content, const SizedBox(height: 32), buttons]))])
                  : centered([...scrolled, picture, const SizedBox(height: 32), content]),
            ),
            if (!wide)
              Padding(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
                // Très peu de place (clavier, texte agrandi) : les boutons défilent au lieu de déborder
                child: ConstrainedBox(constraints: BoxConstraints(maxWidth: 560, maxHeight: box.maxHeight * 0.4), child: SingleChildScrollView(child: buttons)),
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
  const Notice(this.text, {super.key, this.tone = NoticeTone.gold, this.icon = LucideIcons.triangleAlert, this.onTap, this.onClose});
  final String text;
  final NoticeTone tone;
  final IconData icon;
  final VoidCallback? onTap;

  /// Avis à fermer une fois lu.
  final VoidCallback? onClose;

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
              if (onClose != null)
                IconButton(onPressed: onClose, icon: Icon(LucideIcons.x, color: color), tooltip: 'Fermer cet avis', constraints: const BoxConstraints(minWidth: 56, minHeight: 56)),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Bouton principal qui montre son attente. `look` : couleur, texte et icône propres à l'étape (mission).
class ActionButton extends StatelessWidget {
  const ActionButton(this.label, {super.key, required this.onPressed, this.pending = false, this.look});
  final String label;
  final VoidCallback onPressed;
  final bool pending;
  final ButtonLook? look;

  @override
  Widget build(BuildContext context) {
    final child = pending ? SizedBox.square(dimension: 24, child: CircularProgressIndicator(strokeWidth: 3, color: look?.foreground, semanticsLabel: '$label : en cours')) : Text(label, textAlign: TextAlign.center);
    final style = look == null ? null : FilledButton.styleFrom(backgroundColor: look!.background, foregroundColor: look!.foreground, disabledBackgroundColor: look!.background.withValues(alpha: .6));
    if (look == null || pending) return FilledButton(style: style, onPressed: pending ? null : onPressed, child: child);
    return FilledButton.icon(style: style, onPressed: onPressed, icon: Icon(look!.icon), label: child);
  }
}

/// Apparence d'un bouton d'étape : fond, texte et icône. Le texte reste lisible (≥ 4,5:1) sur son fond, clair ou sombre.
class ButtonLook {
  const ButtonLook(this.icon, this.background, this.foreground);
  final IconData icon;
  final Color background, foreground;
}

/// Gabarit gris qui pulse doucement à la place d'un contenu en chargement. Fixe si « réduire les animations » est actif.
class Skeleton extends StatefulWidget {
  const Skeleton({super.key, this.height = 16, this.width, this.radius = 8});
  final double height, radius;
  final double? width;

  @override
  State<Skeleton> createState() => _SkeletonState();
}

class _SkeletonState extends State<Skeleton> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(vsync: this, duration: const Duration(milliseconds: 900));
  bool _still = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _still = MediaQuery.disableAnimationsOf(context);
    if (_still) {
      _pulse.stop();
    } else if (!_pulse.isAnimating) {
      _pulse.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return AnimatedBuilder(
      animation: _pulse,
      builder: (_, _) => Container(
        width: widget.width,
        height: widget.height,
        decoration: BoxDecoration(color: Color.lerp(c.line, c.ink2.withValues(alpha: .35), _still ? 0 : _pulse.value * .5), borderRadius: BorderRadius.circular(widget.radius)),
      ),
    );
  }
}

/// Une carte en chargement : même cadre qu'`AppCard`, quelques lignes grises. Annoncée « Chargement » aux lecteurs d'écran.
class SkeletonCard extends StatelessWidget {
  const SkeletonCard({super.key, this.lines = 3});
  final int lines;

  @override
  Widget build(BuildContext context) => Semantics(
        label: 'Chargement en cours',
        container: true,
        child: ExcludeSemantics(
          child: AppCard(children: [
            const Skeleton(height: 24, width: 180),
            for (var i = 1; i < lines; i++) ...[const SizedBox(height: 12), Skeleton(width: i.isOdd ? 260 : 140)],
          ]),
        ),
      );
}

/// État vide utile : une phrase et l'action qui suit.
class EmptyNote extends StatelessWidget {
  const EmptyNote(this.text, {super.key, required this.actionLabel, required this.onAction, this.icon = LucideIcons.inbox});
  final String text, actionLabel;
  final VoidCallback onAction;
  final IconData icon;

  @override
  Widget build(BuildContext context) => AppCard(children: [
        Row(children: [
          RoundIcon(icon),
          const SizedBox(width: 16),
          Expanded(child: Text(text, style: Theme.of(context).textTheme.bodyLarge)),
        ]),
        const SizedBox(height: 16),
        OutlinedButton(onPressed: onAction, child: Text(actionLabel)),
      ]);
}

/// Carte blanche (ou sombre) à bord fin.
class AppCard extends StatelessWidget {
  const AppCard({super.key, required this.children, this.onTap, this.selected = false});
  final List<Widget> children;
  final VoidCallback? onTap;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return Material(
      color: selected ? c.blueSoft : c.card,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: selected ? c.blue : c.line, width: selected ? 2 : 1),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(padding: const EdgeInsets.all(20), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children)),
      ),
    );
  }
}

enum Tone { neutral, blue, gold, red, green }

/// Étiquette de statut : mêmes libellés, icônes et couleurs que le back-office.
class StatusTag extends StatelessWidget {
  const StatusTag(this.label, this.icon, this.tone, {super.key});
  final String label;
  final IconData icon;
  final Tone tone;

  static StatusTag mission(MissionStatus status) => switch (status) {
        MissionStatus.planned => const StatusTag('Prévue', LucideIcons.calendar, Tone.blue),
        MissionStatus.inProgress => const StatusTag('En cours', LucideIcons.navigation, Tone.blue),
        MissionStatus.delivered => const StatusTag('Livrée', LucideIcons.circleCheck, Tone.green),
        MissionStatus.cancelled => const StatusTag('Annulée', LucideIcons.x, Tone.neutral),
      };

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final (color, background) = switch (tone) {
      Tone.neutral => (c.ink2, c.line),
      Tone.blue => (Theme.of(context).brightness == Brightness.dark ? const Color(0xFF9DB4F5) : c.blue, c.blueSoft),
      Tone.gold => (c.goldText, c.goldSoft),
      Tone.red => (c.redText, c.redSoft),
      Tone.green => (c.successText, c.successSoft),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(color: background, borderRadius: BorderRadius.circular(999)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 18, color: color),
        const SizedBox(width: 6),
        Flexible(child: Text(label, style: Theme.of(context).textTheme.bodySmall!.copyWith(color: color, fontWeight: FontWeight.w600))),
      ]),
    );
  }
}

/// Écran d'une étape : retour et titre en haut, contenu qui défile, actions toujours en bas.
/// `embedded` : volet de détail à droite d'une liste (Medium et Expanded), sans retour ni SOS.
class StepPage extends StatelessWidget {
  const StepPage({super.key, required this.title, this.step, required this.children, this.actions = const [], this.onBack, this.sos = true, this.embedded = false});
  final String title;

  /// Bouton SOS en haut à droite : le bas est pris par l'action principale.
  final bool sos;

  /// « Étape 2 / 5 »
  final String? step;
  final List<Widget> children, actions;
  final VoidCallback? onBack;
  final bool embedded;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    Widget narrow(Widget child) => Center(heightFactor: 1, child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: ContentMaxWidth.formWidth), child: SizedBox(width: double.infinity, child: child)));
    final page = LayoutBuilder(builder: (context, box) {
      final pinned = sos && !embedded && isTall(context, box.maxHeight);
      return Column(children: [
          if (embedded)
            Padding(padding: const EdgeInsets.fromLTRB(24, 16, 24, 0), child: Align(alignment: Alignment.centerLeft, child: Text(title, style: text.bodySmall)))
          else
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 8, 16, 0),
              child: Row(children: [
                IconButton(
                  onPressed: onBack ?? () => Navigator.of(context).maybePop(),
                  icon: const Icon(LucideIcons.arrowLeft), tooltip: 'Retour', constraints: const BoxConstraints(minWidth: 56, minHeight: 56),
                ),
                const SizedBox(width: 4),
                // Le titre grossit avec le texte système, jusqu'à ×1,5 : au-delà il mangerait l'écran
                Expanded(
                  child: MediaQuery.withClampedTextScaling(
                    maxScaleFactor: 1.5,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: text.titleLarge), if (step != null) Text(step!, style: text.bodySmall)]),
                  ),
                ),
                if (sos) ...[const SizedBox(width: 12), const SosButton()],
              ]),
            ),
          // Les deux places restent dans l'arbre : le champ en cours de saisie garde le clavier quand la hauteur change
          pinned ? const SosPending() : const SizedBox.shrink(),
          Expanded(
            child: ListView(
              padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
              children: [sos && !embedded && !pinned ? const SosPending() : const SizedBox.shrink(), for (final child in children) narrow(child)],
            ),
          ),
          if (actions.isNotEmpty)
            // Clavier ouvert, paysage ou texte très grand : les actions défilent plutôt que de couvrir le contenu
            ConstrainedBox(
              constraints: BoxConstraints(maxHeight: box.maxHeight * 0.4),
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
                child: narrow(Column(children: [for (final (i, action) in actions.indexed) ...[if (i > 0) const SizedBox(height: 12), action]])),
              ),
            ),
        ]);
    });
    return embedded ? page : Scaffold(body: SafeArea(child: page));
  }
}

/// Réponse par grosses cibles : une seule choisie. `null` : pas encore de réponse.
class Choices<T> extends StatelessWidget {
  const Choices({super.key, required this.options, required this.value, required this.onChanged});
  final Map<T, String> options;
  final T? value;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return Row(children: [
      for (final (i, MapEntry(:key, value: label)) in options.entries.indexed) ...[
        if (i > 0) const SizedBox(width: 12),
        Expanded(
          child: Semantics(
            selected: key == value,
            child: OutlinedButton(
              onPressed: () => onChanged(key),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 56), padding: const EdgeInsets.symmetric(horizontal: 4),
                backgroundColor: key == value ? c.blue : c.card, foregroundColor: key == value ? Colors.white : c.ink,
                side: BorderSide(color: key == value ? c.blue : c.line, width: 2),
              ),
              child: FittedBox(fit: BoxFit.scaleDown, child: Text(label)),
            ),
          ),
        ),
      ],
    ]);
  }
}

/// Un choix parmi plusieurs libellés de longueurs différentes : grosses cibles, à la ligne si besoin.
class Options<T> extends StatelessWidget {
  const Options({super.key, required this.options, required this.value, required this.onChanged});
  final Map<T, String> options;
  final T? value;
  final ValueChanged<T> onChanged;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return Wrap(spacing: 12, runSpacing: 12, children: [
      for (final MapEntry(:key, value: label) in options.entries)
        Semantics(
          selected: key == value,
          child: OutlinedButton.icon(
            onPressed: () => onChanged(key),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size(0, 56), padding: const EdgeInsets.symmetric(horizontal: 16),
              backgroundColor: key == value ? c.blue : c.card, foregroundColor: key == value ? Colors.white : c.ink,
              side: BorderSide(color: key == value ? c.blue : c.line, width: 2),
            ),
            icon: key == value ? const Icon(LucideIcons.check, size: 20) : null,
            label: Text(label),
          ),
        ),
    ]);
  }
}

/// Champ jour : ouvre le calendrier du téléphone.
class DayField extends StatelessWidget {
  const DayField({super.key, required this.label, required this.value, required this.first, required this.last, required this.onChanged});
  final String label;
  final DateTime? value;
  final DateTime first, last;
  final ValueChanged<DateTime> onChanged;

  @override
  Widget build(BuildContext context) => OutlinedButton.icon(
        style: OutlinedButton.styleFrom(alignment: Alignment.centerLeft, backgroundColor: Convoi.of(context).card),
        icon: const Icon(LucideIcons.calendar),
        label: Text('$label : ${value == null ? 'choisir' : fullDay(value!)}'),
        onPressed: () async {
          final start = value ?? DateTime.now();
          final day = await showDatePicker(
            context: context, firstDate: first, lastDate: last, locale: const Locale('fr'),
            initialDate: start.isBefore(first) ? first : start.isAfter(last) ? last : start,
          );
          if (day != null) onChanged(day);
        },
      );
}

/// Photos déjà prises, avec suppression, et bouton pour en ajouter.
class PhotoStrip extends StatelessWidget {
  const PhotoStrip({super.key, required this.photos, required this.addLabel, required this.onAdd, required this.onRemove});
  final List<Uint8List> photos;
  final String addLabel;
  final VoidCallback onAdd;
  final ValueChanged<int> onRemove;

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (photos.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Wrap(spacing: 12, runSpacing: 12, children: [
              for (final (i, photo) in photos.indexed)
                Stack(children: [
                  ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.memory(photo, width: 132, height: 168, fit: BoxFit.cover, cacheWidth: 400, semanticLabel: 'Photo ${i + 1}')),
                  Positioned(
                    right: 0, top: 0,
                    child: IconButton.filled(
                      onPressed: () => onRemove(i), tooltip: 'Supprimer la photo ${i + 1}',
                      style: IconButton.styleFrom(minimumSize: const Size(56, 56), backgroundColor: Colors.black54, foregroundColor: Colors.white),
                      icon: const Icon(LucideIcons.trash2),
                    ),
                  ),
                ]),
            ]),
          ),
        OutlinedButton.icon(onPressed: onAdd, icon: const Icon(LucideIcons.camera), label: Text(addLabel)),
      ]);
}

/// Message court en haut de l'écran, pour ne pas recouvrir le bouton principal : succès (coche) ou erreur.
void say(BuildContext context, String message, {bool error = false}) {
  final c = Convoi.of(context);
  final screen = MediaQuery.of(context);
  // 290 : la place du message, plus la barre d'onglets de l'écran du dessous, qui l'affiche aussi
  final below = screen.size.height - screen.viewInsets.bottom - screen.padding.vertical - 290;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      duration: Duration(seconds: error ? 6 : 2),
      behavior: SnackBarBehavior.floating,
      margin: EdgeInsets.fromLTRB(24, 0, 24, below.clamp(0, double.infinity)),
      backgroundColor: error ? c.redSoft : c.successSoft,
      content: Row(children: [
        Icon(error ? LucideIcons.triangleAlert : LucideIcons.check, color: error ? c.red : c.success),
        const SizedBox(width: 12),
        Expanded(child: Text(message, style: TextStyle(fontFamily: 'Inter', fontSize: 17, color: c.ink))),
      ]),
    ));
}

/// Lance une action de l'API et affiche l'erreur éventuelle, en clair (ce qui s'est passé, quoi faire). Vrai si elle a réussi.
Future<bool> attempt(BuildContext context, Future<void> Function() action) async {
  try {
    await action();
    return true;
  } catch (error, stack) {
    if (error is! ApiException) debugPrint('$error\n$stack');
    if (context.mounted) say(context, humanError(error), error: true);
    return false;
  }
}

Future<bool> confirm(BuildContext context, {required String title, required String message, required String yes, String no = 'Annuler'}) async =>
    await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title, style: Theme.of(context).textTheme.titleLarge),
        content: Text(message, style: Theme.of(context).textTheme.bodyLarge),
        actionsOverflowButtonSpacing: 12,
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(no)),
          FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(64, 56)), onPressed: () => Navigator.pop(context, true), child: Text(yes)),
        ],
      ),
    ) ??
    false;

/// Empêche de perdre une saisie par un retour involontaire. Le retour recule d'abord d'une étape.
class KeepWork extends StatelessWidget {
  const KeepWork({super.key, required this.dirty, required this.sending, required this.onStepBack, required this.child});

  /// Des photos ou des réponses seraient perdues.
  final bool dirty;

  /// Envoi en cours : on attend sa fin, le conducteur doit savoir s'il est arrivé.
  final bool sending;

  /// Absent à la première étape.
  final VoidCallback? onStepBack;
  final Widget child;

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: !dirty && !sending && onStepBack == null,
        onPopInvokedWithResult: (popped, _) async {
          if (popped) return;
          if (sending) return say(context, 'Envoi en cours : patientez un instant.', error: true);
          if (onStepBack != null) return onStepBack!();
          final leave = await confirm(context, title: 'Quitter sans envoyer ?', message: 'Vos photos et vos réponses seront perdues.', yes: 'Quitter', no: 'Continuer');
          if (leave && context.mounted) Navigator.of(context).pop();
        },
        child: child,
      );
}

/// Contenu chargé depuis l'API : attente, erreur avec « Réessayer », ou données.
class Loaded<T> extends StatelessWidget {
  const Loaded(this.value, {super.key, required this.retry, required this.builder, this.skeleton});
  final AsyncValue<T> value;
  final VoidCallback retry;
  final Widget Function(T data) builder;

  /// Gabarit montré pendant le chargement, à la place de la roue (Ma journée et Missions).
  final Widget? skeleton;

  @override
  Widget build(BuildContext context) {
    // Une relecture ratée garde les dernières données à l'écran
    if (value.hasValue) return builder(value.requireValue);
    if (!value.hasError) return skeleton ?? const Padding(padding: EdgeInsets.all(48), child: Center(child: CircularProgressIndicator()));
    final error = value.error;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Notice(error is ApiException ? humanError(error) : "Ces informations n'ont pas pu être lues. Réessayez ; si cela continue, prévenez le bureau.", icon: LucideIcons.cloudOff),
      const SizedBox(height: 12),
      OutlinedButton(onPressed: retry, child: const Text('Réessayer')),
    ]);
  }
}
