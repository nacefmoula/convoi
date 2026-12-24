/// Ce que l'API renvoie au conducteur, réduit à ce que l'application affiche.
typedef Json = Map<String, dynamic>;

DateTime? _date(Object? value) => value == null ? null : DateTime.parse(value as String);
List<T> listOf<T>(Object? value, T Function(Json) read) => [for (final item in value! as List<dynamic>) read(item as Json)];

class Vehicle {
  Vehicle.fromJson(Json json)
      : id = json['id'] as String,
        code = json['code'] as String,
        plate = json['plate'] as String,
        detail = [json['brand'], json['model'], json['kind']].whereType<String>().join(' '),
        mileageKm = (json['mileageKm'] as num?)?.toInt(),
        inspectionRequired = json['inspectionRequired'] == true;
  final String id, code, plate, detail;

  /// Dernier relevé du camion ; 0 : jamais relevé.
  final int? mileageKm;
  final bool inspectionRequired;

  static Vehicle? maybe(Object? json) => json == null ? null : Vehicle.fromJson(json as Json);
}

/// Service ouvert.
class Duty {
  Duty.fromJson(Json json)
      : id = json['id'] as String,
        active = json['status'] == 'ACTIVE',
        startedAt = _date(json['startedAt'])!,
        thisDevice = json['thisDevice'] == true,
        truck = Vehicle.fromJson((json['assignment'] as Json)['truck'] as Json),
        trailer = Vehicle.maybe((json['assignment'] as Json)['trailer']);

  final String id;

  /// Faux : en pause.
  final bool active;

  /// Seul l'appareil qui a démarré le service envoie la position.
  final bool thisDevice;
  final DateTime startedAt;
  final Vehicle truck;
  final Vehicle? trailer;
}

class Assignment {
  Assignment.fromJson(Json json)
      : id = json['id'] as String,
        from = json['from'] as String,
        to = json['to'] as String,
        truck = Vehicle.fromJson(json['truck'] as Json),
        trailer = Vehicle.maybe(json['trailer']),
        byOffice = json['byOffice'] == true;
  final String id, from, to;
  final Vehicle truck;
  final Vehicle? trailer;

  /// Fixée par le bureau : seul le bureau peut la changer.
  final bool byOffice;
}

class CheckItem {
  const CheckItem(this.code, this.label);
  CheckItem.fromJson(Json json) : code = json['code'] as String, label = json['label'] as String;
  final String code, label;
}

/// Points de contrôle d'origine : gardés en secours quand l'API est injoignable ou ne renvoie aucune liste.
const fallbackTruckChecklist = [
  CheckItem('C1', 'Pneus et feux OK'),
  CheckItem('C2', 'Cabine propre'),
  CheckItem('C3', 'Niveaux vérifiés'),
  CheckItem('C4', 'Extincteur et gilet présents'),
];
const fallbackTrailerChecklist = [
  CheckItem('C1', 'Pneus et feux OK'),
  CheckItem('C2', 'Bâche et portes en bon état'),
  CheckItem('C3', 'Béquilles et attelage OK'),
  CheckItem('C4', 'Sangles présentes'),
];

class DocumentCheck {
  DocumentCheck.fromJson(Json json) : label = json['label'] as String, status = json['status'] as String;
  final String label, status;
}

/// Camion ou remorque : état des lieux à faire avant de démarrer ?
class InspectionNeed {
  InspectionNeed.fromJson(Json json) : required = json['required'] == true, done = json['done'] == true;
  final bool required, done;
  bool get todo => required && !done;
}

/// Contrôles avant de démarrer le service.
class DutyChecks {
  DutyChecks.fromJson(Json json)
      : assignment = json['assignment'] == null ? null : Assignment.fromJson(json['assignment'] as Json),
        documents = listOf(json['documents'], DocumentCheck.fromJson),
        truck = _need(json, 'truck'),
        trailer = _need(json, 'trailer'),
        truckList = listOf((json['checklists'] as Json)['truck'], CheckItem.fromJson),
        trailerList = listOf((json['checklists'] as Json)['trailer'], CheckItem.fromJson),
        canStart = json['canStart'] == true,
        blockers = (json['blockers'] as List<dynamic>).cast<String>();

  static InspectionNeed? _need(Json json, String target) {
    final need = (json['inspections'] as Json?)?[target];
    return need == null ? null : InspectionNeed.fromJson(need as Json);
  }

