import {
  Activity,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  Database,
  Eye,
  EyeOff,
  Gauge,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Network,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Wifi
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import type {
  AppSettings,
  DashboardState,
  LimitResource,
  ProviderAuthStatus,
  ProviderDescriptor,
  ProviderId,
  ProviderLimits,
  SettingsPatch
} from '../../shared/contracts'
import { PROVIDERS } from '../../shared/contracts'
import { bridgeEndpointURLs } from './bridge-endpoints'
import { runSafeAction, type ErrorReporter } from './safe-action'

type View = 'dashboard' | 'providers' | 'connection' | 'settings'

const resourceLabels: Record<string, string> = {
  session: 'Session',
  weekly: 'Weekly',
  sonnet: 'Sonnet',
  fable: 'Fable',
  spark: 'Spark',
  sparkWeekly: 'Spark weekly',
  extraUsage: 'Extra usage',
  premiumCredits: 'Credits',
  chat: 'Chat',
  completions: 'Completions',
  credits: 'Credits',
  creditValue: 'Credit value',
  rateLimitResets: 'Rate resets',
  balance: 'Balance',
  keyLimit: 'Key limit',
  webSearches: 'Web searches',
  totalUsage: 'Total usage',
  autoUsage: 'Auto usage',
  apiUsage: 'API usage',
  onDemand: 'On-demand',
  requests: 'Requests',
  geminiSession: 'Gemini session',
  geminiWeekly: 'Gemini weekly',
  nonGeminiSession: 'Other models session',
  nonGeminiWeekly: 'Other models weekly',
  daily: 'Daily',
  extraUsageBalance: 'Extra usage balance',
  monthly: 'Monthly',
  today: 'Spend today',
  last30Days: 'Spend · last 30 days',
  thisWeek: 'Spend · this week',
  thisMonth: 'Spend · this month',
  yesterday: 'Spend yesterday'
}

export function App(): ReactNode {
  const [state, setState] = useState<DashboardState | null>(null)
  const [view, setView] = useState<View>('dashboard')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let mounted = true
    void window.pulsequota.getState()
      .then((next) => mounted && setState(next))
      .catch(() => mounted && setError('Could not read application state.'))
    const remove = window.pulsequota.onStateChanged((next) => mounted && setState(next))
    return () => {
      mounted = false
      remove()
    }
  }, [])

  useEffect(() => {
    if (!state) return
    document.documentElement.dataset.theme = state.settings.theme
  }, [state])

  const refresh = async (providerId?: ProviderId): Promise<void> => {
    const result = await runSafeAction(
      () => window.pulsequota.refresh(providerId),
      'Could not refresh usage.',
      setError
    )
    if (result.ok) setState(result.value)
  }

  const update = async (patch: SettingsPatch): Promise<void> => {
    const result = await runSafeAction(
      () => window.pulsequota.updateSettings(patch),
      'Could not update settings. Previous settings were restored when possible.',
      setError
    )
    if (result.ok) setState(result.value)
  }

  if (!state) {
    return (
      <main className="launch-screen">
        <div className="launch-mark"><Activity size={30} /></div>
        <h1>PulseQuota</h1>
        <p>{error ?? 'Reading your local quota cache…'}</p>
      </main>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar view={view} setView={setView} state={state} />
      <main className="workspace">
        <Topbar view={view} state={state} onRefresh={() => void refresh()} />
        {error && (
          <div className="global-error" role="alert">
            <CircleAlert size={17} />
            <span>{error}</span>
            <button onClick={() => setError(null)}>Dismiss</button>
          </div>
        )}
        <div className="view-stage" key={view}>
          {view === 'dashboard' && <Dashboard state={state} refresh={refresh} navigate={setView} />}
          {view === 'providers' && <ProvidersView state={state} refresh={refresh} setState={setState} update={update} reportError={setError} />}
          {view === 'connection' && <ConnectionView state={state} update={update} reportError={setError} />}
          {view === 'settings' && <SettingsView state={state} update={update} reportError={setError} />}
        </div>
      </main>
    </div>
  )
}

