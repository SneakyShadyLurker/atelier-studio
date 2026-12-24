import { MAX_HISTORY_Q_LEN } from '@atelier/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Studio } from '../app/useStudio';
import { I } from '../components/icons/I';
import { runWhenReachable } from '../lib/focus';
import { isImeComposing } from '../lib/ime';
import { isFeedView } from '../lib/viewChrome';
import { APP_VIEW_ARCHIVE, APP_VIEW_PROMPTS, APP_VIEW_TEXT_MODELS, APP_VIEW_UNSORTED, appViewEquals, useAtelierStore } from '../store/atelier';
import { stopFollowing } from './strip/useStripFollow';
import { replaceUrlState } from '../store/urlState';
import { MenuSheet, type Choice, type Section } from './MenuSheet';
import { ScopeMenu } from './ScopeMenu';
import { cut } from './scene/cuts';
import { useDeskViewport } from './desk/useDeskViewport';
import styles from './TopBar.module.css';

const back = 'Back to the old look';

function Search({ phone, searchNow }: { phone: boolean; searchNow: () => void }) {
  // While the input method owns the text, keep its unfinished reading out
  // of both the URL and the query cache, even through a long pause.
  const [reading, setReading] = useState<string | null>(null);
  const q = useAtelierStore(state => state.q);
  const setQ = useAtelierStore(state => state.setQ);
  const [expanded, setExpanded] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = expanded || (!phone && q.length > 0);
  useDeskViewport(input, open, 'search');
  const clear = () => {
    useAtelierStore.getState().followSubmissions(false);
    setReading(null);
    setQ('');
    setExpanded(false);
    runWhenReachable(() => { button.current?.focus(); });
  };
  return <div className={styles.search} data-search-open={open}>
    <button type="button" className={styles.link} ref={button} aria-label="Search prompts"
      aria-expanded={open} data-filtered={q.trim().length > 0}
      aria-description={q.trim() ? 'Showing pictures that match ' + q.trim() : undefined} hidden={open}
      onClick={() => {
        setExpanded(true);
        runWhenReachable(() => { input.current?.focus(); });
      }}>
      <I.search width={18} height={18} />
    </button>
    {open && <>
      <input type="search" className={styles.input} autoComplete="off" ref={input}
        maxLength={MAX_HISTORY_Q_LEN} aria-label="Search prompts" placeholder="Search prompts"
        spellCheck={false} enterKeyHint="search" value={reading ?? q}
        onCompositionStart={event => { setReading(event.currentTarget.value); }}
        onCompositionEnd={event => {
          setReading(null);
          useAtelierStore.getState().followSubmissions(false);
          setQ(event.currentTarget.value);
        }}
        onFocus={() => { setExpanded(true); }}
        onBlur={event => {
          if ((phone || !q) && !event.currentTarget.parentElement?.contains(event.relatedTarget)) setExpanded(false);
        }}
        onKeyDown={event => {
          if (reading !== null || isImeComposing(event.nativeEvent)) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            searchNow();
            return;
          }
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }}
        onChange={event => {
          if (reading !== null) {
            setReading(event.currentTarget.value);
            return;
          }
          useAtelierStore.getState().followSubmissions(false);
          setQ(event.currentTarget.value);
        }} />
      <button type="button" className={styles.link} aria-label="Close search"
        onMouseDown={event => { event.preventDefault(); }} onClick={clear}><I.close /></button>
    </>}
  </div>;
}