  final Assignment? assignment;
  final List<DocumentCheck> documents;
  final InspectionNeed? truck, trailer;
  final List<CheckItem> truckList, trailerList;
  final bool canStart;
  final List<String> blockers;
}

enum MissionStatus { planned, inProgress, delivered, cancelled }

/// Les gestes d'une mission, dans l'ordre. [route] : l'appel de l'API ; [done] : ce que le conducteur lit une fois fait.
enum MissionStep {
  start('start', 'Commencer la mission', 'Mission commencée'),
  enRoute('enroute', 'Je suis en route', 'En route'),
  arrived('arrived', 'Je suis arrivé', 'Arrivé au chargement'),
  loaded('loaded', 'Camion chargé', 'Chargé'),
  deliver('deliver', 'Livré', 'Livré');

  const MissionStep(this.route, this.button, this.done);
  final String route, button, done;
}

/// Personne à joindre sur place. Le téléphone est facultatif.
class Contact {
  const Contact(this.name, this.phone);
  final String? name, phone;

  static Contact? maybe(Object? name, Object? phone) {
    final n = (name as String?)?.trim(), p = (phone as String?)?.trim();
    return (n?.isEmpty ?? true) && (p?.isEmpty ?? true) ? null : Contact(n?.isEmpty ?? true ? null : n, p?.isEmpty ?? true ? null : p);
  }
}

class Mission {
  Mission.fromJson(Json json)
      : id = json['id'] as String,
        reference = json['reference'] as String,
        client = (json['client'] as Json)['name'] as String,
        pickupAddress = json['pickupAddress'] as String,
        pickupCity = json['pickupCity'] as String,
        deliveryAddress = json['deliveryAddress'] as String,
        deliveryCity = json['deliveryCity'] as String,
        pickupAt = _date(json['pickupAt'])!,
        deliveryAt = _date(json['deliveryAt'])!,
        deliveredAt = _date(json['deliveredAt']),
        enRouteAt = _date(json['enRouteAt']),
        arrivedAt = _date(json['arrivedAt']),
        loadedAt = _date(json['loadedAt']),
        pickupContact = Contact.maybe(json['pickupContactName'], json['pickupContactPhone']),
        deliveryContact = Contact.maybe(json['deliveryContactName'], json['deliveryContactPhone']),
        goods = json['goods'] as String?,
        weightKg = (json['weightKg'] as num?)?.toInt(),
        loadingMeters = double.tryParse('${json['loadingMeters'] ?? ''}'),
        instructions = json['instructions'] as String?,
        status = switch (json['status']) {
          'IN_PROGRESS' => MissionStatus.inProgress,
          'DELIVERED' => MissionStatus.delivered,
          'CANCELLED' => MissionStatus.cancelled,
          _ => MissionStatus.planned,
        };
  final String id, reference, client, pickupAddress, pickupCity, deliveryAddress, deliveryCity;
  final DateTime pickupAt, deliveryAt;
  final DateTime? deliveredAt, enRouteAt, arrivedAt, loadedAt;
  final Contact? pickupContact, deliveryContact;
  final String? goods, instructions;
  final int? weightKg;

  /// Mètres de plancher occupés dans la remorque (MPL).
  final double? loadingMeters;
  final MissionStatus status;

  String get route => '$pickupCity → $deliveryCity';

  /// Prochaine étape à enregistrer, ou `null` si la mission est livrée ou annulée.
  MissionStep? get next => switch (status) {
        MissionStatus.planned => MissionStep.start,
        MissionStatus.inProgress => enRouteAt == null ? MissionStep.enRoute : arrivedAt == null ? MissionStep.arrived : loadedAt == null ? MissionStep.loaded : MissionStep.deliver,
        _ => null,
      };

  /// Étapes dans l'ordre, avec l'heure de chacune quand elle est faite.
  List<(MissionStep, DateTime?)> get steps => [
        (MissionStep.enRoute, enRouteAt), (MissionStep.arrived, arrivedAt), (MissionStep.loaded, loadedAt), (MissionStep.deliver, deliveredAt),
      ];

  bool get open => status == MissionStatus.planned || status == MissionStatus.inProgress;

  /// La marchandise n'est pas encore à bord : la prochaine destination est le chargement, pas la livraison.
  bool get toLoad => open && loadedAt == null;
}

