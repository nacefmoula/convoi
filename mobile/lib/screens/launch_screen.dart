import 'package:material_ui/material_ui.dart';

import '../app_name.dart';

/// Écran de lancement : le logo sur le fond de l'application, pendant que la session se lit.
/// Même fond que le lancement du système (clair ou sombre), pour qu'aucun flash blanc ne s'intercale.
class LaunchScreen extends StatelessWidget {
  const LaunchScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return Scaffold(
      body: Center(
        child: Semantics(
          label: '$appName, ouverture en cours',
          child: ExcludeSemantics(
            child: Image.asset(
              dark ? 'assets/logo-convoi-blanc.png' : 'assets/logo-convoi.png',
              width: 220,
            ),
          ),
        ),
      ),
    );
  }
}