function Sidebar({ view, setView, state }: { view: View; setView: (view: View) => void; state: DashboardState }): ReactNode {
  const items: Array<{ id: View; label: string; icon: ReactNode }> = [
    { id: 'dashboard', label: 'Pulse', icon: <Gauge size={19} /> },
    { id: 'providers', label: 'Providers', icon: <SlidersHorizontal size={19} /> },
    { id: 'connection', label: 'Mobile bridge', icon: <Smartphone size={19} /> },
    { id: 'settings', label: 'Settings', icon: <Settings2 size={19} /> }
  ]
  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark"><Activity size={20} /></div>
        <div><strong>PulseQuota</strong><span>WAYLAND / LOCAL</span></div>
      </div>
      <nav aria-label="Main navigation">
        {items.map((item) => (
          <button key={item.id} className={view === item.id ? 'active' : ''} onClick={() => setView(item.id)}>
            {item.icon}<span>{item.label}</span>{view === item.id && <ChevronRight size={15} />}
          </button>
        ))}
      </nav>
      <div className="sidebar-foot">
        <div className={`service-orb ${state.bridge.running ? 'live' : ''}`} />
        <div>
          <strong>{state.bridge.running ? 'Local service live' : 'Local service off'}</strong>
          <span>{state.bridge.requiresAuthentication ? 'Bearer protected' : 'Loopback only'}</span>
        </div>
      </div>
    </aside>
  )
}

function Topbar({ view, state, onRefresh }: { view: View; state: DashboardState; onRefresh: () => void }): ReactNode {
  const labels: Record<View, [string, string]> = {
    dashboard: ['Usage pulse', 'Your limits, without sending credentials anywhere else.'],
    providers: ['Provider desk', 'Choose sources and inspect portable CLI discovery.'],
    connection: ['Mobile bridge', 'A narrow, read-only route from this machine to your phone.'],
    settings: ['Local settings', 'Desktop behavior, cadence and appearance.']
  }
  return (
    <header className="topbar">
      <div><p>{labels[view][1]}</p><h1>{labels[view][0]}</h1></div>
      <button className="refresh-button" onClick={onRefresh} disabled={state.refreshing}>
        <RefreshCw size={17} className={state.refreshing ? 'spin' : ''} />
        {state.refreshing ? 'Refreshing' : 'Refresh all'}
      </button>
    </header>
  )
}

function Dashboard({
  state,
  refresh,
  navigate
}: {
  state: DashboardState
  refresh: (providerId?: ProviderId) => Promise<void>
  navigate: (view: View) => void
}): ReactNode {
  const enabledProviders = PROVIDERS.filter((provider) => state.settings.providers[provider.id])
  const configured = state.auth.filter((item) => item.configured && state.settings.providers[item.providerId]).length
  const fresh = Object.values(state.limits.providers).filter((provider) => !provider.stale).length
  const reset = nearestReset(state)
  return (
    <>
      <section className="hero-panel">
        <div className="hero-copy">
          <div className="eyebrow"><span /> PRIVATE CONTROL SURFACE</div>
          <h2>Your AI allowance,<br /><em>at a glance.</em></h2>
          <p>Ten Linux-ready sources, one local read model. Last-good values stay visible when a provider blinks.</p>
          <button className="text-link" onClick={() => navigate('connection')}>Connect a phone <ArrowUpRight size={16} /></button>
        </div>
        <div className="hero-signal" aria-hidden="true">
          <div className="signal-ring ring-a" />
          <div className="signal-ring ring-b" />
          <div className="signal-center"><Activity size={42} /></div>
          <span className="signal-label label-a">CACHE</span>
          <span className="signal-label label-b">LOCAL</span>
          <span className="signal-label label-c">READ ONLY</span>
        </div>
        <div className="hero-stats">
          <Stat label="Sources ready" value={`${configured}/${enabledProviders.length}`} detail="portable credentials" />
          <Stat label="Fresh signals" value={`${fresh}`} detail="last 5 minutes" />
          <Stat label="Next reset" value={reset ?? '—'} detail="nearest live window" />
        </div>
      </section>

      {state.limits.errors.length > 0 && (
        <section className="notice-stack" aria-label="Provider notices">
          {state.limits.errors.map((item) => (
            <div className="inline-notice" key={item.providerId}>
              <CircleAlert size={16} />
              <strong>{displayName(item.providerId)}</strong>
              <span>{item.message}</span>
            </div>
          ))}
        </section>
      )}

      <section className="section-heading">
        <div><span>LIVE METERS</span><h2>Provider limits</h2></div>
        <p>{enabledProviders.length} sources enabled</p>
      </section>
      <div className="provider-grid">
        {enabledProviders.map((descriptor) => (
          <ProviderCard
            key={descriptor.id}
            descriptor={descriptor}
            {...(state.limits.providers[descriptor.id] ? { provider: state.limits.providers[descriptor.id] } : {})}
            {...(state.auth.find((item) => item.providerId === descriptor.id)
              ? { auth: state.auth.find((item) => item.providerId === descriptor.id) }
              : {})}
            refreshing={state.refreshing}
            refresh={() => void refresh(descriptor.id)}
          />
        ))}
      </div>
    </>
  )
}

