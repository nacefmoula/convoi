import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../access.dart';
import '../api.dart';
import '../data.dart';
import '../errors.dart';
import '../feel.dart';
import '../format.dart';
import '../location.dart';
import '../models.dart';
import '../theme.dart';
import '../sos_button.dart';
import '../widgets.dart';

/// « Démarrer mon service » : véhicule, état des lieux si nécessaire, puis départ.
/// Le bouton du bas est toujours la prochaine chose à faire.
class StartDutyScreen extends ConsumerStatefulWidget {
  const StartDutyScreen({super.key});

  @override
  ConsumerState<StartDutyScreen> createState() => _StartDutyScreenState();
}

class _StartDutyScreenState extends ConsumerState<StartDutyScreen> {
  bool _pending = false;

  Future<void> _open(String path) async {
    await context.push(path);
    if (mounted) ref.invalidate(checksProvider);
  }

  Future<void> _start() async {
    if (_pending) return;
    setState(() => _pending = true);
    try {
      final access = ref.read(accessServiceProvider);
      if (await access.status(Access.location) == AccessState.missing) {
        if (!mounted) return;
        await context.push('/autorisation/${Access.location.index}');
        if (!mounted) return;
        ref.invalidate(accessProvider);
        // Refusée : l'écran vient d'expliquer pourquoi le service ne démarre pas
        if (await access.status(Access.location) == AccessState.missing) return;
      }
      if (!mounted) return;
      final place = await ref.read(locationProvider).current();
      if (!mounted) return;
      await ref.read(dutyProvider.notifier).start(place);
      if (!mounted) return;
      Feel.light();
      say(context, 'Bonne route !');
      whenSosClosed(context, ref, () => context.go('/'));
    } on NoLocation {
      if (mounted) whenSosClosed(context, ref, () => unawaited(context.push('/localisation')));
    } catch (error) {
      if (!mounted) return;
      ref.invalidate(checksProvider);
      say(context, humanError(error), error: true);
    } finally {
      if (mounted) setState(() => _pending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final checks = ref.watch(checksProvider);
    final data = checks.value;
    final assignment = data?.assignment;
    final truckTodo = data?.truck?.todo ?? false, trailerTodo = data?.trailer?.todo ?? false;

    return StepPage(
      title: 'Démarrer mon service',
      actions: [
        if (data != null)
          if (assignment == null)
            FilledButton(onPressed: () => _open('/camion'), child: const Text('Choisir mon camion'))
          else if (truckTodo)
            FilledButton(onPressed: () => _open('/etat-des-lieux/truck'), child: const Text("Faire l'état des lieux du camion", textAlign: TextAlign.center))
          else if (trailerTodo)
            FilledButton(onPressed: () => _open('/etat-des-lieux/trailer'), child: const Text("Faire l'état des lieux de la remorque", textAlign: TextAlign.center))
          else if (data.canStart)
            ActionButton('Démarrer mon service', onPressed: _start, pending: _pending),
      ],
      children: [
        Loaded(checks, retry: () => ref.invalidate(checksProvider), builder: (data) {
          if (assignment == null) return const Notice("Aucun camion ne vous est affecté aujourd'hui. Choisissez votre camion et votre remorque.", icon: LucideIcons.truck);
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            _VehicleCard('Camion', LucideIcons.truck, assignment.truck, data.truck),
            if (assignment.trailer case final trailer?) ...[const SizedBox(height: 12), _VehicleCard('Remorque', LucideIcons.container, trailer, data.trailer)],
            const SizedBox(height: 8),
            // Affectation du bureau : le conducteur ne peut pas la remplacer (l'API la refuserait aussi)
            if (assignment.byOffice)
              Notice("Véhicules fixés par le bureau jusqu'au ${fullDay(DateTime.parse(assignment.to))}. Pour en changer, contactez l'exploitation.", icon: LucideIcons.lock)
            else
              TextButton.icon(onPressed: () => _open('/camion'), icon: const Icon(LucideIcons.repeat), label: const Text('Changer de véhicule')),
            // L'état des lieux a déjà son bouton en bas
            for (final blocker in data.blockers.where((b) => !b.startsWith('État des lieux'))) ...[const SizedBox(height: 12), Notice(blocker, tone: NoticeTone.red)],
            for (final document in data.documents)
              if (document.status != 'VALID') ...[
                const SizedBox(height: 12),
                Notice('${document.label} : ${switch (document.status) { 'EXPIRING' => 'expire bientôt', 'EXPIRED' => 'expiré, contactez le bureau', _ => 'manquant, contactez le bureau' }}',
                    tone: document.status == 'EXPIRING' ? NoticeTone.gold : NoticeTone.red),
              ],
          ]);
        }),
      ],
    );
  }
}

class _VehicleCard extends StatelessWidget {
  const _VehicleCard(this.kind, this.icon, this.vehicle, this.need);
  final String kind;
  final IconData icon;
  final Vehicle vehicle;
  final InspectionNeed? need;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return AppCard(children: [
      Row(children: [
        RoundIcon(icon),
        const SizedBox(width: 16),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('$kind ${vehicle.code}', style: text.titleLarge),
            Text('${vehicle.plate} · ${vehicle.detail}', style: text.bodySmall),
          ]),
        ),
      ]),
      const SizedBox(height: 12),
      Align(
        alignment: Alignment.centerLeft,
        child: switch (need) {
          InspectionNeed(done: true) => const StatusTag('État des lieux fait', LucideIcons.check, Tone.green),
          InspectionNeed(required: true) => const StatusTag('État des lieux à faire', LucideIcons.clipboardCheck, Tone.gold),
          _ => const StatusTag('Même véhicule que la dernière fois', LucideIcons.check, Tone.neutral),
        },
      ),
    ]);
  }
}

