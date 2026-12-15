import { generateOtp, importOtpKey, normalizeAccountRecord, normalizeSecret, parseOtpUri, timeWindow } from './otp.mjs';
import { readQr, renderAccountQr } from './qr.mjs';
import { setupBackupDialog } from './backup-ui.mjs';
import { getAccounts, saveAccounts, removeAccount, createAccountId } from './storage.mjs';

const byId = (id) => document.getElementById(id);
const prefix = 'account:';
const colors = ['violet', 'blue', 'green'];
const entries = new Map();
const unreadableAccounts = new Set();
const rows = byId('rows');
const status = byId('status');
const editor = byId('editor');
const confirmation = byId('confirm');
const form = byId('add-form');
const modes = [...editor.querySelectorAll('[data-mode]')];
const image = byId('image');
const save = byId('save');
const remove = byId('delete');
const closeButtons = document.querySelectorAll('[data-close]');
let mode;
let qrAccount;
let scanRevision = 0;
let pendingDelete;
let statusTimer;

function showMessage(element, message = '') {
  element.textContent = message;
  element.hidden = !message;
}

function notify(message, temporary = true) {
  clearTimeout(statusTimer);
  showMessage(status, message);
  if (temporary) statusTimer = setTimeout(() => showMessage(status), 2800);
}

function openDialog(dialog) {
  dialog.showModal();
  document.body.classList.add('dialog-open');
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) document.body.classList.remove('dialog-open');
  });
}

function setBusy(dialog, busy) {
  dialog.querySelectorAll('button').forEach((button) => { button.disabled = busy; });
  if (dialog === editor) {
    form.querySelectorAll('input').forEach((input) => { input.disabled = busy; });
    save.disabled = busy || (mode === 'qr' && !qrAccount);
  }
}

const accountQrDialog = byId('account-qr-dialog');
const accountQrPreview = byId('account-qr-preview');
const accountQrError = byId('account-qr-error');
const accountQrReveal = byId('account-qr-reveal');
let qrEntry;
let qrPreviewRevision = 0;
let qrHideTimer;

function clearQrPreview() {
  qrPreviewRevision += 1;
  clearTimeout(qrHideTimer);
  const canvas = accountQrPreview.firstElementChild;
  if (canvas) canvas.width = canvas.height = 0;
  accountQrPreview.replaceChildren();
  accountQrReveal.disabled = false;
  accountQrReveal.textContent = '确认显示（30 秒）';
  showMessage(accountQrError);
}

function openAccountQr(entry, description) {
  clearQrPreview();
  qrEntry = entry;
  byId('account-qr-name').textContent = description;
  openDialog(accountQrDialog);
  accountQrReveal.click();
}

accountQrReveal.addEventListener('click', async () => {
  if (accountQrPreview.firstElementChild) {
    clearQrPreview();
    return;
  }
  const entry = qrEntry;
  if (!entry || entries.get(entry.id) !== entry || !accountQrDialog.open || document.hidden) return;
  const revision = ++qrPreviewRevision;
  const isCurrent = () => revision === qrPreviewRevision && accountQrDialog.open &&
    !document.hidden && entries.get(entry.id) === entry;
  accountQrReveal.disabled = true;
  showMessage(accountQrError);
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '用于验证器导入的账号二维码');
  try {
    await renderAccountQr(canvas, entry.record);
    if (!isCurrent()) {
      canvas.width = canvas.height = 0;
      return;
    }
    accountQrPreview.replaceChildren(canvas);
    accountQrReveal.textContent = '隐藏二维码';
    qrHideTimer = setTimeout(clearQrPreview, 30000);
  } catch {
    canvas.width = canvas.height = 0;
    if (isCurrent()) showMessage(accountQrError, '无法生成二维码。账号信息或密钥可能过长。');
  } finally {
    if (isCurrent()) accountQrReveal.disabled = false;
  }
});

accountQrDialog.addEventListener('close', () => {
  if (accountQrDialog.open) return;
  qrEntry = undefined;
  clearQrPreview();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearQrPreview();
});
window.addEventListener('pagehide', clearQrPreview);
setupBackupDialog(prefix, notify, openDialog);

for (const button of closeButtons) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
editor.addEventListener('cancel', (event) => {
  if (byId('site').disabled) event.preventDefault();
});
confirmation.addEventListener('cancel', (event) => {
  if (remove.disabled) event.preventDefault();
});

function selectMode(nextMode) {
  mode = nextMode;
  scanRevision += 1;
  qrAccount = undefined;
  form.reset();
  showMessage(byId('form-error'));
  const qrMode = mode === 'qr';
  modes.forEach((button) => button.setAttribute('aria-pressed', button.dataset.mode === mode));
  byId('upload').hidden = !qrMode;
  byId('secret-field').hidden = qrMode;
  byId('secret').required = !qrMode;
  save.disabled = qrMode;
  byId('qr-hint').textContent = '请选择网站设置双重验证时显示的二维码图片。';
}

