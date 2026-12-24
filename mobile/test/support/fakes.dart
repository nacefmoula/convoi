import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:convoi_conducteur/access.dart';
import 'package:convoi_conducteur/api.dart';
import 'package:convoi_conducteur/biometrics.dart';
import 'package:convoi_conducteur/external.dart';
import 'package:convoi_conducteur/location.dart';
import 'package:convoi_conducteur/messages.dart';
import 'package:convoi_conducteur/photos.dart';

class FakeStore implements Store {
  final data = <String, String>{};

  /// Nombre de lectures et d'écritures que le téléphone va refuser.
  int failures = 0;
  void _check() => failures > 0 ? throw StateError('Stockage illisible (${failures--})') : null;

  @override
  Future<String?> read(String key) async {
    _check();
    return data[key];
  }

  @override
  Future<void> write(String key, String value) async {
    _check();
    data[key] = value;
  }

  @override
  Future<void> delete(String key) async => data.remove(key);
}

class FakeAccess implements AccessService {
  FakeAccess(this.answers);

  /// Réponse du conducteur à chaque demande.
  final Map<Access, AccessState> answers;
  final asked = <Access>[];
  @override
  Future<AccessState> status(Access access) async => asked.contains(access) ? answers[access]! : AccessState.missing;
  @override
  Future<AccessState> request(Access access) async {
    asked.add(access);
    return answers[access]!;
  }

  @override
  Future<void> openSettings() async {}
}

/// Bureau simulé, avec les mêmes règles que l'API : état des lieux avant le service, service avant la mission.
class FakeApi implements Api {
  @override
  void Function()? onExpired;

  /// Adresse du serveur réglée sur le téléphone ; [servers] : celles qui répondent.
  String? address;
  final servers = <String>{'http://192.168.1.20:3001/api'};

  /// Aucun serveur ne répond à la connexion.
  bool unreachable = false;
  @override
  Future<String> server() async => address ?? apiUrl;
  @override
  Future<void> setServer(String? value) async {
    if (value != null && !servers.contains(value)) throw ApiException('Le serveur ne répond pas à cette adresse.', unreachable: true);
    address = value;
  }

  /// Services démarrés.
  int starts = 0;

  /// Adresses e-mail présentées à la connexion.
  final logins = <String>[];

  bool onDuty = false, active = true;

  /// Service en cours : son identifiant, son début, et s'il a été démarré sur ce téléphone.
  String session = 's1';
  DateTime startedAt = DateTime.now();
  bool thisDevice = true;

  /// Gestes du service et positions reçus par le bureau, dans l'ordre : (« pause », heure) ou (« positions », nombre).
  final duty = <(String, Object?)>[];

  /// Réponse en retard : la prochaine lecture de cette route donne l'état du moment, mais n'arrive qu'à la fin.
  final late = <String, Completer<void>>{};

  /// Prochaines réponses en erreur, par route (« /me/positions »…).
  final refusals = <String, List<ApiException>>{};

  /// Bug ou réponse illisible : erreur qui n'est pas une [ApiException], par route.
  final broken = <String, Object>{};
  void _refuse(String path) {
    if (broken[path] case final error?) Error.throwWithStackTrace(error, StackTrace.current);
    if (offline) throw ApiException('Pas de connexion avec le bureau.', unreachable: true);
    if (refusals[path] case [final first, ...]) {
      refusals[path]!.removeAt(0);
      throw first;
    }
  }

  /// Tant qu'il n'est pas terminé, le bureau « répond » aux missions et au service : les squelettes de chargement restent à l'écran.
  Completer<void>? hold;

  /// Aucune mission au planning.
  bool noMissions = false;

  /// Affectation fixée par le bureau : le conducteur ne peut pas en changer.
  bool byOffice = false;
  String assignment = 'a1';
  final inspected = <String>{};
  String mission = 'PLANNED';

