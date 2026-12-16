import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';

class User {
  const User({required this.id, required this.firstName, required this.email});
  User.fromJson(Map<String, dynamic> json) : this(id: json['id'] as String, firstName: json['firstName'] as String, email: json['email'] as String);
  final String id, firstName, email;
  Map<String, dynamic> toJson() => {'id': id, 'firstName': firstName, 'email': email};
}

/// Où en est le conducteur : connecté ? formation vue ? autorisations expliquées ?
class Session {
  const Session({this.user, this.trained = false, this.accessDone = false});
  final User? user;
  final bool trained, accessDone;
}

final sessionProvider = AsyncNotifierProvider<SessionController, Session>(SessionController.new);

class SessionController extends AsyncNotifier<Session> {
  Store get _store => ref.read(storeProvider);
  Api get _api => ref.read(apiProvider);

  @override
  Future<Session> build() async {
    _api.onExpired = _forget;
    final saved = await _store.read('user');
    return saved == null ? const Session() : _load(User.fromJson(jsonDecode(saved) as Map<String, dynamic>));
  }

  /// « Déjà vu » est gardé par compte, sur cet appareil, en attendant la route `/me/onboarding` de l'API.
  Future<Session> _load(User user) async => Session(
        user: user,
        trained: await _store.read('trained.${user.id}') != null,
        accessDone: await _store.read('access.${user.id}') != null,
      );

  Future<void> login(String email, String password) async {
    final data = await _api.login({
      'email': email.trim(),
      'password': password,
      'device': {
        'installationId': await _installationId(),
        'name': defaultTargetPlatform == TargetPlatform.iOS ? 'iPhone ou iPad' : 'Téléphone ou tablette Android',
        'platform': defaultTargetPlatform == TargetPlatform.iOS ? 'IOS' : 'ANDROID',
      },
    });
    final profile = data['user'] as Map<String, dynamic>;
    if (profile['role'] != 'CONDUCTEUR') throw ApiException("Ce compte s'utilise sur le site du bureau, pas dans cette application.");
    final user = User.fromJson(profile);
    await _store.write('accessToken', data['accessToken'] as String);
    await _store.write('refreshToken', data['refreshToken'] as String);
    await _store.write('user', jsonEncode(user.toJson()));
    state = AsyncData(await _load(user));
  }

  Future<void> activate(String email, String code, String password) async {
    await _api.activate({'email': email.trim(), 'code': code.trim(), 'password': password});
    await login(email, password);
  }

  Future<void> finishTraining() => _mark('trained', true);
  Future<void> finishAccess() => _mark('access', true);

  /// « Revoir la formation » : seuls les écrans d'accueil reviennent, pas les autorisations.
  Future<void> replayTraining() => _mark('trained', false);

  Future<void> _mark(String what, bool done) async {
    final user = state.requireValue.user!;
    done ? await _store.write('$what.${user.id}', 'oui') : await _store.delete('$what.${user.id}');
    state = AsyncData(await _load(user));
  }

  Future<void> logout() async {
    try {
      await _api.logout();
    } on ApiException {
      // Sans réseau, on oublie tout de même la session sur l'appareil
    }
    await _forget();
  }

  Future<void> _forget() async {
    for (final key in ['accessToken', 'refreshToken', 'user']) {
      await _store.delete(key);
    }
    state = const AsyncData(Session());
  }

  /// Identifiant de cette installation, créé une fois : il reste le même si un autre conducteur se connecte.
  Future<String> _installationId() async {
    final known = await _store.read('installationId');
    if (known != null) return known;
    final random = Random.secure();
    final id = List.generate(32, (_) => random.nextInt(16).toRadixString(16)).join();
    await _store.write('installationId', id);
    return id;
  }
}