function Stat({ label, value, detail }: { label: string; value: string; detail: string }): ReactNode {
  return <div className="stat"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>
}

function ProviderCard({
  descriptor,
  provider,
  auth,
  refreshing,
  refresh
}: {
  descriptor: ProviderDescriptor
  provider?: ProviderLimits | undefined
  auth?: ProviderAuthStatus | undefined
  refreshing: boolean
  refresh: () => void
}): ReactNode {
  const resources = provider
    ? [...Object.entries(provider.resources), ...periodSpendResources(provider.periodSpend)]
    : []
  return (
    <article className={`provider-card ${provider?.stale ? 'stale' : ''}`} style={{ '--provider': descriptor.accent } as React.CSSProperties}>
      <header>
        <div className="provider-monogram">{descriptor.displayName.slice(0, 2).toUpperCase()}</div>
        <div className="provider-title"><h3>{descriptor.displayName}</h3><span>{provider?.plan ?? (auth?.configured ? 'Connected' : 'Needs sign-in')}</span></div>
        <button className="icon-button" aria-label={`Refresh ${descriptor.displayName}`} onClick={refresh} disabled={refreshing}><RefreshCw size={15} /></button>
      </header>
      {resources.length > 0 ? (
        <div className="resource-list">
          {resources.map(([key, resource], index) => <ResourceRow key={key} resourceKey={key} resource={resource} featured={index === 0} />)}
        </div>
      ) : (
        <div className="empty-card">
          <Database size={22} />
          <strong>{auth?.configured ? 'Waiting for a readable quota' : 'No credential discovered'}</strong>
          <span>{auth?.configured ? 'Refresh to retry; cached values will remain.' : descriptor.credentialHint}</span>
        </div>
      )}
      <footer>
        <span className={`fresh-dot ${provider && !provider.stale ? 'live' : ''}`} />
        <span>{provider ? `${provider.stale ? 'Cached' : 'Updated'} ${relativeTime(provider.fetchedAt)}` : 'No snapshot yet'}</span>
        {provider?.stale && <span className="stale-badge">STALE</span>}
      </footer>
    </article>
  )
}

function ResourceRow({ resourceKey, resource, featured }: { resourceKey: string; resource: LimitResource; featured: boolean }): ReactNode {
  const progress = resource.utilization ?? (resource.used !== undefined && resource.limit ? resource.used / resource.limit : null)
  const value = formatResource(resource)
  return (
    <div className={`resource-row ${featured ? 'featured' : ''}`}>
      <div className="resource-label"><span>{resourceLabels[resourceKey] ?? splitWords(resourceKey)}</span>{resource.resetsAt && <small>{resetLabel(resource.resetsAt)}</small>}</div>
      <div className="resource-value"><strong>{value}</strong>{resource.limit !== undefined && resource.unit !== 'percent' && <small>of {formatUnit(resource.limit, resource.unit)}</small>}</div>
      {progress !== null && (
        <div className="meter" aria-label={`${Math.round(progress * 100)} percent used`}>
          <span style={{ width: `${clamp(progress * 100, 0, 100)}%` }} />
        </div>
      )}
    </div>
  )
}