  /// Heures des étapes de la mission (enroute, arrived, loaded, deliver), comme le bureau les horodate.
  final stamps = <String, String>{};
  final letters = <Map<String, dynamic>>[];
  final uploads = <(String, Map<String, Object?>, List<String>)>[];
  final positions = <dynamic>[];

  /// Dernier relevé du camion.
  int mileage = 412380;

  /// SOS non clos, et demandes reçues. [offline] : coupure de réseau.
  Map<String, dynamic>? sos;
  final sosCalls = <Map<String, dynamic>>[];
  bool offline = false;

  /// Messages du bureau, et identifiants signalés « reçus ».
  final messages = <Map<String, dynamic>>[];
  final received = <dynamic>[];
  void message(String id, String body, {String? subject}) =>
      messages.insert(0, {'id': id, 'subject': subject, 'body': body, 'createdAt': DateTime.now().toIso8601String(), 'readAt': null});

  /// Congés : solde et demandes.
  double balance = 14;
  final leaves = <Map<String, dynamic>>[];
  Map<String, dynamic> get _leaves => {
        'balance': '$balance', 'items': leaves,
        'pendingDays': _waiting,
        if (counter)
          'counter': {
            'unit': 'OUVRABLES', 'from': hired ? '2025-03-03' : null, 'countedUntil': '2026-11-30', 'toVerify': toVerify,
            'acquired': 26.5, 'taken': 12.5, 'pending': _waiting, 'remaining': 14 - _waiting,
          },
      };
  int get _waiting => leaves.where((l) => l['status'] == 'PENDING').length * 4;

  /// Compteur renvoyé par le bureau (faux : ancienne version du serveur), date d'entrée connue, solde initial à reprendre.
  bool counter = true, hired = true, toVerify = false;

  /// Jours au-delà du solde, pour la prochaine demande.
  num? excess;

  final expenses = <Map<String, dynamic>>[];

  /// Catégories de frais du bureau (null : la route répond 404 et l'application garde la liste d'origine).
  List<Map<String, dynamic>>? expenseCategories;

  /// Le bureau n'a envoyé aucun point de contrôle : l'application garde ceux d'origine.
  bool emptyChecklists = false;

  /// Pannes et demandes de maintenance.
  final breakdowns = <Map<String, dynamic>>[], requests = <Map<String, dynamic>>[];
  Map<String, dynamic> _repair(Map<dynamic, dynamic> sent) => {
        ...sent.cast(), 'status': 'OPEN', 'resolution': null, 'createdAt': DateTime.now().toIso8601String(),
        'truck': sent['target'] == 'truck' ? _truck : null, 'trailer': sent['target'] == 'trailer' ? _trailer : null,
      };

  static const _truck = {'id': 't1', 'code': 'T-4521', 'plate': 'AB-123-CD', 'brand': 'Renault Trucks', 'model': 'T 480'};
  static const _trailer = {'id': 'r1', 'code': 'R-1180', 'plate': 'BC-234-DE', 'kind': 'Semi tautliner'};

  Map<String, dynamic> get _duty => {
        'session': onDuty
            ? {
                'id': session, 'status': active ? 'ACTIVE' : 'PAUSED', 'startedAt': startedAt.toUtc().toIso8601String(), 'thisDevice': thisDevice,
                'assignment': {'truck': _truck, 'trailer': _trailer},
              }
            : null,
      };

  @override
  Future<Map<String, dynamic>> login(Map<String, dynamic> body) async {
    logins.add(body['email'] as String);
    if (unreachable) throw ApiException('Pas de connexion avec le bureau.', unreachable: true);
    if (body['password'] != 'Demo1234!') throw ApiException('Identifiant ou mot de passe incorrect', status: 401);
    return {
      'accessToken': 'a', 'refreshToken': 'r',
      'user': {'id': 'u1', 'email': body['email'], 'firstName': 'Marc', 'role': (body['email'] as String).startsWith('admin') ? 'SUPER_ADMIN' : 'CONDUCTEUR'},
    };
  }

