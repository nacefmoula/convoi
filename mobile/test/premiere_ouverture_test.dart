import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/main.dart';
import 'package:material_ui/material_ui.dart';

class FakeStore implements Store {
  final data = <String, String>{};
  @override
  Future<String?> read(String key) async => data[key];
  @override
  Future<void> write(String key, String value) async => data[key] = value;
  @override
  Future<void> delete(String key) async => data.remove(key);
}

class FakeApi implements Api {
  @override
  Future<Map<String, dynamic>> login(Map<String, dynamic> body) async {
    if (body['password'] != 'Demo1234!') throw ApiException('Identifiant ou mot de passe incorrect');
    return {
      'accessToken': 'a', 'refreshToken': 'r',
      'user': {'id': 'u1', 'email': body['email'], 'firstName': 'Marc', 'role': (body['email'] as String).startsWith('admin') ? 'SUPER_ADMIN' : 'CONDUCTEUR'},
    };
  }

  @override
  Future<void> activate(Map<String, dynamic> body) async {}
  @override
  Future<void> logout() async {}
}

class FakeAccess implements AccessService {
  FakeAccess(this.answers);
  /// Réponse du conducteur à chaque demande.
  final Map<Access, AccessState> answers;
  final asked = <Access>[];
  @override
  Future<AccessState> status(Access access) async => asked.contains(access) ? answers[access]! : AccessState.missing;
  @override
  Future<AccessState> request(Access access) async {
    asked.add(access);
    return answers[access]!;
  }

  @override
  Future<void> openSettings() async {}
}

void main() {
  late FakeStore store;

  Future<FakeAccess> start(WidgetTester tester, {AccessState location = AccessState.granted, Size size = const Size(390, 844)}) async {
    tester.view
      ..physicalSize = size
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final access = FakeAccess({for (final a in Access.values) a: AccessState.granted, Access.location: location});
    await tester.pumpWidget(ProviderScope(
      key: UniqueKey(),
      overrides: [storeProvider.overrideWithValue(store), apiProvider.overrideWithValue(FakeApi()), accessServiceProvider.overrideWithValue(access)],
      child: const ConvoiApp(),
    ));
    await tester.pumpAndSettle();
    return access;
  }

  Future<void> tap(WidgetTester tester, String label) async {
    // Seulement s'il est hors de l'écran : sinon, le PageView changerait aussi de page
    if (find.text(label).hitTestable().evaluate().isEmpty) {
      await tester.ensureVisible(find.text(label));
      await tester.pumpAndSettle();
    }
    await tester.tap(find.text(label));
    await tester.pumpAndSettle();
  }

  Future<void> login(WidgetTester tester, {String email = 'm.martin@convoi.example', String password = 'Demo1234!'}) async {
    await tester.enterText(find.byType(TextFormField).first, email);
    await tester.enterText(find.byType(TextFormField).last, password);
    await tap(tester, 'Me connecter');
  }

  setUp(() => store = FakeStore());

  testWidgets('première connexion : 5 écrans, puis une autorisation par écran, puis l\'accueil', (tester) async {
    final access = await start(tester);
    await login(tester);
    expect(find.text('Bienvenue chez Convoi, Marc'), findsOneWidget);
    await tap(tester, 'Commencer');
    expect(find.text('Votre service en 3 gestes'), findsOneWidget);
    await tap(tester, 'Suivant');
    await tap(tester, 'Suivant');
    expect(find.text("En cas d'urgence"), findsOneWidget);
    await tap(tester, 'Suivant');
    expect(find.text('Votre vie privée'), findsOneWidget);
    await tap(tester, "J'ai compris");

    expect(access.asked, isEmpty, reason: 'rien n\'est demandé avant l\'explication');
    await tap(tester, 'Autoriser la localisation');
    await tap(tester, 'Autoriser les notifications');
    await tap(tester, "Autoriser l'arrière-plan");
    expect(access.asked, [Access.location, Access.notifications, Access.battery]);
    expect(find.text('Bonjour Marc'), findsOneWidget);

    // Relancer l'application : rien ne revient
    await start(tester);
    expect(find.text('Bonjour Marc'), findsOneWidget);
  });

  testWidgets('« Passer » saute la formation, « Revoir la formation » la relance', (tester) async {
    await start(tester);
    await login(tester);
    await tap(tester, 'Passer');
    for (final label in ['Autoriser la localisation', 'Autoriser les notifications', "Autoriser l'arrière-plan"]) {
      await tap(tester, label);
    }
    await tester.scrollUntilVisible(find.text('Revoir la formation'), 200, scrollable: find.byType(Scrollable).first);
    await tap(tester, 'Revoir la formation');
    expect(find.text('Bienvenue chez Convoi, Marc'), findsOneWidget);
    await tap(tester, 'Passer');
    expect(find.text('Bonjour Marc'), findsOneWidget, reason: 'les autorisations ne sont pas redemandées');
  });

  testWidgets('localisation refusée : chemin des réglages, suite possible, rappel sur l\'accueil', (tester) async {
    await start(tester, location: AccessState.missing);
    await login(tester);
    await tap(tester, 'Passer');
    await tap(tester, 'Autoriser la localisation');
    expect(find.text('Ouvrir les réglages'), findsOneWidget);
    expect(find.textContaining('Toujours autoriser'), findsOneWidget);
    await tap(tester, 'Continuer sans');
    await tap(tester, 'Autoriser les notifications');
    await tap(tester, "Autoriser l'arrière-plan");
    expect(find.textContaining('Localisation à autoriser'), findsOneWidget);
  });

  testWidgets('un mot de passe faux ou un compte du bureau reste sur la connexion', (tester) async {
    await start(tester);
    await login(tester, password: 'faux');
    expect(find.text('Identifiant ou mot de passe incorrect'), findsOneWidget);
    await login(tester, email: 'admin@convoi.example');
    expect(find.textContaining('site du bureau'), findsOneWidget);
    expect(store.data.containsKey('accessToken'), isFalse);
  });

  testWidgets('tablette en paysage et petit téléphone : aucun débordement', (tester) async {
    for (final size in [const Size(1280, 800), const Size(320, 568)]) {
      store = FakeStore();
      await start(tester, size: size);
      await login(tester);
      for (final label in ['Commencer', 'Suivant', 'Suivant', 'Suivant', "J'ai compris"]) {
        await tap(tester, label);
      }
      expect(find.text('Autoriser la localisation'), findsOneWidget);
    }
  });
}
