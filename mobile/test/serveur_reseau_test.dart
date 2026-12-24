// Adresse du serveur : vérification et enregistrement auprès d'un vrai serveur local.
// À part des tests d'écran, qui remplacent tout appel réseau par une réponse 400.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/api.dart';

import 'support/fakes.dart';

void main() {
  group('vrai appel réseau', () {
    late HttpServer server;
    final seen = <String>[];
    var convoi = true;
    setUp(() async {
      seen.clear();
      convoi = true;
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((request) {
        seen.add(request.uri.path);
        request.response
          ..headers.contentType = ContentType.json
          ..write(jsonEncode(convoi ? {'status': 'ok'} : {'autre': 'service'}))
          ..close();
      });
    });
    tearDown(() => server.close(force: true));

    test('un serveur Convoi est enregistré et reçoit les demandes suivantes, même après relance', () async {
      final store = FakeStore(), address = 'http://127.0.0.1:${server.port}/api';
      final api = Api(store);
      await api.setServer(address);
      expect(store.data['server'], address);
      await api.get('/me/duty');
      await api.login({'email': 'a'});
      await Api(store).get('/me/missions');
      expect(seen, ['/api/health', '/api/me/duty', '/api/auth/login', '/api/me/missions']);
      await api.setServer(null);
      expect(await api.server(), apiUrl);
    });

    test('un autre site, ou rien du tout : refusé, l\'adresse d\'avant est gardée', () async {
      convoi = false;
      final store = FakeStore(), api = Api(store), port = server.port;
      await expectLater(api.setServer('http://127.0.0.1:$port/api'), throwsA(isA<ApiException>().having((e) => e.message, 'message', contains('Aucun serveur Convoi'))));
      await server.close(force: true);
      await expectLater(api.setServer('http://127.0.0.1:$port/api'), throwsA(isA<ApiException>().having((e) => e.message, 'message', contains('même Wi-Fi'))));
      expect(store.data, isEmpty);
      expect(await api.server(), apiUrl);
    });
  });

  group('échecs du serveur', () {
    late HttpServer server;
    late FakeStore store;
    late Api api;

    /// Ce que répond chaque route : code et corps, ou `null` pour couper la connexion.
    late Map<String, FutureOr<(int, Object?)?> Function(HttpRequest)> routes;
    final tokens = <(String, String?)>[];
    setUp(() async {
      tokens.clear();
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((request) async {
        final path = request.uri.path.substring('/api'.length);
        tokens.add((path, request.headers.value('authorization')));
        final answer = await routes[path]!(request);
        if (answer == null) return (await request.response.detachSocket(writeHeaders: false)).destroy();
        request.response
          ..statusCode = answer.$1
          ..headers.contentType = ContentType.json
          ..write(jsonEncode(answer.$2));
        await request.response.close();
      });
      store = FakeStore()..data.addAll({'server': 'http://127.0.0.1:${server.port}/api', 'accessToken': 'vieux', 'refreshToken': 'r'});
      api = Api(store);
    });
    tearDown(() => server.close(force: true));

    (int, Object?) protected(HttpRequest request) =>
        request.headers.value('authorization') == 'Bearer neuf' ? (200, {'session': null}) : (401, {'message': 'Unauthorized'});

    test('429 : l\'attente demandée par le serveur est transmise', () async {
      routes = {
        '/me/positions': (request) {
          request.response.headers.set('Retry-After', '45');
          return (429, {'message': 'ThrottlerException: Too Many Requests'});
        },
      };
      await expectLater(
        api.post('/me/positions'),
        throwsA(isA<ApiException>().having((e) => e.retryAfter, 'attente', const Duration(seconds: 45)).having((e) => e.temporary, 'passager', isTrue)),
      );
    });

    test('jeton expiré puis réseau perdu : « pas de connexion », et la session est gardée', () async {
      var expired = false, down = true;
      api.onExpired = () => expired = true;
      routes = {'/me/duty/current': protected, '/auth/refresh': (_) => down ? null : (200, {'accessToken': 'neuf'})};
      await expectLater(
        api.get('/me/duty/current'),
        throwsA(isA<ApiException>().having((e) => e.offline, 'hors ligne', isTrue).having((e) => e.message, 'message', contains('Pas de connexion'))),
      );
      expect(expired, isFalse);
      down = false;
      expect(await api.get('/me/duty/current'), {'session': null});
    });

    test('jeton expiré et bureau en panne : passager, pas « votre session a expiré »', () async {
      routes = {'/me/duty/current': protected, '/auth/refresh': (_) => (503, {'message': 'Service Unavailable'})};
      await expectLater(api.get('/me/duty/current'), throwsA(isA<ApiException>().having((e) => e.status, 'code', 503)));
    });

    test('une demande de l\'ancien conducteur ne repart jamais avec la session du suivant', () async {
      final arrived = Completer<void>(), answer = Completer<void>();
      routes = {
        '/me/positions': (request) async {
          if (request.headers.value('authorization') == 'Bearer karim') return (200, {});
          arrived.complete();
          await answer.future;
          return (401, {'message': 'Unauthorized'});
        },
        '/auth/login': (_) => (200, {'accessToken': 'karim', 'refreshToken': 'r2'}),
        '/auth/refresh': (_) => (200, {'accessToken': 'karim'}),
      };
      final sent = expectLater(api.post('/me/positions', {'positions': <Object>[]}), throwsA(isA<ApiException>().having((e) => e.status, 'code', 401)));
      await arrived.future;
      final login = await api.login({'email': 'k'});
      store.data.addAll({'accessToken': login['accessToken'] as String, 'refreshToken': login['refreshToken'] as String});
      answer.complete();
      await sent;
      expect(tokens.where((t) => t.$1 == '/me/positions'), [('/me/positions', 'Bearer vieux')]);
    });
  });

  test('« Retry-After » : secondes, date, ou valeur illisible', () {
    final now = DateTime.utc(2026, 12, 21, 12);
    expect(Api.retryAfter('30'), const Duration(seconds: 30));
    expect(Api.retryAfter('Mon, 21 Dec 2026 12:02:00 GMT', now: now), const Duration(minutes: 2));
    expect(Api.retryAfter('Mon, 21 Dec 2026 11:00:00 GMT', now: now), Duration.zero, reason: 'déjà passée');
    expect(Api.retryAfter('999999'), const Duration(hours: 1), reason: 'bornée');
    expect(Api.retryAfter('plus tard'), isNull);
    expect(Api.retryAfter(null), isNull);
  });
}
