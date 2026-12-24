import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../session.dart';
import '../theme.dart';
import '../widgets.dart';

/// Les cinq écrans d'accueil (ONBOARDING.md, A2) : glisser, « Suivant » ou « Passer ».
class TrainingScreen extends ConsumerStatefulWidget {
  const TrainingScreen({super.key});

  @override
  ConsumerState<TrainingScreen> createState() => _TrainingScreenState();
}

class _TrainingScreenState extends ConsumerState<TrainingScreen> {
  final _pages = PageController();
  int _page = 0;

  @override
  void dispose() {
    _pages.dispose();
    super.dispose();
  }

  void _finish() => ref.read(sessionProvider.notifier).finishTraining();

  void _next(int count) {
    if (_page == count - 1) return _finish();
    final still = MediaQuery.disableAnimationsOf(context);
    still ? _pages.jumpToPage(_page + 1) : _pages.nextPage(duration: const Duration(milliseconds: 200), curve: Curves.easeOut);
  }

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    final text = Theme.of(context).textTheme;
    final firstName = ref.watch(sessionProvider).value?.user?.firstName ?? '';

    Widget big(IconData icon, {Color? color, Color? background}) => RoundIcon(icon, size: 160, color: color, background: background);
    Widget words(String title, String body, [Widget? more]) => Column(children: [
          Text(title, style: text.headlineMedium, textAlign: TextAlign.center),
          const SizedBox(height: 16),
          Text(body, style: text.bodyLarge, textAlign: TextAlign.center),
          ?more,
        ]);

    final slides = <(Widget, Widget)>[
      (
        big(LucideIcons.truck),
        words('Bienvenue chez Convoi, $firstName',
            'Cette application remplace le papier : vos missions, vos lettres de voiture, vos frais et vos congés au même endroit.'),
      ),
      (
        big(LucideIcons.play),
        Column(children: [
          Text('Votre service en 3 gestes', style: text.headlineMedium, textAlign: TextAlign.center),
          const SizedBox(height: 16),
          const _Step(1, LucideIcons.truck, 'Choisissez votre camion et votre remorque.'),
          const _Step(2, LucideIcons.clipboardCheck, "Faites l'état des lieux si c'est un nouveau camion."),
          const _Step(3, LucideIcons.play, 'Appuyez sur « Démarrer mon service ».'),
          const SizedBox(height: 8),
          Text(
            "Pendant le service, éteignez l'écran si vous voulez, mais ne fermez pas l'application : le suivi s'arrêterait.",
            style: text.bodyLarge, textAlign: TextAlign.center,
          ),
        ]),
      ),
      (
        big(LucideIcons.scanLine),
        words('Vos missions',
            'Le bureau vous envoie vos missions. À la livraison, scannez la lettre de voiture signée et signalez une réserve si la marchandise est abîmée.'),
      ),
      (
        big(LucideIcons.siren, color: Colors.white, background: c.red),
        words("En cas d'urgence",
            "Le bouton rouge SOS est en bas de l'écran, et en haut des formulaires. Appui long d'une seconde : votre position et l'alerte partent au bureau. Ajoutez des photos ensuite si vous pouvez."),
      ),
      (
        big(LucideIcons.shieldCheck, color: c.success, background: c.successSoft),
        words(
          'Votre vie privée',
          'Vous êtes localisé uniquement pendant votre service, jamais chez vous ni pendant vos pauses. Appuyez sur Pause pour suspendre le suivi. Vos positions sont effacées après 60 jours.',
          TextButton(onPressed: _explainPrivacy, child: const Text('En savoir plus')),
        ),
      ),
    ];

    final last = _page == slides.length - 1;
    return PageView.builder(
      controller: _pages,
      itemCount: slides.length,
      onPageChanged: (page) => setState(() => _page = page),
      itemBuilder: (context, i) => TaskPage(
        top: Padding(
          padding: const EdgeInsets.fromLTRB(24, 8, 12, 0),
          child: Row(children: [
            _Dots(count: slides.length, current: i),
            const Spacer(),
            TextButton(onPressed: _finish, child: const Text('Passer')),
          ]),
        ),
        picture: slides[i].$1,
        content: slides[i].$2,
        actions: [FilledButton(onPressed: () => _next(slides.length), child: Text(i == 0 ? 'Commencer' : last ? "J'ai compris" : 'Suivant'))],
      ),
    );
  }

  void _explainPrivacy() => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (context) {
          final text = Theme.of(context).textTheme;
          return SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Text('Votre position', style: text.titleLarge),
                for (final line in const [
                  'Le suivi commence quand vous démarrez votre service et s\'arrête quand vous le terminez.',
                  'En pause, aucune position n\'est enregistrée, même sans réseau.',
                  "Écran éteint ou autre application ouverte : le suivi continue. Si vous fermez l'application, il s'arrête jusqu'à ce que vous la rouvriez.",
                  'Seul l\'appareil qui a démarré le service envoie la position.',
                  'Elle sert au bureau à suivre les livraisons sur la carte.',
                  'Les positions sont effacées après 60 jours.',
                  'En cas de SOS hors service, votre position est envoyée une seule fois, avec l\'alerte.',
                ])
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Icon(LucideIcons.check, color: Convoi.of(context).success),
                      const SizedBox(width: 12),
                      Expanded(child: Text(line)),
                    ]),
                  ),
                const SizedBox(height: 24),
                FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Fermer')),
              ]),
            ),
          );
        },
      );
}

class _Step extends StatelessWidget {
  const _Step(this.number, this.icon, this.label);
  final int number;
  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(children: [RoundIcon(icon), const SizedBox(width: 16), Expanded(child: Text('$number. $label'))]),
      );
}

class _Dots extends StatelessWidget {
  const _Dots({required this.count, required this.current});
  final int count, current;

  @override
  Widget build(BuildContext context) {
    final c = Convoi.of(context);
    return Semantics(
      label: 'Écran ${current + 1} sur $count',
      child: Row(children: [
        for (var i = 0; i < count; i++)
          Container(
            width: i == current ? 24 : 10, height: 10,
            margin: const EdgeInsets.only(right: 8),
            decoration: BoxDecoration(color: i == current ? c.blue : c.line, borderRadius: BorderRadius.circular(5)),
          ),
      ]),
    );
  }
}
