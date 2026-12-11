/**
 * Lưu trữ cục bộ (localStorage), Migration v3, Sao lưu JSON và Tạo/Xuất Excel (.xlsx)
 */
window.WealthStorage = (() => {
  const STORAGE_KEY = 'wealthpro_vn_state_v1';

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function getInitialState() {
    const seed = window.WEALTH_SEED;
    return {
      version: seed.version,
      updatedAt: new Date().toISOString(),
      settings: deepClone(seed.settings),
      investments: deepClone(seed.investments),
      liabilities: deepClone(seed.liabilities),
      closedDeals: deepClone(seed.closedDeals),
      marketIndices: deepClone(seed.marketIndices),
      stocksWatchlist: deepClone(seed.stocksWatchlist),
      macroIndicators: deepClone(seed.macroIndicators),
      newsItems: deepClone(seed.newsBaseline),
      aiHistory: []
    };
  }

  function migrateIfNeeded(parsed, base) {
    // Migration lên v3: xóa L18 mặc định (người dùng đã xác nhận không còn chứng khoán),
    // bổ sung nợ nợ dài hạn nghĩa vụ nợ dài hạn & ghi chú chống trùng lặp KSFinance 1,138 tỷ
    if (parsed.version !== base.version) {
      if (Array.isArray(parsed.investments)) {
        parsed.investments = parsed.investments.filter(i => i.id !== 'stock-l18-melien');
        parsed.investments.forEach(i => {
          if (i.includeInTotal === undefined) i.includeInTotal = true;
          if (i.id === 'ks-finance') {
            i.recoveredPrincipal = 1138000000;
            i.reinvestedNote = 'Đã thu hồi 1,138 tỷ → Đã chuyển sang DBond (KHÔNG cộng trùng)';
          }
          if (i.id === 'ks-big-gain') {
            i.recoveredPrincipal = 11000000;
            i.reinvestedNote = 'Đã thu hồi 11tr (không tính trùng)';
          }
        });
      }
      if (!Array.isArray(parsed.liabilities) || parsed.liabilities.length === 0) {
        parsed.liabilities = deepClone(base.liabilities);
      }
      parsed.settings = {
        ...base.settings,
        ...(parsed.settings || {}),
        driveSync: { ...base.settings.driveSync, ...(parsed.settings?.driveSync || {}) },
        backupMirrors: { ...base.settings.backupMirrors, ...(parsed.settings?.backupMirrors || {}) }
      };
      parsed.version = base.version;
    }
    return parsed;
  }

  function load() {
    const base = getInitialState();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      let parsed = JSON.parse(raw);
      parsed = migrateIfNeeded(parsed, base);
      return {
        ...base,
        ...parsed,
        settings: {
          ...base.settings,
          ...(parsed.settings || {}),
          driveSync: { ...base.settings.driveSync, ...(parsed.settings?.driveSync || {}) },
          backupMirrors: { ...base.settings.backupMirrors, ...(parsed.settings?.backupMirrors || {}) }
        },
        liabilities: Array.isArray(parsed.liabilities) ? parsed.liabilities : base.liabilities,
        macroIndicators: parsed.macroIndicators || base.macroIndicators,
        stocksWatchlist: Array.isArray(parsed.stocksWatchlist) && parsed.stocksWatchlist.length ? parsed.stocksWatchlist : base.stocksWatchlist,
        marketIndices: Array.isArray(parsed.marketIndices) && parsed.marketIndices.length ? parsed.marketIndices : base.marketIndices,
        newsItems: Array.isArray(parsed.newsItems) && parsed.newsItems.length ? parsed.newsItems : base.newsItems
      };
    } catch (e) {
      console.error('Lỗi đọc localStorage:', e);
      return base;
    }
  }

  function save(state) {
    try {
      state.updatedAt = new Date().toISOString();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      console.error('Lỗi lưu localStorage:', e);
      return false;
    }
  }

  function resetToExcelSeed() {
    const fresh = getInitialState();
    save(fresh);
    return fresh;
  }

  function exportJSON(state) {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `WealthPro_VN_Backup_${dateStr}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /**
   * Dựng Workbook Excel đầy đủ 5 sheet chuẩn (dùng chung cho tải về máy & đẩy lên Google Drive)
   */
  function buildWorkbook(state) {
    if (typeof XLSX === 'undefined') return null;
    const wb = XLSX.utils.book_new();
    const catMap = {};
    window.WEALTH_SEED.categories.forEach(c => { catMap[c.id] = c.label; });

    // Sheet 1: Ma trận Tổng Tài Sản & Chống Trùng Lặp
    let grossPrincipal = 0;
    let grossMarket = 0;
    let totalExpProfit = 0;
    const matrixRows = state.investments.map((item, i) => {
      const inc = item.includeInTotal !== false;
      const initP = Number(item.initialPrincipal || item.principal || 0);
      const recP = Number(item.recoveredPrincipal || Math.max(0, initP - (item.principal || 0)));
      const p = Number(item.principal || 0);
      const mv = Number(item.marketValue || p);
      const ep = Number(item.expectedProfit || 0);
      if (inc) {
        grossPrincipal += p;
        grossMarket += mv;
        totalExpProfit += ep;
      }
      return {
        'STT': i + 1,
        'Nhóm tài sản': catMap[item.category] || item.category,
        'Tài khoản': item.account || '',
        'Danh mục': item.name,
        'Mã': item.code || '',
        'Vốn gốc ban đầu (VND)': initP,
        'Đã thu hồi / Chuyển kênh khác (Không tính trùng)': recP,
        'Vốn gốc đang nắm giữ (VND)': p,
        'Giá trị thị trường (VND)': mv,
        'Lãi suất (%/năm)': item.interestRate || 0,
        'Ngày đầu tư': item.investDate || '',
        'Ngày đáo hạn': item.maturityDate || '',
        'Lãi dự kiến (VND)': ep,
        'Tổng gồm lãi DK (VND)': mv + ep,
        'Lãi đã nhận (VND)': item.receivedInterest || 0,
        'Tính vào Tổng TS': inc ? 'Có' : 'Không (Loại trừ)',
        'Trạng thái': item.status === 'overdue_recovery' ? 'Đang thu hồi gốc' : 'Đang hoạt động',
        'Ghi chú chống trùng / Chi tiết': item.reinvestedNote || item.note || ''
      };
    });

    const totalLiab = (state.liabilities || []).reduce((s, l) => s + Number(l.amount || 0), 0);
    matrixRows.push({});
    matrixRows.push({
      'Danh mục': 'TỔNG TÀI SẢN GỘP (KHÔNG TRÙNG LẶP)',
      'Vốn gốc đang nắm giữ (VND)': grossPrincipal,
      'Giá trị thị trường (VND)': grossMarket,
      'Lãi dự kiến (VND)': totalExpProfit,
      'Tổng gồm lãi DK (VND)': grossMarket + totalExpProfit
    });
    matrixRows.push({
      'Danh mục': 'TRỪ: NGHĨA VỤ NỢ PHẢI TRẢ (nghĩa vụ nợ dài hạn & khác)',
      'Vốn gốc đang nắm giữ (VND)': -totalLiab,
      'Giá trị thị trường (VND)': -totalLiab,
      'Tổng gồm lãi DK (VND)': -totalLiab
    });
    matrixRows.push({
      'Danh mục': '= TÀI SẢN RÒNG THỰC TẾ (NET WORTH)',
      'Vốn gốc đang nắm giữ (VND)': grossPrincipal - totalLiab,
      'Giá trị thị trường (VND)': grossMarket - totalLiab,
      'Lãi dự kiến (VND)': totalExpProfit,
      'Tổng gồm lãi DK (VND)': grossMarket + totalExpProfit - totalLiab
    });

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matrixRows), 'Ma trận Tổng Tài Sản');

    // Sheet 2: Nghĩa vụ nợ dài hạn
    const liabRows = (state.liabilities || []).map((l, i) => ({
      'STT': i + 1,
      'Khoản nợ / Nghĩa vụ': l.name,
      'Chủ nợ / Đối tượng': l.creditor || '',
      'Số tiền (VND)': l.amount || 0,
      'Thời hạn dự kiến': l.dueTerm || '',
      'Lãi suất (%/năm)': l.interestRate || 0,
      'Ghi chú': l.note || ''
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(liabRows.length ? liabRows : [{ 'Ghi chú': 'Không có nợ phải trả' }]), 'Nghĩa vụ nợ');

    // Sheet 3: Đã chốt
    const closedRows = (state.closedDeals || []).map((d, i) => ({
      'STT': i + 1,
      'Tài khoản': d.account,
      'Danh mục': d.name,
      'Vốn đầu tư': d.principal,
      'Ngày đầu tư': d.investDate,
      'Ngày chốt': d.closeDate,
      'Thực thu ròng': d.proceeds,
      'Lãi / Lỗ': d.profit,
      'ROI (%)': d.roi,
      'Ghi chú': d.note || ''
    }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(closedRows), 'Đã chốt');

    // Sheet 4: Lịch sử dòng tiền (KS / Thỏ / Tích sản hưu trí)
    const cfRows = [];
    state.investments.forEach(inv => {
      (inv.cashflows || []).forEach(cf => {
        cfRows.push({
          'Danh mục': inv.name,
          'Ngày': cf.date,
          'Loại dòng tiền': cf.type === 'principal_return' ? 'Thu hồi gốc' : cf.type === 'contribution' ? 'Góp tích sản' : 'Nhận lãi',
          'Số tiền (VND)': cf.amount,
          'Ghi chú': cf.note || ''
        });
      });
    });
    if (cfRows.length) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cfRows), 'Lịch sử dòng tiền');
    }

    return wb;
  }

  function buildExcelBase64(state) {
    const wb = buildWorkbook(state);
    if (!wb) return null;
    return XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  }

  function buildExcelUint8(state) {
    const wb = buildWorkbook(state);
    if (!wb) return null;
    return new Uint8Array(XLSX.write(wb, { bookType: 'xlsx', type: 'array' }));
  }

  function exportExcel(state) {
    const dateStr = new Date().toISOString().slice(0, 10);
    const wb = buildWorkbook(state);
    if (wb) {
      XLSX.writeFile(wb, `Tai_san_dau_tu_${dateStr}.xlsx`);
      return 'xlsx';
    }
    const headers = ['Nhóm', 'Tài khoản', 'Danh mục', 'Vốn gốc', 'Giá trị thị trường', 'Ngày đầu tư', 'Đáo hạn', 'Lãi suất %', 'Lãi dự kiến', 'Ghi chú'];
    const lines = [headers.join(',')];
    state.investments.forEach(it => {
      const vals = [it.category, it.account, it.name, it.principal, it.marketValue, it.investDate, it.maturityDate, it.interestRate, it.expectedProfit, it.note]
        .map(v => `"${String(v ?? '').replace(/"/g, '""')}"`);
      lines.push(vals.join(','));
    });
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tai_san_dau_tu_${dateStr}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    return 'csv';
  }

  return { load, save, resetToExcelSeed, exportJSON, exportExcel, buildWorkbook, buildExcelBase64, buildExcelUint8, getInitialState };
})();
