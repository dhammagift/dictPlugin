let isEnabled = false;

// Определяем API браузера (Chrome или Edge)
const browserAPI = self.chrome || self.browser;

// Загружаем сохраненное состояние расширения из хранилища
// Off by default, as in Chrome and Firefox: a lookup popup on every click anywhere is not wanted.
// Right-click > Dhamma.gift always works; the toolbar button or the hotkey turns click-lookup on.
browserAPI.storage.local.get(['isEnabled'], (result) => {
  isEnabled = result.isEnabled === true;
  updateIcon();
});

// One failing item must not abort the rest: Safari may reject a context it doesn't support
// (e.g. 'action'), and the selection items below are the ones that matter.
function createMenu(props) {
  try {
    browserAPI.contextMenus.create(props, () => void browserAPI.runtime.lastError);
  } catch (e) {
    console.warn('contextMenus.create failed', props.id, e);
  }
}

// The browser forgets the icon and the badge when it closes. Listening here starts this script with the browser, and
// loading the state (above) paints them again.
browserAPI.runtime.onStartup.addListener(() => {});

// Добавляем создание контекстных меню при установке/обновлении расширения
browserAPI.runtime.onInstalled.addListener((details) => {
  // Удаляем все существующие меню, чтобы избежать дублирования при обновлении
  browserAPI.contextMenus.removeAll(() => {
    // Пункт меню для выделенного текста
    createMenu({
      id: "translateSelection",
      title: "Dhamma.gift",
      contexts: ["selection"]
    });

    // Word-aware grammar parse, same URL pattern as paliLookup.js on the site
    createMenu({
      id: "explainGrammarSelection",
      title: "Explain grammar (DharmaMitra)",
      contexts: ["selection"]
    });

    // 'action' для меню кнопки расширения
    createMenu({ id: "openDhammaGiftMain", title: "Dhamma.gift", contexts: ["action"] });
    createMenu({ id: "openDict", title: "Dict.Dhamma.Gift", contexts: ["action"] });
    createMenu({ id: "openAkshara", title: "Aksharamukha.com", contexts: ["action"] });
    createMenu({ id: "openMitra", title: "DharmaMitra.org", contexts: ["action"] });
  });

  // Explicit value on a fresh install only. onInstalled also fires on every extension update and
  // browser update, and resetting there overrode the user's own choice after each release.
  if (details.reason === 'install') {
    browserAPI.storage.local.set({ isEnabled: false });
    isEnabled = false;
  }
  updateIcon();
});

// Обработчик клика по пунктам контекстного меню
browserAPI.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "openDhammaGiftMain") {
    browserAPI.tabs.create({ url: "https://dhamma.gift/" });
  } else if (info.menuItemId === "openDict") {
    browserAPI.tabs.create({ url: "https://dict.dhamma.gift/" });
  } else if (info.menuItemId === "openAkshara") {
    browserAPI.tabs.create({ url: "https://www.aksharamukha.com/converter" });
  } else if (info.menuItemId === "openMitra") {
    browserAPI.tabs.create({ url: "https://dharmamitra.org/translate?target_lang=english-explained" });
  } else if (info.menuItemId === "translateSelection") {
    // Работает всегда, независимо от isEnabled
    const msg = { action: "translate_from_context_menu", text: info.selectionText };
    // Without "allow on all websites" Safari has not loaded content.js on the page; the menu click
    // grants activeTab access, so load it now and ask again.
    Promise.resolve().then(() => browserAPI.tabs.sendMessage(tab.id, msg)).catch(() =>
      browserAPI.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] })
        .then(() => browserAPI.tabs.sendMessage(tab.id, msg))
    ).catch(() => lookupWithoutPage(info.selectionText));
  } else if (info.menuItemId === "explainGrammarSelection") {
    const url = `https://dharmamitra.org/translate?translate_mode=explain-grammar&input_sentence=${encodeURIComponent(info.selectionText || '')}`;
    browserAPI.tabs.create({ url });
  }
});

// The service worker is restarted after ~30 s idle and `isEnabled` starts as the default again, while
// the stored value is read asynchronously. Toggling from memory right after a wake-up (hotkey, icon)
// flipped the default instead of the real state, so the first press often seemed to do nothing.
// Always toggle from storage.
function toggleEnabled(tab) {
  browserAPI.storage.local.get(['isEnabled'], (result) => {
    isEnabled = result.isEnabled !== true;
    browserAPI.storage.local.set({ isEnabled });
    updateExtensionState(tab);
  });
}

// Обработчик клика по значку расширения
browserAPI.action.onClicked.addListener((tab) => {
  toggleEnabled(tab);
});

// Обработчик сообщений (для сброса настроек)
browserAPI.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'reset_extension_state') {
        // Reset = the default: click-lookup off.
        isEnabled = false;
        browserAPI.storage.local.set({ isEnabled: false });
        updateIcon();
    }
    // window.open from a context-menu message has no user gesture, so Safari's popup blocker
    // dropped it and "Dhamma.gift" in the selection menu did nothing. Open the window from here.
    if (request.action === 'open_dictionary_window' && /^https:\/\//i.test(request.url || '')) {
      openDictionaryWindow(request);
    }
    // No chrome.sidePanel equivalent in Safari — 'update_side_panel' is never sent
    // because content.js here has no sidePanelExt/sidePanelRuExt option to trigger it.
});

