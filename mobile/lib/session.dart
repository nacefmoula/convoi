import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'biometrics.dart';
import 'photos.dart';

class User {
  const User({required this.id, required this.firstName, required this.email});
  User.fromJson(Map<String, dynamic> json) : this(id: json['id'] as String, firstName: json['firstName'] as String, email: json['email'] as String);
  final String id, firstName, email;
  Map<String, dynamic> toJson() => {'id': id, 'firstName': firstName, 'email': email};
}

/// Où en est le conducteur : connecté ? formation vue ? autorisations expliquées ?
class Session {
  const Session({this.user, this.trained = false, this.accessDone = false, this.biometric = false, this.locked = false});
  final User? user;
  final bool trained, accessDone;

  /// L'option « Déverrouiller avec l'empreinte ou le visage » est active pour ce compte.
  final bool biometric;

  /// Session retrouvée sur le téléphone, mais pas encore déverrouillée : l'écran de verrouillage la recouvre.
  final bool locked;
}

final sessionProvider = AsyncNotifierProvider<SessionController, Session>(SessionController.new);

class SessionController extends AsyncNotifier<Session> {
  Store get _store => ref.read(storeProvider);
  Api get _api => ref.read(apiProvider);

  @override
  Future<Session> build() async {
    _api.onExpired = _forget;
    for (var tries = 1; ; tries++) {
      try {
        return await _saved();
      } catch (error) {
        debugPrint('Session illisible : $error');
        // Le stockage du téléphone peut être occupé un instant ; ensuite, mieux vaut la connexion qu'un écran de lancement sans fin
        if (tries == 3) return const Session();
        await Future<void>.delayed(const Duration(milliseconds: 300));
      }
    }
  }

  Future<Session> _saved() async {
    final saved = await _store.read('user');
    if (saved == null) return const Session();
    final user = User.fromJson(jsonDecode(saved) as Map<String, dynamic>);
    // Ouverture de l'application : si l'option est active (et possible), la session attend l'empreinte ou le visage
    final locked = await _store.read('biometric.${user.id}') != null && await ref.read(biometricServiceProvider).available();
    return _load(user, locked: locked);
  }

  /// « Déjà vu » est gardé par compte, sur cet appareil, en attendant la route `/me/onboarding` de l'API.
  Future<Session> _load(User user, {bool locked = false}) async => Session(
        user: user,
        trained: await _store.read('trained.${user.id}') != null,
        accessDone: await _store.read('access.${user.id}') != null,
        biometric: await _store.read('biometric.${user.id}') != null,
        locked: locked,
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

  /// Un essai d'activation est resté sans réponse, ou la connexion qui suit a échoué : le code a peut-être déjà servi.
  bool _maybeActivated = false;

  Future<void> activate(String email, String code, String password) async {
    try {
      await _api.activate({'email': email.trim(), 'code': code.trim(), 'password': password});
    } on ApiException catch (error) {
      if (error.temporary) _maybeActivated = true;
      if (error.temporary || !_maybeActivated) rethrow;
      try {
        return await login(email, password);
      } on ApiException {
        throw error; // le compte n'était pas activé : le vrai motif est le premier refus
      }
    }
    _maybeActivated = true;
    await login(email, password);
  }

  Future<void> finishTraining() => _mark('trained', true);
  Future<void> finishAccess() => _mark('access', true);

  /// « Revoir la formation » : seuls les écrans d'accueil reviennent, pas les autorisations.
  Future<void> replayTraining() => _mark('trained', false);

  Future<void> _mark(String what, bool done) async {
    final user = state.requireValue.user!;
    done ? await _store.write('$what.${user.id}', 'oui') : await _store.delete('$what.${user.id}');
    state = AsyncData(await _load(user, locked: state.requireValue.locked));
  }

  /// Active ou coupe l'option. L'activer demande d'abord une empreinte ou un visage : on vérifie que ça marche.
  /// Retourne faux si la personne n'a pas été reconnue (l'option reste coupée).
  Future<bool> setBiometric(bool on) async {
    final current = state.requireValue, user = current.user;
    if (user == null) return false;
    if (on && await ref.read(biometricServiceProvider).authenticate('Activer le déverrouillage par empreinte ou visage') != Recognition.yes) return false;
    on ? await _store.write('biometric.${user.id}', 'oui') : await _store.delete('biometric.${user.id}');
    state = AsyncData(await _load(user, locked: current.locked));
    return true;
  }

  /// Reverrouille (retour d'arrière-plan, inactivité). Sans effet si l'option est coupée.
  void lock() {
    final current = state.value;
    if (current == null || current.user == null || !current.biometric || current.locked) return;
    state = AsyncData(Session(user: current.user, trained: current.trained, accessDone: current.accessDone, biometric: true, locked: true));
  }

  /// L'empreinte ou le visage a été reconnu : la session déjà enregistrée sur le téléphone s'ouvre.
  void unlock() {
    final current = state.value;
    if (current == null || !current.locked) return;
    state = AsyncData(Session(user: current.user, trained: current.trained, accessDone: current.accessDone, biometric: current.biometric));
  }

  /// Écran verrouillé, mot de passe au lieu de l'empreinte : le bureau le vérifie, puis la session s'ouvre sans avoir été
  /// fermée. Mauvais mot de passe ou réseau absent : erreur, et rien ne change.
  Future<void> unlockWithPassword(String password) => login(state.requireValue.user!.email, password);

  /// Déconnexion voulue : l'option est coupée, il faudra la réactiver.
  Future<void> logout() async {
    try {
      await _api.logout();
    } on ApiException {
      // Sans réseau, on oublie tout de même la session sur l'appareil
    }
    await _forget();
  }

  /// Appareil révoqué par le bureau (`api.onExpired`) ou déconnexion : l'option est coupée avec la session.
  Future<void> _forget() async {
    final user = state.value?.user;
    // Le compte d'abord : interrompu au milieu, le téléphone rouvre sur la connexion, pas sur une session sans jeton
    for (final key in ['user', 'accessToken', 'refreshToken', if (user != null) 'biometric.${user.id}']) {
      await _store.delete(key);
    }
    // Aucune photo ne reste sur le téléphone pour le conducteur suivant
    ref.read(draftsProvider).clear().ignore();
    ref.read(cameraProvider).clean().ignore();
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
