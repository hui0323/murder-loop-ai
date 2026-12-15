import {
  BookOpen,
  Brain,
  GitMerge,
  Scale,
  Smartphone,
} from 'lucide-react';
import React, { useState } from 'react';
import type { PlayerKnowledge, TruthDerivation } from '@murder-loop-ai/shared';
import { getClueAsset } from '../clueAssets';
import { type ClueReadMap, isClueUnread } from '../clueRevealState';
import { isConfirmedPositiveKnowledge } from '../deductionWorkspace';
import type { Clue, TurnTimingState } from '../types';
import { TurnTimingPanel } from './TurnTimingPanel';
import { RuntimeLogPanel } from './RuntimeLogPanel';

interface SidebarProps {
  clues: Clue[];
  knowledge?: PlayerKnowledge[];
  truth?: TruthDerivation;
  recap?: string;
  sidebar?: {
    phone: { battery: number; recording: boolean; muted: boolean; newMessages: string[] };
    threat: { level: number; trend: string; label: string };
    timeLabel: string;
    phaseLabel: string;
    roomStatus: Array<{ item: string; state: string; icon: string }>;
  };
  readClues?: ClueReadMap;
  onClueSelect?: (clue: Clue) => void;
  onOpenInference?: () => void;
  onOpenTruth?: () => void;
  turnTiming?: TurnTimingState;
  shadowRunId?: string;
  fallbackReason?: string;
}

const STORY_BG = '你叫沈知夏，今天刚搬进青荷公寓 503。傍晚，房东陈怀民把钥匙交给你；维修工林越来检查过煤气管道。现在你在 23:00 醒来，桌上有一个陌生纸箱。李汶涛留下的账页指向23:47，陈怀民则想在那之前取回包裹。你可以调查、向外留证并提前防守；死亡不是预定剧情。';

export function NewBadge() {
  return (
    <span className="shrink-0 rounded border border-amber-300/20 bg-amber-300/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
      新
    </span>
  );
}

interface ClueItemProps {
  clue: Clue;
  unread: boolean;
  onSelect?: (clue: Clue) => void;
}

export function ClueItem({ clue, unread, onSelect }: ClueItemProps) {
  const hasImage = Boolean(getClueAsset(clue.id));

  return (
    <button
      type="button"
      onClick={() => onSelect?.(clue)}
      className={`w-full rounded-lg border p-3 text-left transition-colors focus:outline focus:outline-1 focus:outline-white/40 ${
        unread
          ? 'border-amber-200/20 bg-zinc-900/70 shadow-[inset_2px_0_0_rgba(251,191,36,.35)]'
          : 'border-white/5 bg-zinc-900/50'
      } hover:border-white/15 hover:bg-zinc-900/80`}
    >
      <div className="mb-1 flex items-start justify-between gap-3">
        <span className="font-sans text-sm text-zinc-200">{clue.name}</span>
        <span className="flex shrink-0 items-center gap-1">
          {!hasImage && (
            <span className="rounded border border-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">文本</span>
          )}
          {unread && <NewBadge />}
        </span>
      </div>
      <p className="text-xs leading-relaxed text-zinc-500">{clue.description}</p>
    </button>
  );
}

interface InventoryItemProps {
  sidebar?: SidebarProps['sidebar'];
}

export function InventoryItem({ sidebar }: InventoryItemProps) {
  return (
    <div className="rounded-lg border border-dashed border-white/5 bg-zinc-900/30 p-3">
      <div className="mb-1 flex items-center gap-2 font-sans text-sm text-zinc-400">
        <Smartphone className="h-3.5 w-3.5" />
        手机
        {sidebar?.phone.recording && (
          <span className="rounded bg-rose-500/20 px-1 py-0.5 font-mono text-[10px] text-rose-400">录音</span>
        )}
      </div>
      <p className="font-sans text-xs text-zinc-500">
        {sidebar?.phone.recording ? '录音中' : '可用'}
        {typeof sidebar?.phone.battery === 'number' ? ` · 电量 ${sidebar.phone.battery}%` : ''}
        {sidebar?.phone.muted ? ' · 已静音' : ''}
        {(sidebar?.phone.newMessages?.length ?? 0) > 0 ? ` · ${sidebar!.phone.newMessages.length} 条新消息` : ''}
      </p>
    </div>
  );
}