  @override
  Future<void> activate(Map<String, dynamic> body) async => _refuse('/auth/activate');

  /// Nombre de déconnexions demandées au bureau.
  int logouts = 0;
  @override
  Future<void> logout() async => logouts++;

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async {
    final delay = late.remove(path);
    final answer = await _get(path);
    await delay?.future;
    return answer;
  }

  Future<dynamic> _get(String path) async {
    if (path == '/me/missions' || path == '/me/duty/current') await hold?.future;
    // Hors ligne, seul le service est coupé d'office ; une autre route se refuse avec [refusals]
    if (path == '/me/duty/current' || refusals.containsKey(path) || broken.containsKey(path)) _refuse(path);
    final todo = [for (final target in ['truck', 'trailer']) if (!inspected.contains(target)) target];
    final items = [{'code': 'C1', 'label': 'Pneus et feux OK'}];
    return jsonDecode(jsonEncode(switch (path) {
      '/me/duty/current' => _duty,
      '/me/duty/checks' => {
          'assignment': {'id': assignment, 'from': '2026-12-16', 'to': '2026-12-20', 'byOffice': byOffice, 'truck': {..._truck, 'mileageKm': mileage}, 'trailer': _trailer},
          'documents': [{'label': 'FIMO / FCO', 'status': 'EXPIRED'}],
          'inspections': {for (final target in ['truck', 'trailer']) target: {'required': true, 'done': inspected.contains(target)}},
          'checklists': emptyChecklists ? {'truck': <Object>[], 'trailer': <Object>[]} : {'truck': items, 'trailer': items},
          'canStart': todo.isEmpty && !onDuty,
          'blockers': [for (final target in todo) 'État des lieux obligatoire : $target'],
        },
      '/me/missions' => noMissions ? <Object>[] : [
          {
            'id': 'm1', 'reference': 'M-2026-0002', 'client': {'name': 'Brasserie Nord'}, 'status': mission,
            'pickupAddress': '80 avenue de la Carrière', 'pickupCity': 'Lyon', 'pickupAt': '2026-12-16T19:00:00Z',
            'deliveryAddress': '4 boulevard des Malteries', 'deliveryCity': 'Reims', 'deliveryAt': '2026-12-17T01:00:00Z',
            // Contact au chargement complet ; à la livraison, un nom sans téléphone
            'pickupContactName': 'Mme Garnier', 'pickupContactPhone': '01 99 00 12 01', 'deliveryContactName': 'M. Lambert', 'deliveryContactPhone': null,
            'enRouteAt': stamps['enroute'], 'arrivedAt': stamps['arrived'], 'loadedAt': stamps['loaded'], 'deliveredAt': stamps['deliver'],
          },
        ],
      '/me/waybills' => {'items': letters},
      '/me/leaves' => _leaves,
      '/me/leaves/days' => {'days': 4, 'unit': 'OUVRABLES', 'excess': excess == null ? null : {'days': excess, 'available': 1, 'projected': 6}},
      '/me/expenses' => expenses,
      '/me/expense-categories' => expenseCategories ?? (throw ApiException('Route inconnue : $path', status: 404)),
      '/me/repairs' => {'breakdowns': breakdowns, 'requests': requests},
      '/me/messages' => {'items': messages},
      '/me/sos/current' => {'sos': sos},
      _ => throw ApiException('Route inconnue : $path', status: 404),
    }));
  }

