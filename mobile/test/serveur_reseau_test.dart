// Adresse du serveur : vérification et enregistrement auprès d'un vrai serveur local.
// À part des tests d'écran, qui remplacent tout appel réseau par une réponse 400.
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
}
