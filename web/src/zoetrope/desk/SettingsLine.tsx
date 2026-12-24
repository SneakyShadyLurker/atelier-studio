import { useLayoutEffect, useRef } from 'react';
import type { Studio } from '../../app/useStudio';
import { draftForSentence } from '../../lib/commitRoll';
import { I } from '../../components/icons/I';
import ChipSelect from '../../components/Composer/ChipSelect';
import DurationChip from '../../components/Composer/DurationChip';
import RatioChip from '../../components/Composer/RatioChip';
import { Composition } from '../../components/Moss/Composition';
import { IdeogramComposition } from '../../components/Moss/IdeogramComposition';
import type { ComposerController } from '../../hooks/useComposerController';
import { useAtelierStore } from '../../store/atelier';
import type { Desk } from './useDesk';
import styles from './Compose.module.css';

interface Props {
  studio: Studio;
  desk: Desk;
  controls: ComposerController;
}

export function SettingsLine({ studio, desk, controls }: Props) {
  const { model, modelId, ratio, duration, shown, draft, setting } = desk;
  const { isExtendMode, countOptions, visibleCount, countLocked, modelOptions, handleModelChange, handleCountChange } = controls;
  const { destination, collectionsQuery } = studio;
  const destinations = [
    { value: '', label: 'Unsorted' },
    ...(collectionsQuery.data?.items ?? []).map(item => ({ value: item.id, label: item.name })),
  ];
  const name = destinations.find(item => item.value === (destination.id ?? ''))?.label ?? 'Loading collection';
  const line = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = line.current;
    if (!node) return;
    const align = () => {
      node.scrollLeft = destination.outsideScope ? node.scrollWidth : 0;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(node);
    return () => { observer.disconnect(); };
  }, [destination.outsideScope, name]);
  const { sentence } = shown;
  const prompt = sentence.text.trim();
  const references = draft.refImages.flatMap(item => item.serverId ? [item.serverId] : []);
  const composition = {
    desk: { draft: draftForSentence(draft, prompt), open: () => desk.activate('setting') },
    modelId, ratio, prompt, chip: styles.choice,
  };
  return <div ref={line} className={styles.settings} inert={desk.changing || undefined} role="group" aria-label="Generation settings">
    <span data-qualifier="">Make</span>
    {countLocked ? <span data-tip={model?.outputsVideo ? 'One clip at a time' : controls.isLocalPool ? 'One tile at a time' : 'One image per batch'}>one<span data-qualifier="">{model?.outputsVideo ? ' clip' : ' image'}</span></span>
      : <ChipSelect textClass={styles.choice} ariaLabel="Count" value={visibleCount}
          valueDisplay={<>{visibleCount}<span data-qualifier="">{visibleCount === 1 ? ' image' : ' images'}</span></>}
          options={countOptions.filter(option => !option.disabled)}
          onChange={value => { setting(() => { handleCountChange(value); }); }} />}
    {model && <>
      <span data-joint="">at</span>
      <RatioChip textClass={styles.choice} value={ratio} supportedRatios={model.supportedRatios}
        disabled={isExtendMode} {...(isExtendMode ? { tip: 'Ratio is locked to the sequence' } : {})}
        onChange={value => { setting(() => { studio.onRatioChange(value); }); }} />
    </>}
    {model?.supportedDurations && duration !== undefined && <>
      <span data-joint="">for</span>
      <DurationChip textClass={styles.choice} value={duration} supportedDurations={model.supportedDurations}
        onChange={value => { setting(() => { studio.onDurationChange(value); }); }} />
    </>}
    <span data-joint="">with</span>
    <ChipSelect textClass={styles.choice} ariaLabel="Model" value={modelId} options={modelOptions.map(option =>
        studio.modelById.get(option.value)?.requiresKey ? { ...option, disabled: false, actionable: true } : option)}
      valueDisplay={<span data-state={controls.localHostStatus}>{model?.name ?? 'Choose a model'}</span>}
      valueTitle={controls.localHostStatus && model ? model.name + ', ' + controls.localHostStatus : model?.name ?? 'Unavailable model'}
      onChange={handleModelChange} />
    {model && !model.outputsVideo && <button type="button" className={styles.choice} aria-label="Lock seed"
      aria-pressed={draft.imageSeed?.locked ?? false}
      data-tip={draft.imageSeed?.locked ? 'Release the image seed' : 'Use the same image seed for every submission'}
      onClick={() => { setting(() => {
        const state = useAtelierStore.getState();
        const previous = state.draft.imageSeed;
        const value = previous?.locked ? previous.value : desk.front?.tiles[0]?.seed ?? shown.roll.seed;
        state.setDraft({ imageSeed: { value, locked: !previous?.locked } });
      }); }}>
      <I.lock />{draft.imageSeed?.locked ? draft.imageSeed.value : <span data-qualifier="">Seed</span>}
    </button>}
    {model?.availability?.ok === false && <button className={styles.choice} type="button"
      onClick={() => { handleModelChange(model.id); }}>Check again</button>}
    {model?.ideogramLayout && <IdeogramComposition {...composition} key={JSON.stringify([modelId, ratio, prompt, references])}
      references={references} disabled={controls.refsUnsupported || controls.refsOverCap || controls.hasUploadingRefs || controls.hasErrorRefs} />}
    {model?.mossLayout === true && !model.requiresReferenceImages &&
      <Composition {...composition} key={JSON.stringify([modelId, ratio, prompt])} disabled={false} />}
    <span className={styles.destination}>
      <span data-joint="">in</span> <ChipSelect textClass={styles.choice} ariaLabel={'New pictures go in ' + name}
        valueDisplay={name} valueTitle={name} value={destination.id ?? ''} options={destinations}
        onChange={destination.choose} />
    </span>
  </div>;
}