function ProvidersView({
  state,
  refresh,
  setState,
  update,
  reportError
}: {
  state: DashboardState
  refresh: (id?: ProviderId) => Promise<void>
  setState: (state: DashboardState) => void
  update: (patch: SettingsPatch) => Promise<void>
  reportError: ErrorReporter
}): ReactNode {
  return (
    <div className="settings-layout">
      <section className="settings-intro">
        <div className="intro-icon"><KeyRound /></div>
        <span>PORTABLE AUTH</span>
        <h2>Use what is already on this Linux machine.</h2>
        <p>Credentials stay in their owning store. Supported OAuth token fields may be safely renewed while unrelated fields are preserved. OpenRouter and Z.ai keys use Electron safeStorage backed by Secret Service.</p>
      </section>
      <section className="settings-stack">
        {!state.secretCapability.secure && (
          <SecurityBanner title="Secret Service unavailable" text={state.secretCapability.message} />
        )}
        {PROVIDERS.map((provider) => {
          const auth = state.auth.find((item) => item.providerId === provider.id)!
          return (
            <ProviderSetting
              key={provider.id}
              descriptor={provider}
              auth={auth}
              enabled={state.settings.providers[provider.id]}
              secure={state.secretCapability.secure}
              setEnabled={(enabled) => void update({ providers: { [provider.id]: enabled } })}
              refresh={() => void refresh(provider.id)}
              setState={setState}
              reportError={reportError}
            />
          )
        })}
      </section>
    </div>
  )
}

