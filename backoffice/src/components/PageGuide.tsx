import { Button, Popover } from 'antd';
import { BookOpen, ChevronRight, CircleHelp, Lightbulb } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router';
import { allowed, useUser } from '../auth';
import { guideKey, GUIDES, type Guide } from '../guide';
import { ROLES } from '../labels';
import { MENU } from '../menu';
import { useOnboarding } from '../onboarding';
import { SidePanel } from './windows';

/** Aide de la page affichée. Ouverte toute seule à la première visite, puis au clic sur « À quoi sert cette page ? ». */
function usePageGuide() {
  const user = useUser();
  const key = guideKey(useLocation().pathname);
  const { guides, save } = useOnboarding(user.id);
  // Jamais ouverte toute seule sur le tableau de bord : la fenêtre de bienvenue et « Premiers pas » y sont déjà
  const silent = key === '/' || guides.includes('*');
  // Aide non automatique : « +/camions » retient une aide ouverte à la main
  const open = silent ? guides.includes(`+${key}`) : !guides.includes(key);
  const mark = silent ? `+${key}` : key;
  const toggle = () => save({ guides: guides.includes(mark) ? guides.filter((k) => k !== mark) : [...guides, mark] });
  return { user, guide: GUIDES[key] as Guide | undefined, open, toggle, silent, stop: () => save({ guides: ['*'] }) };
}

function Content({ guide }: { guide: Guide }) {
  const user = useUser();
  const role = guide.roles?.[user.role];
  return (
    <>
      <p className="guide-purpose">{guide.purpose}</p>
      <ol className="guide-steps">{(guide.roleSteps?.[user.role] ?? guide.steps).map((step) => <li key={step}>{step}</li>)}</ol>
      {role && <p className="guide-note"><strong>{ROLES[user.role]} :</strong> {role}</p>}
      {guide.tip && <p className="guide-note"><Lightbulb aria-hidden /> {guide.tip}</p>}
    </>
  );
}

/** Bouton à côté du titre. `popover` : pour une page sans place pour le panneau (carte live). */
export function GuideButton({ popover }: { popover?: boolean }) {
  const { guide, open, toggle } = usePageGuide();
  if (!guide) return null;
  if (popover) {
    return (
      <Popover trigger="click" placement="bottomLeft" content={<div className="guide-popover"><Content guide={guide} /></div>}>
        <Button type="text" shape="circle" size="small" icon={<CircleHelp />} aria-label="À quoi sert cette page ?" />
      </Popover>
    );
  }
  return <button type="button" className="guide-button" aria-expanded={open} aria-controls="aide-page" onClick={toggle}><CircleHelp aria-hidden />À quoi sert cette page ?</button>;
}

/** Panneau d'aide, sous le titre. */
export function PageGuide() {
  const { guide, open, toggle, silent, stop } = usePageGuide();
  if (!guide || !open) return null;
  return (
    <section id="aide-page" className="guide" aria-label="À quoi sert cette page ?">
      <Content guide={guide} />
      <footer>
        <Button size="small" onClick={toggle}>J’ai compris</Button>
        <Link to={{ hash: 'outils' }}>Voir tous mes outils</Link>
        {!silent && <button type="button" className="guide-stop" onClick={stop}>Ne plus ouvrir les aides toutes seules</button>}
      </footer>
    </section>
  );
}

/** « Guide de mes outils » : chaque rubrique de mon rôle, avec ce qu'elle fait. Suit l'adresse (#outils). */
export function ToolsGuide() {
  const user = useUser();
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const groups = MENU.map(({ title, entries }) => ({ title, entries: entries.filter(({ path, roles }) => path && allowed(user, roles)) })).filter(({ entries }) => entries.length);
  return (
    <SidePanel title="Guide de mes outils" size="min(760px, 95vw)" open={hash === '#outils'} onClose={() => void navigate({ pathname, search }, { replace: true })}>
      <p className="guide-lead"><BookOpen aria-hidden /><span>Voici tout ce que vous pouvez faire avec le rôle <strong>{ROLES[user.role]}</strong>. Cliquez pour ouvrir une page.</span></p>
      {groups.map(({ title, entries }) => (
        <section key={title ?? 'accueil'} className="tools-group">
          {title && <h3>{title}</h3>}
          <ul>
            {entries.map(({ label, icon, path }) => (
              <li key={path}>
                <Link to={path!}>
                  <span className="tools-icon">{icon}</span>
                  <span><strong>{label}</strong><span>{GUIDES[path!]?.purpose}</span></span>
                  <ChevronRight aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </SidePanel>
  );
}
