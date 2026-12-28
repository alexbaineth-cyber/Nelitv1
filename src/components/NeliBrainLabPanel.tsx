import React, { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  Play,
  RotateCcw,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  ListChecks,
  Database,
  History,
  MonitorSmartphone,
} from 'lucide-react';
import type { BrainPlatform, BrainPipelineResult, ExecutionHistoryEntry } from '../server/neliBrain/types.ts';

interface NeliBrainLabPanelProps {
  portalToken: string;
}

interface RegisteredToolRow {
  id: string;
  name: string;
  category: string;
  description: string;
  supportStatus: 'supported' | 'partial' | 'unsupported';
  supportNote?: string;
  permission: string;
}

const SCREEN_SIM_PRESETS: Array<{
  id: string;
  label: string;
  currentScreen: string;
  playback?: { active: boolean; mediaType: 'vod' | 'live'; title: string; duration?: number };
  snapshot: Record<string, any>;
}> = [
  { id: 'home', label: 'Home', currentScreen: 'home', snapshot: { route: '/', visibleSections: ['Movie Rankings', 'Series Rankings', 'Recommended For You'], visibleTabs: ['LIVE', 'Trending', 'Movie', 'TV', 'ShortTV', 'Midnight 18+'], scrollPercent: 10 } },
  { id: 'live_tv', label: 'Live TV', currentScreen: 'live_tv', playback: { active: true, mediaType: 'live', title: 'Azam Sport 1' }, snapshot: { route: '/live', visibleTabs: ['All Channels', 'Movies', 'Kids', 'Music', 'News'], visibleSections: ['All Live Channels', 'Watch Live Now'], hasVideoPlayer: true } },
  { id: 'vod_watch', label: 'Movie Player', currentScreen: 'vod_watch', playback: { active: true, mediaType: 'vod', title: 'Hexed', duration: 6180 }, snapshot: { route: '/vod/hexed/play', visibleButtons: ['Add to list', 'Share', 'Download', 'View'], visibleSections: ['Cast', 'Available Versions', 'Resource'], availableServers: ['P2P Accelerated', 'P2P Backup', 'HD Server 1'], hasVideoPlayer: true } },
  { id: 'vod_details', label: 'Movie Details', currentScreen: 'vod_details', snapshot: { route: '/vod/slayground', visibleButtons: ['Watch Now', 'My List', 'Download in App', 'Share', 'Generate Trailer'], visibleSections: ['Cast', 'Synopsis', 'Title Information', 'More Like This'] } },
  { id: 'discovery', label: 'Discovery', currentScreen: 'discovery', snapshot: { route: '/discovery', visibleSections: ['Everyone is searching', 'Stars & Cast'], visibleTabs: ['Western', 'Chinese', 'K-Drama', 'All Stars', 'Movie', 'Series', 'Short TV'] } },
  { id: 'tv_search', label: 'TV Search', currentScreen: 'tv_search', snapshot: { route: '/tv/search', hasKeyboard: true, visibleButtons: ['SPACE', 'CLEAR', 'SEARCH'], focusedItemTitle: 'Spider-Man: Brand New Day' } },
  { id: 'downloads', label: 'Downloads', currentScreen: 'downloads', snapshot: { route: '/downloads', visibleTabs: ['Downloaded', 'Local files', 'Received'], visibleButtons: ['Play', 'Speed Up', 'Transfer'] } },
  { id: 'profile', label: 'Profile / Me', currentScreen: 'profile', snapshot: { route: '/profile', visibleSections: ['Watch History', 'My List', 'TV Download & Web Link', 'Settings'] } },
];

const TEN_TEST_PROMPTS = [
  'Niko wapi?',
  'Scroll down',
  'Scroll right',
  'Switch to Action',
  'Seek for 50%',
  'Add to list',
  'Download 720p',
  'Move right',
  'Press OK',
  'Tafuta Spider-Man.',
];

