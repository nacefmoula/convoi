import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:local_auth/local_auth.dart';

/// Empreinte ou visage du téléphone. L'application ne lit ni ne garde aucune donnée biométrique :
/// elle demande seulement au système « est-ce bien le propriétaire ? » et reçoit oui ou non.
abstract class BiometricService {
  /// Le téléphone a une empreinte ou un visage enregistré. Sans cela, l'option n'est pas proposée.
  Future<bool> available();

  /// Ouvre la fenêtre du système. Vrai seulement si la personne est reconnue ; refus, annulation ou erreur = faux.
  Future<bool> authenticate(String reason);
}

class LocalBiometrics implements BiometricService {
  final _auth = LocalAuthentication();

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
  Future<bool> authenticate(String reason) async {
    try {
      // biometricOnly : pas de code PIN du téléphone, la connexion par mot de passe reste le secours
      return await _auth.authenticate(localizedReason: reason, biometricOnly: true);
    } on LocalAuthException {
      return false;
    } catch (_) {
      return false;
    }
  }
}

final biometricServiceProvider = Provider<BiometricService>((ref) => LocalBiometrics());

/// Le téléphone propose-t-il l'empreinte ou le visage ? Relu à chaque ouverture du profil.
final biometricAvailableProvider = FutureProvider.autoDispose<bool>((ref) => ref.watch(biometricServiceProvider).available());

/// Délai sans activité (ou passé en arrière-plan) au bout duquel l'application se reverrouille.
final lockDelayProvider = Provider((ref) => const Duration(minutes: 5));

/// L'heure, à part pour que les tests puissent avancer le temps passé en arrière-plan.
final clockProvider = Provider<DateTime Function()>((ref) => DateTime.now);
