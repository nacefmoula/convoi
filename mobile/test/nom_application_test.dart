import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/app_name.dart';

/// L'aide doit citer le nom que le conducteur voit sur son téléphone : c'est celui d'Android et d'iOS qui fait foi.
void main() {
  String? plist(String key) => RegExp('<key>$key</key>\\s*<string>([^<]*)</string>').firstMatch(File('ios/Runner/Info.plist').readAsStringSync())?.group(1);

  test("le nom de l'application est celui affiché par Android", () {
    final manifest = File('android/app/src/main/AndroidManifest.xml').readAsStringSync();
    expect(RegExp(r'<application[^>]*android:label="([^"]*)"').firstMatch(manifest)?.group(1), appName);
  });

  test("le nom de l'application est celui affiché par iOS", () {
    expect(plist('CFBundleDisplayName'), appName);
    expect(plist('CFBundleName'), appName);
  });

  test('les chemins de réglages citent ce nom, sur Android et sur iOS', () {
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    for (final platform in [TargetPlatform.android, TargetPlatform.iOS]) {
      debugDefaultTargetPlatformOverride = platform;
      for (final access in Access.all) {
        expect(access.path, contains(' > $appName > '), reason: '${access.name} sur ${platform.name}');
      }
    }
  });

  test("le nom n'est écrit qu'une fois dans le code, et l'ancien nom a disparu", () {
    final sources = Directory('lib').listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'));
    expect([for (final file in sources) if (file.readAsStringSync().contains('Convoi Conducteur')) file.path], isEmpty);
    expect([for (final file in sources) if (file.readAsStringSync().contains("'$appName'")) file.path], ['lib/app_name.dart']);
  });
}
