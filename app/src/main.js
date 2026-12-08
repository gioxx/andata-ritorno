import { initSplash, revealApp } from './ui/splash.js';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import './styles.css';
import { openDb, setVersionChangeHandler, onMembershipElsewhere } from './db.js';
import { getFamily } from './sync/family.js';
import { createApi } from './sync/api.js';
import { initSync, syncNow, subscribeSync, isProgressOnly, seedSyncStatus } from './sync/engine.js';
import { enableSyncLine, initPullToRefresh, scheduleSyncLinePatch, noteManualSync, setBannerTap } from './ui/syncLine.js';
import { store, load, subscribe, addTab } from './store.js';
import { renderApp, hooks } from './ui/render.js';
import { renderWelcome } from './ui/welcome.js';
import { initTabs } from './ui/tabs.js';
import { initCategories } from './ui/categories.js';
import { reportError } from './ui/dialogs.js';
import { watchClipboard } from './ui/clipboard.js';
import { initAddFlow } from './ui/add.js';
import { initViewer } from './ui/viewer.js';
import { initMenu, runExport } from './ui/menu.js';
import { initFamilyUi, familyHooks } from './ui/familyDialogs.js';
import { renderUnlockPage, landOn } from './ui/pages.js';
import { routeOf } from './routes.js';
import { currentPlatform, isStandalone, isNative } from './platform.js';
import { desktopGate } from './ui/desktop.js';
import { initIosBanner } from './ui/iosBanner.js';
import { registerSW } from 'virtual:pwa-register';
import { initUpdateToast } from './ui/updateToast.js';
import { initSheets } from './ui/sheet.js';
import { initInstall } from './install.js';
import { initInstallStrip } from './ui/installStrip.js';
import { initStatsNotice } from './ui/statsNotice.js';
import { maybePing } from './stats.js';
import { VERSION } from './ui/about.js';
import { t, onLangChange } from './i18n.js';

// The native app ships its files in the package and updates through the store: no service worker there.
if (isNative()) {
  // Back button, system bar icons: loaded only inside the app.
  import('./native.js').then((m) => m.initNative()).catch(reportError);
} else {
  // A waiting version is announced, never applied by surprise; ignored, it applies on the next full reopen.
  initUpdateToast((handlers) => registerSW(handlers));
  initInstall(); // the browser may fire beforeinstallprompt before the UI is ready
}
// How often an open app looks for the family's changes by itself.
const POLL_MS = 60 * 1000;
initSheets(); // dialogs are bottom sheets on phones: drag them down to close
initSplash(); // store app: the launch splash stays until the first screen is drawn
const root = document.getElementById('app');
const route = routeOf(location.pathname, location.hash, location.search);
// iOS Safari outside the installed app: its storage is not the app's.
const inSafari = currentPlatform() === 'ios' && !isStandalone();
if (route.page === 'unlock') {
  // The payment success page: shows the code only, the app itself does not start here. The session
  // id leaves the address bar (and the history) at once: whoever has it can read the code.
  history.replaceState(null, '', '/unlock');
  await renderUnlockPage(root, { api: createApi(), sessionId: route.sessionId, inSafari });
} else {
  // The fragment carries a key or a token: off the address bar first, then the iOS hand-off.
  await landOn(root, route, { inSafari });
  await desktopGate(root);
  await startApp();
}
revealApp();

