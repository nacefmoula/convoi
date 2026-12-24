import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Le script de fabrication ne doit pas gêner les autres projets du poste.
void main() {
  final script = File('construire-apk.sh').readAsStringSync();
  final commands = script.split('\n').where((line) => !line.trimLeft().startsWith('#')).join('\n');

  test("aucun arrêt général des démons Gradle, et aucun démon laissé par la fabrication", () {
    expect(commands, isNot(contains('--stop')));
    expect(commands, isNot(matches(r'\b(pkill|killall)\b')));
    final option = commands.indexOf(RegExp(r'export GRADLE_OPTS=.*-Dorg\.gradle\.daemon=false'));
    expect(option, isNonNegative);
    expect(option, lessThan(commands.indexOf('flutter build apk')), reason: 'réglé avant la fabrication');
  });

  test('le dossier de travail de Gradle est ignoré par Git', () {
    final result = Process.runSync('git', ['check-ignore', '-q', 'android/build/reports/problems.html']);
    expect(result.exitCode, 0);
  }, skip: !_inGit());
}

bool _inGit() => Process.runSync('git', ['rev-parse']).exitCode == 0;