byId('add').addEventListener('click', () => {
  selectMode('manual');
  openDialog(editor);
});
modes.forEach((button) => button.addEventListener('click', () => {
  if (button.dataset.mode !== mode) selectMode(button.dataset.mode);
}));
editor.addEventListener('close', () => {
  scanRevision += 1;
  qrAccount = undefined;
  form.reset();
});

image.addEventListener('change', async () => {
  const revision = ++scanRevision;
  const hint = byId('qr-hint');
  const file = image.files[0];
  qrAccount = undefined;
  save.disabled = true;
  showMessage(byId('form-error'));
  byId('site').value = '';
  byId('account').value = '';

  if (!file) return;

  hint.textContent = '正在识别……';
  try {
    const data = parseOtpUri(await readQr(file));
    if (revision !== scanRevision || !editor.open) return;
    qrAccount = data;
    byId('site').value = data.site;
    byId('account').value = data.account;
    hint.textContent = '已识别，请核对网站名称和账号。';
    save.disabled = false;
  } catch (error) {
    if (revision !== scanRevision || !editor.open) return;
    hint.textContent = '';
    showMessage(byId('form-error'), error.message || '无法识别这张图片。');
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const site = byId('site').value.trim();
  const account = byId('account').value.trim();
  const error = byId('form-error');
  showMessage(error);
  if (!site) {
    showMessage(error, '请输入网站名称。');
    byId('site').focus();
    return;
  }

  let settings;
  try {
    settings = mode === 'qr'
      ? qrAccount
      : { secret: normalizeSecret(byId('secret').value), algorithm: 'SHA1', period: 30 };
  } catch (failure) {
    showMessage(error, failure.message);
    byId('secret').focus();
    return;
  }
  if (!settings) return;

  const id = createAccountId();
  const record = {
    site, account,
    secret: settings.secret, algorithm: settings.algorithm, period: settings.period,
    createdAt: Date.now()
  };
  setBusy(editor, true);
  try {
    await saveAccounts({ [prefix + id]: record });
  } catch {
    showMessage(error, '保存失败，请重试。');
    return;
  } finally {
    setBusy(editor, false);
  }
  upsertEntry(id, record);
  updateList();
  editor.close();
  entries.get(id).row.scrollIntoView({ block: 'nearest' });
  notify('已添加 ' + site);
});

function confirmDeletion(entry) {
  pendingDelete = entry;
  showMessage(byId('delete-error'));
  byId('confirm-message').textContent =
    '删除「' + entry.record.site + '」' + (entry.record.account ? ' · ' + entry.record.account : '') + '？';
  openDialog(confirmation);
}

remove.addEventListener('click', async () => {
  if (!pendingDelete) return;
  const { id, record } = pendingDelete;
  setBusy(confirmation, true);
  try {
    await removeAccount(prefix + id);
  } catch {
    showMessage(byId('delete-error'), '删除失败，请重试。');
    return;
  } finally {
    setBusy(confirmation, false);
  }
  removeEntry(id);
  updateList();
  confirmation.close();
  byId('add').focus();
  notify('已删除 ' + record.site);
});

confirmation.addEventListener('close', () => { pendingDelete = undefined; });

function upsertEntry(id, storedRecord) {
  if (entries.has(id)) return;
  let record;
  try {
    record = normalizeAccountRecord(storedRecord);
  } catch {
    unreadableAccounts.add(id);
    return;
  }
  unreadableAccounts.delete(id);
  const row = byId('row-template').content.firstElementChild.cloneNode(true);
  const { site, account, secret, algorithm } = record;
  const initial = row.querySelector('.initial');
  const label = row.querySelector('.account-name');
  const metadata = row.querySelector('.metadata');
  const removeButton = row.querySelector('.remove');
  const copyButton = row.querySelector('.copy');
  const qrButton = row.querySelector('.qr-button');
  const code = row.querySelector('.code');
  initial.textContent = [...site][0]?.toUpperCase() || '?';
  const colorIndex = (site.codePointAt(0) || 0) % colors.length;
  initial.classList.add(colors[colorIndex]);
  label.textContent = site;
  label.title = site;
  metadata.textContent = account;
  metadata.title = account;
  metadata.hidden = !account;
  code.textContent = '··· ···';
  const description = account ? site + ' · ' + account : site;
  removeButton.setAttribute('aria-label', '删除 ' + description + ' 账号');
  qrButton.setAttribute('aria-label', '生成 ' + description + ' 的二维码');
  copyButton.setAttribute('aria-label', '复制 ' + description + ' 验证码');
  const entry = {
    id, record, row, code, copyButton,
    count: row.querySelector('.count'),
    progress: row.querySelector('.progress'),
    key: null, counter: null, digits: null, request: 0
  };
  entries.set(id, entry);
  qrButton.addEventListener('click', () => openAccountQr(entry, description));
  removeButton.addEventListener('click', () => confirmDeletion(entry));
  copyButton.addEventListener('click', () => copyCurrent(entry));
  importOtpKey(secret, algorithm).then((key) => {
    entry.key = key;
    updateCode(entry);
  }).catch(() => {
    entry.code.textContent = '密钥不可用';
    entry.code.classList.add('code-error');
  });
}

function removeEntry(id) {
  if (qrEntry?.id === id) {
    qrEntry = undefined;
    clearQrPreview();
    accountQrDialog.close();
  }
  entries.get(id)?.row.remove();
  entries.delete(id);
  unreadableAccounts.delete(id);
}

function updateList() {
  const sorted = [...entries.values()].sort((a, b) =>
    a.record.createdAt - b.record.createdAt || a.id.localeCompare(b.id)
  );
  for (const [index, entry] of sorted.entries()) {
    if (rows.children[index] !== entry.row) rows.insertBefore(entry.row, rows.children[index] ?? null);
  }
  byId('total').textContent = sorted.length + ' 个账号';
  byId('empty').hidden = sorted.length !== 0;
  byId('empty-title').textContent = unreadableAccounts.size ? '没有可用账号' : '还没有账号';
  showMessage(byId('account-read-warning'), unreadableAccounts.size
    ? '有 ' + unreadableAccounts.size + ' 条账号记录无法读取，原记录已保留。'
    : '');
}

function updateCode(entry) {
  const { period } = entry.record;
  const { counter, remaining } = timeWindow(Date.now(), period);
  entry.count.textContent = Math.ceil(remaining) + ' 秒';
  entry.progress.style.setProperty('--remaining', remaining / period);
  if (!entry.key || entry.counter === counter) return;

  const request = ++entry.request;
  entry.counter = counter;
  entry.digits = null;
  entry.code.textContent = '··· ···';
  entry.code.classList.remove('code-error');
  entry.copyButton.disabled = true;
  generateOtp(entry.key, counter).then((digits) => {
    if (entry.request !== request) return;
    if (timeWindow(Date.now(), period).counter !== counter) {
      updateCode(entry);
      return;
    }
    entry.digits = digits;
    entry.code.textContent = digits.slice(0, 3) + ' ' + digits.slice(3);
    entry.copyButton.disabled = false;
  }).catch(() => {
    if (entry.request !== request) return;
    entry.code.textContent = '验证码不可用';
    entry.code.classList.add('code-error');
  });
}

async function copyCurrent(entry) {
  const { period, site } = entry.record;
  try {
    let counter = timeWindow(Date.now(), period).counter;
    let digits = entry.counter === counter ? entry.digits : null;
    while (!digits) {
      digits = await generateOtp(entry.key, counter);
      const now = timeWindow(Date.now(), period).counter;
      if (now === counter) break;
      counter = now;
      digits = null;
    }
    await navigator.clipboard.writeText(digits);
    notify('已复制 ' + site + ' 验证码');
  } catch {
    notify('复制失败，请重试或手动选取验证码。');
  }
}

function tick() {
  for (const entry of entries.values()) updateCode(entry);
}

async function load() {
  const storage = globalThis.chrome?.storage;
  if (!storage?.local) {
    notify('请从 Chrome 工具栏打开已加载的扩展。', false);
    return;
  }

  // This extension has no content scripts. Older browsers can still read local storage
  // if they don't support explicitly limiting access to trusted contexts.
  try {
    await storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    console.warn('Unable to set the extension storage access level.');
  }

  const changesDuringLoad = [];
  let loading = true;
  function applyChanges(changes) {
    for (const [key, change] of Object.entries(changes)) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      removeEntry(id);
      if (Object.prototype.hasOwnProperty.call(change, 'newValue')) upsertEntry(id, change.newValue);
    }
  }
  function onStorageChanged(changes, area) {
    if (area !== 'local') return;
    if (loading) changesDuringLoad.push(changes);
    else {
      applyChanges(changes);
      updateList();
    }
  }
  storage.onChanged.addListener(onStorageChanged);
  let records;
  try {
    records = await getAccounts();
  } catch {
    storage.onChanged.removeListener(onStorageChanged);
    notify('Chrome 无法打开扩展的本地存储，请重新打开扩展后重试。', false);
    return;
  }
  for (const [key, record] of Object.entries(records)) {
    if (key.startsWith(prefix)) upsertEntry(key.slice(prefix.length), record);
  }
  for (const changes of changesDuringLoad) applyChanges(changes);
  changesDuringLoad.length = 0;
  loading = false;
  updateList();
  byId('add').disabled = false;
  byId('backup-open').disabled = false;
  setInterval(tick, 200);
  document.addEventListener('visibilitychange', tick);
  window.addEventListener('focus', tick);
}
load().catch(() => notify('扩展初始化失败，请重新打开扩展后重试。', false));
