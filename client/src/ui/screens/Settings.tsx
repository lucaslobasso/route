// Settings: Account, Trash, View, Server, About. Wide screens and the TV show the section list on
// the left and the section on the right; on a phone the list pushes the section.

import { useEffect, useRef, useState } from 'preact/hooks'
import { REPO_URL } from '../../links'
import { isTizen, isWindowsApp } from '../../platform'
import { BUILD, VERSION } from '../../version'
import { loadDeviceKey, saveDeviceKey } from '../../store'
import { hiddenState, setDeviceKey } from '../../api/route'
import type { HiddenState } from '../../api/types'
import { hiddenSession } from '../../hidden/session'
import { HiddenPin } from '../hidden/HiddenPin'
import type { HiddenPinMode } from '../hidden/HiddenPin'
import { currentDeviceKey } from '../../device-key'
import { deviceKey as shellDeviceKey } from '../transit/src/shell/shell'
import { useApp, useKeys } from '../app'
import type { IconName } from '../components'
import { Button, Choice, Header, Icon, Row, TextField, Toggle, errorText } from '../components'
import { SettingsAccount } from '../settings-account'
import { TvAppPanel } from '../update'
import { useWide } from '../wide'
import { usePullRefresh } from '../transit/src/use-pull-refresh'
import markSvg from '../transit/mark.svg?raw'
import { TrashSection } from './SettingsTrash'

type SectionId = 'account' | 'trash' | 'view' | 'server' | 'about'

const SECTIONS: { id: SectionId; label: string; icon: IconName }[] = [
  { id: 'account', label: 'Account', icon: 'user' },
  { id: 'trash', label: 'Trash', icon: 'trash' },
  { id: 'view', label: 'View', icon: 'layout' },
  { id: 'server', label: 'Server', icon: 'server' },
  { id: 'about', label: 'About', icon: 'info' },
]

/** The TV never writes, so the trash (restore, delete) is not offered there. */
export function sectionsFor(tizen: boolean): typeof SECTIONS {
  return tizen ? SECTIONS.filter((s) => s.id !== 'trash') : SECTIONS
}

/** Device sessions: the transit user picked for the hidden PIN, for this app session only (memory). */
let hiddenUser: string | null = null