export function TopBar({ studio, openCollections }: { studio: Studio; openCollections: (create: boolean) => void }) {
  // The phone sheet and desktop popover are portalled outside the CSS
  // container. Move choices between the bar and Menu without duplicate stops.
  const bar = useRef<HTMLElement>(null);
  const view = useAtelierStore(state => state.view);
  const searchable = isFeedView(view);
  const [actions, setActions] = useState('compact');
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node) return;
    const measure = () => { setActions(getComputedStyle(node).getPropertyValue('--actions').trim()); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // An open search takes the links' room. Its field changes size then.
    const search = node.querySelector('[data-search-open]');
    if (search) observer.observe(search);
    return () => { observer.disconnect(); };
  }, [searchable]);
  const wide = actions === 'wide';
  const direct = wide || actions === 'views';
  const { isPhone, models, promptsEnabled, textModelsEnabled, selectView, switchUi, focusSwitch } = studio;
  const lineup = useAtelierStore(state => state.lineup);
  const toggleLineup = () => {
    const state = useAtelierStore.getState();
    if (!isFeedView(state.view)) return;
    studio.reader.save(null);
    state.followSubmissions(false);
    if (state.lineup) replaceUrlState(state.view, state.q);
    else state.navigate(state.view, state.q, true);
  };
  const [panel, setPanel] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const views: Choice[] = [{
    id: 'collections', label: 'Collections', checked: view.kind === 'collections', select: () => { openCollections(false); },
  }];
  if (promptsEnabled) views.push({
    id: 'prompts', label: 'Prompt Library', checked: view.kind === 'prompts', select: () => { selectView(APP_VIEW_PROMPTS); },
  });
  if (textModelsEnabled) views.push({
    id: 'text-models', label: 'Text models', checked: view.kind === 'text-models', select: () => { selectView(APP_VIEW_TEXT_MODELS); },
  });
  views.push({
    id: 'archive', label: 'Archive', checked: view.kind === 'archive', select: () => { selectView(APP_VIEW_ARCHIVE); },
  });
  const sections: Section[] = [];
  if (isPhone && isFeedView(view)) sections.push({ key: 'layout', choices: [
    { id: 'lines', label: 'Line up', checked: lineup, select: toggleLineup },
  ] });
  if (!direct) sections.push({ key: 'views', choices: views });
  sections.push({ key: 'keys', choices: [
    { id: 'keys', label: 'API keys', select: () => { useAtelierStore.getState().openByok(); } },
  ] });
  if (isPhone || !wide) sections.push({ key: 'look', choices: [{ id: 'classic', label: back, select: switchUi }] });
  const backends = new Set(models.map(model => model.backend)).size;
  return <div className={styles.frame}>
    <nav ref={bar} className={styles.bar} aria-label="Studio" inert={studio.mainInert || undefined} data-zoetrope-bar="" data-lit="">
      <h1 className={styles.brand}>
        <button type="button" data-unlit="" onClick={() => {
          stopFollowing();
          if (!appViewEquals(useAtelierStore.getState().view, APP_VIEW_UNSORTED)) selectView(APP_VIEW_UNSORTED);
        }}><span ref={cut} data-cut="wall">Atelier</span></button>
      </h1>
      <ScopeMenu studio={studio} view={view} onCreate={() => { openCollections(true); }} />
      <div className={styles.space} />
      {isFeedView(view) && <Search phone={isPhone} searchNow={studio.searchNow} />}
      {!isPhone && isFeedView(view) && <button type="button" className={styles.link}
        aria-pressed={lineup} onClick={toggleLineup}>Line up</button>}
      {direct && views.map(item =>
        <button key={item.id} type="button" className={styles.link} aria-current={item.checked ? 'page' : undefined}
          onClick={item.select}>{item.label}</button>
      )}
      {wide && !isPhone && <button className={styles.link} type="button" ref={focusSwitch} onClick={switchUi}>{back}</button>}
      <button type="button" ref={node => {
        menu.current = node;
        if (isPhone || !wide) focusSwitch(node);
      }} className={styles.link} aria-label="Open menu" aria-expanded={panel} aria-haspopup="menu"
        onClick={() => { setPanel(true); }}>Menu<I.chevronRight className={styles.turn} width={12} height={12} /></button>
      {panel && <MenuSheet label="Studio menu" anchorRef={menu} sections={sections} close={() => { setPanel(false); }}
        footer={<ul className={styles.readout}>
          <li>{models.length} {models.length === 1 ? 'model' : 'models'}</li>
          <li>{backends} {backends === 1 ? 'backend' : 'backends'}</li>
        </ul>} />}
    </nav>
  </div>;
}
