import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { RecommendedAction, StoryNode } from '../types';

const RECOMMENDATIONS_EXPANDED_KEY = 'murder-loop-ai:recommendations-expanded';

function loadRecommendationsExpanded() {
  if (typeof window === 'undefined') return true;
  try {
    const saved = window.localStorage.getItem(RECOMMENDATIONS_EXPANDED_KEY);
    return saved === null ? true : saved === 'true';
  } catch {
    return true;
  }
}

function persistRecommendationsExpanded(expanded: boolean) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECOMMENDATIONS_EXPANDED_KEY, String(expanded));
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
}

interface StoryPanelProps {
  log: StoryNode[];
  onRecommendedAction: (action: RecommendedAction) => void;
  recommendationsDisabled: boolean;
  showRecommendations?: boolean;
}

export function StoryPanel({
  log,
  onRecommendedAction,
  recommendationsDisabled,
  showRecommendations = true,
}: StoryPanelProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [recommendationsExpanded, setRecommendationsExpanded] = useState(
    loadRecommendationsExpanded,
  );

  useEffect(() => {
    persistRecommendationsExpanded(recommendationsExpanded);
  }, [recommendationsExpanded]);
  const latestActionResultIndex = log.reduce(
    (latest, node, index) => node.type === 'action_result' ? index : latest,
    -1,
  );

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [log]);

  return (
    <div 
      ref={containerRef}
      className="flex-1 overflow-y-auto px-4 py-3 scroll-smooth md:px-12 md:py-8"
    >
      <div className="mx-auto max-w-2xl space-y-3 pb-5 md:space-y-8 md:pb-12">
        <AnimatePresence initial={false}>
          {log.map((node, index) => (
            <motion.div
              key={node.id}
              initial={{ opacity: 0, y: 10, filter: 'blur(4px)' }}
              animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
              transition={{ duration: 0.6, ease: [0.23, 1, 0.32, 1], delay: index === log.length - 1 ? 0.1 : 0 }}
              className={`flex flex-col gap-1 ${
                node.type === 'player_input' ? 'items-end' : 'items-start'
              }`}
            >
              {node.type === 'narrative' && (
                <div className="w-full">
                  {node.timestamp && (
                    <div className="mb-2 font-mono text-[10px] tracking-widest text-zinc-600 md:mb-3 md:text-xs">— {node.timestamp}</div>
                  )}
                  <p className="whitespace-pre-wrap font-serif text-[17px] leading-[1.75] tracking-wide text-[#d6d6d6] md:text-[22px] md:leading-[2]">
                    {node.content}
                  </p>
                </div>
              )}
              
              {node.type === 'player_input' && (
                <div className="mr-1 max-w-[90%] rounded-lg border border-white/10 bg-zinc-900/90 px-4 py-2.5 font-sans text-sm text-zinc-200 shadow-lg md:mr-2 md:max-w-[82%] md:px-5 md:py-3 md:text-base">
                  <div className="font-mono text-[10px] text-zinc-500 tracking-[0.18em] uppercase mb-1">你发出</div>
                  <div className="leading-relaxed whitespace-pre-wrap">“{node.content}”</div>
                </div>
              )}

              {node.type === 'action_result' && (
                <div className="pl-4 border-l border-zinc-700/50 mt-2 space-y-3">
                  <p className="font-mono text-base leading-relaxed text-zinc-300 md:text-lg">{node.content}</p>
                  {showRecommendations && node.recommendedActions && node.recommendedActions.length > 0 && (
                    <div className="space-y-2 border-t border-zinc-800/80 pt-3">
                      <button
                        type="button"
                        aria-expanded={recommendationsExpanded}
                        aria-controls={`recommendations-${node.id}`}
                        onClick={() => setRecommendationsExpanded((expanded) => !expanded)}
                        className="flex min-h-11 items-center gap-1.5 rounded px-2 py-2 font-mono text-xs uppercase tracking-[0.18em] text-zinc-400 transition-colors hover:text-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-500"
                      >
                        {recommendationsExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        {recommendationsExpanded ? '收起建议' : '显示建议'}
                      </button>
                      {recommendationsExpanded && (
                        <div id={`recommendations-${node.id}`} className="space-y-2">
                          {node.recommendedActions.map((action) => (
                            <button
                              key={action.id}
                              type="button"
                              translate="no"
                              aria-label={`执行建议：${action.label}`}
                              disabled={recommendationsDisabled || index !== latestActionResultIndex}
                              onClick={() => onRecommendedAction(action)}
                              className="notranslate block min-h-12 w-full rounded border border-zinc-800 bg-zinc-950/50 px-3 py-3 text-left transition-colors hover:border-zinc-600 hover:bg-zinc-900/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-500 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <div className="text-base leading-relaxed text-zinc-200 md:text-lg">{action.label}</div>
                              <div className="mt-1 text-sm leading-relaxed text-zinc-400 md:text-base">{action.rationale}</div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {node.type === 'system' && (
                <div className="my-1.5 w-full text-center md:my-4">
                  <span className="font-mono text-xs text-zinc-600 tracking-[0.2em] uppercase">
                    [ {node.content} ]
                  </span>
                </div>
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
