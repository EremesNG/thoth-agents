import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import {
  BACKGROUND_STATE_CHANNEL,
  BACKGROUND_STATE_REQUEST,
  computeSessionCost,
  request,
  SUBAGENTS_STATE_CHANNEL,
  SUBAGENTS_STATE_REQUEST,
  SUBAGENTS_USAGE_CHANNEL,
  SUBAGENTS_USAGE_CHANNEL_V2,
  SUBAGENTS_USAGE_REQUEST,
  type SubagentsUsageSnapshot,
  type SubagentsUsageSnapshotV2,
  subscribe,
} from '@thoth-agents/pi-core';
import {
  decorateEditor,
  type EditorDecoration,
} from '../input-box/decorate.ts';
import { createWorkingState } from '../input-box/state.ts';
import type { ThemeConfig } from '../shared/config.ts';
import { settingsRevision } from '../shared/settings-revision.ts';
import { type CacheAnchor, cacheAge, findCacheAnchor } from './cache-expiry.ts';
import { type ActiveThemeLike, formatCwd, renderStatusLine } from './layout.ts';
import { createOrcaChildHold } from './orca-child-hold.ts';
import type { StatusSnapshot, StatusSnapshotProvider } from './snapshot.ts';
import { createThroughputTracker } from './throughput.ts';
import { calculateSessionTokens } from './tokens.ts';

export { calculateSessionCost, formatCost } from './cost.ts';
export {
  type ActiveThemeLike,
  type ContextUsageInfo,
  formatCwd,
  formatTokens,
  type RenderStatusLineOptions,
  renderStatusLine,
  type StatusData,
} from './layout.ts';
export type { StatusSnapshot, StatusSnapshotProvider } from './snapshot.ts';
export { calculateSessionTokens, type SessionTokenTotals } from './tokens.ts';

/**
 * Renders the cached status row below the input box and discovers editors in place.
 * Session aggregation is cached until an event or session leaf change; this
 * extension never registers an editor factory with setEditorComponent.
 */
