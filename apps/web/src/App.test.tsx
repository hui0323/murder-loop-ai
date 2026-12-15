import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { shouldShowMobileSidebarToggle, shouldShowStartMenu } from './App';
import { Header } from './components/Header';
import { InputArea } from './components/InputArea';
import { StoryPanel } from './components/StoryPanel';
import { INITIAL_STATE } from './constants';
import { ENDING_FINAL_ANIMATION, ENDING_STEP_ANIMATION } from './components/CinematicTransition';

assert(ENDING_STEP_ANIMATION.initialOpacity > 0);
assert(ENDING_STEP_ANIMATION.initialBlurPx <= 4);
assert(ENDING_STEP_ANIMATION.duration <= 1);
assert(ENDING_FINAL_ANIMATION.initialOpacity > 0);
assert(ENDING_FINAL_ANIMATION.initialBlurPx <= 4);
assert(ENDING_FINAL_ANIMATION.duration <= 1);
assert(ENDING_FINAL_ANIMATION.buttonDelay <= 0.5);

assert.equal(shouldShowStartMenu(INITIAL_STATE), true);
assert.equal(shouldShowStartMenu({ ...INITIAL_STATE, phase: 'investigating' }), false);
assert.equal(shouldShowStartMenu({ ...INITIAL_STATE, ending: 'death' }), false);

assert.equal(shouldShowMobileSidebarToggle(false, false, false), true);
assert.equal(shouldShowMobileSidebarToggle(true, false, false), false);
assert.equal(shouldShowMobileSidebarToggle(false, true, false), false);
assert.equal(shouldShowMobileSidebarToggle(false, false, true), false);

Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: () => null,
    setItem: () => undefined,
  },
});

const headerHtml = renderToStaticMarkup(
  <Header time="23:00" location="青荷公寓" onRestart={() => undefined} />,
);
assert.match(headerHtml, /lucide-house/);
assert.match(headerHtml, /返回主界面/);
assert.doesNotMatch(headerHtml, /lucide-rotate-ccw/);
assert.doesNotMatch(headerHtml, /lucide-clock/);

const inputHtml = renderToStaticMarkup(
  <InputArea
    onActionSubmit={() => undefined}
    onConfirmAction={() => undefined}
    onCancelAction={() => undefined}
    isParsing={false}
    confirmationText={null}
  />,
);
assert.match(inputHtml, /我想\.\.\./);

const playerInputHtml = renderToStaticMarkup(
  <StoryPanel
    log={[{ id: 'player-1', type: 'player_input', content: '检查包裹' }]}
    onRecommendedAction={() => undefined}
    recommendationsDisabled={false}
  />,
);
assert.match(playerInputHtml, /检查包裹/);
assert.doesNotMatch(playerInputHtml, /你发出|“|”/);
