import 'package:material_ui/material_ui.dart';

import 'theme.dart';

/// Classes de largeur de Material 3, mesurées sur la fenêtre (pas sur l'appareil) :
/// le multi-fenêtre, le pliable et la rotation changent la taille sans changer d'appareil.
enum WindowSize {
  compact,
  medium,
  expanded;

  static const mediumFrom = 600.0, expandedFrom = 840.0;

  static WindowSize ofWidth(double width) => width < mediumFrom ? compact : (width < expandedFrom ? medium : expanded);

  /// Se reconstruit quand la fenêtre change de taille.
  static WindowSize of(BuildContext context) => ofWidth(MediaQuery.sizeOf(context).width);

  bool get isCompact => this == compact;
}

/// Largeur de lecture maximale : le contenu reste centré au lieu de s'étirer sur une tablette.
class ContentMaxWidth extends StatelessWidget {
  /// Formulaires et listes (640 dp).
  const ContentMaxWidth({super.key, required this.child}) : maxWidth = formWidth;

  /// Écrans larges, liste et détail côte à côte (1100 dp).
  const ContentMaxWidth.wide({super.key, required this.child}) : maxWidth = wideWidth;

  static const formWidth = 640.0, wideWidth = 1100.0;
  final double maxWidth;
  final Widget child;

  @override
  Widget build(BuildContext context) => Align(
        alignment: Alignment.topCenter,
        child: ConstrainedBox(constraints: BoxConstraints(maxWidth: maxWidth), child: SizedBox(width: double.infinity, child: child)),
      );
}

typedef AdaptiveDestination = (IconData icon, String label);

/// Mêmes destinations partout : barre en bas en Compact, rail à gauche en Medium et Expanded.
/// Le contenu garde son état quand la fenêtre change de classe (rotation, redimensionnement, pliage).
class AdaptiveScaffold extends StatefulWidget {
  const AdaptiveScaffold({
    super.key,
    required this.destinations,
    required this.selectedIndex,
    required this.onSelected,
    required this.body,
    required this.action,
  });

  final List<AdaptiveDestination> destinations;
  final int selectedIndex;
  final ValueChanged<int> onSelected;
  final Widget body;

  /// Bouton toujours à portée (le SOS), de la taille demandée : à droite de la barre, ou sous le rail.
  final Widget Function(double size) action;

  @override
  State<AdaptiveScaffold> createState() => _AdaptiveScaffoldState();
}

class _AdaptiveScaffoldState extends State<AdaptiveScaffold> {
  // La clé garde l'état du contenu d'une disposition à l'autre
  final _body = GlobalKey();

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final body = KeyedSubtree(key: _body, child: widget.body);

    if (WindowSize.of(context).isCompact) {
      return Scaffold(
        body: SafeArea(bottom: false, child: body),
        bottomNavigationBar: ColoredBox(
          color: c.card,
          child: SafeArea(
            top: false,
            child: Row(children: [
              Expanded(
                child: NavigationBar(
                  backgroundColor: c.card, indicatorColor: c.blueSoft, elevation: 0,
                  selectedIndex: widget.selectedIndex, onDestinationSelected: widget.onSelected,
                  destinations: [for (final (icon, label) in widget.destinations) NavigationDestination(icon: Icon(icon), label: label)],
                ),
              ),
              Padding(padding: const EdgeInsets.fromLTRB(4, 4, 12, 4), child: widget.action(68)),
            ]),
          ),
        ),
      );
    }

    return Scaffold(
      body: SafeArea(
        child: Row(children: [
          // Défile si la fenêtre est basse ou le texte agrandi : aucune destination n'est coupée
          ColoredBox(
            color: c.card,
            child: Column(children: [
              Expanded(
                child: LayoutBuilder(
                  builder: (context, box) => SingleChildScrollView(
                    child: ConstrainedBox(
                      constraints: BoxConstraints(minHeight: box.maxHeight),
                      child: IntrinsicHeight(
                        child: NavigationRail(
                          backgroundColor: c.card, labelType: NavigationRailLabelType.all, indicatorColor: c.blueSoft, minWidth: 96,
                          selectedIndex: widget.selectedIndex, onDestinationSelected: widget.onSelected,
                          destinations: [
                            for (final (icon, label) in widget.destinations)
                              NavigationRailDestination(icon: Icon(icon), label: Text(label), padding: const EdgeInsets.symmetric(vertical: 8)),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              // Hors de la partie qui défile : jamais sous le bas de l'écran d'un téléphone couché
              Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: widget.action(72)),
            ]),
          ),
          Expanded(child: body),
        ]),
      ),
    );
  }
}
