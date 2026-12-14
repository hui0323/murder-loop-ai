import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoryPanel } from './StoryPanel';
import type { StoryNode } from '../types';

const actionResultLog: StoryNode[] = [{
  id: 'action-result-1',
  type: 'action_result',
  content: 'Action completed.',
  recommendedActions: [{
    id: 'recommendation-1',
    label: 'Photograph the package label.',
    rationale: 'Preserve visible evidence.',
  }],
}];

function renderRecommendations() {
  return renderToStaticMarkup(
    <StoryPanel
      log={actionResultLog}
      onRecommendedAction={() => undefined}
      recommendationsDisabled={false}
    />,
  );
}

const html = renderRecommendations();

assert.match(
  html,
  /<button[^>]*>[\s\S]*Photograph the package label\.[\s\S]*<\/button>/,
  'accepted recommendations must render as actionable buttons',
);
assert.match(
  html,
  /aria-label="执行建议：Photograph the package label\."/,
  'recommendation buttons must expose an accessible action label',
);
assert.match(
  html,
  /<button[^>]*translate="no"/,
  'recommendation buttons must prevent browser translation from changing the visible action label',
);
assert.match(
  html,
  /<button[^>]*class="[^"]*\bnotranslate\b[^"]*"/,
  'recommendation buttons must opt out of translation extensions that use the notranslate class',
);
assert.match(html, /收起建议/, 'recommendations must be collapsible');
assert.match(html, /aria-expanded="true"/, 'the collapse control must expose its expanded state');
assert.match(html, /text-base leading-relaxed text-zinc-200 md:text-lg/, 'recommendation labels must use the larger reading font');

const recommendationsStorageKey = 'murder-loop-ai:recommendations-expanded';

function renderWithStoredExpansion(storedValue: string | null | Error) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const windowWithStorage = new EventTarget();
  Object.defineProperty(windowWithStorage, 'localStorage', {
    value: {
      getItem(key: string) {
        assert.equal(key, recommendationsStorageKey);
        if (storedValue instanceof Error) throw storedValue;
        return storedValue;
      },
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: windowWithStorage,
  });

  try {
    return renderRecommendations();
  } finally {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

assert.match(
  renderWithStoredExpansion(null),
  /aria-expanded="true"/,
  'recommendations must default to expanded when no preference has been saved',
);
const collapsedHtml = renderWithStoredExpansion('false');
assert.match(collapsedHtml, /aria-expanded="false"/);
assert.match(collapsedHtml, /显示建议/, 'a saved collapsed preference must survive remounting');
assert.doesNotMatch(collapsedHtml, /Photograph the package label/);
assert.match(
  renderWithStoredExpansion('true'),
  /aria-expanded="true"/,
  'a saved expanded preference must survive remounting',
);
assert.match(
  renderWithStoredExpansion(new Error('Storage unavailable')),
  /aria-expanded="true"/,
  'unavailable storage must fall back to the usable expanded state',
);

const staleHtml = renderToStaticMarkup(
  <StoryPanel
    log={[
      {
        id: 'old-action-result',
        type: 'action_result',
        content: 'Old action completed.',
        recommendedActions: [{
          id: 'old-recommendation',
          label: 'Old recommendation.',
          rationale: 'This was grounded in an earlier state.',
        }],
      },
      {
        id: 'latest-action-result',
        type: 'action_result',
        content: 'Latest action completed.',
      },
    ]}
    onRecommendedAction={() => undefined}
    recommendationsDisabled={false}
  />,
);

assert.match(
  staleHtml,
  /<button[^>]*aria-label="执行建议：Old recommendation\."[^>]*disabled=""/,
  'recommendations from older world-state snapshots must be disabled',
);

const hardModeHtml = renderToStaticMarkup(
  <StoryPanel
    log={[{
      id: 'hard-action-result',
      type: 'action_result',
      content: 'Action completed without guidance.',
      recommendedActions: [{
        id: 'hidden-recommendation',
        label: 'This must stay hidden.',
        rationale: 'Hard mode has no recommended actions.',
      }],
    }]}
    onRecommendedAction={() => undefined}
    recommendationsDisabled={false}
    showRecommendations={false}
  />,
);

assert.doesNotMatch(hardModeHtml, /收起建议|显示建议/);
assert.doesNotMatch(hardModeHtml, /This must stay hidden/);
