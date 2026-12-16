import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'access.dart';
import 'screens/access_screens.dart';
import 'screens/home_screen.dart';
import 'screens/login_screens.dart';
import 'screens/training_screen.dart';
import 'session.dart';
import 'theme.dart';

void main() => runApp(const ProviderScope(child: ConvoiApp()));

/// Chemin imposé par l'état du compte : connexion, formation, autorisations, puis l'accueil.
String? guard(AsyncValue<Session> session, String path) {
  const steps = ['/connexion', '/activation', '/formation', '/autorisations', '/attente'];
  final now = session.value;
  if (now == null) return path == '/attente' ? null : '/attente';
  if (now.user == null) return path == '/connexion' || path == '/activation' ? null : '/connexion';
  final wanted = !now.trained ? '/formation' : !now.accessDone ? '/autorisations' : null;
  if (wanted != null) return path == wanted ? null : wanted;
  return steps.contains(path) ? '/' : null;
}

final routerProvider = Provider((ref) {
  final changed = ValueNotifier(0);
  ref.listen(sessionProvider, (_, _) => changed.value++);
  final router = GoRouter(
    refreshListenable: changed,
    redirect: (context, state) => guard(ref.read(sessionProvider), state.uri.path),
    routes: [
      GoRoute(path: '/', builder: (_, _) => const HomeScreen()),
      GoRoute(path: '/attente', builder: (_, _) => const Scaffold(body: Center(child: CircularProgressIndicator()))),
      GoRoute(path: '/connexion', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/activation', builder: (_, _) => const LoginScreen(key: ValueKey('activation'), activation: true)),
      GoRoute(path: '/formation', builder: (_, _) => const TrainingScreen()),
      GoRoute(path: '/autorisations', builder: (_, _) => const FirstAccessScreen()),
      GoRoute(
        path: '/autorisation/:index',
        builder: (context, state) => AccessPage(access: Access.values[int.parse(state.pathParameters['index']!)], onDone: () => context.pop()),
      ),
    ],
  );
  ref.onDispose(() {
    router.dispose();
    changed.dispose();
  });
  return router;
});

class ConvoiApp extends ConsumerWidget {
  const ConvoiApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => MaterialApp.router(
        title: 'Convoi Conducteur',
        debugShowCheckedModeBanner: false,
        theme: convoiTheme(Brightness.light),
        darkTheme: convoiTheme(Brightness.dark),
        routerConfig: ref.watch(routerProvider),
      );
}
