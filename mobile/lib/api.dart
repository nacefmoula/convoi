import 'dart:io' show HttpDate;
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Adresse de l'API. Vrai téléphone : flutter run --dart-define=API_URL=http://ADRESSE-DU-PC:3001/api
const _configured = String.fromEnvironment('API_URL');

/// Application de production (`construire-apk.sh`) : une seule adresse, en HTTPS, fixée à la fabrication. Elle ne se change pas sur le téléphone,
/// et Android refuse toute connexion non chiffrée. Sans adresse HTTPS : version d'essai, réglable sur l'écran « Adresse du serveur ».
const production = bool.fromEnvironment('PRODUCTION');

/// Version affichée dans le profil (absente d'une version d'essai).
const appVersion = String.fromEnvironment('APP_VERSION');

String get apiUrl {
  if (_configured.isNotEmpty) return _configured;
  // 10.0.2.2 : le PC, vu de l'émulateur Android
  return defaultTargetPlatform == TargetPlatform.android && !kIsWeb ? 'http://10.0.2.2:3001/api' : 'http://localhost:3001/api';
}

/// Adresse saisie à la main -> adresse complète de l'API, ou null si elle n'a pas de sens.
/// « 192.168.1.20 » prend le port de l'adresse d'origine ; « http://192.168.1.20:3001 » et « https://… » sont gardés ; « /api » s'ajoute seul.
String? normalizeServer(String typed) {
  var text = typed.trim().replaceAll(RegExp(r'\s+'), '');
  if (text.isEmpty) return null;
  final host = RegExp(r'^(?:https?://)?([^/:]+)', caseSensitive: false).firstMatch(text)?.group(1) ?? '';
  final local = RegExp(r'^\d{1,3}(\.\d{1,3}){3}$').hasMatch(host) || host == 'localhost';
  final bare = !RegExp(r'^https?://', caseSensitive: false).hasMatch(text);
  if (bare) {
    if (text.contains('://')) return null;
    text = '${local ? 'http' : 'https'}://$text';
  }
  final uri = Uri.tryParse(text);
  if (uri == null || uri.host.isEmpty || !(local || uri.host.contains('.'))) return null;
  if (local && host != 'localhost' && host.split('.').any((part) => int.parse(part) > 255)) return null;
  final port = uri.hasPort ? uri.port : bare && local ? Uri.parse(apiUrl).port : null;
  return Uri(scheme: uri.scheme, host: uri.host, port: port, path: '/api').toString();
}

/// Petites données gardées sur l'appareil, chiffrées par le système.
class Store {
  /// iPhone : lisible aussi écran verrouillé (après le premier déverrouillage), sinon les positions et le SOS ne pourraient
  /// pas partir pendant le service ; jamais copié vers un autre appareil.
  @visibleForTesting
  static const storage = FlutterSecureStorage(iOptions: IOSOptions(accessibility: KeychainAccessibility.first_unlock_this_device));

  Future<String?> read(String key) => storage.read(key: key);
  Future<void> write(String key, String value) => storage.write(key: key, value: value);
  Future<void> delete(String key) => storage.delete(key: key);
}

final storeProvider = Provider((ref) => Store());
final apiProvider = Provider((ref) => Api(ref.watch(storeProvider)));

