import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Adresse de l'API. Vrai téléphone : flutter run --dart-define=API_URL=http://ADRESSE-DU-PC:3001/api
const _configured = String.fromEnvironment('API_URL');
String get apiUrl {
  if (_configured.isNotEmpty) return _configured;
  // 10.0.2.2 : le PC, vu de l'émulateur Android
  return defaultTargetPlatform == TargetPlatform.android && !kIsWeb ? 'http://10.0.2.2:3001/api' : 'http://localhost:3001/api';
}

/// Petites données gardées sur l'appareil, chiffrées par le système.
class Store {
  final _storage = const FlutterSecureStorage();
  Future<String?> read(String key) => _storage.read(key: key);
  Future<void> write(String key, String value) => _storage.write(key: key, value: value);
  Future<void> delete(String key) => _storage.delete(key: key);
}

final storeProvider = Provider((ref) => Store());
final apiProvider = Provider((ref) => Api(ref.watch(storeProvider)));

/// Message d'erreur affichable tel quel au conducteur.
class ApiException implements Exception {
  ApiException(this.message);
  final String message;
}

/// Accès à l'API. Le jeton d'accès est renouvelé une fois quand il a expiré.
class Api {
  Api(this._store) {
    _dio.interceptors.add(QueuedInterceptorsWrapper(
      onRequest: (options, handler) async {
        final token = await _store.read('accessToken');
        if (token != null) options.headers['Authorization'] = 'Bearer $token';
        handler.next(options);
      },
      onError: (error, handler) async {
        if (error.response?.statusCode != 401 || !await _renew()) return handler.next(error);
        try {
          final options = error.requestOptions..headers['Authorization'] = 'Bearer ${await _store.read('accessToken')}';
          handler.resolve(await _plain.fetch(options));
        } on DioException catch (again) {
          handler.next(again);
        }
      },
    ));
  }

  final Store _store;
  static final _options = BaseOptions(
    baseUrl: apiUrl, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 20),
  );
  final _dio = Dio(_options);

  /// Sans jeton ni renouvellement : connexion, activation, renouvellement.
  final _plain = Dio(_options);

  Future<bool> _renew() async {
    final refreshToken = await _store.read('refreshToken');
    if (refreshToken == null) return false;
    try {
      final response = await _plain.post<Map<String, dynamic>>('/auth/refresh', data: {'refreshToken': refreshToken});
      await _store.write('accessToken', response.data!['accessToken'] as String);
      return true;
    } on DioException {
      return false;
    }
  }

  Future<T> _run<T>(Future<Response<T>> Function() call) async {
    try {
      return (await call()).data as T;
    } on DioException catch (error) {
      final body = error.response?.data;
      final message = body is Map ? body['message'] : null;
      throw ApiException(switch (message) {
        final String text => text,
        final List<dynamic> list => list.join('\n'),
        _ when error.response == null => 'Pas de connexion avec le bureau. Vérifiez votre réseau, puis réessayez.',
        _ => 'Le serveur a rencontré un problème. Réessayez dans un instant.',
      });
    }
  }

  Future<Map<String, dynamic>> login(Map<String, dynamic> body) => _run(() => _plain.post('/auth/login', data: body));
  Future<void> activate(Map<String, dynamic> body) => _run<dynamic>(() => _plain.post('/auth/activate', data: body));
  Future<void> logout() => _run<dynamic>(() => _dio.post('/auth/logout'));
}