export function SettingsScreen(props: { active: boolean }) {
  const app = useApp()
  // Hidden files (docs/api.md "Hidden sources"): the rows show only when the server has hidden roots.
  const [hidden, setHidden] = useState<HiddenState | null>(null)
  const [pinFlow, setPinFlow] = useState<HiddenPinMode | null>(null)
  useEffect(() => { hiddenState().then(setHidden, () => setHidden(null)) }, [app.rev, pinFlow, props.active])
  const startHidden = () => {
    if (!hidden) return
    setPinFlow(hidden.pinSet || hidden.device ? 'unlock' : 'set')
  }
  const unlocked = (token: string, name: string | null) => {
    hiddenUser = name
    setPinFlow(null)
    hiddenSession.start(token).then(() => app.openHidden(), (e) => app.toast(errorText(e)))
  }
  const wide = useWide()
  // Pull to refresh (touch): bumping app.rev reloads the roots, the trash list and the hidden state.
  const phonePage = useRef<HTMLDivElement>(null)
  const panePage = useRef<HTMLDivElement>(null)
  const pullReload = () => {
    app.changed()
    return new Promise<void>((r) => window.setTimeout(r, 700))
  }
  usePullRefresh(phonePage, pullReload, { enabled: props.active && !pinFlow })
  usePullRefresh(panePage, pullReload, { enabled: props.active && !pinFlow })
  const sections = sectionsFor(isTizen)
  const [picked, setPicked] = useState<SectionId | null>(null)
  const current: SectionId | null = wide ? picked || sections[0].id : picked

  // Back from a section returns to the list (phone only; wide shows both).
  useKeys((a) => {
    if (a === 'back' && !wide && picked) {
      setPicked(null)
      return true
    }
    return false
  }, props.active && !wide && !!picked)

  const summary = (id: SectionId): string => {
    switch (id) {
      case 'view': return (app.view.defaultView === 'grid' ? 'Grid' : 'List') + (app.view.showHidden ? ' · hidden shown' : '')
      case 'server': return app.server ? app.server.replace(/^https?:\/\//, '') : 'This page\'s server'
      case 'trash': return 'Restore or delete for good'
      case 'account': return 'Sign-in and users'
      default: return 'Version ' + VERSION
    }
  }

  const list = (
    <div class="settings-list">
      {sections.map((s, i) => (
        <Row key={s.id} first={i === 0} icon={s.icon} label={s.label} sub={summary(s.id)} subClass={s.id === 'server' ? 'no-liga' : undefined}
          current={wide && current === s.id} end={wide ? '' : <Icon name="chevron-right" />} onClick={() => setPicked(s.id)} />
      ))}
      {hidden && hidden.available ? (
        <div class="settings-extra">
          <Row icon="lock" label="Hidden files" sub={hidden.pinSet || hidden.device ? 'Behind your hidden PIN' : 'Set a hidden PIN to open them'}
            end={<Icon name="chevron-right" />} onClick={startHidden} />
          {hidden.pinSet || hidden.device ? <Row icon="pin" label="Change hidden PIN" sub="Separate from your sign-in PIN" onClick={() => setPinFlow('change')} /> : null}
        </div>
      ) : null}
    </div>
  )
  const body = current ? <SectionBody id={current} /> : null
  const title = current ? SECTIONS.filter((s) => s.id === current)[0].label : 'Settings'
  return (
    <div class="tab-screen">
      {!wide && current ? (
        <header class="header">
          <Button class="btn-icon btn-ghost header-back" icon="chevron-left" label="Back to settings" onClick={() => setPicked(null)} />
          <div class="header-title"><h1 class="header-h header-h-sub">{title}</h1></div>
        </header>
      ) : <Header title="Settings" />}
      {wide ? (
        <div class="settings-split">
          <div class="settings-nav" data-vscroll="">{list}</div>
          <div class="settings-pane page settings" data-vscroll="" key={current || ''} ref={panePage}>
            <h2 class="settings-title">{title}</h2>
            {body}
          </div>
        </div>
      ) : (
        <div class="page settings" data-vscroll="" ref={phonePage}>{current ? body : list}</div>
      )}
      {pinFlow && hidden ? (
        <HiddenPin mode={pinFlow} device={hidden.device} name={hiddenUser} onUnlocked={unlocked}
          onChanged={(name) => { hiddenUser = name; setPinFlow(null); app.toast('Hidden PIN changed') }}
          onCancel={() => setPinFlow(null)} />
      ) : null}
    </div>
  )
}

function SectionBody(props: { id: SectionId }) {
  switch (props.id) {
    case 'account': return <SettingsAccount />
    case 'trash': return <TrashSection />
    case 'view': return <ViewSection />
    case 'server': return <ServerSection />
    default: return <AboutSection />
  }
}

function ViewSection() {
  const { view, setView } = useApp()
  return (
    <div>
      <Choice first label="Default view" value={view.defaultView} options={[{ value: 'list', label: 'List' }, { value: 'grid', label: 'Grid' }]}
        onChange={(v) => setView({ ...view, defaultView: v })} />
      <Row label="Show hidden files" sub="Names starting with a dot, in folders without their own setting" end={<Toggle on={view.showHidden} />}
        onClick={() => setView({ ...view, showHidden: !view.showHidden })} />
      <Choice label="Thumbnail size" value={view.thumbSize} options={[{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }]}
        onChange={(v) => setView({ ...view, thumbSize: v })} />
      <p class="hint">Each folder also remembers its own view and sort order.</p>
    </div>
  )
}

function ServerSection() {
  const { server, setServer, toast } = useApp()
  const [address, setAddress] = useState(server)
  const [key, setKey] = useState(loadDeviceKey() || '')
  const useServer = () => {
    if (address.trim()) setServer(address)
  }
  const saveKey = () => {
    saveDeviceKey(key.trim() || null)
    setDeviceKey(currentDeviceKey())
    toast(key.trim() ? 'Device key saved' : 'Device key removed')
  }
  return (
    <div>
      <p class="hint">
        {server ? <span>Connected to <span class="no-liga">{server}</span></span> : 'Using the server this page came from'}
      </p>
      {!isWindowsApp ? (
        <div class="toolbar">
          <TextField class="no-liga" value={address} onInput={setAddress} onSubmit={useServer} placeholder="192.168.1.20:7338" type="url" icon="server" first />
          <Button primary onClick={useServer}>Use this server</Button>
          {server && !isTizen ? <Button onClick={() => setServer(null)}>Use this page's server</Button> : null}
        </div>
      ) : <p class="hint">The Windows app's server is set next to the app.</p>}
      {(isTizen || isWindowsApp) && !shellDeviceKey() ? (
        <div>
          <h3 class="sheet-section">Device key</h3>
          <p class="hint">Installed apps skip the PIN with the server's device key.</p>
          <div class="toolbar">
            <TextField class="no-liga" value={key} onInput={setKey} onSubmit={saveKey} placeholder="TRANSIT_DEVICE_KEY" icon="pin" />
            <Button onClick={saveKey}>Save</Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function AboutSection() {
  const { toast } = useApp()
  const open = (url: string) => {
    if (isTizen) toast(url)
    else window.open(url, '_blank')
  }
  return (
    <div class="about">
      <div class="about-head">
        <span class="about-mark" aria-hidden="true" dangerouslySetInnerHTML={{ __html: markSvg }} />
        <div>
          <div class="about-name">Route</div>
          <div class="about-sub">Your files, from your own server</div>
        </div>
      </div>
      <Row first label="Version" end={<span class="tnum">{VERSION}</span>} onClick={() => toast('Route ' + VERSION + ' (' + BUILD + ')')} />
      <Row label="Build" end={<span class="tnum no-liga">{BUILD}</span>} onClick={() => toast('Build ' + BUILD)} />
      <TvAppPanel noServerText="Set the Route server address under Server to get updates." />
      <h3 class="sheet-section">Source code</h3>
      <Row icon="external-link" label="GitHub" sub={REPO_URL} subClass="no-liga" onClick={() => open(REPO_URL)} />
      <h3 class="sheet-section">Licences</h3>
      <Row label="Fira Code" sub="The interface font · github.com/tonsky/FiraCode" subClass="no-liga" end="SIL OFL 1.1" onClick={() => open('https://github.com/tonsky/FiraCode')} />
      <Row label="Preact" sub="UI library · github.com/preactjs/preact" subClass="no-liga" end="MIT" onClick={() => open('https://github.com/preactjs/preact')} />
      <Row label="FFmpeg" sub="Thumbnails, probing, streaming · ffmpeg.org" subClass="no-liga" end="LGPL / GPL" onClick={() => open('https://ffmpeg.org')} />
    </div>
  )
}
