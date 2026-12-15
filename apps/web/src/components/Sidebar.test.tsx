import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from './Sidebar';

const html = renderToStaticMarkup(<Sidebar clues={[]} />);

assert.doesNotMatch(
  html,
  /故事背景/,
  'the story background must be collapsed when the sidebar first renders',
);
assert.match(html, /当前状态/);
assert.match(html, /线索与物品/);
assert.match(html, /前情与回忆/);
assert.match(html, /运行与诊断/);
assert.match(html, /结论推理/);
assert.doesNotMatch(html, /真相推导/);

const inferenceHtml = renderToStaticMarkup(
  <Sidebar
    clues={[]}
    knowledge={[{
      id: 'organization_controls_recovery',
      label: '包裹回收由组织统一调度',
      activatedAt: { run: 3, minute: 42 },
      sourceClueIds: ['voice_goods_not_returned_2347', 'chen_phone_upstream_order'],
      directSourceClueIds: [],
      sourceKnowledgeIds: [
        'recovery_deadline_2347',
        'fake_police_coordinated_with_chen',
        'chen_is_field_executor',
      ],
      truthLayerContribution: 6,
      excludes: [],
      category: 'conclusion',
      stage: 3,
      ruleVersion: 2,
    }]}
    truth={{
      truthLayer: 72,
      stage: 'L3',
      confirmedKnowledgeIds: ['organization_controls_recovery'],
      hypothesisIds: [],
      topLevelKnowledgeIds: ['organization_controls_recovery'],
      supportingClueIds: ['voice_goods_not_returned_2347', 'chen_phone_upstream_order'],
      unlockedDirections: ['组织网络'],
    }}
  />,
);

assert.match(inferenceHtml, /推理结论/);
assert.match(inferenceHtml, /真相 L3/);
assert.match(inferenceHtml, /包裹回收由组织统一调度/);
assert.match(inferenceHtml, /3 条前置结论/);
assert.match(inferenceHtml, /使用全部 1 条结论/);