export function Sidebar({
  clues,
  knowledge = [],
  truth,
  recap,
  sidebar,
  readClues = {},
  onClueSelect,
  onOpenInference,
  onOpenTruth,
  turnTiming,
  shadowRunId,
  fallbackReason,
}: SidebarProps) {
  const [showMemories, setShowMemories] = useState(false);
  const confirmedConclusionCount = knowledge.filter(
    isConfirmedPositiveKnowledge,
  ).length;
  const canDeriveTruth = confirmedConclusionCount > 0;

  return (
    <aside className="flex h-full w-full flex-col overflow-y-auto border-l border-white/5 bg-[#0a0a0c] lg:h-[calc(100vh-65px)] lg:w-80">
      <div className="flex-1 space-y-6 p-4 md:p-6">
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-zinc-500" />
            <h2 className="font-mono text-sm uppercase tracking-widest text-zinc-400">当前状态</h2>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-white/5 bg-zinc-900/40 p-3">
              <div className="mb-1 text-zinc-600">风险</div>
              <div className="flex items-center gap-2 text-zinc-300">
                <div className={`h-1.5 w-1.5 rounded-full ${(sidebar?.threat?.level ?? 0) >= 60 ? 'bg-rose-500' : (sidebar?.threat?.level ?? 0) >= 40 ? 'bg-amber-500' : 'bg-zinc-500'}`} />
                {sidebar?.threat?.label ?? '相对平静'}
              </div>
            </div>
            <div className="rounded-lg border border-white/5 bg-zinc-900/40 p-3">
              <div className="mb-1 text-zinc-600">阶段</div>
              <div className="text-zinc-300">{sidebar?.phaseLabel ?? '循环开始'}</div>
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2 border-b border-white/5 pb-2">
            <Smartphone className="h-4 w-4 text-zinc-500" />
            <h2 className="font-mono text-xs uppercase text-zinc-500">线索与物品</h2>
          </div>
          <div className="grid gap-3">
            {clues.length === 0 && (
              <p className="rounded-lg border border-dashed border-white/5 p-3 text-xs leading-relaxed text-zinc-600">
                还没有收集到线索，可以先检查包裹和房间。
              </p>
            )}
            {clues.map((clue) => (
              <ClueItem
                key={clue.id}
                clue={clue}
                unread={isClueUnread(clue, readClues)}
                onSelect={onClueSelect}
              />
            ))}
            <InventoryItem sidebar={sidebar} />
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-2 border-b border-white/5 pb-2">
            <GitMerge className="h-4 w-4 text-zinc-500" />
            <h2 className="font-mono text-xs uppercase text-zinc-500">推理</h2>
          </div>
          <div className={`grid gap-2 ${canDeriveTruth ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <button
              type="button"
              onClick={onOpenInference}
              className="group rounded-xl border border-amber-300/15 bg-amber-300/[0.045] p-3 text-left transition hover:border-amber-300/30 hover:bg-amber-300/[0.075]"
            >
              <GitMerge className="h-4 w-4 text-amber-300/65 transition group-hover:text-amber-200" />
              <span className="mt-2 block font-serif text-sm text-zinc-200">结论推理</span>
              <span className="mt-1 block text-[10px] leading-relaxed text-zinc-600">组合线索与结论</span>
            </button>
            {canDeriveTruth && (
              <button
                type="button"
                onClick={onOpenTruth}
                title={`使用全部 ${confirmedConclusionCount} 条结论推导真相`}
                className="group rounded-xl border border-cyan-300/15 bg-cyan-300/[0.04] p-3 text-left transition hover:border-cyan-300/30 hover:bg-cyan-300/[0.07]"
              >
                <Scale className="h-4 w-4 text-cyan-300/65 transition group-hover:text-cyan-200" />
                <span className="mt-2 block font-serif text-sm text-zinc-200">真相推导</span>
                <span className="mt-1 block text-[10px] leading-relaxed text-zinc-600">
                  使用全部 {confirmedConclusionCount} 条结论
                </span>
              </button>
            )}
          </div>

          {knowledge.length > 0 && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between border-b border-white/5 pb-2">
                <h3 className="font-mono text-xs uppercase text-zinc-600">推理结论</h3>
                {truth && (
                  <span className="font-mono text-[10px] text-amber-300/80">
                    真相 {truth.stage} · {truth.truthLayer}/100
                  </span>
                )}
              </div>
              <div className="grid gap-2">
                {knowledge.map((item) => {
                  const isHypothesis = item.category === 'hypothesis';
                  const directKnowledgeCount = item.sourceKnowledgeIds?.length ?? 0;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border p-3 ${
                        isHypothesis
                          ? 'border-violet-300/10 bg-violet-950/10'
                          : 'border-amber-200/10 bg-amber-950/10'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="font-sans text-sm text-zinc-200">{item.label}</span>
                        <span className={`shrink-0 font-mono text-[10px] ${
                          isHypothesis ? 'text-violet-300/70' : 'text-amber-300/70'
                        }`}>
                          {isHypothesis ? '待验证' : `+${item.truthLayerContribution}`}
                        </span>
                      </div>
                      <p className="mt-1 font-sans text-[11px] leading-relaxed text-zinc-500">
                        {directKnowledgeCount > 0
                          ? `${directKnowledgeCount} 条前置结论 · ${item.sourceClueIds.length} 条底层线索`
                          : `${item.sourceClueIds.length} 条线索共同支持`}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <div className="space-y-3 border-t border-white/5 pt-4">
          <button
            type="button"
            onClick={() => setShowMemories(!showMemories)}
            className="flex w-full items-center gap-2 rounded-lg border border-white/5 bg-zinc-900/40 px-3 py-2 text-left transition-colors hover:bg-zinc-900/60"
          >
            <BookOpen className="h-4 w-4 text-zinc-500" />
            <span className="font-mono text-xs uppercase tracking-widest text-zinc-400">前情与回忆</span>
            <span className="ml-auto text-xs text-zinc-600">{showMemories ? '收起' : '展开'}</span>
          </button>

          {showMemories && (
            <div className="space-y-4 rounded-lg border border-white/5 bg-zinc-900/40 p-4">
              <h3 className="font-mono text-xs uppercase text-zinc-500">故事背景</h3>
              <p className="font-sans text-xs leading-relaxed text-zinc-400">{STORY_BG}</p>
              {recap && recap !== STORY_BG && (
                <>
                  <div className="border-t border-white/5" />
                  <h3 className="font-mono text-xs uppercase text-zinc-500">前情提要</h3>
                  {recap.split('\n').map((line, i) => (
                    <p key={`${line}-${i}`} className="font-sans text-xs leading-relaxed text-zinc-400">{line}</p>
                  ))}
                </>
              )}
            </div>
          )}

          <details className="rounded-lg border border-white/5 bg-zinc-900/30 px-3 py-2">
            <summary className="cursor-pointer list-none font-mono text-xs uppercase tracking-widest text-zinc-500 outline-none hover:text-zinc-300 focus-visible:text-zinc-200">
              运行与诊断
            </summary>
            <div className="mt-3">
              <RuntimeLogPanel
                shadowRunId={shadowRunId}
                fallbackReason={fallbackReason}
                turnTiming={turnTiming}
              />
              <TurnTimingPanel timing={turnTiming} />
            </div>
          </details>
        </div>
      </div>
    </aside>
  );
}