async function startApp() {
  // Ask the browser not to evict our data; never throws, the answer is not needed.
  function persist() {
    try { navigator.storage?.persist?.().catch(() => {}) } catch { /* unsupported */ }
  }

  // `force` = redraw even the welcome screen (language change); it keeps the typed name.
  function draw(force = false) {
    if (store.tabs.length) renderApp(root, store);
    else if (force || !root.querySelector('.welcome')) { // draw once: a redraw would drop focus while typing
      renderWelcome(root, {
        onCreate: (name) => { persist(); addTab(name).catch(reportError) },
        onImport: (file) => { persist(); Promise.resolve(hooks.onImportFile(file)).catch(reportError) },
        onInvite: () => { persist(); Promise.resolve(familyHooks.onJoinInvite()).catch(reportError) },
        onRestore: () => { persist(); Promise.resolve(familyHooks.onRestore()).catch(reportError) },
        onHaveCode: () => { persist(); Promise.resolve(familyHooks.onHaveCode()).catch(reportError) },
      })
    }
  }

  // IndexedDB can be blocked (private mode, site data disabled): say so instead of a blank page.
  const storageScreen = (body) => {
    root.innerHTML = `<div class="welcome">
      <h1>${t('main.storageFailed.title')}</h1>
      <p>${body}</p>
    </div>`;
  };
  let db = null;
  let blocked = false;
  try {
    // An older A/R tab holding the DB open keeps the upgrade waiting: ask the user to close it.
    db = await openDb(undefined, { onBlocked: () => { blocked = true; storageScreen(t('main.blocked.body')) } });
    // The other tab closed after all: drop the message (the welcome screen draws only into an empty root).
    if (blocked) root.textContent = '';
    // A newer tab wants to upgrade the DB: our connection is closed, so reload onto the new code.
    setVersionChangeHandler(() => location.reload());
    // Another tab created, joined or left a family: show the new membership here too.
    onMembershipElsewhere(() => location.reload());
  } catch {
    storageScreen(t('main.storageFailed.body'));
  }
  if (db) {
    subscribe(() => draw());
    onLangChange(() => draw(true)); // dialogs rebuild themselves lazily
    await seedSyncStatus(db); // before the first draw: no backup nag flashing on a family device
    await load(db);
    revealApp(); // the first screen is drawn: the launch splash can go
    // Banner steps move to the welcome screen once dismissed: force a redraw (it keeps the typed name).
    initIosBanner({ onDismiss: () => draw(true) });
    initInstallStrip();
    watchClipboard(draw);
    initAddFlow();
    initTabs();
    initCategories();
    initViewer();
    initMenu(db);
    // Only a device in a family touches the network, and only after the first render.
    const api = createApi({ getToken: async () => (await getFamily(db))?.token });
    let inFamily = false; // keyed on membership, not on sync state: a removed phone still is in a family
    let wired = false;
    // Also called from the menu right after a family is created (no reload needed).
    const startSync = async () => {
      inFamily = true;
      enableSyncLine(true);
      hooks.onSyncLine = () => syncNow('line');
      setBannerTap(() => { noteManualSync(); syncNow('line') });
      await initSync({ db, api });
      if (!wired) {
        wired = true;
        subscribeSync((_s, patch) => {
          // A counter tick repaints the status bar only (throttled), never the whole screen.
          if (isProgressOnly(patch)) return scheduleSyncLinePatch(root);
          document.documentElement.classList.toggle('in-family', inFamily);
          draw();
        });
        initPullToRefresh(document.scrollingElement ?? document.documentElement, () => { noteManualSync(); return syncNow('pull') });
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow('visible'); });
        // While the app is on screen, another phone's changes show up within POLL_MS on their own.
        setInterval(() => { if (inFamily && document.visibilityState === 'visible' && navigator.onLine !== false) syncNow('poll'); }, POLL_MS);
      }
      draw();
      syncNow('start');
    };
    // The engine stays up but idle: with no family its run resets the status and touches nothing.
    const stopSync = () => { inFamily = false; hooks.onSyncLine = () => {}; setBannerTap(() => {}); syncNow('menu'); draw(); };
    initFamilyUi({ db, api, onEntered: startSync, onLeft: stopSync, onExport: () => runExport() });
    if (await getFamily(db)) await startSync();
    // Opened from an invite or a licence link: its screen goes over the app (or the welcome screen).
    // Anonymous weekly count (issue #35): only without a family, only after the one-time notice.
    // Never in the way: a failed storage read just means no notice and no ping this time.
    const alone = async () => { const f = await getFamily(db); return !f || !!f.removed };
    const ping = () => alone().then((ok) => maybePing({ version: VERSION, items: store.items, inFamily: !ok })).catch(() => false);
    const check = initStatsNotice({ shouldShow: async () => store.items.length > 0 && await alone(), onAnswered: ping });
    const checkNotice = () => { check().catch(() => {}) };
    hooks.onStatsChange = () => { checkNotice(); ping() };
    subscribe(checkNotice);
    checkNotice();
    setTimeout(ping, 5000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ping() });
    if (route.page === 'join') familyHooks.onJoinInvite(route.invite).catch(reportError);
    if (route.page === 'licence') familyHooks.onLicence(route.linkToken).catch(reportError);
    // Store app: an invite or licence link tapped elsewhere opens the app (App Links / Universal
    // Links) and goes to the same screen as on the web. Some systems report the launch link twice.
    if (isNative()) {
      // The Android APK from GitHub Releases updates itself (the Play and App Store builds have no
      // ArUpdate plugin): a newer build is announced with the web app's notice.
      const updater = globalThis.Capacitor.isPluginAvailable('ArUpdate')
        ? Promise.all([import('@capacitor/core'), import('./ui/appUpdate.js')])
          .then(([core, m]) => m.initAppUpdate({ plugin: core.registerPlugin('ArUpdate'), toast: initUpdateToast }))
          .catch(() => null)
        : Promise.resolve(null);
      // An app version the server no longer serves asks to update, and stops there.
      import('./ui/storeUpdate.js').then(async (m) => {
        const { update, url } = await m.needsUpdate({ platform: globalThis.Capacitor.getPlatform(), version: VERSION });
        if (!update) return;
        const direct = await updater;
        m.showUpdateWall(direct ? null : url, direct ? (say) => direct.installNow(say) : undefined);
      }).catch(() => {});
      let last = '';
      import('./native.js').then((m) => m.onAppLink((url) => {
        if (url === last) return;
        last = url;
        let r;
        try { const u = new URL(url); r = routeOf(u.pathname, u.hash, u.search) } catch { return }
        if (r.page === 'join') familyHooks.onJoinInvite(r.invite).catch(reportError);
        if (r.page === 'licence') familyHooks.onLicence(r.linkToken).catch(reportError);
      })).catch(reportError);
    }
  }
}
