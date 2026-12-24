// Adresse du serveur : vérification et enregistrement auprès d'un vrai serveur local.
// À part des tests d'écran, qui remplacent tout appel réseau par une réponse 400.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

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
          ..write(jsonEncode(convoi ? {'status': 'ok'} : {'autre': 'service'}));
        unawaited(request.response.close());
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

  test('compte gardé sans ses jetons (déconnexion coupée au milieu) : session finie, pas des erreurs sans fin', () async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((request) {
      request.response.statusCode = 401;
      unawaited(request.response.close());
    });
    final api = Api(FakeStore()..data['server'] = 'http://127.0.0.1:${server.port}/api');
    var ended = 0;
    api.onExpired = () => ended++;
    await expectLater(api.get('/me/missions'), throwsA(isA<ApiException>()));
    expect(ended, 1);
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

    group('jeton de renouvellement à usage unique', () {
      var renewals = 0;

      /// Chaque renouvellement donne un nouveau couple ; un jeton déjà servi est refusé, comme par le bureau.
      Future<(int, Object?)> rotate(HttpRequest request) async {
        final sent = (jsonDecode(await utf8.decoder.bind(request).join()) as Map)['refreshToken'];
        await Future<void>.delayed(const Duration(milliseconds: 80));
        if (sent != (renewals == 0 ? 'r' : 'r$renewals')) return (401, {'message': 'Session expirée'});
        renewals++;
        return (200, {'accessToken': 'a$renewals', 'refreshToken': 'r$renewals'});
      }

      (int, Object?) recent(HttpRequest request) => request.headers.value('authorization') == 'Bearer a$renewals' && renewals > 0 ? (200, {}) : (401, {'message': 'Unauthorized'});
      setUp(() => renewals = 0);

      test('le nouveau jeton est enregistré avant que la demande reparte', () async {
        String? kept;
        routes = {
          '/auth/refresh': rotate,
          '/me/missions': (request) {
            if (request.headers.value('authorization') == 'Bearer a1') kept = store.data['refreshToken'];
            return recent(request);
          },
        };
        await api.get('/me/missions');
        expect(kept, 'r1');
        expect((store.data['accessToken'], store.data['refreshToken']), ('a1', 'r1'));
      });

      test('serveur plus ancien, sans nouveau jeton : l\'ancien est gardé', () async {
        routes = {'/auth/refresh': (_) => (200, {'accessToken': 'neuf'}), '/me/duty/current': protected};
        await api.get('/me/duty/current');
        expect(store.data['refreshToken'], 'r');
      });

      test('positions, SOS et lectures refusées en même temps : un seul renouvellement, tout repart', () async {
        var expired = false;
        api.onExpired = () => expired = true;
        routes = {'/auth/refresh': rotate, for (final path in ['/me/positions', '/me/sos', '/me/missions', '/me/messages']) path: recent};
        await Future.wait([
          api.post('/me/positions', {'positions': <Object>[]}), api.post('/me/sos', {'nature': 'ACCIDENT'}), api.get('/me/missions'), api.get('/me/messages'),
        ]);
        expect(tokens.where((t) => t.$1 == '/auth/refresh'), hasLength(1));
        expect(expired, isFalse);
        expect(store.data['refreshToken'], 'r1');
      });

      test('refus arrivé en retard, après le renouvellement : la demande repart sans en refaire un', () async {
        final arrived = Completer<void>(), answer = Completer<void>();
        routes = {
          '/auth/refresh': rotate,
          '/me/missions': recent,
          '/me/positions': (request) async {
            if (request.headers.value('authorization') == 'Bearer vieux') {
              arrived.complete();
              await answer.future;
            }
            return recent(request);
          },
        };
        final slow = api.post('/me/positions', {'positions': <Object>[]});
        await arrived.future;
        await api.get('/me/missions');
        answer.complete();
        await slow;
        expect(tokens.where((t) => t.$1 == '/auth/refresh'), hasLength(1));
      });

      test('coupure pendant le renouvellement : session gardée, et le même jeton sert au nouvel essai', () async {
        var cut = true, expired = false;
        api.onExpired = () => expired = true;
        routes = {'/auth/refresh': (request) => cut ? null : rotate(request), '/me/positions': recent};
        await expectLater(api.post('/me/positions', {'positions': <Object>[]}), throwsA(isA<ApiException>().having((e) => e.offline, 'hors ligne', isTrue)));
        expect((expired, store.data['accessToken'], store.data['refreshToken']), (false, 'vieux', 'r'));
        cut = false;
        await api.post('/me/positions', {'positions': <Object>[]});
        expect(store.data['refreshToken'], 'r1');
      });

      test('seul un 401 au renouvellement ferme la session', () async {
        var expired = 0;
        api.onExpired = () => expired++;
        for (final (code, closes) in [(403, 0), (429, 0), (500, 0), (401, 1)]) {
          routes = {'/auth/refresh': (_) => (code, {'message': 'non'}), '/me/positions': recent};
          await expectLater(api.post('/me/positions'), throwsA(isA<ApiException>().having((e) => e.temporary, '$code : les positions sont gardées', isTrue)));
          expect(expired, closes, reason: '$code');
        }
      });

      test('mot de passe saisi pendant le renouvellement : le refus de l\'ancien jeton ne ferme pas la nouvelle session', () async {
        var expired = false;
        api.onExpired = () => expired = true;
        final asked = Completer<void>(), refused = Completer<void>();
        routes = {
          '/me/missions': (_) => (401, {'message': 'Unauthorized'}),
          '/auth/login': (_) => (200, {'accessToken': 'neuf', 'refreshToken': 'neuf'}),
          '/auth/refresh': (_) async {
            asked.complete();
            await refused.future;
            return (401, {'message': 'Session expirée'});
          },
        };
        final reading = expectLater(api.get('/me/missions'), throwsA(isA<ApiException>()));
        await asked.future;
        await api.login({'email': 'm'}); // le jeton n'est pas encore écrit sur le téléphone
        refused.complete();
        await reading;
        expect(expired, isFalse);
      });

      test('déconnexion pendant le renouvellement : aucun jeton n\'est réécrit', () async {
        routes = {
          '/me/missions': recent,
          '/auth/refresh': (request) {
            store.data.removeWhere((key, _) => key.endsWith('Token'));
            return rotate(request);
          },
        };
        await expectLater(api.get('/me/missions'), throwsA(isA<ApiException>()));
        expect(store.data.keys, ['server']);
      });

      test('un SOS n\'attend pas la fin d\'un long envoi repris', () async {
        final again = Completer<void>(), finish = Completer<void>();
        routes = {
          '/auth/refresh': rotate,
          '/me/sos': recent,
          '/me/waybills': (request) async {
            await request.drain<void>();
            if (request.headers.value('authorization') == 'Bearer a1') {
              again.complete();
              await finish.future;
            }
            return recent(request);
          },
        };
        final letter = api.upload('/me/waybills', {'number': '1'}, [Upload('pages', Uint8List(10))]);
        await again.future;
        store.data['accessToken'] = 'vieux'; // le SOS part avec un jeton refusé, lui aussi
        await api.post('/me/sos', {'nature': 'ACCIDENT'}).timeout(const Duration(seconds: 2));
        finish.complete();
        await letter;
      });
    });

    test('une demande de l\'ancien conducteur ne repart jamais avec la session du suivant', () async {
      final arrived = Completer<void>(), answer = Completer<void>();
      routes = {
        '/me/positions': (request) async {
          if (request.headers.value('authorization') == 'Bearer karim') return (200, <String, Object>{});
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
