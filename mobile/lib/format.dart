/// Dates et durées en français (DESIGN.md § 9), à l'heure de l'appareil.
String _two(int n) => n.toString().padLeft(2, '0');

String hour(DateTime at) => '${_two(at.toLocal().hour)}:${_two(at.toLocal().minute)}';

/// « aujourd'hui 14:00 », « demain 07:30 », « mar. 17/12 08:00 »
String moment(DateTime at, {DateTime? now}) {
  final local = at.toLocal(), today = (now ?? DateTime.now()).toLocal();
  final days = DateTime.utc(local.year, local.month, local.day).difference(DateTime.utc(today.year, today.month, today.day)).inDays;
  final day = switch (days) {
    0 => "aujourd'hui",
    1 => 'demain',
    -1 => 'hier',
    _ => '${const ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'][local.weekday - 1]} ${_two(local.day)}/${_two(local.month)}',
  };
  return '$day ${hour(at)}';
}

/// « 3 h 05 » ou « 12 min »
String lasted(Duration d) => d.inHours > 0 ? '${d.inHours} h ${_two(d.inMinutes % 60)}' : '${d.isNegative ? 0 : d.inMinutes} min';

/// Jour attendu par l'API : 2026-12-16
String isoDay(DateTime day) => '${day.year}-${_two(day.month)}-${_two(day.day)}';

/// « mar. 22/12/2026 »
String fullDay(DateTime day) => '${const ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'][day.weekday - 1]} ${_two(day.day)}/${_two(day.month)}/${day.year}';

/// « 7 jours », « 1 jour », « 2,5 jours »
String dayCount(num n) => '${n == n.roundToDouble() ? n.toInt() : n.toString().replaceAll('.', ',')} jour${n.abs() >= 2 ? 's' : ''}';

/// « 30/11/2026 »
String numericDay(DateTime day) => '${_two(day.day)}/${_two(day.month)}/${day.year}';

/// « 2 646,00 € »
String euros(double amount) {
  final [units, cents] = amount.toStringAsFixed(2).split('.');
  return '${units.replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]}\u00A0')},$cents\u00A0€';
}

/// « 2026-12-19 » → « 19/12 »
String shortDay(String iso) => '${iso.substring(8, 10)}/${iso.substring(5, 7)}';

/// « 412 380 km »
String kilometers(int n) => '${n.toString().replaceAllMapped(RegExp(r'(\d)(?=(\d{3})+$)'), (m) => '${m[1]}\u00A0')}\u00A0km';

String capitalized(String text) => text.isEmpty ? text : text[0].toUpperCase() + text.substring(1);