const LAB_SESSION_ID = 'admin_brain_lab';

export const NeliBrainLabPanel: React.FC<NeliBrainLabPanelProps> = ({ portalToken }) => {
  const [input, setInput] = useState('Niko wapi?');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BrainPipelineResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [simPlatform, setSimPlatform] = useState<BrainPlatform>('mobile');
  const [simScreenId, setSimScreenId] = useState<string>('home');

  const [tools, setTools] = useState<RegisteredToolRow[]>([]);
  const [toolCounts, setToolCounts] = useState<{ total: number; supported: number; partial: number; unsupported: number } | null>(null);
  const [screens, setScreens] = useState<any[]>([]);
  const [history, setHistory] = useState<ExecutionHistoryEntry[]>([]);
  const [memory, setMemory] = useState<any>(null);
  const [activeSubTab, setActiveSubTab] = useState<'pipeline' | 'screens' | 'memory' | 'commands' | 'history'>('pipeline');

  const authHeaders = useCallback(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${portalToken}`,
      'X-Portal-Token': portalToken,
    }),
    [portalToken]
  );

  const refreshLabMeta = useCallback(async () => {
    try {
      const [toolsRes, screensRes, memRes, histRes] = await Promise.all([
        fetch('/api/brain/tools'),
        fetch('/api/brain/screens'),
        fetch(`/api/brain/memory?sessionId=${encodeURIComponent(LAB_SESSION_ID)}`),
        fetch('/api/brain/history?limit=40', { headers: authHeaders() }),
      ]);
      if (toolsRes.ok) {
        const tj = await toolsRes.json();
        setTools(tj.tools || []);
        setToolCounts(tj.counts || null);
      }
      if (screensRes.ok) {
        const sj = await screensRes.json();
        setScreens(sj.screens || []);
      }
      if (memRes.ok) {
        const mj = await memRes.json();
        setMemory(mj.memory || null);
      }
      if (histRes.ok) {
        const hj = await histRes.json();
        setHistory(hj.history || []);
      }
    } catch {
      // Ignore transient refresh errors
    }
  }, [authHeaders]);

  useEffect(() => {
    if (portalToken) {
      void refreshLabMeta();
    }
  }, [portalToken, refreshLabMeta]);

  const runBrainTest = async (customText?: string) => {
    const q = (customText ?? input).trim();
    if (!q) return;
    if (customText) setInput(customText);
    setRunning(true);
    setError(null);
    setActiveSubTab('pipeline');

    const preset = SCREEN_SIM_PRESETS.find((p) => p.id === simScreenId) || SCREEN_SIM_PRESETS[0];

    try {
      const res = await fetch('/api/brain/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-brain-session': LAB_SESSION_ID,
        },
        body: JSON.stringify({
          message: q,
          context: {
            sessionId: LAB_SESSION_ID,
            currentScreen: preset.currentScreen,
            platform: simPlatform,
            uiSnapshot: {
              ...preset.snapshot,
              platform: simPlatform,
            },
            playbackState: preset.playback || { active: false },
            preferredLanguage: 'auto',
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Request failed');
      } else {
        setResult(data as BrainPipelineResult);
      }
      await refreshLabMeta();
    } catch (err: any) {
      setError(err?.message || 'Network error while calling Neli Brain');
    } finally {
      setRunning(false);
    }
  };

  const handleResetMemory = async () => {
    try {
      await fetch('/api/brain/memory/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: LAB_SESSION_ID }),
      });
      setMemory(null);
      await refreshLabMeta();
    } catch {}
  };

  const renderBadge = (status: string) => {
    if (status === 'supported' || status === 'true') {
      return <span className="px-2 py-0.5 rounded bg-[#1ce783]/15 text-[#1ce783] text-[10px] font-bold uppercase">Supported</span>;
    }
    if (status === 'partial') {
      return <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-bold uppercase">Partial</span>;
    }
    return <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-bold uppercase">{status}</span>;
  };

  return (
    <section className="rounded-2xl bg-[#121722] border border-[#1ce783]/25 p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#1ce783]/15 border border-[#1ce783]/30 flex items-center justify-center">
            <Brain className="w-5 h-5 text-[#1ce783]" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">Neli Brain Lab (Admin Only)</h2>
            <p className="text-xs text-slate-400">
              Local intelligence pipeline · Zero external AI APIs · Real command validation &amp; context memory
            </p>
          </div>
        </div>
        {toolCounts && (
          <div className="text-[11px] text-slate-300 bg-[#0b0e14] border border-white/10 px-3 py-1.5 rounded-xl font-mono">
            {toolCounts.total} commands ({toolCounts.supported} supported · {toolCounts.partial} partial)
          </div>
        )}
      </div>

      {/* Interactive Command Tester */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runBrainTest();
        }}
        className="flex flex-col sm:flex-row gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Test command e.g. "Nataka kuangalia action movies."'
          className="flex-1 bg-[#0b0e14] border border-white/15 rounded-xl px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#1ce783]"
        />
        <button
          type="submit"
          disabled={running}
          className="px-5 py-2.5 rounded-xl bg-[#1ce783] text-[#04120b] font-bold text-sm hover:opacity-90 disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Play className="w-4 h-4" />
          {running ? 'Running...' : 'Run Pipeline'}
        </button>
      </form>

      {/* Screen Context Simulator (Mobile / TV / PC / Web) */}
      <div className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-cyan-300">
            <MonitorSmartphone className="w-3.5 h-3.5" />
            Simulated NeliPlay Device &amp; Screen
          </div>
          <div className="flex items-center gap-1">
            {(['mobile', 'tv', 'pc', 'web'] as BrainPlatform[]).map((plat) => (
              <button
                key={plat}
                type="button"
                onClick={() => setSimPlatform(plat)}
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase cursor-pointer transition ${
                  simPlatform === plat
                    ? 'bg-cyan-400 text-[#04120b]'
                    : 'bg-white/5 text-slate-400 hover:text-white'
                }`}
              >
                {plat}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {SCREEN_SIM_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setSimScreenId(preset.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
                simScreenId === preset.id
                  ? 'bg-[#1ce783]/20 text-[#1ce783] border-[#1ce783]/50'
                  : 'bg-[#121722] text-slate-300 border-white/10 hover:border-white/25'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Buttons for Screen-Aware & Voice Prompts */}
      <div className="space-y-1.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          Quick Test Prompts (uses simulated device &amp; screen above)
        </div>
        <div className="flex flex-wrap gap-1.5">
          {TEN_TEST_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void runBrainTest(prompt)}
              className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] hover:bg-white/10 border border-white/10 text-[11px] text-slate-200 transition cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 pb-2">
        {[
          { id: 'pipeline' as const, label: 'Pipeline Trace', icon: Brain },
          { id: 'screens' as const, label: `Screen Map (${screens.length})`, icon: MonitorSmartphone },
          { id: 'memory' as const, label: 'Context Inspector', icon: Database },
          { id: 'commands' as const, label: `Commands (${tools.length})`, icon: ListChecks },
          { id: 'history' as const, label: `History (${history.length})`, icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                activeSubTab === tab.id
                  ? 'bg-[#1ce783] text-[#04120b]'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => void refreshLabMeta()}
          className="ml-auto px-2.5 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/5 inline-flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* 1. Pipeline Trace (5 clear required stages) */}
      {activeSubTab === 'pipeline' && (
        result ? (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span className="font-mono flex flex-wrap items-center gap-2">
                <span>engine: <span className="text-[#1ce783]">{result.engine}</span></span>
                <span>screen: <span className="text-cyan-300">{result.detectedScreen?.screenId || result.contextSnapshot.currentScreen}</span> ({result.contextSnapshot.platform})</span>
                <span>externalAiEnabled: <span className="text-white">false</span></span>
              </span>
              <span className="inline-flex items-center gap-1 font-mono">
                <Clock className="w-3 h-3" /> {result.durationMs}ms
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {/* Stage 1: Understood Request */}
              <div className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-cyan-300">1. Understood Request</div>
                <div><span className="text-slate-500">Language:</span> <span className="text-white font-semibold">{result.understood.language}</span></div>
                <div><span className="text-slate-500">Intent:</span> <span className="text-white font-mono">{result.understood.intent}</span></div>
                <div><span className="text-slate-500">Confidence:</span> <span className="text-white">{Math.round(result.understood.confidence * 100)}%</span></div>
                <div><span className="text-slate-500">Params:</span> <span className="text-slate-200 font-mono break-all">{JSON.stringify(result.understood.params)}</span></div>
                {result.clarification?.needed && (
                  <div className="text-amber-300 text-[11px]">Clarification needed</div>
                )}
              </div>

              {/* Stage 2: Generated Command */}
              <div className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-indigo-300">2. Generated Command</div>
                {result.command ? (
                  <pre className="text-[11px] font-mono text-slate-200 whitespace-pre-wrap break-all">
                    {JSON.stringify(result.command, null, 2)}
                  </pre>
                ) : (
                  <p className="text-slate-500">None (clarification / unmatched)</p>
                )}
              </div>

              {/* Stage 3: Validated Command */}
              <div className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-emerald-300">3. Validated Command</div>
                {result.stages.validation ? (
                  <>
                    <div className="inline-flex items-center gap-1 font-bold">
                      {result.stages.validation.valid ? (
                        <><CheckCircle2 className="w-3.5 h-3.5 text-[#1ce783]" /><span className="text-[#1ce783]">VALID</span></>
                      ) : (
                        <><AlertCircle className="w-3.5 h-3.5 text-rose-400" /><span className="text-rose-400">INVALID</span></>
                      )}
                    </div>
                    {result.stages.validation.errors.length > 0 && (
                      <p className="text-rose-300 text-[11px]">{result.stages.validation.errors.join(' ')}</p>
                    )}
                    <pre className="text-[11px] font-mono text-slate-300 whitespace-pre-wrap break-all">
                      {JSON.stringify(result.stages.validation.sanitizedParams, null, 2)}
                    </pre>
                  </>
                ) : (
                  <p className="text-slate-500">Skipped (no command)</p>
                )}
              </div>

              {/* Stage 4: Executed Command */}
              <div className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-amber-300">4. Executed Command</div>
                <div><span className="text-slate-500">Executed:</span> <span className="text-white">{result.stages.execution.executed ? 'Yes' : 'No'}</span></div>
                <div><span className="text-slate-500">Status:</span> {renderBadge(result.stages.execution.supportStatus)}</div>
                <div><span className="text-slate-500">Action:</span> <span className="text-slate-200 font-mono">{result.clientAction.type}</span></div>
                {result.stages.contextCheck.usedContext && (
                  <div className="text-[11px] text-cyan-300">Used memory context</div>
                )}
              </div>

              {/* Stage 5: Execution Result */}
              <div className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-1.5">
                <div className="text-[10px] font-bold uppercase text-[#F41E83]">5. Execution Result</div>
                <p className="text-white font-medium leading-relaxed">{result.reply}</p>
                {result.results.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-white/10">
                    {result.results.slice(0, 3).map((item, i) => (
                      <div key={item.id} className="text-[11px] text-slate-300 truncate">
                        {i + 1}. {item.title} <span className="text-slate-500">({item.contentType})</span>
                      </div>
                    ))}
                  </div>
                )}
                {result.executionResult?.error && (
                  <p className="text-rose-300 text-[11px]">{result.executionResult.error}</p>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-5 rounded-xl bg-[#0b0e14] border border-dashed border-white/15 text-center text-xs text-slate-400">
            Click any test prompt above or type a Swahili / English request to inspect the full 10-stage local Neli Brain pipeline.
          </div>
        )
      )}

      {/* 1b. NeliPlay Screen Recognition Map */}
      {activeSubTab === 'screens' && (
        <div className="space-y-3">
          <p className="text-xs text-slate-400">
            Endpoint: <span className="font-mono text-[#1ce783]">GET /api/brain/screens</span> · NeliPlay Mobile, Smart TV, PC &amp; Web clients send <span className="font-mono text-white">uiSnapshot</span> to <span className="font-mono text-cyan-300">POST /api/brain/chat</span>.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
            {screens.map((s) => (
              <div key={s.id} className="p-3 rounded-xl bg-[#0b0e14] border border-white/10 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{s.label}</span>
                  <span className="font-mono text-[10px] text-cyan-300">{s.id}</span>
                </div>
                <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                  {(s.platforms || []).join(' · ')}
                  {s.supportsSeeking ? ' · SEEK' : ''}
                  {s.supportsDpad ? ' · DPAD' : ''}
                </div>
                <p className="text-[11px] text-slate-300 leading-snug">{s.descriptionSw}</p>
                <div className="text-[10px] text-slate-500 truncate">
                  Actions: {(s.availableActions || []).slice(0, 6).join(', ')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Context Memory Inspector */}
      {activeSubTab === 'memory' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-slate-400">Session ID: <span className="font-mono text-white">{LAB_SESSION_ID}</span></p>
            <button
              type="button"
              onClick={() => void handleResetMemory()}
              className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-semibold text-rose-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Lab Memory
            </button>
          </div>
          <pre className="p-4 rounded-xl bg-[#070a10] border border-white/10 text-xs font-mono text-slate-200 overflow-x-auto max-h-80">
            {JSON.stringify(memory || { note: 'No active context yet. Run a command first.' }, null, 2)}
          </pre>
        </div>
      )}

      {/* 3. Registered Commands List */}
      {activeSubTab === 'commands' && (
        <div className="overflow-x-auto max-h-80 rounded-xl border border-white/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0b0e14] text-slate-400 uppercase text-[10px] sticky top-0">
              <tr>
                <th className="px-3 py-2">Command</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Permission</th>
                <th className="px-3 py-2">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 bg-[#0e131d]">
              {tools.map((t) => (
                <tr key={t.id}>
                  <td className="px-3 py-2 font-mono text-white whitespace-nowrap">{t.name}</td>
                  <td className="px-3 py-2 text-slate-300 capitalize">{t.category}</td>
                  <td className="px-3 py-2">{renderBadge(t.supportStatus)}</td>
                  <td className="px-3 py-2 text-slate-400">{t.permission}</td>
                  <td className="px-3 py-2 text-slate-300">
                    {t.description}
                    {t.supportNote && <div className="text-[10px] text-amber-300 mt-0.5">{t.supportNote}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 4. Execution History (admin-only route) */}
      {activeSubTab === 'history' && (
        <div className="overflow-x-auto max-h-80 rounded-xl border border-white/10">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0b0e14] text-slate-400 uppercase text-[10px] sticky top-0">
              <tr>
                <th className="px-3 py-2">Input</th>
                <th className="px-3 py-2">Lang</th>
                <th className="px-3 py-2">Command</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 bg-[#0e131d]">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                    No execution history recorded yet.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id}>
                    <td className="px-3 py-2 text-white max-w-[240px] truncate">{h.input}</td>
                    <td className="px-3 py-2 text-slate-300 font-mono">{h.language}</td>
                    <td className="px-3 py-2 text-cyan-300 font-mono">{h.commandName || h.intent}</td>
                    <td className="px-3 py-2">{renderBadge(h.success ? h.supportStatus : 'failed')}</td>
                    <td className="px-3 py-2 text-slate-400 font-mono whitespace-nowrap">{h.durationMs}ms</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
