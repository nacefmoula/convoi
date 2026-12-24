import 'package:flutter_riverpod/flutter_riverpod.dart';

/// L'heure du téléphone, à part pour que les tests puissent l'avancer.
final clockProvider = Provider<DateTime Function()>((ref) => DateTime.now);