  @override
  Future<dynamic> post(String path, [Object? body]) async {
    if (path.startsWith('/me/messages/')) {
      if (offline) throw ApiException('Pas de connexion avec le bureau.');
      if (path.endsWith('/received')) return received.addAll((body! as Map)['ids'] as List);
      final message = messages.firstWhere((m) => path.contains('/${m['id']}/'));
      return message..['readAt'] = DateTime.now().toIso8601String();
    }
    if (path.startsWith('/me/leaves')) {
      if (path.endsWith('/cancel')) {
        leaves.firstWhere((l) => path.contains('/${l['id']}/'))['status'] = 'CANCELLED';
      } else {
        leaves.insert(0, {...(body! as Map).cast(), 'id': 'c${leaves.length}', 'days': '4', 'status': 'PENDING', 'decisionNote': null});
      }
      return _leaves;
    }
    if (path.startsWith('/me/duty/') || path == '/me/positions') {
      _refuse(path);
      final step = path.split('/').last;
      if (step == 'positions') {
        final sent = (body! as Map)['positions'] as List;
        duty.add((step, sent.length));
        positions.addAll(sent);
        return null;
      }
      if (step != 'start') {
        // Mêmes refus que l'API : déjà dans cet état, ou aucun service
        if (!onDuty || (step == 'pause' && !active) || (step == 'resume' && active)) throw ApiException('Déjà fait', status: 409);
        duty.add((step, (body as Map?)?['at']));
      }
    }
    switch (path) {
      case '/me/sos':
        sosCalls.add((body! as Map).cast());
        await sending?.future;
        if (broken[path] case final error?) Error.throwWithStackTrace(error, StackTrace.current);
        if (offline) throw ApiException('Pas de connexion avec le bureau.');
        return sos = {'id': 's1', 'sosNature': sosCalls.last['nature'], 'status': 'OPEN', 'createdAt': DateTime.now().toIso8601String(), 'photos': <dynamic>[]};
      case '/me/maintenance-requests':
        requests.insert(0, _repair(body! as Map));
      case '/me/duty/start':
        starts++;
        await sending?.future;
        if (inspected.length < 2) throw ApiException('État des lieux obligatoire', status: 409);
        onDuty = active = true;
        startedAt = DateTime.now();
      case '/me/duty/pause':
        active = false;
      case '/me/duty/resume':
        active = true;
      case '/me/duty/end':
        onDuty = false;
      case '/me/missions/m1/start':
        mission = 'IN_PROGRESS';
      case '/me/missions/m1/enroute' || '/me/missions/m1/arrived' || '/me/missions/m1/loaded':
        // Mêmes règles que l'API : dans l'ordre, une fois chacune
        final step = path.split('/').last;
        const order = ['enroute', 'arrived', 'loaded'];
        if (mission != 'IN_PROGRESS' || stamps.containsKey(step) || (order.indexOf(step) > 0 && !stamps.containsKey(order[order.indexOf(step) - 1]))) {
          throw ApiException('Étape refusée', status: 409);
        }
        stamps[step] = DateTime.now().toUtc().toIso8601String();
      case '/me/missions/m1/deliver':
        mission = 'DELIVERED';
        stamps['deliver'] = DateTime.now().toUtc().toIso8601String();
    }
    return _duty;
  }

  /// Tant qu'il n'est pas terminé, l'envoi des photos, le SOS ou le démarrage est en cours.
  Completer<void>? sending;

  @override
  Future<dynamic> upload(String path, Map<String, Object?> fields, List<Upload> files) async {
    await sending?.future;
    uploads.add((path, fields, [for (final file in files) file.field]));
    if (path == '/me/sos/s1/photos') return sos = {...sos!, 'photos': [...sos!['photos'] as List, {'id': 'p'}]};
    if (path == '/me/expenses') {
      if (offline) throw ApiException('Pas de connexion avec le bureau.');
      final label = expenseCategories?.where((c) => c['code'] == fields['category']).map((c) => c['label']).firstOrNull;
      expenses.insert(0, {...fields, 'categoryLabel': ?label, 'status': 'PENDING', 'rejectionReason': null});
    }
    if (path == '/me/breakdowns') breakdowns.insert(0, _repair(fields));
    if (path == '/me/inspections' && offline) throw ApiException('Pas de connexion avec le bureau.');
    if (path == '/me/inspections') inspected.add(fields['target']! as String);
    if (path == '/me/waybills') {
      if (offline) throw ApiException('Pas de connexion avec le bureau.');
      letters.add({
        'id': 'w${letters.length}', 'number': fields['number'], 'missionId': fields['missionId'], 'hasReserve': fields['hasReserve'],
        'reserveReason': fields['reserveReason'], 'scannedAt': DateTime.now().toIso8601String(), 'pages': [{'kind': 'DOCUMENT'}],
      });
    }
  }
}