export function registerStatusLine(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  config: ThemeConfig,
  inputBoxEnabled = config.inputBox?.enabled !== false,
): void {
  const subscriptionProviders = config.statusLine.subscriptionProviders ?? [
    'claude-bridge',
    'antigravity',
  ];
  ctx.ui.setFooter((tui, theme, footerData) => {
    const unsubs: Array<() => void> = [];
    let disposed = false;
    const throughput = createThroughputTracker();
    let sessionLeafId = ctx.sessionManager.getLeafId();
    let sessionDirty = false;
    let cacheAnchor: CacheAnchor | undefined;
    let cacheSubscription = false;
    let requestInFlight = false;
    let cacheSegmentVisible = false;
    let cacheTimer: ReturnType<typeof setInterval> | undefined;
    let session = readSession(sessionLeafId);
    let subagentUsage:
      | SubagentsUsageSnapshot
      | SubagentsUsageSnapshotV2
      | undefined;
    let cachedKey = '';
    let cachedLines: string[] = [];
    let snapshotKey = '';
    let snapshot: Readonly<StatusSnapshot>;

    // Cheap live fields are sampled by either consumer, never by footer order.
    // Checking the leaf is O(1); unchanged frames do not copy/aggregate entries.
    const getStatusSnapshot: StatusSnapshotProvider = () => {
      if (!disposed) {
        const leafId = ctx.sessionManager.getLeafId();
        if (sessionDirty || leafId !== sessionLeafId) {
          session = readSession(leafId);
          sessionLeafId = leafId;
          sessionDirty = false;
        }
      }
      const data: StatusSnapshot = {
        modelName: ctx.model?.name,
        modelId: ctx.model?.id,
        thinkingLevel: ctx.thinkingLevel,
        gitBranch: footerData?.getGitBranch?.() ?? null,
        cwd: formatCwd(ctx.cwd, process.env.HOME || process.env.USERPROFILE),
        ...session,
        cacheAge: requestInFlight
          ? undefined
          : cacheAge(
              cacheAnchor,
              config.cacheExpiry,
              Date.now(),
              cacheSubscription,
            ),
        subagentUsage,
        tokensPerSecond: throughput.tokensPerSecond,
      };
      const key = JSON.stringify(data);
      if (key !== snapshotKey) {
        snapshotKey = key;
        snapshot = data;
      }
      return snapshot;
    };

    function isCacheSubscription(anchor: CacheAnchor | undefined): boolean {
      if (!anchor?.provider) return false;
      if (subscriptionProviders.includes(anchor.provider)) return true;
      // The selected model may have changed since the anchored request.
      const registry = ctx.modelRegistry;
      const model =
        (anchor.model
          ? registry?.find?.(anchor.provider, anchor.model)
          : undefined) ??
        (ctx.model?.provider === anchor.provider ? ctx.model : undefined);
      return model ? registry?.isUsingOAuth?.(model) === true : false;
    }

    function readSession(leafId: string | null) {
      const usage = ctx.getContextUsage?.();
      const entries = ctx.sessionManager.getEntries();
      // The anchor follows the branch whose leaf the snapshot is keyed on, so a
      // branch switch cannot show another branch's request. message_end reaches
      // extensions before persistence; the leaf key still detects the append.
      cacheAnchor = findCacheAnchor(entries, leafId);
      cacheSubscription = isCacheSubscription(cacheAnchor);
      return {
        ...computeSessionCost(entries, {
          subscriptionProviders,
          providerOf: () => ctx.model?.provider,
        }),
        tokenTotals: calculateSessionTokens(entries),
        contextTokens: usage?.tokens ?? null,
        contextPercent: usage?.percent ?? null,
        contextWindow: usage?.contextWindow,
      };
    }

    const requestRender = () => {
      if (!disposed) tui.requestRender?.();
    };
    const invalidateRender = () => {
      if (disposed) return;
      cachedKey = '';
      requestRender();
    };
    /** Only an idle session with a rendered counter needs the one-second timer. */
    const syncCacheTimer = () => {
      const wanted =
        !disposed &&
        !requestInFlight &&
        cacheAnchor !== undefined &&
        cacheSegmentVisible &&
        config.cacheExpiry?.enabled !== false;
      if (wanted && cacheTimer === undefined) {
        cacheTimer = setInterval(requestRender, 1000);
        cacheTimer.unref?.();
      } else if (!wanted && cacheTimer !== undefined) {
        clearInterval(cacheTimer);
        cacheTimer = undefined;
      }
    };
    /**
     * The bordered counter exists only while the input-box decoration renders
     * it, so the timer follows that border render: no timer with the input box
     * disabled, and none at widths where the segment is dropped. Focus changes
     * and overlays never clear it (the editor keeps rendering underneath), and
     * arming the interval is enough: its next tick repaints a re-armed segment.
     */
    const reportCacheSegmentRender = (visible: boolean) => {
      if (disposed || cacheSegmentVisible === visible) return;
      cacheSegmentVisible = visible;
      syncCacheTimer();
    };
    const working = createWorkingState(invalidateRender);
    const orcaChildHold = createOrcaChildHold(pi.events);
    const editorDecorations = new Set<EditorDecoration>();
    const refreshSession = () => {
      if (disposed) return;
      // message_end reaches extensions before Pi persists the entry. An early
      // consumer may read now; the leaf key still detects the later append.
      sessionDirty = true;
      invalidateRender();
    };

    let offSubagentUsage: (() => void) | undefined;
    let offBackgroundWork: Array<() => void> = [];
    unsubs.push(() => offSubagentUsage?.());
    unsubs.push(() => {
      for (const off of offBackgroundWork) off();
      offBackgroundWork = [];
    });

    if (footerData?.onBranchChange) {
      unsubs.push(footerData.onBranchChange(invalidateRender));
    }

    const subscribeAndRequestSubagentUsage = () => {
      const sessionId = ctx.sessionManager.getSessionId();
      // Rebind first: a request responder can publish synchronously.
      offSubagentUsage?.();
      const options = {
        sessionId,
        onSnapshot: ({
          data,
        }: {
          data: SubagentsUsageSnapshot | SubagentsUsageSnapshotV2;
        }) => {
          if (disposed) return;
          subagentUsage = data;
          // A native append can increase token totals without changing cost.
          refreshSession();
        },
      };
      const offV1 = subscribe(pi.events, SUBAGENTS_USAGE_CHANNEL, options);
      const offV2 = subscribe(pi.events, SUBAGENTS_USAGE_CHANNEL_V2, options);
      offSubagentUsage = () => {
        offV1();
        offV2();
      };
      request(pi.events, SUBAGENTS_USAGE_REQUEST, {
        source: '@thoth-agents/pi-thoth-theme',
        sessionId,
        data: {},
      });
    };

    const subscribeAndRequestBackgroundWork = () => {
      const sessionId = ctx.sessionManager.getSessionId();
      for (const off of offBackgroundWork) off();
      orcaChildHold.startSession(sessionId);
      let subagentPending = 0;
      let backgroundPending = 0;
      if (inputBoxEnabled) working.setPendingBackground(0);
      offBackgroundWork = [
        subscribe(pi.events, SUBAGENTS_STATE_CHANNEL, {
          sessionId,
          onSnapshot: ({ data }) => {
            if (disposed) return;
            orcaChildHold.updateSubagents(data);
            subagentPending = data.tasks.filter(
              (task) =>
                task.mode === 'background' &&
                (task.status === 'queued' ||
                  task.status === 'running' ||
                  task.status === 'stopping'),
            ).length;
            if (inputBoxEnabled)
              working.setPendingBackground(subagentPending + backgroundPending);
          },
        }),
        subscribe(pi.events, BACKGROUND_STATE_CHANNEL, {
          sessionId,
          onSnapshot: ({ data }) => {
            if (disposed) return;
            orcaChildHold.updateBackground(data);
            backgroundPending = data.counts.running;
            if (inputBoxEnabled)
              working.setPendingBackground(subagentPending + backgroundPending);
          },
        }),
      ];
      for (const channel of [
        SUBAGENTS_STATE_REQUEST,
        BACKGROUND_STATE_REQUEST,
      ]) {
        request(pi.events, channel, {
          source: '@thoth-agents/pi-thoth-theme',
          sessionId,
          data: {},
        });
      }
    };

    if (pi?.on) {
      unsubs.push(pi.on('session_shutdown', dispose));
      unsubs.push(
        pi.on('session_start', () => {
          if (disposed) return;
          subagentUsage = undefined;
          throughput.reset();
          if (inputBoxEnabled) working.end();
          refreshSession();
          subscribeAndRequestSubagentUsage();
          subscribeAndRequestBackgroundWork();
        }),
      );
      unsubs.push(
        pi.on('agent_start', () => {
          // A request in flight rewrites the prompt cache; hide until agent_end.
          requestInFlight = true;
          if (inputBoxEnabled) working.start();
          syncCacheTimer();
        }),
      );
      unsubs.push(
        pi.on('agent_end', () => {
          requestInFlight = false;
          if (inputBoxEnabled) working.end();
          syncCacheTimer();
        }),
      );
      unsubs.push(
        pi.on('message_start', (event) => {
          if (!disposed && event) throughput.observe(event);
        }),
      );
      unsubs.push(
        pi.on('message_end', (event) => {
          if (disposed) return;
          if (event) throughput.observe(event);
          refreshSession();
        }),
      );
      unsubs.push(pi.on('turn_end', refreshSession));
      unsubs.push(pi.on('agent_end', refreshSession));
      unsubs.push(pi.on('session_compact', refreshSession));
      unsubs.push(pi.on('model_select', refreshSession));
      unsubs.push(pi.on('thinking_level_select', invalidateRender));
    }

    subscribeAndRequestSubagentUsage();
    subscribeAndRequestBackgroundWork();

    function dispose() {
      if (disposed) return;
      // Pi may have snapshotted lifecycle handlers before replacing the footer.
      disposed = true;
      if (cacheTimer !== undefined) {
        clearInterval(cacheTimer);
        cacheTimer = undefined;
      }
      cacheSegmentVisible = false;
      working.dispose();
      orcaChildHold.dispose();
      for (const decoration of editorDecorations) decoration.dispose();
      editorDecorations.clear();
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // ignore disposal errors during cleanup
        }
      }
      unsubs.length = 0;
    }

    return {
      getStatusSnapshot,
      render(width: number): string[] {
        if (!disposed && inputBoxEnabled) {
          // Discovery must precede cached-row returns: focus and editor identity
          // can change without any status data changing.
          const focusedTui = tui as typeof tui & {
            getFocusedComponent?: () => unknown;
          };
          const editor = focusedTui.getFocusedComponent?.();
          const decoration = decorateEditor(editor, {
            theme: theme as ActiveThemeLike,
            working,
            getStatusSnapshot,
            onCacheSegmentRender: reportCacheSegmentRender,
            get iconMode() {
              return config.icons;
            },
          });
          if (decoration && !editorDecorations.has(decoration)) {
            editorDecorations.add(decoration);
            requestRender();
          }
        }
        if (width <= 0) return [];
        const data = getStatusSnapshot();
        // Sample the anchor first: a fresh session read decides the counter.
        syncCacheTimer();
        const key = `${settingsRevision()}\u0000${config.icons}\u0000${width}\u0000${JSON.stringify(data)}`;
        if (key === cachedKey) return cachedLines;
        const line = renderStatusLine(data, {
          width,
          mode: config.icons,
          theme: theme as ActiveThemeLike,
        });
        cachedKey = key;
        // Working ticks invalidate styling, but unchanged footer output keeps
        // its identity and avoids needless downstream updates.
        if (line !== cachedLines[0]) cachedLines = line ? [line] : [];
        return cachedLines;
      },
      invalidate: invalidateRender,
      dispose,
    };
  });
}
