import { normalizeAccountRecord } from './otp.mjs';
import { getAccounts, saveAccounts, createAccountId } from './storage.mjs';
import { decryptBackup, encryptBackup, maxBackupBytes, newBackupRecords } from './backup.mjs';

export function setupBackupDialog(prefix, notify, openDialog) {
  const dialog = document.getElementById('backup-dialog');
  const form = document.getElementById('backup-form');
  const openButton = document.getElementById('backup-open');
  const fileField = document.getElementById('backup-file-field');
  const fileInput = document.getElementById('backup-file');
  const password = document.getElementById('backup-password');
  const confirmationField = document.getElementById('backup-confirm-field');
  const confirmation = document.getElementById('backup-confirm');
  const hint = document.getElementById('backup-hint');
  const error = document.getElementById('backup-error');
  const submit = document.getElementById('backup-submit');
  const modeButtons = [...form.querySelectorAll('[data-backup-mode]')];
  let mode;
  let busy = false;
  let confirmedCounts;

  function showError(message = '') {
    error.textContent = message;
    error.hidden = !message;
  }

  function resetPartialConfirmation() {
    confirmedCounts = undefined;
    if (mode === 'export') submit.textContent = '下载备份';
  }

  function selectMode(nextMode) {
    mode = nextMode;
    resetPartialConfirmation();
    const exporting = mode === 'export';
    form.reset();
    fileField.hidden = exporting;
    fileInput.required = !exporting;
    confirmationField.hidden = !exporting;
    confirmation.required = exporting;
    password.autocomplete = exporting ? 'new-password' : 'current-password';
    hint.textContent = exporting
      ? '请设置至少 12 个字符的备份密码。恢复时需要使用同一密码。'
      : '选择备份文件并输入密码。恢复会保留现有账号，跳过相同条目。';
    submit.textContent = exporting ? '下载备份' : '恢复账号';
    modeButtons.forEach((button) => button.setAttribute('aria-pressed', button.dataset.backupMode === mode));
    showError();
  }

  async function readAccounts() {
    const records = [];
    let unreadable = 0;
    for (const [key, storedRecord] of Object.entries(await getAccounts())) {
      if (!key.startsWith(prefix)) continue;
      try {
        records.push(normalizeAccountRecord(storedRecord));
      } catch {
        unreadable += 1;
      }
    }
    return { records, unreadable };
  }

  function setBusy(value) {
    busy = value;
    form.querySelectorAll('button, input').forEach((element) => { element.disabled = busy; });
  }

  function download(encrypted) {
    const url = URL.createObjectURL(new Blob([encrypted], { type: 'application/json' }));
    const link = document.createElement('a');
    link.download = '2fa-backup.json';
    link.href = url;
    form.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function restore(file, passphrase) {
    if (file.size > maxBackupBytes) throw new Error('备份文件超过 20 MB。');
    const records = await decryptBackup(await file.text(), passphrase);
    return navigator.locks.request('restore-totp-backup', async () => {
      const { records: existing } = await readAccounts();
      const additions = newBackupRecords(existing, records);
      if (additions.length) {
        const updates = Object.fromEntries(additions.map((record) => [prefix + createAccountId(), record]));
        try {
          await saveAccounts(updates);
        } catch {
          throw new Error('恢复失败，无法保存账号。请检查扩展存储空间后重试。');
        }
      }
      return { added: additions.length, skipped: records.length - additions.length };
    });
  }

  openButton.addEventListener('click', () => {
    selectMode(document.getElementById('rows').childElementCount ? 'export' : 'restore');
    openDialog(dialog);
  });
  modeButtons.forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.backupMode !== mode) selectMode(button.dataset.backupMode);
  }));
  dialog.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
  });
  dialog.addEventListener('close', () => {
    form.reset();
    resetPartialConfirmation();
  });
  form.addEventListener('input', () => {
    resetPartialConfirmation();
    showError();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    showError();
    const passphrase = password.value;
    if (mode === 'export') {
      if (passphrase.length < 12) {
        showError('备份密码至少需要 12 个字符。');
        password.focus();
        return;
      }
      if (passphrase !== confirmation.value) {
        showError('两次输入的密码不一致。');
        confirmation.focus();
        return;
      }
    }

    setBusy(true);
    let message;
    let partial = false;
    try {
      if (mode === 'export') {
        const { records, unreadable } = await readAccounts();
        if (!records.length) {
          resetPartialConfirmation();
          throw new Error('当前没有可备份的账号。');
        }
        partial = unreadable > 0;
        const counts = records.length + ':' + unreadable;
        if (partial && confirmedCounts !== counts) {
          confirmedCounts = counts;
          showError('仅包含 ' + records.length + ' 个可读账号，另有 ' + unreadable + ' 条异常记录不会备份。确认后才会下载。');
          submit.textContent = '确认下载部分备份';
          return;
        }
        resetPartialConfirmation();
        download(await encryptBackup(records, passphrase));
        message = '已发起下载，请确认文件已保存。包含 ' + records.length + ' 个账号' +
          (partial ? '，未包含 ' + unreadable + ' 条异常记录。' : '。');
      } else {
        const { added, skipped } = await restore(fileInput.files[0], passphrase);
        message = '已恢复 ' + added + ' 个账号' + (skipped ? '，跳过 ' + skipped + ' 个重复条目' : '');
      }
    } catch (failure) {
      showError(failure instanceof Error ? failure.message : '操作失败，请重试。');
    } finally {
      setBusy(false);
    }
    if (message) {
      dialog.close();
      notify(message, !partial);
    }
  });
}