/// Identifiant d'un envoi (UUID v4). Le garder pour réessayer : le bureau ne verra qu'une seule demande.
String newRequestId() {
  final random = Random.secure(), bytes = List.generate(16, (_) => random.nextInt(256));
  bytes[6] = bytes[6] & 0x0f | 0x40;
  bytes[8] = bytes[8] & 0x3f | 0x80;
  final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

/// Identifiant d'envoi d'un formulaire : le même pour réessayer après une coupure, le bureau n'enregistre qu'une fois.
/// Si le conducteur change quelque chose entre deux essais, c'est un autre envoi : sa correction ne doit pas être ignorée.
class SendId {
  String _id = newRequestId();
  int? _tried;

  String forContent(Iterable<Object?> content) {
    final now = Object.hashAll(content);
    if (_tried != null && _tried != now) _id = newRequestId();
    _tried = now;
    return _id;
  }
}

/// Message d'erreur affichable tel quel au conducteur.
class ApiException implements Exception {
  ApiException(this.message, {this.status, this.code, this.unreachable = false, this.retryAfter});
  final String message;

  /// Motif lisible par l'application, par exemple « MILEAGE_UNUSUAL ».
  final String? code;

  /// Code de réponse du serveur ; absent sans réseau.
  final int? status;
  bool get offline => status == null;

  /// La demande est partie, mais aucun serveur n'a répondu.
  final bool unreachable;

  /// Attente demandée par le serveur avant un nouvel essai (`Retry-After`).
  final Duration? retryAfter;

  /// Échec passager : la même demande pourra passer plus tard. Sans réseau, session à renouveler (401), trop lent (408),
  /// trop tôt (425), trop de demandes (429) ou panne du serveur. Tout autre refus est définitif.
  bool get temporary => status == 401 || retryable(status);
  static bool retryable(int? status) => switch (status) { null || 408 || 425 || 429 => true, final code => code >= 500 };
  @override
  String toString() => message;
}

/// Photo ou signature à envoyer, dans le champ [field] du formulaire.
class Upload {
  const Upload(this.field, this.bytes, {this.png = false});
  final String field;
  final Uint8List bytes;
  final bool png;
}

/// Accès à l'API. Le jeton d'accès est renouvelé une fois quand il a expiré.
class Api {
  Api(this._store) {
    // L'adresse du serveur peut être changée sur l'écran de connexion, sans réinstaller l'application
    final address = InterceptorsWrapper(onRequest: (options, handler) async => handler.next(options..baseUrl = await server()));
    _dio.interceptors.add(address);
    _plain.interceptors.add(address);
    // Sans file d'attente entre les demandes : un SOS ne doit pas attendre la fin d'un long envoi de photos
    _dio.interceptors.add(InterceptorsWrapper(
      onRequest: (options, handler) async {
        final account = _account;
        try {
          final token = await _store.read('accessToken');
          options.extra.addAll({'account': account, 'token': token});
          if (token != null) options.headers['Authorization'] = 'Bearer $token';
          handler.next(options);
        } catch (error) {
          handler.reject(DioException(requestOptions: options, error: error));
        }
      },
      onError: (error, handler) async {
        // Un autre conducteur s'est connecté depuis : sa session ne doit jamais servir à cette demande
        bool foreign() => error.requestOptions.extra['account'] != _account;
        if (error.response?.statusCode != 401 || foreign()) return handler.next(error);
        final failed = await _renew(error);
        if (failed != null || foreign()) return handler.next(failed ?? error);
        try {
          final options = error.requestOptions..headers['Authorization'] = 'Bearer $_renewed';
          // Un formulaire déjà parti ne se renvoie pas tel quel
          if (options.data case final FormData form) options.data = form.clone();
          handler.resolve(await _plain.fetch(options));
        } on DioException catch (again) {
          handler.next(again);
        }
      },
    ));
  }

  final Store _store;

  /// Change à chaque connexion : une demande partie avant n'appartient plus au compte connecté.
  int _account = 0;

  /// Renouvellement en cours, commun à toutes les demandes refusées en même temps : le jeton de renouvellement ne sert
  /// qu'une fois, un second appel avec l'ancien fermerait la session.
  Future<(bool, DioException?)>? _renewing;

  /// Dernier jeton d'accès obtenu par renouvellement.
  String? _renewed;

  /// Session refusée par le bureau (expirée, appareil révoqué) : retour à la connexion.
  void Function()? onExpired;

  static final _options = BaseOptions(
    baseUrl: apiUrl, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 20),
  );
  final _dio = Dio(_options);

  /// Sans jeton ni renouvellement : connexion, activation, renouvellement.
  final _plain = Dio(_options);

  String? _server;

  /// Adresse utilisée : celle réglée sur ce téléphone, sinon celle de l'application.
  Future<String> server() async => _server ??= production ? apiUrl : await _store.read('server') ?? apiUrl;

  /// Change l'adresse, seulement si le serveur Convoi y répond. `null` : revenir à l'adresse d'origine, sans vérification.
  Future<void> setServer(String? address) async {
    if (address == null) {
      await _store.delete('server');
      _server = null;
      return;
    }
    const wrong = 'Aucun serveur Convoi à cette adresse. Vérifiez-la avec le bureau.';
    try {
      final response = await Dio(_options).get<dynamic>('$address/health');
      if (response.data case {'status': 'ok'}) {
        await _store.write('server', address);
        _server = address;
        return;
      }
      throw ApiException(wrong);
    } on DioException catch (error) {
      throw ApiException(error.response != null ? wrong : 'Le serveur ne répond pas à cette adresse. Le téléphone doit être sur le même Wi-Fi que l’ordinateur du bureau.');
    }
  }

  /// Renouvelle la session. `null` : fait, la demande peut repartir ; sinon, l'erreur à rendre au conducteur.
  Future<DioException?> _renew(DioException refused) async {
    // Refusée avec un jeton déjà remplacé depuis : il suffit de la renvoyer
    if (_renewing == null && _renewed != null && refused.requestOptions.extra['token'] != _renewed) return null;
    final (done, problem) = await (_renewing ??= _refresh().whenComplete(() => _renewing = null));
    return done ? null : problem ?? refused;
  }

  /// Fait ou non ; sinon, la panne passagère s'il y en a une. Seul un 401 ferme la session : réseau perdu ou bureau en panne,
  /// le jeton gardé reste valable tant que le nouveau n'a pas servi, on réessaiera avec lui.
  Future<(bool, DioException?)> _refresh() async {
    final account = _account;
    String? refreshToken;
    try {
      refreshToken = await _store.read('refreshToken');
      if (refreshToken == null) {
        // Compte gardé sans ses jetons : session finie, retour à la connexion
        if (account == _account) onExpired?.call();
        return (false, null);
      }
      final answer = (await _plain.post<Map<String, dynamic>>('/auth/refresh', data: {'refreshToken': refreshToken})).data!;
      final access = answer['accessToken'] as String;
      // Déconnexion, ou autre conducteur, pendant l'attente : ne rien écrire par-dessus
      if (await _store.read('refreshToken') != refreshToken) return (false, null);
      // Le nouveau jeton de renouvellement d'abord, avant tout renvoi. Un serveur plus ancien n'en donne pas : on garde le même
      if (answer['refreshToken'] case final String next) await _store.write('refreshToken', next);
      await _store.write('accessToken', access);
      _renewed = access;
      return (true, null);
    } on DioException catch (error) {
      final status = error.response?.statusCode;
      // Mot de passe saisi sur l'écran verrouillé pendant l'attente : ce refus ne concerne plus la session en cours
      if (status == 401 && account == _account && await _store.read('refreshToken') == refreshToken) onExpired?.call();
      return (false, ApiException.retryable(status) ? error : null);
    } catch (error) {
      // Réponse illisible, stockage indisponible : comme une coupure
      return (false, DioException(requestOptions: RequestOptions(path: '/auth/refresh'), error: error));
    }
  }

  Future<T> _run<T>(Future<Response<T>> Function() call) async {
    try {
      return (await call()).data as T;
    } on DioException catch (error) {
      final body = error.response?.data;
      throw ApiException(
        humanMessage(error, body is Map ? body['message'] : null),
        status: error.response?.statusCode,
        code: body is Map ? body['code'] as String? : null,
        unreachable: error.response == null,
        retryAfter: retryAfter(error.response?.headers.value('retry-after')),
      );
    }
  }

  /// `Retry-After` : des secondes ou une date. Une heure au plus, pour qu'une valeur absurde ne bloque pas les envois.
  @visibleForTesting
  static Duration? retryAfter(String? header, {DateTime? now}) {
    if (header == null) return null;
    var wait = switch (int.tryParse(header.trim())) { final int seconds => Duration(seconds: seconds), _ => null };
    try {
      wait ??= HttpDate.parse(header).difference(now ?? DateTime.now());
    } catch (_) {
      return null;
    }
    return wait.isNegative ? Duration.zero : wait > const Duration(hours: 1) ? const Duration(hours: 1) : wait;
  }

  /// Dit ce qui s'est passé et quoi faire. Les messages précis du bureau (« Camion déjà affecté »…) sont gardés ;
  /// le reste, trop technique ou trop vague, est remplacé.
  @visibleForTesting
  static String humanMessage(DioException error, Object? sent) {
    var text = switch (sent) { final String s => s, final List<dynamic> l => l.join('\n'), _ => null };
    // Libellés HTTP par défaut du serveur (« Unauthorized »…) : pas un message pour le conducteur
    if (text != null && RegExp(r'^(Unauthorized|Forbidden( resource)?|Not Found|Bad Request|Conflict|Internal Server Error|ThrottlerException.*|Cannot \w+ .*)$').hasMatch(text.trim())) text = null;
    // Réponse de validation brute (« phone must be… ») : le conducteur n'a rien à en tirer
    final technical = text != null && RegExp(r'\b(must be|should not be|must match|must contain|must not be)\b').hasMatch(text);
    switch (error.response?.statusCode) {
      case null:
        return switch (error.type) {
          DioExceptionType.connectionTimeout || DioExceptionType.sendTimeout || DioExceptionType.receiveTimeout =>
            'Le réseau est trop lent : rien n’a été perdu. Réessayez quand la couverture est meilleure.',
          _ => 'Pas de connexion avec le bureau. Vérifiez votre réseau, puis réessayez.',
        };
      case 401:
        // À la connexion, le bureau explique lui-même (« mot de passe incorrect ») ; ailleurs, la session est finie
        return text != null && !technical ? text : 'Votre session a expiré. Reconnectez-vous pour continuer.';
      case 403:
        return text != null && !technical ? text : 'Cette action n’est pas autorisée pour votre compte. Contactez le bureau.';
      case 404:
        return text != null && !technical ? text : 'Cet élément n’existe plus : le bureau l’a peut-être modifié. Revenez en arrière et actualisez.';
      case 413:
        return 'Le fichier est trop lourd. Reprenez la photo, puis réessayez.';
      case 429:
        return 'Trop d’essais en peu de temps. Attendez une minute, puis réessayez.';
      case final int code when code >= 500:
        return 'Le bureau ne peut pas répondre pour l’instant. Réessayez dans un instant ; si cela continue, appelez le bureau.';
    }
    if (text == null) return 'La demande n’a pas abouti. Réessayez ; si cela continue, prévenez le bureau.';
    return technical ? 'Une information est manquante ou incorrecte. Vérifiez ce que vous avez saisi, puis réessayez.' : text;
  }

  Future<Map<String, dynamic>> login(Map<String, dynamic> body) async {
    final data = await _run<Map<String, dynamic>>(() => _plain.post('/auth/login', data: body));
    _account++;
    _renewed = null;
    return data;
  }

  Future<void> activate(Map<String, dynamic> body) => _run<dynamic>(() => _plain.post('/auth/activate', data: body));
  Future<void> logout() => _run<dynamic>(() => _dio.post('/auth/logout'));

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) => _run<dynamic>(() => _dio.get(path, queryParameters: query));
  Future<dynamic> post(String path, [Object? body]) => _run<dynamic>(() => _dio.post(path, data: body));

  /// Formulaire avec photos. Les champs vides ne sont pas envoyés.
  Future<dynamic> upload(String path, Map<String, Object?> fields, List<Upload> files) {
    final form = FormData();
    for (final MapEntry(:key, :value) in fields.entries) {
      if (value != null && value != '') form.fields.add(MapEntry(key, '$value'));
    }
    for (final (i, file) in files.indexed) {
      final name = '${file.field}-${i + 1}.${file.png ? 'png' : 'jpg'}';
      form.files.add(MapEntry(file.field, MultipartFile.fromBytes(file.bytes, filename: name)));
    }
    const slow = Duration(minutes: 2); // réseau mobile en zone rurale
    return _run<dynamic>(() => _dio.post(path, data: form, options: Options(sendTimeout: slow, receiveTimeout: slow)));
  }
}