function ProviderSetting({
  descriptor,
  auth,
  enabled,
  secure,
  setEnabled,
  refresh,
  setState,
  reportError
}: {
  descriptor: ProviderDescriptor
  auth: ProviderAuthStatus
  enabled: boolean
  secure: boolean
  setEnabled: (enabled: boolean) => void
  refresh: () => void
  setState: (state: DashboardState) => void
  reportError: ErrorReporter
}): ReactNode {
  const [expanded, setExpanded] = useState(descriptor.credentialMode === 'secret' && !auth.configured)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const providerId = descriptor.id
    if (providerId !== 'openrouter' && providerId !== 'zai') return
    setBusy(true)
    try {
      const result = await runSafeAction(
        () => window.pulsequota.setProviderSecret(providerId, secret),
        'Could not save the provider secret.',
        reportError
      )
      if (result.ok) {
        setState(result.value)
        setSecret('')
        setExpanded(false)
      }
    } finally {
      setBusy(false)
    }
  }
  const remove = async (): Promise<void> => {
    const providerId = descriptor.id
    if (providerId !== 'openrouter' && providerId !== 'zai') return
    setBusy(true)
    try {
      const result = await runSafeAction(
        () => window.pulsequota.deleteProviderSecret(providerId),
        'Could not remove the provider secret.',
        reportError
      )
      if (result.ok) setState(result.value)
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="setting-card" style={{ '--provider': descriptor.accent } as React.CSSProperties}>
      <div className="setting-card-main">
        <div className="provider-monogram">{descriptor.displayName.slice(0, 2).toUpperCase()}</div>
        <div className="setting-copy">
          <div><h3>{descriptor.displayName}</h3><span className={`status-pill ${auth.configured ? 'good' : ''}`}>{auth.configured ? <Check size={12} /> : <CircleAlert size={12} />}{auth.configured ? 'Ready' : 'Not found'}</span></div>
          <p>{auth.configured ? `${auth.detail} ${auth.source ?? ''}` : descriptor.credentialHint}</p>
        </div>
        <button className="icon-button" aria-label={`Refresh ${descriptor.displayName}`} onClick={refresh}><RefreshCw size={15} /></button>
        {descriptor.credentialMode === 'secret' && <button className="secondary-button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Close' : auth.configured ? 'Replace key' : 'Add key'}</button>}
        <Toggle checked={enabled} onChange={setEnabled} label={`Enable ${descriptor.displayName}`} />
      </div>
      {expanded && descriptor.credentialMode === 'secret' && (
        <form className="secret-form" onSubmit={(event) => void save(event)}>
          <div><label htmlFor={`secret-${descriptor.id}`}>{descriptor.displayName} API key</label><small>{secure ? 'Encrypted at rest via Secret Service.' : 'Session-only until Secret Service is available.'}</small></div>
          <input id={`secret-${descriptor.id}`} type="password" autoComplete="off" spellCheck={false} value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="Paste key — it will never be displayed again" />
          <button className="primary-button" disabled={!secret.trim() || busy}>{busy ? <LoaderCircle className="spin" size={15} /> : <LockKeyhole size={15} />} Save securely</button>
          {auth.sourceKind === 'encrypted-store' && <button type="button" className="danger-button" onClick={() => void remove()} disabled={busy}><Trash2 size={15} /> Remove</button>}
        </form>
      )}
    </article>
  )
}

function ConnectionView({ state, update, reportError }: { state: DashboardState; update: (patch: SettingsPatch) => Promise<void>; reportError: ErrorReporter }): ReactNode {
  const [draft, setDraft] = useState(state.settings.bridge)
  const [token, setToken] = useState<string | null>(null)
  const [showToken, setShowToken] = useState(false)
  const [copied, setCopied] = useState(false)
  const [endpointCopied, setEndpointCopied] = useState<string | null>(null)
  const [tokenBusy, setTokenBusy] = useState(false)
  const [endpointBusy, setEndpointBusy] = useState<string | null>(null)

  useEffect(() => setDraft(state.settings.bridge), [
    state.settings.bridge.enabled,
    state.settings.bridge.lanEnabled,
    state.settings.bridge.bindAddress,
    state.settings.bridge.port,
    state.settings.bridge.rateLimitPerMinute
  ])
  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    await update({ bridge: draft })
  }
  const reveal = async (): Promise<void> => {
    setTokenBusy(true)
    try {
      const result = await runSafeAction(
        () => window.pulsequota.revealBridgeToken(),
        'Could not reveal the bridge token.',
        reportError
      )
      if (result.ok) {
        setToken(result.value)
        setShowToken(true)
      }
    } finally {
      setTokenBusy(false)
    }
  }
  const copy = async (): Promise<void> => {
    setCopied(false)
    setTokenBusy(true)
    try {
      const result = await runSafeAction(async () => {
        const value = token ?? await window.pulsequota.revealBridgeToken()
        await window.pulsequota.copyText(value)
        return value
      }, 'Could not copy the bridge token.', reportError)
      if (result.ok) {
        setToken(result.value)
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1500)
      }
    } finally {
      setTokenBusy(false)
    }
  }
  const rotate = async (): Promise<void> => {
    setTokenBusy(true)
    try {
      const result = await runSafeAction(
        () => window.pulsequota.rotateBridgeToken(),
        'Could not rotate the bridge token.',
        reportError
      )
      if (result.ok) {
        setToken(result.value)
        setShowToken(true)
      }
    } finally {
      setTokenBusy(false)
    }
  }
  const endpoints = bridgeEndpointURLs(state.bridge)
  const copyEndpoint = async (endpoint: string): Promise<void> => {
    setEndpointCopied(null)
    setEndpointBusy(endpoint)
    try {
      const result = await runSafeAction(
        () => window.pulsequota.copyText(endpoint),
        'Could not copy the bridge endpoint.',
        reportError
      )
      if (result.ok) {
        setEndpointCopied(endpoint)
        window.setTimeout(() => setEndpointCopied((current) => current === endpoint ? null : current), 1500)
      }
    } finally {
      setEndpointBusy((current) => current === endpoint ? null : current)
    }
  }

  return (
    <div className="connection-grid">
      <section className="connection-visual">
        <div className="device desktop-device"><PanelLeft size={38} /><span>THIS DESKTOP</span></div>
        <div className={`connection-line ${state.bridge.running ? 'live' : ''}`}><span /><Wifi size={20} /><span /></div>
        <div className="device phone-device"><Smartphone size={38} /><span>YOUR PHONE</span></div>
        <div className="endpoint-card">
          <span>{endpoints.length === 1 ? 'READ-ONLY ENDPOINT' : 'READ-ONLY ENDPOINTS'}</span>
          {endpoints.length > 0 ? (
            <div className="endpoint-list" role="list" aria-label="Detected bridge endpoints">
              {endpoints.map((endpoint, index) => (
                <div className="endpoint-value" role="listitem" key={endpoint}>
                  <code title={endpoint}>{endpoint}</code>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={endpointBusy === endpoint
                      ? `Copying bridge endpoint ${index + 1}: ${endpoint}`
                      : endpointCopied === endpoint
                        ? `Copied bridge endpoint ${index + 1}: ${endpoint}`
                        : `Copy bridge endpoint ${index + 1}: ${endpoint}`}
                    title={`Copy ${endpoint}`}
                    onClick={() => void copyEndpoint(endpoint)}
                    disabled={endpointBusy !== null}
                  >
                    {endpointBusy === endpoint
                      ? <LoaderCircle className="spin" size={15} />
                      : endpointCopied === endpoint
                        ? <Check size={15} />
                        : <Copy size={15} />}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="endpoint-empty">{state.bridge.running ? 'No private LAN address detected' : 'Service is disabled'}</div>
          )}
          <small>{state.bridge.error ?? (state.bridge.requiresAuthentication ? `Authorization: Bearer ••••••••${state.bridge.urls.length > 1 ? ` · ${state.bridge.urls.length} private addresses detected` : ''}` : 'Reachable only from this computer')}</small>
        </div>
      </section>
      <section className="connection-settings">
        <div className="setting-section-title"><Network size={20} /><div><span>LOCAL API</span><h2>Bridge controls</h2></div></div>
        <form className="control-form" onSubmit={(event) => void save(event)}>
          <ControlRow title="Run local API" description="Serve the normalized /v1/limits contract."><Toggle checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} label="Run local API" /></ControlRow>
          <ControlRow title="Allow LAN devices" description="Opt in to phone access. Authentication becomes mandatory."><Toggle checked={draft.lanEnabled} onChange={(lanEnabled) => setDraft({ ...draft, lanEnabled, bindAddress: lanEnabled ? '0.0.0.0' : '127.0.0.1' })} label="Allow LAN devices" /></ControlRow>
          {draft.lanEnabled && (
            <SecurityBanner title="Treat this like a private key" text="LAN mode exposes usage metadata to your network. Every route, including health checks, requires the random bearer token. Use a trusted home network; never forward this port to the internet." />
          )}
          <div className="field-grid">
            <label><span>Bind address</span><input value={draft.lanEnabled ? draft.bindAddress : '127.0.0.1'} disabled={!draft.lanEnabled} onChange={(event) => setDraft({ ...draft, bindAddress: event.target.value })} /></label>
            <label><span>Port</span><input type="number" min={1024} max={65535} value={draft.port} onChange={(event) => setDraft({ ...draft, port: Number(event.target.value) })} /></label>
            <label><span>Requests / minute / client</span><input type="number" min={5} max={600} value={draft.rateLimitPerMinute} onChange={(event) => setDraft({ ...draft, rateLimitPerMinute: Number(event.target.value) })} /></label>
          </div>
          {draft.lanEnabled && (
            <div className="token-panel">
              <div><span>BEARER TOKEN</span><code>{showToken && token ? token : '••••••••••••••••••••••••••••••••'}</code></div>
              <button type="button" className="icon-button" aria-label={showToken ? 'Hide bridge token' : 'Reveal bridge token'} title={showToken ? 'Hide bridge token' : 'Reveal bridge token'} onClick={() => showToken ? setShowToken(false) : void reveal()} disabled={tokenBusy}>{tokenBusy ? <LoaderCircle className="spin" size={16} /> : showToken ? <EyeOff size={16} /> : <Eye size={16} />}</button>
              <button type="button" className="secondary-button" onClick={() => void copy()} disabled={tokenBusy}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy'}</button>
              <button type="button" className="secondary-button" onClick={() => void rotate()} disabled={tokenBusy}><RotateCcw size={15} />Rotate</button>
            </div>
          )}
          <button className="primary-button save-bridge"><ShieldCheck size={16} /> Apply bridge settings</button>
        </form>
      </section>
    </div>
  )
}

function SettingsView({ state, update, reportError }: { state: DashboardState; update: (patch: SettingsPatch) => Promise<void>; reportError: ErrorReporter }): ReactNode {
  return (
    <div className="settings-page">
      <section className="settings-column">
        <div className="setting-section-title"><Settings2 size={20} /><div><span>DESKTOP</span><h2>App behavior</h2></div></div>
        <div className="setting-group">
          <ControlRow title="Launch at login" description="Start quietly in the Wayland tray."><Toggle checked={state.settings.launchAtLogin} onChange={(launchAtLogin) => void update({ launchAtLogin })} label="Launch at login" /></ControlRow>
          <ControlRow title="Start minimized" description="Keep the window hidden until the tray is opened."><Toggle checked={state.settings.startMinimized} onChange={(startMinimized) => void update({ startMinimized })} label="Start minimized" /></ControlRow>
          <ControlRow title="Refresh cadence" description="Last-good data remains visible between refreshes.">
            <select value={state.settings.refreshSeconds} onChange={(event) => void update({ refreshSeconds: Number(event.target.value) })}>
              <option value={60}>Every minute</option><option value={300}>Every 5 minutes</option><option value={900}>Every 15 minutes</option><option value={1800}>Every 30 minutes</option>
            </select>
          </ControlRow>
        </div>
      </section>
      <section className="settings-column">
        <div className="setting-section-title"><Activity size={20} /><div><span>APPEARANCE</span><h2>Surface</h2></div></div>
        <div className="theme-picker">
          {(['system', 'dark', 'light'] as const).map((theme) => (
            <button key={theme} className={state.settings.theme === theme ? 'active' : ''} onClick={() => void update({ theme })}>
              <span className={`theme-swatch ${theme}`}><i /><i /><i /></span>
              <strong>{theme === 'system' ? 'Follow desktop' : `${theme[0]!.toUpperCase()}${theme.slice(1)}`}</strong>
              {state.settings.theme === theme && <Check size={15} />}
            </button>
          ))}
        </div>
      </section>
      <section className="about-card">
        <div className="brand-mark large"><Activity size={27} /></div>
        <div><span>VERSION {state.version}</span><h2>PulseQuota Wayland</h2><p>An unofficial, independently branded MIT fork inspired by the architecture and provider research of Robin Ebers’ OpenUsage. Not affiliated with or endorsed by the original project.</p></div>
        <button className="secondary-button" onClick={() => void runSafeAction(
          () => window.pulsequota.openExternal('https://github.com/robinebers/openusage'),
          'Could not open the external link.',
          reportError
        )}>View upstream <ArrowUpRight size={15} /></button>
      </section>
    </div>
  )
}

function ControlRow({ title, description, children }: { title: string; description: string; children: ReactNode }): ReactNode {
  return <div className="control-row"><div><strong>{title}</strong><p>{description}</p></div>{children}</div>
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }): ReactNode {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`toggle ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}><span /></button>
}

function SecurityBanner({ title, text }: { title: string; text: string }): ReactNode {
  return <div className="security-banner"><LockKeyhole size={20} /><div><strong>{title}</strong><p>{text}</p></div></div>
}

function nearestReset(state: DashboardState): string | null {
  const times = Object.values(state.limits.providers).flatMap((provider) =>
    Object.values(provider.resources).map((resource) => resource.resetsAt).filter((value): value is string => Boolean(value)))
    .map((value) => new Date(value).getTime())
    .filter((value) => value > Date.now())
  if (times.length === 0) return null
  return countdown(Math.min(...times) - Date.now())
}

function resetLabel(iso: string): string {
  const delta = new Date(iso).getTime() - Date.now()
  return delta <= 0 ? 'reset due' : `resets in ${countdown(delta)}`
}

function countdown(milliseconds: number): string {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000))
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

function formatResource(resource: LimitResource): string {
  if (resource.kind === 'balance' && resource.available !== undefined) return formatUnit(resource.available, resource.unit)
  if (resource.used === undefined) return '—'
  if (resource.unit === 'percent') return `${Math.round(resource.used)}%`
  return formatUnit(resource.used, resource.unit)
}

function periodSpendResources(value: unknown): Array<[string, LimitResource]> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
  return Object.entries(value)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0)
    .map(([key, used]) => [key, { kind: 'consumption', unit: 'usd', used }] as [string, LimitResource])
}

function formatUnit(value: number, unit: string): string {
  if (unit === 'usd') return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value)
  if (unit === 'percent') return `${Math.round(value)}%`
  const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1, notation: value >= 10_000 ? 'compact' : 'standard' }).format(value)
  const label = unit === 'count' ? '' : unit === 'requests' ? ' requests' : ` ${unit}`
  return `${formatted}${label}`
}

function relativeTime(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  return `${Math.floor(seconds / 3600)}h ago`
}

function displayName(id: string): string {
  return PROVIDERS.find((provider) => provider.id === id)?.displayName ?? splitWords(id)
}

function splitWords(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/^./, (character) => character.toUpperCase())
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value))
}
