import 'package:material_ui/material_ui.dart';

/// Couleurs de DESIGN.md § 2, en clair et en sombre.
class Convoi extends ThemeExtension<Convoi> {
  const Convoi({
    required this.blue, required this.blueSoft, required this.red, required this.redSoft,
    required this.gold, required this.goldSoft, required this.goldText, required this.success, required this.successSoft,
    required this.redText, required this.successText,
    required this.page, required this.card, required this.ink, required this.ink2, required this.line,
  });

  final Color blue, blueSoft, red, redSoft, gold, goldSoft, goldText, success, successSoft, page, card, ink, ink2, line;

  /// Rouge et vert pour le TEXTE sur leur fond doux (contraste 4,5:1) ; `red` et `success` restent pour les aplats et les icônes.
  final Color redText, successText;

  static const light = Convoi(
    blue: Color(0xFF123CA3), blueSoft: Color(0xFFE8EDF8), red: Color(0xFFE51B24), redSoft: Color(0xFFFDECEC),
    gold: Color(0xFFC99724), goldSoft: Color(0xFFFAF3E3), goldText: Color(0xFF8A6514), success: Color(0xFF1F8A4C), successSoft: Color(0xFFE7F5EC),
    redText: Color(0xFFC8161E), successText: Color(0xFF1A7A42),
    page: Color(0xFFF5F6F8), card: Color(0xFFFFFFFF), ink: Color(0xFF111111), ink2: Color(0xFF4B5563), line: Color(0xFFE5E7EB),
  );
  static const dark = Convoi(
    blue: Color(0xFF4469D6), blueSoft: Color(0xFF1B2747), red: Color(0xFFFF4D55), redSoft: Color(0xFF3A1A1E),
    gold: Color(0xFFE0B048), goldSoft: Color(0xFF332A16), goldText: Color(0xFFE0B048), success: Color(0xFF4CC38A), successSoft: Color(0xFF15301F),
    redText: Color(0xFFFF4D55), successText: Color(0xFF4CC38A),
    page: Color(0xFF0F1115), card: Color(0xFF171A21), ink: Color(0xFFF3F4F6), ink2: Color(0xFFA7B0C0), line: Color(0xFF262B35),
  );

  static Convoi of(BuildContext context) => Theme.of(context).extension<Convoi>()!;

  @override
  Convoi copyWith() => this;
  @override
  Convoi lerp(Convoi? other, double t) => t < 0.5 ? this : other ?? this;
}

ThemeData convoiTheme(Brightness brightness) {
  final c = brightness == Brightness.light ? Convoi.light : Convoi.dark;
  final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
  // Boutons de 64 dp : utilisables avec des gants
  const size = Size.fromHeight(64);
  const label = TextStyle(fontFamily: 'Inter', letterSpacing: 0, fontSize: 18, fontWeight: FontWeight.w600);
  OutlineInputBorder border(Color color, [double width = 1]) =>
      OutlineInputBorder(borderRadius: BorderRadius.circular(8), borderSide: BorderSide(color: color, width: width));

  return ThemeData(
    brightness: brightness,
    fontFamily: 'Inter',
    scaffoldBackgroundColor: c.page,
    extensions: [c],
    colorScheme: ColorScheme.fromSeed(seedColor: c.blue, brightness: brightness)
        .copyWith(primary: c.blue, onPrimary: Colors.white, error: c.red, surface: c.card, onSurface: c.ink),
    textTheme: TextTheme(
      headlineMedium: TextStyle(fontSize: 26, height: 1.25, fontWeight: FontWeight.w600, letterSpacing: 0, color: c.ink),
      titleLarge: TextStyle(fontSize: 20, height: 1.3, fontWeight: FontWeight.w600, letterSpacing: 0, color: c.ink),
      bodyLarge: TextStyle(fontSize: 17, height: 1.45, letterSpacing: 0, color: c.ink),
      bodyMedium: TextStyle(fontSize: 17, height: 1.45, letterSpacing: 0, color: c.ink),
      bodySmall: TextStyle(fontSize: 15, height: 1.4, letterSpacing: 0, color: c.ink2),
    ),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: size, shape: shape, textStyle: label)),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(minimumSize: size, shape: shape, textStyle: label, foregroundColor: c.ink, side: BorderSide(color: c.line, width: 2)),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(minimumSize: const Size(64, 56), textStyle: label.copyWith(fontSize: 17), foregroundColor: brightness == Brightness.dark ? const Color(0xFF9DB4F5) : c.blue),
    ),
    // Tout passe par les couleurs de DESIGN.md : ni blanc pur la nuit, ni teinte Material par défaut
    dividerTheme: DividerThemeData(color: c.line, space: 1),
    dialogTheme: DialogThemeData(backgroundColor: c.card, surfaceTintColor: Colors.transparent, shape: shape),
    snackBarTheme: SnackBarThemeData(backgroundColor: c.card, contentTextStyle: TextStyle(fontFamily: 'Inter', fontSize: 17, color: c.ink)),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: c.card, surfaceTintColor: Colors.transparent, indicatorColor: c.blueSoft,
      iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? c.blue : c.ink2)),
      labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontFamily: 'Inter', fontSize: 13, fontWeight: FontWeight.w600, color: s.contains(WidgetState.selected) ? c.ink : c.ink2)),
    ),
    navigationRailTheme: NavigationRailThemeData(
      backgroundColor: c.card, indicatorColor: c.blueSoft,
      selectedIconTheme: IconThemeData(color: c.blue), unselectedIconTheme: IconThemeData(color: c.ink2),
      selectedLabelTextStyle: TextStyle(fontFamily: 'Inter', fontSize: 13, fontWeight: FontWeight.w600, color: c.ink),
      unselectedLabelTextStyle: TextStyle(fontFamily: 'Inter', fontSize: 13, fontWeight: FontWeight.w600, color: c.ink2),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: c.blue),
    inputDecorationTheme: InputDecorationTheme(
      filled: true, fillColor: c.card, contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
      labelStyle: TextStyle(letterSpacing: 0, color: c.ink2), border: border(c.line), enabledBorder: border(c.line), focusedBorder: border(c.blue, 2),
      // Le rouge par défaut n'a pas assez de contraste sur le fond de page
      errorStyle: TextStyle(letterSpacing: 0, color: c.redText),
    ),
  );
}