/// Choix du camion, de la remorque et de la durée. Les véhicules déjà pris n'apparaissent pas.
class ChooseVehicleScreen extends ConsumerStatefulWidget {
  const ChooseVehicleScreen({super.key});

  @override
  ConsumerState<ChooseVehicleScreen> createState() => _ChooseVehicleScreenState();
}

class _ChooseVehicleScreenState extends ConsumerState<ChooseVehicleScreen> {
  int _days = 1;
  Vehicle? _truck, _trailer;
  bool _onTrailer = false, _pending = false;
  late Future<(List<Vehicle>, List<Vehicle>)> _available = _load();

  Map<String, String> get _period {
    final today = DateTime.now();
    return {'from': isoDay(today), 'to': isoDay(DateTime(today.year, today.month, today.day + _days - 1))};
  }

  Future<(List<Vehicle>, List<Vehicle>)> _load() async {
    final data = await ref.read(apiProvider).get('/me/available-vehicles', query: _period) as Json;
    return (listOf(data['trucks'], Vehicle.fromJson), listOf(data['trailers'], Vehicle.fromJson));
  }

  void _reload() => setState(() {
        _truck = _trailer = null;
        _available = _load();
      });

  Future<void> _save() async {
    setState(() => _pending = true);
    final ok = await attempt(context, () => ref.read(apiProvider).post('/me/assignments', {..._period, 'truckId': _truck!.id, if (_trailer != null) 'trailerId': _trailer!.id}));
    if (!mounted) return;
    if (ok) return whenSosClosed(context, ref, context.pop);
    setState(() => _pending = false);
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return PopScope(
      canPop: !_onTrailer,
      onPopInvokedWithResult: (popped, _) => popped ? null : setState(() => _onTrailer = false),
      child: StepPage(
        title: _onTrailer ? 'Votre remorque' : 'Votre camion',
        step: _onTrailer ? '2 / 2' : '1 / 2',
        actions: [
          if (_onTrailer)
            ActionButton(_trailer == null ? 'Partir sans remorque' : 'Choisir ces véhicules', onPressed: _save, pending: _pending)
          else
            FilledButton(onPressed: _truck == null ? null : () => setState(() => _onTrailer = true), child: const Text('Continuer')),
        ],
        children: [
          if (!_onTrailer) ...[
            Text('Pour combien de jours ?', style: text.bodySmall),
            const SizedBox(height: 8),
            Choices(
              options: const {1: '1', 2: '2', 3: '3', 5: '5', 7: '7'}, value: _days,
              onChanged: (days) {
                _days = days;
                _reload();
              },
            ),
            const SizedBox(height: 20),
          ],
          FutureBuilder(
            future: _available,
            builder: (context, snapshot) {
              if (snapshot.connectionState != ConnectionState.done) return const Padding(padding: EdgeInsets.all(48), child: Center(child: CircularProgressIndicator()));
              if (snapshot.hasError) {
                return Column(children: [Notice(humanError(snapshot.error!), icon: LucideIcons.cloudOff), const SizedBox(height: 12), OutlinedButton(onPressed: _reload, child: const Text('Réessayer'))]);
              }
              final (trucks, trailers) = snapshot.requireData;
              final vehicles = _onTrailer ? trailers : trucks;
              if (vehicles.isEmpty) return Notice('${_onTrailer ? 'Aucune remorque' : 'Aucun camion'} libre sur cette période. Contactez le bureau.');
              return Column(children: [
                for (final vehicle in vehicles)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _VehicleChoice(
                      vehicle,
                      selected: vehicle.id == (_onTrailer ? _trailer : _truck)?.id,
                      // Toucher de nouveau la remorque choisie la retire
                      onTap: () => setState(() => _onTrailer ? _trailer = _trailer?.id == vehicle.id ? null : vehicle : _truck = vehicle),
                    ),
                  ),
              ]);
            },
          ),
        ],
      ),
    );
  }
}

class _VehicleChoice extends StatelessWidget {
  const _VehicleChoice(this.vehicle, {required this.selected, required this.onTap});
  final Vehicle vehicle;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    return Semantics(
      selected: selected,
      child: AppCard(selected: selected, onTap: onTap, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${vehicle.code} · ${vehicle.plate}', style: text.titleLarge),
              Text(vehicle.detail, style: text.bodySmall),
              if (!vehicle.inspectionRequired) Text('Votre dernier véhicule', style: text.bodySmall!.copyWith(fontWeight: FontWeight.w600)),
            ]),
          ),
          Icon(selected ? LucideIcons.circleCheck : LucideIcons.circle, color: selected ? c.blue : c.ink2, size: 28),
        ]),
      ]),
    );
  }
}

/// GPS éteint ou sans signal au moment de démarrer.
class LocationRequiredScreen extends ConsumerWidget {
  const LocationRequiredScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = Convoi.of(context);
    return TaskPage(
      sos: true,
      picture: RoundIcon(LucideIcons.locateOff, size: 160, color: c.goldText, background: c.goldSoft),
      content: Column(children: [
        Text('Localisation requise', style: Theme.of(context).textTheme.headlineMedium, textAlign: TextAlign.center),
        const SizedBox(height: 16),
        const Text(
          'Votre téléphone ne donne pas sa position. Activez la localisation, ou sortez du bâtiment, puis réessayez.\n\nVos missions et vos documents restent consultables.',
          textAlign: TextAlign.center,
        ),
      ]),
      actions: [
        FilledButton(onPressed: ref.read(locationProvider).openSettings, child: const Text('Ouvrir les réglages')),
        OutlinedButton(onPressed: () => context.pop(), child: const Text('Réessayer')),
      ],
    );
  }
}
