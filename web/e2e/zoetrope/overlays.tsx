import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { collectionKeys } from '../../src/api/collections';
import { promptKeys } from '../../src/api/prompts';
import BatchPrompt from '../../src/components/Batch/BatchPrompt';
import ByokDialog from '../../src/components/ByokDialog';
import CharacterCardDialog from '../../src/components/CharacterCardDialog';
import ConfirmDialog from '../../src/components/ConfirmDialog';
import DescribeListDialog from '../../src/components/DescribeListDialog';
import DescribeTemplateDialog from '../../src/components/DescribeTemplateDialog';
import ModerationNotice from '../../src/components/ModerationNotice';
import MovePopover from '../../src/components/MovePopover';
import OverflowMenu from '../../src/components/OverflowMenu';
import PromptPicker from '../../src/components/PromptPicker';
import SaveTemplateDialog from '../../src/components/SaveTemplateDialog';
import { ErrorState, StateView } from '../../src/components/StateView';
import StoryDialog from '../../src/components/StoryDialog';
import TextModelNote from '../../src/components/TextModelNote';
import Toast from '../../src/components/Toast';
import { I } from '../../src/components/icons/I';
import { useInputModality } from '../../src/hooks/useInputModality';
import { useKeyboard } from '../../src/hooks/useKeyboard';
import { useTooltipDismiss } from '../../src/hooks/useTooltipDismiss';
import { useModerationNotice } from '../../src/lib/moderationNotice';
import { useAtelierStore } from '../../src/store/atelier';
import buttons from '../../src/styles/buttons.module.css';
import '../../src/styles/global.css';
import toggles from '../../src/styles/switch.module.css';
import tabs from '../../src/styles/tabs.module.css';
import { batches, library, models, promptLibrary } from '../studio/fixture';

const firstBatch = batches[0];
if (!firstBatch) throw new Error('Empty picture fixture');
const picture = firstBatch;
const client = new QueryClient();
client.setQueryData(collectionKeys.list(), library);
client.setQueryData(promptKeys.library(), promptLibrary);

function Examples() {
  useKeyboard(() => undefined);
  const [active, setActive] = useState('');
  const [busy, setBusy] = useState(false);
  const move = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLButtonElement>(null);
  const close = () => { setActive(''); };
  const submit = () => { setBusy(true); };
  return <>
    <nav>
      {['Story', 'Character', 'Template', 'List', 'Picker', 'Prompt'].map(name =>
        <button key={name} type="button" className={buttons.secondary} onClick={() => { setActive(name); }}>{name}</button>
      )}
      <button ref={move} type="button" className={buttons.secondary} onClick={() => { setActive('Move'); }}>Move</button>
      <button ref={note} type="button" className={buttons.secondary} onClick={() => { setActive('Model'); }}>Model</button>
      <button type="button" className={buttons.secondary} onClick={() => { useAtelierStore.getState().openByok(); }}>Keys</button>
      <button type="button" className={buttons.secondary} onClick={() => { useModerationNotice.getState().show({ reason: 'unavailable', target: 'image' }); }}>Notice</button>
    </nav>
    <div style={{ width: 220, margin: '6vh 0' }}>
      <BatchPrompt prompt={Array.from({ length: 6 }, () => picture.prompt).join('. ')} open={active === 'Prompt'} onClose={close} />
    </div>
    <ByokDialog />
    <ModerationNotice />
    {active === 'Story' && <StoryDialog source={{ mode: 't2v', ratio: '16:9' }} onClose={close} />}
    {active === 'Character' && <CharacterCardDialog initial={{ direction: '', kind: 'subject' }} onCancel={close} onSubmit={close} />}
    {active === 'Template' && <DescribeTemplateDialog mode="seed" question={null} busy={busy} onSubmit={submit} onCancel={close} />}
    {active === 'List' && <DescribeListDialog mode="populated" choice="rework" busy={busy} full onSubmit={submit} onCancel={close} />}
    {active === 'Move' && <MovePopover open anchorRef={move} batch={picture} view={{ kind: 'unsorted' }} q="" onClose={close} />}
    <TextModelNote open={active === 'Model'} anchorRef={note} action="Enhance" escape="top-level" navigateToTextModels={close} onClose={close} />
    <PromptPicker open={active === 'Picker'} modelId={picture.modelId} modelOptions={models.map(m => ({ value: m.id, label: m.name }))} onClose={close} />
    <Toast />
  </>;
}

function Controls() {
  useInputModality();
  useTooltipDismiss();
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [checked, setChecked] = useState(false);
  const notices = () => {
    const { addToast } = useAtelierStore.getState();
    addToast('Picture pinned', 'success', 60_000, { label: 'Undo', onClick: () => { setEmpty(true); } });
    addToast('Picture unavailable', 'soft', 60_000);
    addToast('Couldn’t load the picture', 'error', 60_000);
  };
  return <>
    <nav>
      <button type="button" ref={trigger} className={buttons.secondary} data-tip="Picture actions" onClick={() => { setMenu(true); }}>More</button>
      <button type="button" className={buttons.primary} onClick={() => { useAtelierStore.getState().openSaveTemplate(picture.prompt); }}>Save prompt</button>
      <button type="button" className={buttons.ai} disabled>Enhance</button>
      <button type="button" className={buttons.secondary} onClick={notices}>Notices</button>
      <button type="button" className={toggles.switch} role="switch" aria-label="Show details" aria-checked={checked} onClick={() => { setChecked(!checked); }}>
        <span className={toggles.switchThumb} />
      </button>
    </nav>
    <section>
      <div className={tabs.strip}>
        <button type="button" className={empty ? tabs.tab : tabs.tabActive} aria-pressed={!empty} onClick={() => { setEmpty(false); }}>Unsorted</button>
        <button type="button" className={empty ? tabs.tabActive : tabs.tab} aria-pressed={empty} onClick={() => { setEmpty(true); }}>Archive</button>
      </div>
      {empty
        ? <StateView art="empty-archive" title="Nothing archived" />
        : <ErrorState message="Couldn’t load pictures" onRetry={() => { setEmpty(true); }} />}
    </section>
    <OverflowMenu
      label="Actions"
      anchorRef={trigger}
      open={menu}
      groups={[{ key: 'main', items: [
        { action: 'copy', label: 'Copy prompt', icon: <I.copy /> },
        { action: 'move', label: 'Move', icon: <I.inbox />, disabled: true },
        { action: 'archive', label: 'Archive picture', icon: <I.archive />, danger: true },
      ] }]}
      onClose={() => { setMenu(false); }}
      onSelect={action => { setConfirm(action === 'archive'); }}
    />
    <ConfirmDialog open={confirm} danger title="Archive picture?" body="You can restore this picture from the Archive."
      confirmLabel="Archive picture" cancelLabel="Cancel" onCancel={() => { setConfirm(false); }} onConfirm={() => { setConfirm(false); }} />
    <SaveTemplateDialog keepSubmitFocus />
    <Toast />
  </>;
}

const root = document.querySelector('main');
if (!root) throw new Error('Missing controls root');
const dark = location.search.startsWith('?black');
document.documentElement.dataset.theme = dark ? 'dark' : 'light';
document.documentElement.dataset.room = dark ? 'black' : 'white';
createRoot(root).render(<QueryClientProvider client={client}>
  {location.search.includes('examples') ? <Examples /> : <Controls />}
</QueryClientProvider>);
