/**
 * Đồng bộ 2 CHIỀU TỰ ĐỘNG giữa:
 * - App PWA độc lập trên GitHub Pages (PC + Điện thoại)
 * - Google Web App chạy trực tiếp trên script.google.com (native google.script.run)
 * - File Excel "Tài sản, đầu tư.xlsx" & WealthPro_Cloud_State.json trong Google Drive (thư mục Đầu tư)
 */
window.WealthDriveSync = (() => {
  const isGasEnv = () => !!(window.google && window.google.script && window.google.script.run);
  let oauthAccessToken = null;
  let tokenClient = null;

  function gasRun(fnName, payload) {
    return new Promise((resolve, reject) => {
      try {
        const runner = window.google.script.run.withSuccessHandler(resolve).withFailureHandler(reject);
        if (payload !== undefined) runner[fnName](payload);
        else runner[fnName]();
      } catch (e) { reject(e); }
    });
  }

  function extractSyncableState(state) {
    return {
      version: state.version,
      updatedAt: state.updatedAt || new Date().toISOString(),
      investments: state.investments,
      liabilities: state.liabilities,
      closedDeals: state.closedDeals,
      stocksWatchlist: state.stocksWatchlist,
      settings: {
        theme: state.settings.theme,
        valuationMode: state.settings.valuationMode,
        deductLiabilities: state.settings.deductLiabilities,
        includeKSInNav: state.settings.includeKSInNav,
        inflationRate: state.settings.inflationRate,
        bankDepositBenchmark: state.settings.bankDepositBenchmark,
        backupMirrors: state.settings.backupMirrors
      }
    };
  }

  async function pullFromCloud(state) {
    const cfg = state.settings.driveSync || {};
    const fileId = (cfg.fileId || window.WEALTH_SEED.driveFileId || '').trim();

    // 1. Chạy trực tiếp bên trong Google Web App (không cần URL, gọi native google.script.run)
    if (isGasEnv()) {
      const data = await gasRun('apiPullState', fileId);
      if (!data || !data.ok) throw new Error(data?.error || 'Lỗi đọc Google Drive từ Web App');
      if (data.empty || !data.state || !Array.isArray(data.state.investments)) {
        return { ok: true, empty: true };
      }
      return { ok: true, empty: false, cloudState: data.state };
    }

    // 2. Chạy từ GitHub Pages PWA -> gọi Google Web App URL (?action=pull)
    const url = (cfg.appsScriptUrl || '').trim();
    if (cfg.mode !== 'apps_script' || !url || !url.startsWith('https://script.google.com/')) {
      return { ok: false, skipped: true };
    }
    const sep = url.includes('?') ? '&' : '?';
    const resp = await fetch(`${url}${sep}action=pull&fileId=${encodeURIComponent(fileId)}&_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store'
    });
    if (!resp.ok) throw new Error(`Không kéo được dữ liệu từ Google Web App (${resp.status})`);
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || 'Google Web App trả lỗi khi kéo dữ liệu');
    if (data.empty || !data.state || !Array.isArray(data.state.investments)) {
      return { ok: true, empty: true };
    }
    return { ok: true, empty: false, cloudState: data.state };
  }

  async function syncToDrive(state) {
    const cfg = state.settings.driveSync || {};
    const fileId = (cfg.fileId || window.WEALTH_SEED.driveFileId || '').trim();
    const fileName = cfg.fileName || 'Tài sản, đầu tư.xlsx';
    const mode = cfg.mode || 'apps_script';

    const xlsxBase64 = window.WealthStorage.buildExcelBase64(state);
    const stateJson = extractSyncableState(state);

    // 1. Chạy trực tiếp bên trong Google Web App
    if (isGasEnv()) {
      const json = await gasRun('apiPushState', { fileId, fileName, xlsxBase64, stateJson, updatedAt: stateJson.updatedAt });
      if (!json || json.ok === false) throw new Error(json?.error || 'Google Web App lưu thất bại');
      const detail = json.excelStatus === 'overwritten_original'
        ? 'Đã lưu Cloud 2 chiều & ghi đè trực tiếp file Tài sản, đầu tư.xlsx trên Drive!'
        : 'Đã đồng bộ Cloud 2 chiều & lưu bản Excel cập nhật trên Google Drive!';
      return { ok: true, mode: 'Google Web App Native', detail };
    }

    if (mode === 'local') {
      if (!xlsxBase64) throw new Error('SheetJS chưa sẵn sàng để tạo file .xlsx.');
      const resp = await fetch('/api/sync-drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId, fileName, xlsxBase64 })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.ok) throw new Error(data.error || 'Local server chưa chạy.');
      return { ok: true, mode: 'Local gdrive CLI', detail: data.message || 'Đã cập nhật Excel trên Drive!' };
    }

    if (mode === 'apps_script') {
      const url = (cfg.appsScriptUrl || '').trim();
      if (!url || !url.startsWith('https://script.google.com/')) {
        throw new Error('Chưa nhập Google Web App URL (https://script.google.com/macros/s/.../exec) trong mục Drive Sync & Backup.');
      }
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ fileId, fileName, xlsxBase64, stateJson, updatedAt: stateJson.updatedAt })
      });
      const txt = await resp.text();
      let json = {};
      try { json = JSON.parse(txt); } catch (_) {}
      if (!resp.ok || json.ok === false) throw new Error(json.error || `Google Web App trả lỗi (${resp.status}).`);
      const extra = json.excelStatus === 'overwritten_original'
        ? 'Đã đồng bộ Cloud 2 chiều & ghi đè file gốc Tài sản, đầu tư.xlsx!'
        : 'Đã đồng bộ Cloud 2 chiều & cập nhật Excel trên Google Drive!';
      return { ok: true, mode: 'Google Web App 2-Chiều', detail: extra };
    }

    if (mode === 'oauth') {
      const clientId = (cfg.googleClientId || '').trim();
      if (!clientId) throw new Error('Chưa nhập Google OAuth Client ID.');
      if (!xlsxBase64) throw new Error('SheetJS chưa sẵn sàng.');
      const token = oauthAccessToken || await new Promise((resolve, reject) => {
        const go = () => {
          tokenClient = window.google.accounts.oauth2.initTokenClient({
            client_id: clientId,
            scope: 'https://www.googleapis.com/auth/drive',
            callback: (r) => r.error ? reject(new Error(r.error)) : resolve(oauthAccessToken = r.access_token)
          });
          tokenClient.requestAccessToken({ prompt: oauthAccessToken ? '' : 'consent' });
        };
        if (window.google?.accounts?.oauth2) go();
        else {
          const s = document.createElement('script');
          s.src = 'https://accounts.google.com/gsi/client';
          s.onload = go;
          s.onerror = () => reject(new Error('Không tải được Google OAuth.'));
          document.head.appendChild(s);
        }
      });
      const bin = window.WealthStorage.buildExcelUint8(state);
      const resp = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
        body: bin
      });
      if (!resp.ok) throw new Error(`Google Drive API lỗi (${resp.status})`);
      return { ok: true, mode: 'Google Drive OAuth', detail: 'Đã ghi đè file gốc trên Google Drive!' };
    }

    throw new Error('Chế độ đồng bộ không hợp lệ.');
  }

  return { isGasEnv, syncToDrive, pullFromCloud, extractSyncableState };
})();