class Waybill {
  Waybill.fromJson(Json json)
      : id = json['id'] as String,
        number = json['number'] as String?,
        missionId = json['missionId'] as String?,
        missionReference = (json['mission'] as Json?)?['reference'] as String?,
        client = (json['client'] as Json?)?['name'] as String? ?? json['clientHint'] as String?,
        hasReserve = json['hasReserve'] == true,
        reserveReason = json['reserveReason'] as String?,
        scannedAt = _date(json['scannedAt'])!,
        pages = (json['pages'] as List<dynamic>).where((p) => (p as Json)['kind'] == 'DOCUMENT').length;
  final String id;
  final String? number, missionId, missionReference, client, reserveReason;
  final bool hasReserve;
  final DateTime scannedAt;
  final int pages;
}

/// Les nombres décimaux arrivent en texte.
double _number(Object? value) => double.parse('$value');

enum LeaveType {
  paid('CONGES_PAYES', 'Congés payés'),
  rtt('RTT', 'RTT'),
  unpaid('SANS_SOLDE', 'Sans solde'),
  sick('MALADIE', 'Maladie'),
  other('AUTRE', 'Autre');

  const LeaveType(this.code, this.label);
  final String code, label;
}

enum LeaveStatus { pending, approved, rejected, cancelled }

class Leave {
  Leave.fromJson(Json json)
      : id = json['id'] as String,
        type = LeaveType.values.firstWhere((t) => t.code == json['type'], orElse: () => LeaveType.other),
        status = switch (json['status']) {
          'APPROVED' => LeaveStatus.approved,
          'REJECTED' => LeaveStatus.rejected,
          'CANCELLED' => LeaveStatus.cancelled,
          _ => LeaveStatus.pending,
        },
        from = _day(json['startDate']),
        to = _day(json['endDate']),
        days = _number(json['days']),
        note = json['decisionNote'] as String?;

  /// Jour sans heure : ne dépend pas du fuseau du téléphone.
  static DateTime _day(Object? value) => DateTime.parse((value! as String).substring(0, 10));

  final String id;
  final LeaveType type;
  final LeaveStatus status;
  final DateTime from, to;
  final double days;

  /// Motif d'un refus ou d'une annulation.
  final String? note;
}

enum ExpenseCategory {
  toll('PEAGE', 'Péage'),
  fuel('CARBURANT', 'Carburant'),
  meal('REPAS', 'Repas'),
  hotel('HEBERGEMENT', 'Hébergement'),
  parking('PARKING', 'Parking'),
  other('AUTRE', 'Autre');

  const ExpenseCategory(this.code, this.label);
  final String code, label;
}

/// Catégorie proposée pour une nouvelle note (liste du bureau, ou celle d'origine en secours).
class ExpenseChoice {
  const ExpenseChoice(this.code, this.label);
  ExpenseChoice.fromJson(Json json) : code = json['code'] as String, label = json['label'] as String;
  final String code, label;

  static final fallback = [for (final c in ExpenseCategory.values) ExpenseChoice(c.code, c.label)];
}

enum ExpenseStatus { pending, approved, rejected, reimbursed }

class Expense {
  Expense.fromJson(Json json)
      : category = ExpenseCategory.values.firstWhere((c) => c.code == json['category'], orElse: () => ExpenseCategory.other),
        label = json['categoryLabel'] as String? ?? ExpenseCategory.values.firstWhere((c) => c.code == json['category'], orElse: () => ExpenseCategory.other).label,
        status = switch (json['status']) {
          'APPROVED' => ExpenseStatus.approved,
          'REJECTED' => ExpenseStatus.rejected,
          'REIMBURSED' => ExpenseStatus.reimbursed,
          _ => ExpenseStatus.pending,
        },
        amount = _number(json['amountTtc']),
        day = Leave._day(json['spentAt']),
        reason = json['rejectionReason'] as String?;
  final ExpenseCategory category;

  /// Libellé de la catégorie : celui du bureau (renommée, ajoutée dans les Paramètres), sinon celui d'origine.
  final String label;
  final ExpenseStatus status;
  final double amount;
  final DateTime day;

  /// Motif d'un refus.
  final String? reason;
}

enum BreakdownCategory {
  brakes('FREINS', 'Freins'),
  tyre('PNEU', 'Pneu'),
  engine('MOTEUR', 'Moteur'),
  lights('ECLAIRAGE', 'Éclairage'),
  coupling('ATTELAGE', 'Attelage'),
  body('CARROSSERIE', 'Carrosserie'),
  other('AUTRE', 'Autre panne');

