import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import 'access.dart';
import 'app_name.dart';
import 'data.dart';
import 'external.dart';
import 'feel.dart';
import 'messages.dart';
import 'screens/access_screens.dart';
import 'screens/delivered_screen.dart';
import 'screens/duty_screens.dart';
import 'screens/expense_screens.dart';
import 'screens/home_screen.dart';
import 'screens/inspection_screen.dart';
import 'screens/launch_screen.dart';
import 'screens/lock_screen.dart';
import 'screens/leave_screens.dart';
import 'screens/login_screens.dart';
import 'screens/message_screens.dart';
import 'screens/mission_screens.dart';
import 'screens/profile_screen.dart';
import 'screens/repair_screens.dart';
import 'screens/server_screen.dart';
import 'screens/shell.dart';
import 'screens/sos_screen.dart';
import 'screens/training_screen.dart';
import 'screens/waybill_screens.dart';
import 'session.dart';
import 'sos.dart';
import 'widgets.dart';
import 'theme.dart';
import 'tracking.dart';

void main() {
  // Écran impossible à construire (bug) : une phrase simple au lieu du rectangle gris de Flutter
  if (kReleaseMode) ErrorWidget.builder = (_) => const BrokenView();
  runApp(const ProviderScope(child: ConvoiApp()));
}

class BrokenView extends StatelessWidget {
  const BrokenView({super.key});

  @override
  Widget build(BuildContext context) => const Directionality(
        textDirection: TextDirection.ltr,
        child: ColoredBox(
          color: Color(0xFFF4F6F8),
          child: Center(
            child: Padding(
              padding: EdgeInsets.all(24),
              child: Text(
                "Cette partie n'a pas pu s'afficher. Fermez l'application, rouvrez-la, et prévenez le bureau si cela continue.",
                textAlign: TextAlign.center,
                style: TextStyle(fontFamily: 'Inter', fontSize: 17, color: Color(0xFF111111)),
              ),
            ),
          ),
        ),
      );
}

/// Chemin imposé par l'état du compte : connexion, formation, autorisations, puis l'accueil.
String? guard(AsyncValue<Session> session, String path) {
  const steps = ['/connexion', '/activation', '/formation', '/autorisations', '/attente', '/serveur'];
  final now = session.value;
  if (now == null) return path == '/attente' ? null : '/attente';
  if (now.user == null) return path == '/connexion' || path == '/activation' || path == '/serveur' ? null : '/connexion';
  // L'appel d'abord, même pendant « Revoir la formation »
  if (path == '/sos' || path.startsWith('/autorisation/')) return null;
  final wanted = !now.trained ? '/formation' : !now.accessDone ? '/autorisations' : null;
  if (wanted != null) return path == wanted ? null : wanted;
  return steps.contains(path) ? '/' : null;
}

final _messages = GlobalKey<ScaffoldMessengerState>();

/// Ouvrir un écran retire le message de l'écran précédent : il recouvrirait le nouveau.
class _ClearMessages extends NavigatorObserver {
  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) =>
      WidgetsBinding.instance.addPostFrameCallback((_) => _messages.currentState?.removeCurrentSnackBar());
}