/// Sonnerie simulée : [ringing] tant qu'elle se répète, [single] pour les sons isolés.
class FakeRinger implements Ringer {
  bool ringing = false;
  int single = 0;
  @override
  Future<void> once() async => single++;
  @override
  void start() => ringing = true;
  @override
  void stop() => ringing = false;
}

class FakeCamera implements Camera {
  /// Plus petit PNG valide : 1 pixel.
  static final pixel = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
  /// Tant qu'il n'est pas terminé, l'appareil photo reste ouvert.
  Completer<Uint8List?>? shooting;

  /// Photo que le téléphone rendra à la prochaine ouverture de l'application.
  Uint8List? pending;

  /// L'appareil photo ne s'ouvre pas.
  bool broken = false;
  int cleaned = 0;

  @override
  Future<Uint8List?> take() async => broken ? throw Exception('no_available_camera') : shooting == null ? pixel : await shooting!.future;
  @override
  Future<Uint8List?> lost() async => pending;
  @override
  Future<void> clean() async => cleaned++;
}

/// Brouillon en mémoire : comme sur le téléphone, il survit à la fermeture de l'application.
class FakeDrafts extends Drafts {
  FakeDrafts() : super(folder: () => throw UnimplementedError());
  (Draft, String, DateTime)? kept;

  @override
  Future<void> keep(Draft draft, String user, DateTime now) async => kept = (draft, user, now);
  @override
  Future<Draft?> recover(String user, DateTime now, Future<Uint8List?> Function() lost) async {
    final saved = kept;
    kept = null;
    if (saved == null || saved.$2 != user) return null;
    return Draft(route: saved.$1.route, slot: saved.$1.slot, fields: jsonDecode(jsonEncode(saved.$1.fields)) as Map<String, dynamic>, photos: saved.$1.photos, taken: await lost());
  }

  @override
  Future<void> clear() async => kept = null;
}

class FakeLocation implements LocationSource {
  FakeLocation(this.places);
  final Stream<Place> places;
  @override
  Future<Place> current({Duration limit = Duration.zero}) async => Place(latitude: 45.764, longitude: 4.8357, at: DateTime.now());
  @override
  Stream<Place> watch() => places;
  @override
  Future<void> openSettings() async {}
}

/// Téléphone et navigation simulés : ce que l'application a demandé d'ouvrir.
class FakeExternal implements External {
  final calls = <String>[], routes = <String>[];

  /// Faux : l'appareil ne peut pas appeler (tablette sans SIM) ni naviguer.
  bool works = true;

  @override
  Future<bool> call(String phone) async {
    calls.add(phone);
    return works;
  }

  @override
  Future<bool> navigate(String address) async {
    routes.add(address);
    return works;
  }
}

/// Écran allumé simulé : l'état demandé en dernier.
class FakeAwake implements Awake {
  bool on = false;
  @override
  Future<void> set(bool value) async => on = value;
}

/// Empreinte ou visage simulés : [enrolled] = enregistrée sur le téléphone, [recognized] = réponse du doigt ou du visage.
/// [pending] garde la fenêtre du système ouverte (l'écran de verrouillage reste visible).
class FakeBiometrics implements BiometricService {
  bool enrolled = true;
  Recognition answer = Recognition.yes;
  int asked = 0;

  /// Tant qu'il n'est pas terminé, la fenêtre du système reste ouverte.
  Completer<Recognition>? pending;
  @override
  Future<bool> available() async => enrolled;
  @override
  Future<Recognition> authenticate(String reason) async {
    asked++;
    return pending?.future ?? answer;
  }
}