// One dictionary window, reused, as window.open's named window does for clicks: every right-click lookup left another
// window behind. storage.session, because the background is unloaded between lookups.
async function openDictionaryWindow({ url, width = 500, height = 500, left, top }) {
  const session = browserAPI.storage.session;
  try {
    const { dictTabId } = session ? await session.get('dictTabId') : {};
    if (dictTabId !== undefined) {
      const tab = await browserAPI.tabs.update(dictTabId, { url });
      await browserAPI.windows.update(tab.windowId, { focused: true });
      return;
    }
  } catch (e) { /* the window was closed: open a new one */ }
  let tab;
  try {
    const win = await browserAPI.windows.create({ url, type: 'popup', width, height, left, top });
    tab = win && win.tabs && win.tabs[0];
  } catch (e) {
    tab = await browserAPI.tabs.create({ url });
  }
  if (session && tab) session.set({ dictTabId: tab.id });
}

// Pages no extension script can enter (a PDF from disk, the browser's own pages, the extension store): the background
// opens the dictionary itself.
async function lookupWithoutPage(text) {
  const { dictLang } = await browserAPI.storage.sync.get(['dictLang']);
  openDictionaryWindow({ url: `https://dict.dhamma.gift${dictLang === 'ru' ? '/ru' : ''}/?silent&q=${encodeURIComponent((text || '').trim())}` });
}

// Обработчик горячей клавиши
browserAPI.commands.onCommand.addListener((command) => {
  if (command === 'toggle_extension') {
    browserAPI.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length > 0) {
        toggleEnabled(tabs[0]);
      }
    });
  } else if (command === 'lookup_selection') {
    browserAPI.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs.length > 0) lookupSelectionInTab(tabs[0].id);
    });
  }
});

// The "Look up selection" shortcut: ask the page for its selection. Without "allow on all websites"
// Safari has not loaded content.js: load it (the shortcut grants activeTab), ask again.
function lookupSelectionInTab(tabId) {
  const msg = { action: 'lookup_selection' };
  Promise.resolve(browserAPI.tabs.sendMessage(tabId, msg)).catch(() => {
    Promise.resolve(browserAPI.scripting.executeScript({ target: { tabId }, files: ['content.js'] }))
      .then(() => browserAPI.tabs.sendMessage(tabId, msg))
      .catch((e) => console.warn('Dhamma.gift: could not reach the page', e));
  });
}

// Shortcut currently bound to toggle_extension, e.g. "Ctrl+Shift+L"; "" if unassigned or unsupported.
function getToggleShortcut(callback) {
  try {
    browserAPI.commands.getAll((commands) => {
      // Safari's manifest binds the hotkey to _execute_action (the action click toggles).
      const cmd = (commands || []).find((c) => c.name === 'toggle_extension' || c.name === '_execute_action');
      callback((cmd && cmd.shortcut) || '');
    });
  } catch (e) {
    callback('');
  }
}

// Функция обновления состояния расширения
function updateExtensionState(tab) {
  // Badge first and unconditionally: Safari often leaves tab.url empty (no "tabs" permission,
  // start page), and requiring it left the badge stale, so the toolbar button seemed dead.
  updateIcon();
  if (tab && tab.id) {

    // Send notification to the content script to show the bubble
    // The toast names the hotkey the browser actually assigned (none if the default was taken).
    getToggleShortcut((shortcut) => browserAPI.tabs.sendMessage(tab.id, {
        action: "show_extension_status",
        enabled: isEnabled,
        shortcut
    }).catch(() => {
        // Fail silently if content script is not yet injected
    }));

    if (isEnabled) {
      // Запускаем content.js
      executeScript(tab.id, { files: ['content.js'] });
    } else {
      // Выключаем попап на странице
      executeScript(tab.id, { func: disablePopup });
    }
  }
}

// Функция обновления иконки расширения
function updateIcon() {
  const path = isEnabled
    ? { 16: "icon-16x16.png", 32: "icon-32x32.png" }
    : { 16: "icon_disabled.png", 32: "icon_disabled.png" };
  const action = browserAPI.action;
  // Each call guarded: an API Safari lacks must not abort the toggle that called us.
  const safe = (fn) => { try { const p = fn(); if (p && p.catch) p.catch(() => {}); } catch (e) {} };
  safe(() => action.setIcon({ path }));
  safe(() => action.setBadgeText({ text: isEnabled ? "ON" : "OFF" }));
  if (action.setBadgeBackgroundColor) {
    safe(() => action.setBadgeBackgroundColor({ color: isEnabled ? "#4CAF50" : "#B71C1C" }));
  }
}

// Функция выполнения скрипта (универсальная для Chrome и Edge)
function executeScript(tabId, scriptDetails) {
  if (browserAPI.scripting && browserAPI.scripting.executeScript) {
    // Rejects on pages the extension can't access (start page, other extensions); nothing to do there.
    browserAPI.scripting.executeScript({
      target: { tabId },
      ...scriptDetails
    }).catch(() => {});
  } else {
    if (scriptDetails.files) {
      browserAPI.tabs.executeScript(tabId, { file: scriptDetails.files[0] });
    } else if (scriptDetails.func) {
      browserAPI.tabs.executeScript(tabId, { code: `(${scriptDetails.func.toString()})()` });
    }
  }
}

// Функция отключения попапа (выполняется в контексте страницы)
function disablePopup() {
  const popup = document.querySelector('.popupExt');
  const overlay = document.querySelector('.overlayExt');
  if (popup && overlay) {
    popup.style.display = 'none';
    overlay.style.display = 'none';
  }
}