final routerProvider = Provider((ref) {
  final changed = ValueNotifier(0);
  ref.listen(sessionProvider, (_, _) => changed.value++);
  final router = GoRouter(
    refreshListenable: changed,
    observers: [_ClearMessages()],
    redirect: (context, state) => guard(ref.read(sessionProvider), state.uri.path),
    routes: [
      StatefulShellRoute.indexedStack(
        // Arrivée sur « Ma journée » en fondu (200 ms), sans animation si « réduire les animations » est actif
        pageBuilder: (context, state, tabs) => CustomTransitionPage(
          key: state.pageKey,
          child: Shell(tabs),
          transitionDuration: motion(context),
          reverseTransitionDuration: motion(context),
          transitionsBuilder: (_, animation, _, child) => FadeTransition(opacity: animation, child: child),
        ),
        branches: [
          for (final (path, screen) in const [('/', HomeScreen()), ('/missions', MissionsScreen()), ('/lettres', WaybillsScreen()), ('/profil', ProfileScreen())])
            StatefulShellBranch(routes: [GoRoute(path: path, builder: (_, _) => screen)]),
        ],
      ),
      // Sans transition : ouvert depuis l'écran verrouillé, l'application apparaîtrait dessous pendant l'animation
      GoRoute(path: '/sos', pageBuilder: (_, state) => NoTransitionPage(key: state.pageKey, child: SosScreen(follow: state.uri.queryParameters.containsKey('suivi')))),
      GoRoute(path: '/service', builder: (_, _) => const StartDutyScreen()),
      GoRoute(path: '/camion', builder: (_, _) => const ChooseVehicleScreen()),
      GoRoute(path: '/localisation', builder: (_, _) => const LocationRequiredScreen()),
      GoRoute(path: '/etat-des-lieux/:target', builder: (_, state) => InspectionScreen(truck: state.pathParameters['target'] == 'truck')),
      GoRoute(path: '/mission/:id', builder: (_, state) => MissionScreen(state.pathParameters['id']!)),
      GoRoute(path: '/mission/:id/livree', builder: (_, state) => DeliveredScreen(state.pathParameters['id']!)),
      GoRoute(path: '/conges', builder: (_, _) => const LeavesScreen()),
      GoRoute(path: '/conge', builder: (_, _) => const AskLeaveScreen()),
      GoRoute(path: '/frais', builder: (_, _) => const ExpensesScreen()),
      GoRoute(path: '/note-de-frais', builder: (_, _) => const AddExpenseScreen()),
      GoRoute(path: '/pannes', builder: (_, _) => const RepairsScreen()),
      GoRoute(path: '/panne', builder: (_, _) => const ReportScreen()),
      GoRoute(path: '/maintenance', builder: (_, _) => const ReportScreen(maintenance: true)),
      GoRoute(path: '/messages', builder: (_, _) => const MessagesScreen()),
      GoRoute(path: '/message/:id', builder: (_, state) => MessageScreen(state.pathParameters['id']!)),
      GoRoute(path: '/lettre', builder: (_, state) => ScanScreen(missionId: state.uri.queryParameters['mission'])),
      GoRoute(path: '/attente', builder: (_, _) => const LaunchScreen()),
      GoRoute(path: '/connexion', builder: (_, _) => const LoginScreen()),
      GoRoute(path: '/activation', builder: (_, _) => const LoginScreen(key: ValueKey('activation'), activation: true)),
      GoRoute(path: '/serveur', builder: (_, _) => const ServerScreen()),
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

/// L'écran SOS est affiché (ou la demande d'accès à l'appareil photo, ouverte par lui). Il passe devant l'écran réduit de
/// conduite, les messages et le verrou. Lu dans le navigateur : toujours juste, même si la session se ferme entre-temps.
final sosOpenProvider = NotifierProvider<SosOpen, bool>(SosOpen.new);

class SosOpen extends Notifier<bool> {
  @override
  bool build() {
    final pages = ref.watch(routerProvider).routerDelegate;
    bool onTop() => pages.currentConfiguration.matches.reversed
        .map((page) => page.matchedLocation).skipWhile((path) => path.startsWith('/autorisation/')).firstOrNull == '/sos';
    void update() => ref.mounted && state != onTop() ? state = onTop() : null;
    void moved() => SchedulerBinding.instance.schedulerPhase == SchedulerPhase.persistentCallbacks
        ? SchedulerBinding.instance.addPostFrameCallback((_) => update()) // écran en construction : rien ne se change maintenant
        : update();
    pages.addListener(moved);
    ref.onDispose(() => pages.removeListener(moved));
    return onTop();
  }
}

class ConvoiApp extends ConsumerWidget {
  const ConvoiApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final onDuty = ref.watch(dutyProvider.select((d) => d.value != null));
    // Écouté ici, à la racine : le suivi continue quel que soit l'écran affiché
    final driving = ref.watch(gpsProvider.select((g) => g.driving));
    final sosOpen = ref.watch(sosOpenProvider);
    final locked = ref.watch(sessionProvider.select((s) => s.value?.locked ?? false));
    ref.watch(keepAwakeProvider);
    ref.watch(bellProvider);
    // Parti alors que l'écran SOS est fermé : le conducteur le sait, où qu'il soit
    ref.listen(sosCallProvider, (before, now) {
      final screen = ref.read(routerProvider).routerDelegate.navigatorKey.currentContext;
      final sent = now == null && before != null && before.requestId == ref.read(sosCallProvider.notifier).sentId;
      if (sent && screen != null && !ref.read(sosOpenProvider)) say(screen, 'SOS envoyé au bureau');
    });
    final message = ref.watch(messageToShowProvider);
    final Widget? cover;
    if (locked && !sosOpen) {
      // Le verrou d'abord : rien de l'application n'est lisible ni touchable avant l'empreinte, le visage ou le mot de passe
      cover = const LockScreen();
    } else if (driving && !sosOpen) {
      cover = const DrivingScreen();
    } else {
      cover = message == null ? null : MessageAlert(message, key: ValueKey(message.id));
    }
    return MaterialApp.router(
      title: appName,
      scaffoldMessengerKey: _messages,
      debugShowCheckedModeBanner: false,
      locale: const Locale('fr'),
      supportedLocales: const [Locale('fr')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      theme: convoiTheme(Brightness.light),
      darkTheme: convoiTheme(Brightness.dark),
      // Sombre en service (cabine de nuit), sinon comme le téléphone
      themeMode: onDuty ? ThemeMode.dark : ThemeMode.system,
      routerConfig: ref.watch(routerProvider),
      // L'écran en cours est gardé dessous : il revient tel quel à l'arrêt
      builder: (context, child) => LockWatcher(
        child: Stack(children: [
          ExcludeFocus(excluding: cover != null, child: child!),
          if (cover != null) Positioned.fill(child: cover),
        ]),
      ),
    );
  }
}
