import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';
import 'package:local_auth_android/local_auth_android.dart';
import 'package:local_auth_darwin/local_auth_darwin.dart';

import 'app_name.dart';

/// Réponse du système : reconnu ; non reconnu ou fenêtre fermée ; bloqué un moment après trop d'essais ;
/// « Mot de passe » touché dans la fenêtre de l'iPhone.
enum Recognition { yes, no, tooMany, password }

/// Empreinte ou visage du téléphone. L'application ne lit ni ne garde aucune donnée biométrique :
/// elle demande seulement au système « est-ce bien le propriétaire ? » et reçoit oui ou non.
abstract class BiometricService {
  /// Le téléphone a une empreinte ou un visage enregistré. Sans cela, l'option n'est pas proposée.
  Future<bool> available();

  /// Ouvre la fenêtre du système. Ne lance jamais d'erreur.
  Future<Recognition> authenticate(String reason);
}

class LocalBiometrics implements BiometricService {
  LocalBiometrics([LocalAuthentication? auth]) : _auth = auth ?? LocalAuthentication();
  final LocalAuthentication _auth;

  @override
  Future<bool> available() async {
    if (kIsWeb) return false;
    try {
      // « Matériel présent » ne suffit pas : il faut au moins une empreinte ou un visage enregistré
      return await _auth.canCheckBiometrics && (await _auth.getAvailableBiometrics()).isNotEmpty;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<Recognition> authenticate(String reason) async {
    try {
      // biometricOnly : pas de code PIN du téléphone, le mot de passe du compte reste le secours
      final known = await _auth.authenticate(localizedReason: reason, authMessages: windowTexts, biometricOnly: true);
      return known ? Recognition.yes : Recognition.no;
    } on LocalAuthException catch (error) {
      return switch (error.code) {
        LocalAuthExceptionCode.temporaryLockout || LocalAuthExceptionCode.biometricLockout => Recognition.tooMany,
        LocalAuthExceptionCode.userRequestedFallback => Recognition.password,
        _ => Recognition.no,
      };
    } catch (error) {
      debugPrint('Empreinte ou visage : $error');
      return Recognition.no;
    }
  }

  /// Textes de la fenêtre du système : sans eux, elle s'affiche en anglais.
  static const windowTexts = [
    AndroidAuthMessages(signInTitle: appName, signInHint: 'Empreinte ou visage', cancelButton: 'Annuler'),
    IOSAuthMessages(localizedFallbackTitle: 'Mot de passe'),
  ];
}

final biometricServiceProvider = Provider<BiometricService>((ref) => LocalBiometrics());

/// Le téléphone propose-t-il l'empreinte ou le visage ? Relu à chaque ouverture du profil.
final biometricAvailableProvider = FutureProvider.autoDispose<bool>((ref) => ref.watch(biometricServiceProvider).available());

/// Délai sans activité (ou passé en arrière-plan) au bout duquel l'application se reverrouille.
final lockDelayProvider = Provider((ref) => const Duration(minutes: 5));
