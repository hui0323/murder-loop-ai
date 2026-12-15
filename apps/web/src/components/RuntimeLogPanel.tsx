import { useState } from 'react';
import { AlertTriangle, ScrollText } from 'lucide-react';
import type { TurnTimingState } from '../types';

interface SemanticLog {
  status: string;
  durationMs: number;
  issues: string[];
  toolTraces?: Array<{
    toolName: string;
    ok: boolean;
    errorCode?: string;
    cached: boolean;
    durationMs: number;
    stateVersion: number;
  }>;
}

interface DebugRecord {
  payload?: {
    kind?: string;
    semantic?: SemanticLog;
    report?: { replay?: { semantic?: SemanticLog } };
  };
}

interface RuntimeLogPanelProps {
  shadowRunId?: string;
  fallbackReason?: string;
  turnTiming?: TurnTimingState;
}

export function RuntimeLogDetails({
  record,
  fallbackReason,
  turnTiming,
}: RuntimeLogPanelProps & { record?: DebugRecord }) {
  const semantic = record?.payload?.report?.replay?.semantic ?? record?.payload?.semantic;
  const failed = semantic?.status === 'failed' || semantic?.status === 'timed_out';

  return (
    <div className="mt-3 space-y-3 border-t border-white/5 pt-3 text-xs">
      {fallbackReason && (
        <div className="flex items-start gap-2 text-amber-300/80">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>降级原因：{fallbackReason}</span>
        </div>
      )}
      {semantic ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <span className={failed ? 'text-rose-300' : 'text-emerald-300'}>
              编译状态：{semantic.status}
            </span>
            <span className="font-mono text-zinc-500">{semantic.durationMs} ms</span>
          </div>
          {semantic.issues.length > 0 && (
            <div className="space-y-1 rounded border border-rose-300/10 bg-rose-300/[0.04] p-2 text-rose-200/80">
              {semantic.issues.map((issue) => <p key={issue}>{issue}</p>)}
            </div>
          )}
          {semantic.toolTraces && semantic.toolTraces.length > 0 && (
            <div className="space-y-1">
              <h4 className="font-mono uppercase text-zinc-500">工具调用</h4>
              {semantic.toolTraces.map((trace, index) => (
                <div key={`${trace.toolName}-${index}`} className="flex items-center justify-between gap-3 font-mono text-[11px]">
                  <span className={trace.ok ? 'text-zinc-300' : 'text-rose-300'}>{trace.toolName}</span>
                  <span className="shrink-0 text-zinc-500">
                    {trace.ok ? '成功' : trace.errorCode ?? '失败'} · {trace.durationMs} ms · v{trace.stateVersion}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="text-zinc-500">本次没有可用的编译诊断记录。</p>
      )}
      {turnTiming?.entries && turnTiming.entries.length > 0 && (
        <div className="space-y-1 border-t border-white/5 pt-2">
          <h4 className="font-mono uppercase text-zinc-500">阶段耗时</h4>
          {turnTiming.entries.map((entry) => (
            <div key={entry.stageId} className="flex items-center justify-between gap-3 font-mono text-[11px] text-zinc-400">
              <span>{entry.stageId}</span>
              <span className="text-zinc-500">{entry.status ?? 'completed'} · {entry.durationMs} ms</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function RuntimeLogPanel(props: RuntimeLogPanelProps) {
  const { shadowRunId } = props;
  const [record, setRecord] = useState<DebugRecord | undefined>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = async () => {
    if (!shadowRunId || record || loading) return;
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(`/api/debug/shadow-runs/${encodeURIComponent(shadowRunId)}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setRecord(await response.json() as DebugRecord);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  };

  return (
    <details
      className="mb-4 rounded-lg border border-white/5 bg-zinc-900/30 px-3 py-2"
      onToggle={(event) => {
        if (event.currentTarget.open) void load();
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 font-mono text-xs uppercase tracking-widest text-zinc-500 outline-none hover:text-zinc-300 focus-visible:text-zinc-200">
        <ScrollText className="h-4 w-4" />
        运行日志
      </summary>
      {loading && <p className="mt-3 text-xs text-zinc-500">正在读取本次运行日志…</p>}
      {loadError && <p className="mt-3 text-xs text-rose-300">日志读取失败：{loadError}</p>}
      <RuntimeLogDetails {...props} record={record} />
    </details>
  );
}