  const BreakdownCategory(this.code, this.label);
  final String code, label;
}

enum RepairStatus { open, inProgress, closed }

/// Panne déclarée ou demande de maintenance, et ce que le parc en a fait.
class Repair {
  Repair.fromJson(Json json)
      : title = switch (json['category']) {
          null => 'Demande de maintenance',
          final code => BreakdownCategory.values.firstWhere((c) => c.code == code, orElse: () => BreakdownCategory.other).label,
        },
        vehicle = ((json['truck'] ?? json['trailer']) as Json)['code'] as String,
        description = json['description'] as String,
        immobilized = json['immobilized'] == true,
        status = switch (json['status']) { 'IN_PROGRESS' => RepairStatus.inProgress, 'CLOSED' => RepairStatus.closed, _ => RepairStatus.open },
        resolution = json['resolution'] as String?,
        sentAt = _date(json['createdAt'])!;
  final String title, vehicle, description;
  final String? resolution;
  final bool immobilized;
  final RepairStatus status;
  final DateTime sentAt;
}

class Leaves {
  Leaves.fromJson(Json json)
      : balance = _number(json['balance']),
        pendingDays = _number(json['pendingDays']),
        counter = json['counter'] == null ? null : LeaveCounter.fromJson(json['counter'] as Json),
        items = listOf(json['items'], Leave.fromJson);

  /// Congés payés restants ; les demandes en attente n'en sont pas encore déduites.
  final double balance, pendingDays;

  /// Absent si le bureau utilise encore une ancienne version.
  final LeaveCounter? counter;
  final List<Leave> items;
}

/// Compteur de congés payés, calculé par le bureau (estimation) : acquis - pris - en attente = restant.
class LeaveCounter {
  LeaveCounter.fromJson(Json json)
      : acquired = _number(json['acquired']),
        taken = _number(json['taken']),
        pending = _number(json['pending']),
        remaining = _number(json['remaining']),
        workingDaysOnly = json['unit'] == 'OUVRES',
        countedUntil = json['countedUntil'] == null ? null : Leave._day(json['countedUntil']),
        known = json['from'] != null,
        toVerify = json['toVerify'] == true;

  final double acquired, taken, pending, remaining;

  /// Jours ouvrés (lundi au vendredi) ; sinon jours ouvrables (lundi au samedi).
  final bool workingDaysOnly;
  final DateTime? countedUntil;

  /// Faux : date d'entrée inconnue du bureau, pas de compteur.
  final bool known;

  /// Le bureau doit encore reprendre le solde du bulletin de paie.
  final bool toVerify;

  String get unit => unitLabel(workingDaysOnly ? 'OUVRES' : 'OUVRABLES');
  static String unitLabel(Object? unit) => unit == 'OUVRABLES' ? 'ouvrables' : 'ouvrés';
}

/// Message du bureau.
class Message {
  Message.fromJson(Json json)
      : id = json['id'] as String,
        subject = json['subject'] as String?,
        body = json['body'] as String,
        sentAt = _date(json['createdAt'])!,
        readAt = _date(json['readAt']);
  final String id, body;
  final String? subject;
  final DateTime sentAt;

  /// « J'ai lu et compris », sur cet appareil ou un autre.
  final DateTime? readAt;
}

/// Mêmes valeurs que l'API.
enum SosNature {
  accident('ACCIDENT', 'Accident'),
  aggression('AGRESSION', 'Agression'),
  breakdown('PANNE', 'Panne'),
  illness('MALAISE', 'Malaise'),
  other('AUTRE', 'Autre urgence');

  const SosNature(this.code, this.label);
  final String code, label;
}

/// SOS envoyé et pas encore clos par le bureau.
class Sos {
  Sos.fromJson(Json json)
      : id = json['id'] as String,
        nature = SosNature.values.firstWhere((n) => n.code == json['sosNature'], orElse: () => SosNature.other),
        taken = json['status'] == 'IN_PROGRESS',
        sentAt = _date(json['createdAt'])!,
        photos = (json['photos'] as List<dynamic>).length;
  final String id;
  final SosNature nature;

  /// Pris en charge par le bureau.
  final bool taken;
  final DateTime sentAt;
  final int photos;
}
