/**
 * WealthPro VN v3 — Main Application Controller
 * - Ma trận Tổng Tài Sản chống trùng lặp (tách rõ khoản thu hồi chuyển kênh chuyển vào DBond, 0đ chứng khoán)
 * - Theo dõi Nghĩa vụ Nợ dài hạn (nợ dài hạn nghĩa vụ nợ dài hạn, 15-20 năm) & Tài sản Ròng (Net Worth)
 * - Chỉnh sửa toàn diện (Active / Closed / Liabilities / Cashflows)
 * - Biểu đồ Combo Dòng tiền DBond chi tiết từng khoản + Line Tổng TS & Hiệu suất Lãi suất DBond
 * - Đồng bộ trực tiếp file Excel trên Google Drive (Apps Script / OAuth2 / Local CLI)
 */
(() => {
  let state = window.WealthStorage.load();
  let activeTab = 'dashboard';
  let activeCategoryFilter = 'all';
  let activeExchangeFilter = 'ALL';
  let activeNewsRegion = 'all';
  let settleMode = 'full';
  let selectedAllocationCat = null;
  let matrixViewMode = 'grouped'; // 'grouped' | 'detailed'
  let expandedMatrixGroups = new Set(['vndirect_duong']);
  let chatHistory = [];
  let deferredInstallPrompt = null;

  const CAT_MAP = {};
  window.WEALTH_SEED.categories.forEach(c => { CAT_MAP[c.id] = c; });

  // ==================== FORMAT HELPERS ====================
  const fmtVND = (n) => Math.round(Number(n || 0)).toLocaleString('vi-VN') + ' ₫';
  const fmtShort = (n) => {
    const v = Number(n || 0);
    const abs = Math.abs(v);
    if (abs >= 1e9) return (v / 1e9).toFixed(2) + ' tỷ';
    if (abs >= 1e6) return (v / 1e6).toFixed(1) + ' tr';
    return Math.round(v).toLocaleString('vi-VN');
  };
  const fmtDateVN = (iso) => {
    if (!iso) return '—';
    const p = iso.split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
  };
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const todayISO = () => new Date().toISOString().slice(0, 10);

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(dateStr + 'T00:00:00');
    return Math.round((target - today) / 86400000);
  }

  function toast(msg, type = 'success') {
    const box = document.getElementById('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type === 'error' ? 'error' : type === 'warn' ? 'warn' : ''}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  let autoSyncTimer = null;
  function persistState(autoSyncDrive = true) {
    window.WealthStorage.save(state);
    const isGas = window.WealthDriveSync.isGasEnv && window.WealthDriveSync.isGasEnv();
    if (autoSyncDrive && (isGas || state.settings?.driveSync?.autoSync)) {
      clearTimeout(autoSyncTimer);
      autoSyncTimer = setTimeout(() => triggerDriveSync(true, 'push'), 700);
    }
  }

  // ==================== METRICS ENGINE (ANTI-DUPLICATION + LIABILITIES) ====================
  function computeMetrics() {
    const mode = state.settings.valuationMode || 'market';
    const includeKS = state.settings.includeKSInNav !== false;
    const deductLiab = state.settings.deductLiabilities !== false;

    let totalInitialPrincipal = 0;
    let totalRecoveredExcluded = 0;
    let grossPrincipal = 0;
    let grossAssets = 0;
    let totalExpectedProfit = 0;
    let totalReceivedInterest = 0;
    let bondPrincipal = 0;
    let weightedRateSum = 0;

    const byCat = {};
    window.WEALTH_SEED.categories.forEach(c => {
      byCat[c.id] = { id: c.id, label: c.label, short: c.short, color: c.color, count: 0, principal: 0, value: 0, profit: 0 };
    });

    state.investments.forEach(inv => {
      const initP = Number(inv.initialPrincipal || inv.principal || 0);
      const recP = Number(inv.recoveredPrincipal || Math.max(0, initP - Number(inv.principal || 0)));
      totalInitialPrincipal += initP;
      totalRecoveredExcluded += recP;

      if (inv.includeInTotal === false) return;
      if (inv.category === 'ks_bonds' && !includeKS) return;

      const p = Number(inv.principal || 0);
      const val = mode === 'market' ? Number(inv.marketValue || p) : p;
      const expProfit = Number(inv.expectedProfit || 0);
      const recInt = Number(inv.receivedInterest || 0);

      grossPrincipal += p;
      grossAssets += val;
      totalReceivedInterest += recInt;

      if (inv.category === 'vndirect_duong' || inv.category === 'vndirect_melien') {
        totalExpectedProfit += expProfit;
        bondPrincipal += p;
        weightedRateSum += p * Number(inv.interestRate || 0);
      }

      if (!byCat[inv.category]) {
        byCat[inv.category] = { id: inv.category, label: inv.category, short: inv.category, color: '#94a3b8', count: 0, principal: 0, value: 0, profit: 0 };
      }
      byCat[inv.category].count++;
      byCat[inv.category].principal += p;
      byCat[inv.category].value += val;
      byCat[inv.category].profit += (inv.category === 'real_estate' && mode === 'market') ? (val - p) : (expProfit || recInt);
    });

    const totalLiabilities = (state.liabilities || []).reduce((s, l) => s + Number(l.amount || 0), 0);
    const netWorth = grossAssets - totalLiabilities;
    const displayTotal = deductLiab ? netWorth : grossAssets;

    const allocation = Object.values(byCat)
      .filter(c => c.value > 0)
      .sort((a, b) => b.value - a.value)
      .map(c => ({ ...c, pct: (c.value / (grossAssets || 1)) * 100 }));

    const monthlyMap = {};
    state.investments.forEach(inv => {
      if (inv.includeInTotal === false) return;
      if (inv.status === 'active' && inv.maturityDate && (inv.category === 'vndirect_duong' || inv.category === 'vndirect_melien' || inv.interestRate > 0)) {
        const ym = inv.maturityDate.slice(0, 7);
        if (!monthlyMap[ym]) monthlyMap[ym] = { ym, label: `T${ym.slice(5)}/${ym.slice(2, 4)}`, principal: 0, profit: 0, items: [] };
        monthlyMap[ym].principal += Number(inv.principal || 0);
        monthlyMap[ym].profit += Number(inv.expectedProfit || 0);
        monthlyMap[ym].items.push(inv);
      }
    });
    const monthlyMaturities = Object.values(monthlyMap).sort((a, b) => a.ym.localeCompare(b.ym));
    monthlyMaturities.forEach(m => m.items.sort((a, b) => (a.maturityDate || '').localeCompare(b.maturityDate || '')));

    const avgBondRate = bondPrincipal > 0 ? weightedRateSum / bondPrincipal : 0;
    const bankBench = Number(state.settings.bankDepositBenchmark ?? 5.5);
    const cpi = Number(state.settings.inflationRate ?? 3.8);

    return {
      totalInitialPrincipal,
      totalRecoveredExcluded,
      grossPrincipal,
      grossAssets,
      totalLiabilities,
      netWorth,
      displayTotal,
      deductLiab,
      unrealizedGain: grossAssets - grossPrincipal,
      totalExpectedProfit,
      totalReceivedInterest,
      bondPrincipal,
      avgBondRate,
      spreadVsBank: avgBondRate - bankBench,
      extraAnnualVsBank: Math.round(bondPrincipal * Math.max(0, avgBondRate - bankBench) / 100),
      realYield: avgBondRate - cpi,
      allocation,
      byCat,
      monthlyMaturities
    };
  }

  // ==================== RENDER DASHBOARD & DETAILED ASSET MATRIX ====================
  function renderDashboard(metrics) {
    const isPhone = window.innerWidth <= 768;
    const modeLabel = state.settings.valuationMode === 'market' ? 'Thị trường' : 'Giá vốn';
    const ksRem = state.investments.filter(i => i.category === 'ks_bonds' && i.includeInTotal !== false).reduce((s, i) => s + (i.principal || 0), 0);

    document.getElementById('dashboardKPIs').innerHTML = `
      <div class="kpi-card" style="--kpi-accent:#10b981;">
        <div class="kpi-header">
          <span class="kpi-label">${metrics.deductLiab ? 'Tài Sản Ròng (Net Worth)' : 'Tổng Tài Sản Gộp'}</span>
          <span class="badge badge-green">${modeLabel}</span>
        </div>
        <div class="kpi-value num">${isPhone ? fmtShort(metrics.displayTotal) : fmtVND(metrics.displayTotal)}</div>
        <div class="kpi-sub">
          <span>TS Gộp: <strong class="num">${fmtShort(metrics.grossAssets)}</strong></span>
          <span>• Nợ: <strong class="num" style="color:var(--danger);">-${fmtShort(metrics.totalLiabilities)}</strong></span>
        </div>
      </div>

      <div class="kpi-card" style="--kpi-accent:#38bdf8;">
        <div class="kpi-header">
          <span class="kpi-label">Khối DBond Đang Chạy</span>
          <span class="badge badge-blue">HQ ${metrics.avgBondRate.toFixed(2)}%/năm</span>
        </div>
        <div class="kpi-value num">${isPhone ? fmtShort(metrics.bondPrincipal) : fmtVND(metrics.bondPrincipal)}</div>
        <div class="kpi-sub">
          <span>Lãi DK: <strong class="num" style="color:var(--accent);">+${fmtShort(metrics.totalExpectedProfit)}</strong></span>
          <span class="badge badge-green">+${metrics.spreadVsBank.toFixed(2)}% vs TK</span>
        </div>
      </div>

      <div class="kpi-card" style="--kpi-accent:#ef4444;">
        <div class="kpi-header">
          <span class="kpi-label">Nghĩa Vụ Nợ Dài Hạn</span>
          <span class="badge badge-red">15–20 năm</span>
        </div>
        <div class="kpi-value num" style="color:var(--danger);">${isPhone ? fmtShort(metrics.totalLiabilities) : fmtVND(metrics.totalLiabilities)}</div>
        <div class="kpi-sub">
          <span>Cần trả nghĩa vụ nợ dài hạn (chưa xác định ngày)</span>
        </div>
      </div>

      <div class="kpi-card" style="--kpi-accent:#f59e0b;">
        <div class="kpi-header">
          <span class="kpi-label">KS Còn Lại (Chống Trùng)</span>
          <span class="badge badge-amber">CK: 0đ</span>
        </div>
        <div class="kpi-value num">${isPhone ? fmtShort(ksRem) : fmtVND(ksRem)}</div>
        <div class="kpi-sub">
          <span>Đã trừ khoản thu hồi chuyển kênh chuyển sang DBond</span>
        </div>
      </div>
    `;

    renderAssetMatrix(metrics);
    renderDbondMaturityDetail(metrics);

    // Yield Spread Callout Cards
    const bankBench = Number(state.settings.bankDepositBenchmark ?? 5.5);
    const cpi = Number(state.settings.inflationRate ?? 3.8);
    document.getElementById('yieldSpreadStrip').innerHTML = `
      <div class="pnl-stat-box" style="border-color:rgba(16,185,129,0.45); background:rgba(16,185,129,0.08);">
        <div class="lbl">Hiệu suất BQ DBond</div>
        <div class="val num" style="color:var(--accent);">${metrics.avgBondRate.toFixed(2)}%/năm</div>
      </div>
      <div class="pnl-stat-box">
        <div class="lbl">Vượt Tiết kiệm 12T (${bankBench}%)</div>
        <div class="val num" style="color:var(--blue);">+${metrics.spreadVsBank.toFixed(2)}% <span style="font-size:10.5px; color:var(--text-muted);">(+${fmtShort(metrics.extraAnnualVsBank)}/n)</span></div>
      </div>
      <div class="pnl-stat-box">
        <div class="lbl">Lãi thực sau CPI (${cpi}%)</div>
        <div class="val num" style="color:var(--accent);">+${metrics.realYield.toFixed(2)}%/năm</div>
      </div>
    `;

    // Allocation Legend (Clickable -> Drill-down chi tiết từng khoản)
    document.getElementById('allocationLegend').innerHTML = metrics.allocation.map(a => `
      <div class="legend-row clickable ${selectedAllocationCat === a.id ? 'active' : ''}" onclick="window.__selectAllocCat('${a.id}')">
        <div class="legend-left">
          <span class="legend-dot" style="background:${a.color}"></span>
          <span class="legend-name">${esc(a.short)} <small style="color:var(--text-muted);">(${a.count})</small></span>
        </div>
        <div class="legend-val num">
          ${fmtShort(a.value)}
          <span class="legend-pct">${a.pct.toFixed(1)}%</span>
        </div>
      </div>
    `).join('');
    renderAllocationDetail(metrics);

    const totalBondFlow = metrics.bondPrincipal + metrics.totalExpectedProfit;
    document.getElementById('totalBondCashflowBadge').textContent = `Tổng thu DBond: ${fmtShort(totalBondFlow)} (+${fmtShort(metrics.totalExpectedProfit)} lãi)`;

    // Alerts
    const alertItems = [];
    state.investments
      .filter(i => i.status === 'active' && i.maturityDate && i.includeInTotal !== false)
      .map(i => ({ ...i, d: daysUntil(i.maturityDate) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 4)
      .forEach(i => {
        const urgent = i.d <= 35;
        alertItems.push(`
          <div class="alert-item ${urgent ? 'urgent' : ''}">
            <div>
              <div class="alert-title">${esc(i.name)} <span class="badge ${urgent ? 'badge-red' : 'badge-amber'}">${i.d >= 0 ? `Còn ${i.d} ngày` : `Quá hạn ${Math.abs(i.d)}d`}</span></div>
              <div class="alert-meta">Đáo hạn ${fmtDateVN(i.maturityDate)} • Vốn <strong class="num">${fmtShort(i.principal)}</strong> • Lãi DK <strong class="num" style="color:var(--accent);">+${fmtShort(i.expectedProfit)}</strong> (${i.interestRate}%)</div>
            </div>
            <div style="display:flex; gap:5px;">
              <button class="btn btn-sm" onclick="window.__editInv('${i.id}')">Sửa</button>
              <button class="btn btn-sm btn-amber" onclick="window.__openSettle('${i.id}')">Chốt</button>
            </div>
          </div>
        `);
      });

    state.investments.filter(i => i.category === 'ks_bonds').forEach(k => {
      const recovered = Number(k.recoveredPrincipal || Math.max(0, (k.initialPrincipal || k.principal) - k.principal));
      const pct = k.initialPrincipal > 0 ? Math.min(100, (recovered / k.initialPrincipal) * 100) : 0;
      alertItems.push(`
        <div class="alert-item info">
          <div style="flex:1; width:100%;">
            <div class="alert-title">${esc(k.name)} <span class="badge badge-blue">Thu hồi ${pct.toFixed(1)}% (đã loại trùng)</span></div>
            <div class="alert-meta">Gốc ban đầu ${fmtShort(k.initialPrincipal)} • Đã thu hồi ${fmtShort(recovered)} • Gốc còn lại: <strong class="num" style="color:var(--danger);">${fmtShort(k.principal)}</strong></div>
            <div class="progress-bar"><div class="progress-fill" style="width:${pct}%; background:#38bdf8;"></div></div>
          </div>
          <button class="btn btn-sm" onclick="window.__openCashflow('${k.id}')">Ghi thu hồi</button>
        </div>
      `);
    });
    document.getElementById('dashboardAlerts').innerHTML = alertItems.join('');

    const retItem = state.investments.find(i => i.category === 'retirement');
    if (retItem) {
      document.getElementById('retirementSub').textContent = `${(retItem.cashflows || []).length} kỳ góp • Tổng lũy kế ${fmtVND(retItem.principal)}`;
    }

    // Charts
    const lineBase = metrics.deductLiab ? metrics.netWorth : metrics.grossAssets;
    const lineLbl = metrics.deductLiab ? 'Tài sản Ròng tại mốc đáo hạn (tỷ ₫)' : 'Tổng Tài sản Gộp tại mốc đáo hạn (tỷ ₫)';
    setTimeout(() => {
      window.WealthCharts.renderAllocation('chartAllocation', metrics.allocation, (catId) => {
        window.__selectAllocCat(catId);
      });
      window.WealthCharts.renderMaturityCashflow('chartMaturity', metrics.monthlyMaturities, lineBase, lineLbl);
      window.WealthCharts.renderYieldComparison(
        'chartYield',
        state.investments,
        metrics.avgBondRate,
        bankBench,
        Number(state.settings.sbvRateBenchmark ?? 4.5),
        Number(state.settings.us10yBenchmark ?? 4.38),
        cpi
      );
      if (retItem) window.WealthCharts.renderRetirementGrowth('chartRetirement', retItem.cashflows || []);
    }, 30);
  }

  function renderAllocationDetail(metrics) {
    const panel = document.getElementById('allocationDetailPanel');
    if (!panel) return;
    if (!selectedAllocationCat) {
      panel.style.display = 'none';
      return;
    }
    const cat = CAT_MAP[selectedAllocationCat] || { label: selectedAllocationCat, short: selectedAllocationCat, color: '#10b981' };
    const mode = state.settings.valuationMode;
    const items = state.investments.filter(i => i.category === selectedAllocationCat && i.includeInTotal !== false);
    if (!items.length) {
      panel.style.display = 'none';
      return;
    }
    const catTotal = items.reduce((s, i) => s + (mode === 'market' ? Number(i.marketValue || i.principal) : Number(i.principal || 0)), 0);
    const catProfit = items.reduce((s, i) => s + Number(i.expectedProfit || 0), 0);
    const pct = (catTotal / (metrics.grossAssets || 1)) * 100;

    panel.style.display = 'block';
    panel.innerHTML = `
      <div class="alloc-detail-head">
        <div>
          <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
            <span class="legend-dot" style="background:${cat.color}; width:12px; height:12px;"></span>
            <strong style="font-size:14px;">${esc(cat.label)}</strong>
            <span class="badge badge-green num">${items.length} khoản • ${pct.toFixed(1)}%</span>
          </div>
          <div style="font-size:12px; color:var(--text-secondary); margin-top:3px;">
            Tổng giá trị: <strong class="num" style="color:var(--text-primary);">${fmtVND(catTotal)}</strong>${catProfit > 0 ? ` • Lãi dự kiến: <strong class="num" style="color:var(--accent);">+${fmtVND(catProfit)}</strong>` : ''}
          </div>
        </div>
        <button class="btn btn-sm" onclick="window.__selectAllocCat(null)">Đóng ✕</button>
      </div>
      <div class="alloc-detail-list">
        ${items.map(it => {
          const val = mode === 'market' ? Number(it.marketValue || it.principal) : Number(it.principal || 0);
          const itemPct = (val / (catTotal || 1)) * 100;
          const dLeft = daysUntil(it.maturityDate);
          return `
            <div class="alloc-detail-item">
              <div style="min-width:0; flex:1;">
                <div style="font-weight:700; font-size:13px;">${esc(it.name)} ${it.code ? `<span class="badge badge-muted mono">${esc(it.code)}</span>` : ''}</div>
                <div style="font-size:11.5px; color:var(--text-secondary); margin-top:2px;">
                  Vốn giữ: <strong class="num">${fmtVND(it.principal)}</strong>
                  ${it.interestRate > 0 ? ` • LS <strong style="color:var(--accent);">${it.interestRate}%</strong>` : ''}
                  ${it.maturityDate ? ` • Đáo hạn <strong class="num">${fmtDateVN(it.maturityDate)}</strong>${dLeft !== null && dLeft >= 0 ? ` (còn ${dLeft}d)` : ''}` : ''}
                  ${it.expectedProfit > 0 ? ` • Lãi DK <strong class="num" style="color:var(--accent);">+${fmtShort(it.expectedProfit)}</strong>` : ''}
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                <div class="text-right num">
                  <div style="font-weight:800; font-size:13.5px;">${fmtShort(val)}</div>
                  <div style="font-size:11px; color:var(--text-muted);">${itemPct.toFixed(1)}% nhóm</div>
                </div>
                <button class="btn btn-sm" onclick="window.__editInv('${it.id}')">Sửa</button>
                <button class="btn btn-sm btn-amber" onclick="window.__openSettle('${it.id}')">Chốt</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  window.__selectAllocCat = (catId) => {
    selectedAllocationCat = (catId && selectedAllocationCat !== catId) ? catId : null;
    const metrics = computeMetrics();
    document.querySelectorAll('#allocationLegend .legend-row').forEach(el => {
      el.classList.toggle('active', !!selectedAllocationCat && el.getAttribute('onclick')?.includes(`'${selectedAllocationCat}'`));
    });
    renderAllocationDetail(metrics);
    if (selectedAllocationCat) {
      document.getElementById('allocationDetailPanel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  window.__toggleMatrixGroup = (catId) => {
    if (expandedMatrixGroups.has(catId)) expandedMatrixGroups.delete(catId);
    else expandedMatrixGroups.add(catId);
    renderAssetMatrix(computeMetrics());
  };

  function renderAssetMatrix(metrics) {
    document.getElementById('toggleDeductDebt').checked = metrics.deductLiab;
    document.querySelectorAll('#matrixViewToggle button').forEach(b => {
      b.classList.toggle('active', b.dataset.mview === matrixViewMode);
    });
    const mode = state.settings.valuationMode;

    document.getElementById('matrixBalanceBanner').innerHTML = `
      <div class="bal-item">
        <div class="bal-lbl">Tổng Tài Sản Gộp (Không trùng)</div>
        <div class="bal-val num">${fmtVND(metrics.grossAssets)}</div>
        <div class="bal-sub">Đã loại trừ ${fmtShort(metrics.totalRecoveredExcluded)} thu hồi chuyển kênh</div>
      </div>
      <div class="bal-item">
        <div class="bal-lbl">Gồm Lãi DBond Dự Kiến (+${fmtShort(metrics.totalExpectedProfit)})</div>
        <div class="bal-val num" style="color:var(--blue);">${fmtVND(metrics.grossAssets + metrics.totalExpectedProfit)}</div>
        <div class="bal-sub">Vốn gốc đang nắm giữ: ${fmtShort(metrics.grossPrincipal)}</div>
      </div>
      <div class="bal-item debt">
        <div class="bal-lbl">Trừ: Nghĩa vụ Nợ dài hạn</div>
        <div class="bal-val num" style="color:var(--danger);">-${fmtVND(metrics.totalLiabilities)}</div>
        <div class="bal-sub">nghĩa vụ nợ dài hạn (dự kiến 15–20 năm nữa)</div>
      </div>
      <div class="bal-item net">
        <div class="bal-lbl">= Tài Sản Ròng Thực Tế (Net Worth)</div>
        <div class="bal-val num" style="color:var(--accent);">${fmtVND(metrics.netWorth)}</div>
        <div class="bal-sub">Bao gồm lãi DK: <strong class="num">${fmtShort(metrics.netWorth + metrics.totalExpectedProfit)}</strong></div>
      </div>
    `;

    // Gom nhóm theo từng Category để dễ theo dõi cả Tổng quan lẫn Chi tiết
    const groups = [];
    window.WEALTH_SEED.categories.forEach(c => {
      const items = state.investments.filter(i => i.category === c.id);
      if (!items.length) return;
      let initSum = 0, recSum = 0, pSum = 0, valSum = 0, epSum = 0;
      items.forEach(inv => {
        const initP = Number(inv.initialPrincipal || inv.principal || 0);
        const recP = Number(inv.recoveredPrincipal || Math.max(0, initP - Number(inv.principal || 0)));
        initSum += initP;
        recSum += recP;
        if (inv.includeInTotal !== false) {
          const p = Number(inv.principal || 0);
          pSum += p;
          valSum += mode === 'market' ? Number(inv.marketValue || p) : p;
          epSum += Number(inv.expectedProfit || 0);
        }
      });
      groups.push({ cat: c, items, initSum, recSum, pSum, valSum, epSum, pct: (valSum / (metrics.grossAssets || 1)) * 100 });
    });
    groups.sort((a, b) => b.valSum - a.valSum);

    // Desktop Matrix Table (Grouped Accordion / Full Detailed)
    const rowsHtml = groups.map(g => {
      const isExpanded = matrixViewMode === 'detailed' || expandedMatrixGroups.has(g.cat.id);
      const groupRow = `
        <tr class="matrix-group-row ${isExpanded ? 'expanded' : ''}" onclick="window.__toggleMatrixGroup('${g.cat.id}')">
          <td style="border-left:4px solid ${g.cat.color};">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <span class="matrix-chevron">▸</span>
              <span>${esc(g.cat.label)}</span>
              <span class="badge badge-muted">${g.items.length} khoản</span>
            </div>
          </td>
          <td class="text-right num">${fmtShort(g.initSum)}</td>
          <td class="text-right num" style="color:${g.recSum > 0 ? 'var(--amber)' : 'var(--text-muted)'};">${g.recSum > 0 ? '-' + fmtShort(g.recSum) : '—'}</td>
          <td class="text-right num">${fmtShort(g.pSum)}</td>
          <td class="text-right num" style="font-size:13.5px;">${fmtShort(g.valSum)}</td>
          <td class="text-right num" style="color:var(--accent);">${g.epSum > 0 ? '+' + fmtShort(g.epSum) : '—'}</td>
          <td class="text-right num" style="color:var(--blue);">${fmtShort(g.valSum + g.epSum)}</td>
          <td class="text-right">
            <div class="matrix-share-wrap">
              <span class="num" style="font-size:12px;">${g.pct.toFixed(1)}%</span>
              <div class="matrix-share-bar"><div class="matrix-share-fill" style="width:${Math.min(100, g.pct)}%; background:${g.cat.color};"></div></div>
            </div>
          </td>
          <td class="text-center"><span style="font-size:11px; color:var(--text-muted);">${isExpanded ? 'Thu gọn' : 'Xem chi tiết'}</span></td>
        </tr>
      `;

      const childRows = isExpanded ? g.items.map(inv => {
        const initP = Number(inv.initialPrincipal || inv.principal || 0);
        const recP = Number(inv.recoveredPrincipal || Math.max(0, initP - Number(inv.principal || 0)));
        const p = Number(inv.principal || 0);
        const val = mode === 'market' ? Number(inv.marketValue || p) : p;
        const ep = Number(inv.expectedProfit || 0);
        const included = inv.includeInTotal !== false;
        const pct = included ? (val / (metrics.grossAssets || 1)) * 100 : 0;

        return `
          <tr class="matrix-child-row" style="${!included ? 'opacity:0.5; text-decoration:line-through;' : ''}">
            <td class="matrix-child-name">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <strong>${esc(inv.name)}</strong>
                ${inv.interestRate > 0 ? `<span class="badge badge-green num">${inv.interestRate}%</span>` : ''}
                ${inv.maturityDate ? `<span class="badge badge-muted num">${fmtDateVN(inv.maturityDate)}</span>` : ''}
                ${!included ? '<span class="badge badge-amber">Đã loại trừ</span>' : ''}
              </div>
              ${inv.reinvestedNote ? `<div style="font-size:11px; color:var(--amber); margin-top:2px;">${esc(inv.reinvestedNote)}</div>` : ''}
            </td>
            <td class="text-right num">${fmtShort(initP)}</td>
            <td class="text-right num" style="color:${recP > 0 ? 'var(--amber)' : 'var(--text-muted)'};">${recP > 0 ? '-' + fmtShort(recP) : '—'}</td>
            <td class="text-right num">${fmtShort(p)}</td>
            <td class="text-right num"><strong>${fmtShort(val)}</strong></td>
            <td class="text-right num" style="color:var(--accent);">${ep > 0 ? '+' + fmtShort(ep) : '—'}</td>
            <td class="text-right num">${fmtShort(val + ep)}</td>
            <td class="text-right num" style="color:var(--text-muted);">${pct.toFixed(1)}%</td>
            <td class="text-center">
              <div style="display:flex; gap:4px; justify-content:center;">
                <button class="btn btn-sm" onclick="event.stopPropagation(); window.__editInv('${inv.id}')">Sửa</button>
                <button class="btn btn-sm btn-amber" onclick="event.stopPropagation(); window.__openSettle('${inv.id}')">Chốt</button>
              </div>
            </td>
          </tr>
        `;
      }).join('') : '';

      return groupRow + childRows;
    }).join('');

    const footerHtml = `
      <tr style="background:var(--bg-card-elevated); font-weight:700;">
        <td>TỔNG TÀI SẢN GỘP (Chống trùng lặp • 0đ Cổ phiếu)</td>
        <td class="text-right num">${fmtShort(metrics.totalInitialPrincipal)}</td>
        <td class="text-right num" style="color:var(--amber);">-${fmtShort(metrics.totalRecoveredExcluded)}</td>
        <td class="text-right num">${fmtShort(metrics.grossPrincipal)}</td>
        <td class="text-right num">${fmtShort(metrics.grossAssets)}</td>
        <td class="text-right num" style="color:var(--accent);">+${fmtShort(metrics.totalExpectedProfit)}</td>
        <td class="text-right num" style="color:var(--blue);">${fmtShort(metrics.grossAssets + metrics.totalExpectedProfit)}</td>
        <td class="text-right num">100%</td>
        <td></td>
      </tr>
      <tr style="background:rgba(239,68,68,0.08); font-weight:700; color:var(--danger);">
        <td colspan="4">TRỪ: NGHĨA VỤ NỢ DÀI HẠN (nghĩa vụ nợ dài hạn — 15 đến 20 năm nữa)</td>
        <td class="text-right num">-${fmtShort(metrics.totalLiabilities)}</td>
        <td class="text-right num">—</td>
        <td class="text-right num">-${fmtShort(metrics.totalLiabilities)}</td>
        <td class="text-right num">-${((metrics.totalLiabilities / (metrics.grossAssets || 1)) * 100).toFixed(1)}%</td>
        <td></td>
      </tr>
      <tr style="background:rgba(16,185,129,0.12); font-weight:800;">
        <td colspan="4" style="color:var(--accent);">= TÀI SẢN RÒNG THỰC TẾ (NET WORTH)</td>
        <td class="text-right num" style="color:var(--accent); font-size:14.5px;">${fmtVND(metrics.netWorth)}</td>
        <td class="text-right num" style="color:var(--accent);">+${fmtShort(metrics.totalExpectedProfit)}</td>
        <td class="text-right num" style="color:var(--accent); font-size:14.5px;">${fmtVND(metrics.netWorth + metrics.totalExpectedProfit)}</td>
        <td class="text-right num" style="color:var(--accent);">${((metrics.netWorth / (metrics.grossAssets || 1)) * 100).toFixed(1)}%</td>
        <td></td>
      </tr>
    `;
    document.getElementById('assetMatrixBody').innerHTML = rowsHtml + footerHtml;

    // Mobile Matrix Cards (Grouped Collapsible / Full Detailed)
    document.getElementById('assetMatrixMobile').innerHTML = groups.map(g => {
      const isExpanded = matrixViewMode === 'detailed' || expandedMatrixGroups.has(g.cat.id);
      return `
        <div class="m-card" style="border-left:4px solid ${g.cat.color};">
          <div class="m-card-head" style="cursor:pointer; margin-bottom:${isExpanded ? '10px' : '0'};" onclick="window.__toggleMatrixGroup('${g.cat.id}')">
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <span class="m-card-title">${isExpanded ? '▾' : '▸'} ${esc(g.cat.short)}</span>
                <span class="badge badge-muted">${g.items.length} khoản</span>
              </div>
              <div class="m-card-sub">
                Hiện tại <strong class="num" style="color:var(--text-primary);">${fmtShort(g.valSum)}</strong>
                ${g.epSum > 0 ? ` • Lãi DK <strong class="num" style="color:var(--accent);">+${fmtShort(g.epSum)}</strong>` : ''}
                ${g.recSum > 0 ? ` • Trừ trùng -${fmtShort(g.recSum)}` : ''}
              </div>
            </div>
            <span class="badge badge-green num">${g.pct.toFixed(1)}%</span>
          </div>
          ${isExpanded ? `
            <div style="display:flex; flex-direction:column; gap:8px; padding-top:8px; border-top:1px solid var(--border);">
              ${g.items.map(inv => {
                const val = mode === 'market' ? Number(inv.marketValue || inv.principal) : Number(inv.principal || 0);
                const ep = Number(inv.expectedProfit || 0);
                return `
                  <div style="padding:9px 10px; border-radius:10px; background:var(--bg-card); border:1px solid var(--border);">
                    <div style="display:flex; justify-content:space-between; gap:6px; align-items:flex-start;">
                      <strong style="font-size:13px;">${esc(inv.name)}</strong>
                      <strong class="num" style="font-size:13px; white-space:nowrap;">${fmtShort(val)}</strong>
                    </div>
                    <div style="font-size:11.5px; color:var(--text-muted); margin:3px 0 7px;">
                      Vốn: ${fmtShort(inv.principal)}${ep > 0 ? ` • Lãi DK: +${fmtShort(ep)}` : ''}${inv.maturityDate ? ` • Hạn: ${fmtDateVN(inv.maturityDate)}` : ''}
                    </div>
                    <div style="display:flex; gap:6px;">
                      <button class="btn btn-sm" style="flex:1;" onclick="window.__editInv('${inv.id}')">Sửa</button>
                      <button class="btn btn-sm btn-amber" style="flex:1;" onclick="window.__openSettle('${inv.id}')">Chốt</button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    // Liabilities list
    const liabs = state.liabilities || [];
    document.getElementById('liabilitiesTotalBadge').textContent = `Tổng nợ: ${fmtVND(metrics.totalLiabilities)}`;
    document.getElementById('liabilitiesList').innerHTML = liabs.map(l => `
      <div class="alert-item urgent">
        <div>
          <div class="alert-title">${esc(l.name)} — <span class="num" style="color:var(--danger);">${fmtVND(l.amount)}</span></div>
          <div class="alert-meta">Thời hạn: <strong>${esc(l.dueTerm || 'Chưa xác định')}</strong> • LS: ${l.interestRate || 0}%/năm${l.note ? ' • ' + esc(l.note) : ''}</div>
        </div>
        <div style="display:flex; gap:5px;">
          <button class="btn btn-sm" onclick="window.__editLiability('${l.id}')">Sửa</button>
          <button class="btn btn-sm btn-danger" onclick="window.__deleteLiability('${l.id}')">Xóa</button>
        </div>
      </div>
    `).join('') || `<div style="font-size:12.5px; color:var(--text-muted);">Chưa ghi nhận nghĩa vụ nợ nào.</div>`;
  }

  function renderDbondMaturityDetail(metrics) {
    const base = metrics.deductLiab ? metrics.netWorth : metrics.grossAssets;
    let cumProfit = 0;
    document.getElementById('dbondMaturityDetailList').innerHTML = metrics.monthlyMaturities.map(m => {
      cumProfit += Number(m.profit || 0);
      const wealthAtMilestone = base + cumProfit;
      return `
        <div class="mat-month-box">
          <div class="mat-month-head">
            <strong>Tháng ${esc(m.label)}</strong>
            <span class="badge badge-blue num">${fmtShort(m.principal + m.profit)}</span>
          </div>
          ${m.items.map(it => `
            <div class="mat-item-line">
              <span style="color:var(--text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(it.code || it.name)} <small>(${fmtDateVN(it.maturityDate).slice(0, 5)})</small></span>
              <span class="num"><strong>${fmtShort(it.principal)}</strong> <span style="color:var(--accent);">+${fmtShort(it.expectedProfit)}</span></span>
            </div>
          `).join('')}
          <div class="mat-wealth-foot num">
            <span>★ ${metrics.deductLiab ? 'TS Ròng' : 'Tổng TS'} mốc này:</span>
            <span>${fmtShort(wealthAtMilestone)}</span>
          </div>
        </div>
      `;
    }).join('');
  }

  // ==================== RENDER PORTFOLIO ====================
  function renderPortfolio() {
    document.getElementById('navActiveCount').textContent = state.investments.length;

    const pills = [{ id: 'all', label: `Tất cả (${state.investments.length})` }];
    window.WEALTH_SEED.categories.forEach(c => {
      const cnt = state.investments.filter(i => i.category === c.id).length;
      if (cnt > 0) pills.push({ id: c.id, label: `${c.short} (${cnt})` });
    });
    document.getElementById('categoryPills').innerHTML = pills.map(p => `
      <button class="pill ${activeCategoryFilter === p.id ? 'active' : ''}" data-cat="${p.id}">${esc(p.label)}</button>
    `).join('');

    const q = (document.getElementById('portfolioSearch').value || '').trim().toLowerCase();
    const sortBy = document.getElementById('portfolioSort').value;
    const mode = state.settings.valuationMode;

    let list = state.investments.filter(inv => {
      if (activeCategoryFilter !== 'all' && inv.category !== activeCategoryFilter) return false;
      if (q) {
        const hay = `${inv.name} ${inv.code} ${inv.account} ${inv.type} ${inv.note}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      const va = mode === 'market' ? (a.marketValue || a.principal) : a.principal;
      const vb = mode === 'market' ? (b.marketValue || b.principal) : b.principal;
      if (sortBy === 'value_desc') return vb - va;
      if (sortBy === 'rate_desc') return (b.interestRate || 0) - (a.interestRate || 0);
      if (sortBy === 'date_desc') return (b.investDate || '').localeCompare(a.investDate || '');
      if (sortBy === 'maturity_asc') return (a.maturityDate || '9999-12-31').localeCompare(b.maturityDate || '9999-12-31');
      return 0;
    });

    document.getElementById('portfolioTableBody').innerHTML = list.map(inv => {
      const cat = CAT_MAP[inv.category] || { short: inv.category, color: '#94a3b8' };
      const val = mode === 'market' ? (inv.marketValue || inv.principal) : inv.principal;
      const dLeft = daysUntil(inv.maturityDate);
      const maturityTag = inv.status === 'overdue_recovery'
        ? `<span class="badge badge-red">Đang thu hồi</span>`
        : dLeft !== null
          ? `<span class="badge ${dLeft <= 35 ? 'badge-red' : dLeft <= 90 ? 'badge-amber' : 'badge-green'}">${dLeft >= 0 ? `Còn ${dLeft} ngày` : `Quá hạn ${Math.abs(dLeft)}d`}</span>`
          : `<span class="badge badge-muted">Dài hạn</span>`;

      const profitCell = inv.expectedProfit > 0
        ? `<div class="num" style="color:var(--accent); font-weight:700;">+${fmtVND(inv.expectedProfit)}</div><div style="font-size:11px; color:var(--text-muted);">Dự kiến</div>`
        : inv.receivedInterest > 0
          ? `<div class="num" style="color:var(--blue); font-weight:700;">+${fmtVND(inv.receivedInterest)}</div><div style="font-size:11px; color:var(--text-muted);">Đã nhận</div>`
          : (val - inv.principal !== 0)
            ? `<div class="num" style="color:${val > inv.principal ? 'var(--accent)' : 'var(--danger)'}; font-weight:700;">${val > inv.principal ? '+' : ''}${fmtVND(val - inv.principal)}</div><div style="font-size:11px; color:var(--text-muted);">Tạm tính</div>`
            : `<span class="mono" style="color:var(--text-muted);">—</span>`;

      const hasCashflow = Array.isArray(inv.cashflows) || ['ks_bonds', 'retirement', 'business'].includes(inv.category);

      return `
        <tr style="${inv.includeInTotal === false ? 'opacity:0.55;' : ''}">
          <td>
            <div style="display:flex; align-items:center; gap:7px; flex-wrap:wrap;">
              <span class="legend-dot" style="background:${cat.color}"></span>
              <strong>${esc(inv.name)}</strong>
              ${inv.code ? `<span class="badge badge-muted mono">${esc(inv.code)}</span>` : ''}
              ${inv.includeInTotal === false ? `<span class="badge badge-amber">Không cộng tổng</span>` : ''}
            </div>
            <div style="font-size:11.5px; color:var(--text-muted); margin-top:2px;">${esc(inv.account || cat.short)}${inv.note ? ' • ' + esc(inv.note.slice(0, 72)) + (inv.note.length > 72 ? '…' : '') : ''}</div>
          </td>
          <td>
            <div>${esc(inv.type || '—')}</div>
            <div style="font-size:11.5px; color:var(--text-muted);" class="num">${inv.quantity ? Number(inv.quantity).toLocaleString('vi-VN') + ' ' + esc(inv.unit || '') : ''}</div>
          </td>
          <td class="text-right num">${fmtVND(inv.principal)}</td>
          <td class="text-right num"><strong>${fmtVND(val)}</strong></td>
          <td class="text-center">
            <div class="num" style="font-size:12px;">${fmtDateVN(inv.investDate)} → ${fmtDateVN(inv.maturityDate)}</div>
            <div style="margin-top:3px;">${maturityTag}</div>
          </td>
          <td class="text-right num">${inv.interestRate > 0 ? `<strong style="color:var(--accent);">${inv.interestRate}%</strong>` : `<span style="font-size:11.5px; color:var(--text-muted);">${esc(inv.interestLabel || '—')}</span>`}</td>
          <td class="text-right">${profitCell}</td>
          <td class="text-center">
            <div style="display:flex; gap:4px; justify-content:center; flex-wrap:wrap;">
              ${hasCashflow ? `<button class="btn btn-sm" onclick="window.__openCashflow('${inv.id}')">Kỳ (${(inv.cashflows || []).length})</button>` : ''}
              <button class="btn btn-sm" onclick="window.__editInv('${inv.id}')">Sửa</button>
              <button class="btn btn-sm btn-amber" onclick="window.__openSettle('${inv.id}')">Chốt</button>
              <button class="btn btn-sm btn-danger" onclick="window.__deleteInv('${inv.id}')">Xóa</button>
            </div>
          </td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="8" class="text-center" style="padding:26px; color:var(--text-muted);">Không tìm thấy khoản đầu tư phù hợp.</td></tr>`;

    document.getElementById('portfolioMobileCards').innerHTML = list.map(inv => {
      const cat = CAT_MAP[inv.category] || { short: inv.category, color: '#94a3b8' };
      const val = mode === 'market' ? (inv.marketValue || inv.principal) : inv.principal;
      const dLeft = daysUntil(inv.maturityDate);
      const badge = inv.status === 'overdue_recovery'
        ? `<span class="badge badge-red">Đang thu hồi</span>`
        : dLeft !== null
          ? `<span class="badge ${dLeft <= 35 ? 'badge-red' : dLeft <= 90 ? 'badge-amber' : 'badge-green'}">${dLeft >= 0 ? `Còn ${dLeft}d` : `Quá hạn`}</span>`
          : `<span class="badge badge-muted">${esc(cat.short)}</span>`;

      const pnlVal = inv.expectedProfit > 0 ? `+${fmtShort(inv.expectedProfit)}`
        : inv.receivedInterest > 0 ? `+${fmtShort(inv.receivedInterest)} (nhận)`
        : (val - inv.principal !== 0) ? `${val > inv.principal ? '+' : ''}${fmtShort(val - inv.principal)}` : '—';
      const pnlColor = inv.expectedProfit > 0 || val > inv.principal ? 'var(--accent)' : inv.receivedInterest > 0 ? 'var(--blue)' : val < inv.principal ? 'var(--danger)' : 'var(--text-muted)';
      const hasCashflow = Array.isArray(inv.cashflows) || ['ks_bonds', 'retirement', 'business'].includes(inv.category);

      return `
        <div class="m-card" style="${inv.includeInTotal === false ? 'opacity:0.6;' : ''}">
          <div class="m-card-head">
            <div style="min-width:0;">
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <span class="legend-dot" style="background:${cat.color}"></span>
                <span class="m-card-title">${esc(inv.name)}</span>
              </div>
              <div class="m-card-sub">${esc(inv.account || cat.short)} ${inv.quantity ? '• ' + Number(inv.quantity).toLocaleString('vi-VN') + ' ' + esc(inv.unit || '') : ''}</div>
            </div>
            ${badge}
          </div>
          <div class="m-card-grid">
            <div><div class="m-kv-label">Giá trị hiện tại</div><div class="m-kv-val num">${fmtShort(val)}</div></div>
            <div><div class="m-kv-label">Vốn đang giữ</div><div class="m-kv-val num" style="color:var(--text-secondary);">${fmtShort(inv.principal)}</div></div>
            <div><div class="m-kv-label">${inv.interestRate > 0 ? 'Lãi suất / Đáo hạn' : 'Ngày đầu tư'}</div><div class="m-kv-val num" style="font-size:12.5px;">${inv.interestRate > 0 ? `<span style="color:var(--accent);">${inv.interestRate}%</span> · ${fmtDateVN(inv.maturityDate)}` : fmtDateVN(inv.investDate)}</div></div>
            <div><div class="m-kv-label">Lãi DK / Tạm tính</div><div class="m-kv-val num" style="color:${pnlColor};">${pnlVal}</div></div>
          </div>
          <div class="m-card-actions">
            ${hasCashflow ? `<button class="btn" onclick="window.__openCashflow('${inv.id}')">Kỳ (${(inv.cashflows || []).length})</button>` : ''}
            <button class="btn" onclick="window.__editInv('${inv.id}')">Sửa</button>
            <button class="btn btn-amber" onclick="window.__openSettle('${inv.id}')">Chốt</button>
            <button class="btn btn-danger" onclick="window.__deleteInv('${inv.id}')">Xóa</button>
          </div>
        </div>
      `;
    }).join('');

    // Closed deals
    const closed = state.closedDeals || [];
    const sumClosedCapital = closed.reduce((s, d) => s + Number(d.principal || 0), 0);
    const sumClosedProfit = closed.reduce((s, d) => s + Number(d.profit || 0), 0);
    const winCount = closed.filter(d => Number(d.profit || 0) >= 0).length;
    const winRate = closed.length ? Math.round((winCount / closed.length) * 100) : 0;

    document.getElementById('closedDealsSummary').textContent = `${closed.length} thương vụ`;
    document.getElementById('realizedPnlStrip').innerHTML = `
      <div class="pnl-stat-box"><div class="lbl">Tổng Lãi/Lỗ đã chốt</div><div class="val num" style="color:${sumClosedProfit >= 0 ? 'var(--accent)' : 'var(--danger)'};">${sumClosedProfit >= 0 ? '+' : ''}${fmtShort(sumClosedProfit)}</div></div>
      <div class="pnl-stat-box"><div class="lbl">Tổng vốn đã chốt</div><div class="val num">${fmtShort(sumClosedCapital)}</div></div>
      <div class="pnl-stat-box"><div class="lbl">Tỷ lệ chốt lãi</div><div class="val num">${winRate}% <span style="font-size:11px; color:var(--text-muted);">(${winCount}/${closed.length})</span></div></div>
    `;

    document.getElementById('closedDealsBody').innerHTML = closed.map(d => `
      <tr>
        <td><strong>${esc(d.name)}</strong><div style="font-size:11.5px; color:var(--text-muted);">${esc(d.account)}</div></td>
        <td class="text-right num">${fmtVND(d.principal)}</td>
        <td class="text-center num">${fmtDateVN(d.investDate)} → ${fmtDateVN(d.closeDate)}</td>
        <td class="text-right num">${fmtVND(d.proceeds)}</td>
        <td class="text-right num" style="color:${d.profit >= 0 ? 'var(--accent)' : 'var(--danger)'}; font-weight:700;">${d.profit >= 0 ? '+' : ''}${fmtVND(d.profit)}</td>
        <td class="text-right num" style="color:${d.roi >= 0 ? 'var(--accent)' : 'var(--danger)'};">${d.roi >= 0 ? '+' : ''}${Number(d.roi || 0).toFixed(2)}%</td>
        <td style="font-size:12px; color:var(--text-secondary);">${esc(d.note || '')}</td>
        <td class="text-center">
          <div style="display:flex; gap:4px; justify-content:center;">
            <button class="btn btn-sm" onclick="window.__editClosed('${d.id}')">Sửa</button>
            <button class="btn btn-sm btn-danger" onclick="window.__deleteClosed('${d.id}')">✕</button>
          </div>
        </td>
      </tr>
    `).join('');

    document.getElementById('closedMobileCards').innerHTML = closed.map(d => {
      const isWin = Number(d.profit || 0) >= 0;
      return `
        <div class="m-card">
          <div class="m-card-head">
            <div><div class="m-card-title">${esc(d.name)}</div><div class="m-card-sub">${esc(d.account)} • ${fmtDateVN(d.investDate)} → ${fmtDateVN(d.closeDate)}</div></div>
            <span class="badge ${isWin ? 'badge-green' : 'badge-red'}">${isWin ? 'LÃI' : 'LỖ'} ${Number(d.roi || 0) >= 0 ? '+' : ''}${Number(d.roi || 0).toFixed(1)}%</span>
          </div>
          <div class="m-card-grid" style="margin-bottom:8px;">
            <div><div class="m-kv-label">Vốn chốt → Thực thu</div><div class="m-kv-val num" style="font-size:12.5px;">${fmtShort(d.principal)} → ${fmtShort(d.proceeds)}</div></div>
            <div><div class="m-kv-label">Lãi / Lỗ ròng</div><div class="m-kv-val num" style="color:${isWin ? 'var(--accent)' : 'var(--danger)'};">${isWin ? '+' : ''}${fmtShort(d.profit)}</div></div>
          </div>
          <div class="m-card-actions">
            <button class="btn" onclick="window.__editClosed('${d.id}')">Sửa</button>
            <button class="btn btn-danger" onclick="window.__deleteClosed('${d.id}')">Xóa</button>
          </div>
        </div>
      `;
    }).join('');
  }

  // ==================== RENDER VN STOCK BOARD ====================
  function priceColorClass(price, ref, ceil, floor) {
    if (!price || !ref) return 'vn-ref';
    if (ceil && price >= ceil) return 'vn-ceil';
    if (floor && price <= floor) return 'vn-floor';
    if (price > ref) return 'vn-up';
    if (price < ref) return 'vn-down';
    return 'vn-ref';
  }

  function renderStocks() {
    document.getElementById('indicesGrid').innerHTML = (state.marketIndices || []).map(idx => {
      const cls = idx.change > 0 ? 'vn-up' : idx.change < 0 ? 'vn-down' : 'vn-ref';
      const sign = idx.change > 0 ? '+' : '';
      return `
        <div class="index-card">
          <div class="index-name">${esc(idx.name)}</div>
          <div class="index-val num ${cls}">${Number(idx.value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
          <div class="num ${cls}" style="font-size:12px;">${sign}${Number(idx.change).toFixed(2)} (${sign}${Number(idx.changePct).toFixed(2)}%)</div>
          <div class="index-meta"><span>KL: ${esc(idx.volume || '—')}</span><span>${esc(idx.valueBn || '')}</span></div>
        </div>
      `;
    }).join('');

    const heldCodes = new Set(state.investments.filter(i => i.category === 'stocks' && i.code && i.includeInTotal !== false).map(i => i.code.toUpperCase()));
    const filtered = state.stocksWatchlist.filter(s => {
      if (activeExchangeFilter === 'PORTFOLIO') return heldCodes.has(s.symbol.toUpperCase());
      if (activeExchangeFilter !== 'ALL' && s.exchange !== activeExchangeFilter) return false;
      return true;
    });

    document.getElementById('stocksTableBody').innerHTML = filtered.map(s => {
      const diff = s.price - s.ref;
      const pct = s.ref > 0 ? (diff / s.ref) * 100 : 0;
      const cls = priceColorClass(s.price, s.ref, s.ceil, s.floor);
      const isHeld = heldCodes.has(s.symbol.toUpperCase());
      return `
        <tr class="${isHeld ? 'stock-row-highlight' : ''}">
          <td class="mono ${cls}" style="font-size:14px; font-weight:800;">${esc(s.symbol)} ${isHeld ? '<span class="badge badge-green">Giữ</span>' : ''}</td>
          <td><div style="font-weight:600;">${esc(s.name)}</div><div style="font-size:11.5px; color:var(--text-muted);">${esc(s.sector || '')}</div></td>
          <td class="text-center"><span class="badge badge-muted">${esc(s.exchange)}</span></td>
          <td class="text-right num vn-ceil">${(s.ceil / 1000).toFixed(2)}</td>
          <td class="text-right num vn-floor">${(s.floor / 1000).toFixed(2)}</td>
          <td class="text-right num vn-ref">${(s.ref / 1000).toFixed(2)}</td>
          <td class="text-right num ${cls}" style="font-size:14px;">${(s.price / 1000).toFixed(2)}</td>
          <td class="text-right num ${cls}">${diff > 0 ? '+' : ''}${(diff / 1000).toFixed(2)}</td>
          <td class="text-right num ${cls}">${pct > 0 ? '+' : ''}${pct.toFixed(2)}%</td>
          <td class="text-right num" style="font-size:12px;">${(s.high / 1000).toFixed(2)} / ${(s.low / 1000).toFixed(2)}</td>
          <td class="text-right num">${Number(s.vol || 0).toLocaleString('vi-VN')}</td>
          <td class="text-center">
            <div style="display:flex; gap:4px; justify-content:center;">
              <button class="btn btn-sm" onclick="window.__editStockPrice('${s.symbol}')">Sửa</button>
              <button class="btn btn-sm btn-danger" onclick="window.__removeStock('${s.symbol}')">✕</button>
            </div>
          </td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="12" class="text-center" style="padding:20px; color:var(--text-muted);">Hiện tại danh mục không nắm giữ cổ phiếu nào.</td></tr>`;

    document.getElementById('stocksMobileCards').innerHTML = filtered.map(s => {
      const diff = s.price - s.ref;
      const pct = s.ref > 0 ? (diff / s.ref) * 100 : 0;
      const cls = priceColorClass(s.price, s.ref, s.ceil, s.floor);
      return `
        <div class="m-card">
          <div class="ms-top">
            <div>
              <div style="display:flex; align-items:center; gap:6px;"><span class="mono ${cls}" style="font-size:16px; font-weight:800;">${esc(s.symbol)}</span><span class="badge badge-muted">${esc(s.exchange)}</span></div>
              <div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">${esc(s.name)}</div>
            </div>
            <div>
              <div class="ms-price num ${cls}">${(s.price / 1000).toFixed(2)}</div>
              <div class="num ${cls}" style="font-size:12px; text-align:right;">${diff > 0 ? '+' : ''}${(diff / 1000).toFixed(2)} (${pct > 0 ? '+' : ''}${pct.toFixed(2)}%)</div>
            </div>
          </div>
          <div class="ms-subbar num">
            <span>TC <strong class="vn-ref">${(s.ref / 1000).toFixed(2)}</strong></span>
            <span>Trần <strong class="vn-ceil">${(s.ceil / 1000).toFixed(2)}</strong></span>
            <span>Sàn <strong class="vn-floor">${(s.floor / 1000).toFixed(2)}</strong></span>
            <span>KL <strong>${s.vol >= 1e6 ? (s.vol / 1e6).toFixed(1) + 'M' : (s.vol / 1e3).toFixed(0) + 'K'}</strong></span>
          </div>
          <div style="display:flex; gap:6px; margin-top:8px;">
            <button class="btn btn-sm" style="flex:1;" onclick="window.__editStockPrice('${s.symbol}')">Sửa giá</button>
            <button class="btn btn-sm btn-danger" onclick="window.__removeStock('${s.symbol}')">Xóa</button>
          </div>
        </div>
      `;
    }).join('') || `<div class="text-center" style="padding:20px; color:var(--text-muted);">Hiện tại danh mục không nắm giữ cổ phiếu nào.</div>`;
  }

  // ==================== RENDER MACRO, NEWS, AI & SETTINGS ====================
  function renderMacroAndNews() {
    const renderCards = (arr) => (arr || []).map(m => `
      <div class="macro-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
          <span class="macro-label">${esc(m.name)}</span>
          <span class="badge ${m.status === 'good' ? 'badge-green' : m.status === 'warning' ? 'badge-red' : 'badge-amber'}">${esc(m.change)}</span>
        </div>
        <div class="macro-val num">${esc(m.value)}</div>
        <div class="macro-detail">${esc(m.detail)}</div>
      </div>
    `).join('');
    document.getElementById('domesticMacroGrid').innerHTML = renderCards(state.macroIndicators?.domestic);
    document.getElementById('intlMacroGrid').innerHTML = renderCards(state.macroIndicators?.international);

    const news = (state.newsItems || []).filter(n => activeNewsRegion === 'all' || n.region === activeNewsRegion);
    document.getElementById('newsList').innerHTML = news.map(n => `
      <article class="news-card">
        <div class="news-meta">
          <span class="badge ${n.region === 'domestic' ? 'badge-green' : 'badge-blue'}">${n.region === 'domestic' ? 'Trong nước' : 'Quốc tế'}</span>
          <span class="badge ${n.impact === 'positive' ? 'badge-green' : n.impact === 'caution' ? 'badge-red' : 'badge-amber'}">${n.impact === 'positive' ? 'Tích cực' : n.impact === 'caution' ? 'Thận trọng' : 'Trung tính'}</span>
          <span>${esc(n.source)} • ${esc(n.publishedAt)}</span>
        </div>
        <h3 class="news-title"><a href="${esc(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)} ↗</a></h3>
        <p class="news-summary">${esc(n.summary)}</p>
        <div class="news-impact"><strong>Tác động danh mục:</strong> ${esc(n.portfolioRelevance)}</div>
      </article>
    `).join('');
  }

  function renderAI(metrics) {
    const q = window.WealthAI.computeQuantAnalysis(state, metrics);
    document.getElementById('aiHealthScore').textContent = q.score;
    const ring = document.getElementById('aiScoreRing');
    ring.style.borderColor = q.score >= 78 ? '#10b981' : q.score >= 62 ? '#f59e0b' : '#ef4444';

    const hasKey = !!(state.settings.aiApiKey && state.settings.aiApiKey.trim());
    document.getElementById('aiEngineStatus').innerHTML = hasKey
      ? `Chế độ <strong>AI Trực tuyến (${esc(state.settings.aiProvider.toUpperCase())})</strong> sẵn sàng phân tích theo Ma trận Tài sản &amp; Nợ nợ dài hạn.`
      : `Đang chạy <strong>Bộ máy Định lượng Nội bộ</strong> (0đ cổ phiếu, trừ nợ nợ dài hạn nghĩa vụ nợ dài hạn). Nhập Gemini API Key để bật AI LLM.`;

    document.getElementById('aiTrendMatrix').innerHTML = q.assetOutlooks.map(o => `
      <div class="trend-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px;">
          <strong style="font-size:13px;">${esc(o.asset)}</strong>
          <span class="mono" style="font-weight:700; color:var(--accent); font-size:12px;">${o.score}</span>
        </div>
        <div style="margin-bottom:7px;"><span class="badge ${o.badge}">${esc(o.stance)}</span> <span style="font-size:11px; color:var(--text-muted);">${o.horizon}</span></div>
        <div style="font-size:12px; color:var(--text-secondary); line-height:1.45;">${esc(o.rationale)}</div>
      </div>
    `).join('');

    document.getElementById('aiScenariosBox').innerHTML = `
      <div style="margin-bottom:12px; padding:12px; border-radius:10px; background:var(--bg-card-elevated); border:1px solid var(--border); font-size:12.5px;">
        <div style="display:flex; justify-content:space-between; margin-bottom:5px;"><span>Hiệu suất BQ DBond:</span><strong class="num" style="color:var(--accent);">${q.weightedRate.toFixed(2)}%/năm (+${q.spreadVsBank.toFixed(2)}% vs TK)</strong></div>
        <div style="display:flex; justify-content:space-between; margin-bottom:5px;"><span>Tỷ lệ Nợ dài hạn / Tổng TS Gộp:</span><strong class="num">${q.debtToAsset.toFixed(1)}% (${fmtShort(q.totalLiabilities)})</strong></div>
        <div style="display:flex; justify-content:space-between; margin-bottom:7px;"><span>Tỷ trọng VNDirect DBond:</span><strong class="num">${q.vndShare.toFixed(1)}% TS Gộp</strong></div>
        <div style="font-size:11.5px; color:var(--text-secondary); border-top:1px solid var(--border); padding-top:7px;">
          <strong>Tổ chức phát hành DBond:</strong>
          ${q.issuerBreakdown.map(i => `<span class="badge badge-muted" style="margin:3px 4px 0 0;">${esc(i.name)}: ${fmtShort(i.value)} (${i.pct.toFixed(0)}%)</span>`).join('')}
        </div>
      </div>
      <div class="alert-list">
        ${q.scenarios.map(sc => `
          <div class="alert-item info">
            <div><div class="alert-title">${esc(sc.name)} — <span class="num" style="color:var(--accent);">${sc.rate}%/năm</span></div><div class="alert-meta">${esc(sc.driver)}</div></div>
            <div class="num" style="font-weight:700; color:var(--accent); white-space:nowrap;">+${fmtShort(sc.annualIncome)}/năm</div>
          </div>
        `).join('')}
      </div>
    `;

    document.getElementById('aiActionList').innerHTML = q.actionItems.map(a => `
      <div class="alert-item ${a.tone === 'urgent' ? 'urgent' : a.tone === 'good' ? 'good' : a.tone === 'info' ? 'info' : ''}">
        <div>
          <div style="margin-bottom:4px;"><span class="badge ${a.tone === 'urgent' ? 'badge-red' : a.tone === 'good' ? 'badge-green' : a.tone === 'info' ? 'badge-blue' : 'badge-amber'}">${esc(a.priority)}</span></div>
          <div class="alert-title">${esc(a.title)}</div>
          <div class="alert-meta">${esc(a.detail)}</div>
        </div>
      </div>
    `).join('');

    renderAIChatBanner();
  }

  function renderAIChatBanner() {
    const banner = document.getElementById('aiChatKeyBanner');
    if (!banner) return;
    const hasKey = !!(state.settings.aiApiKey && state.settings.aiApiKey.trim());
    if (hasKey) {
      banner.innerHTML = `
        <span class="badge badge-green">✓ Đã kết nối ${esc((state.settings.aiProvider || 'gemini').toUpperCase())}</span>
        <span style="color:var(--text-secondary);">Model: <strong class="mono" style="color:var(--text-primary);">${esc(state.settings.aiModel || 'gemini-2.5-flash')}</strong> • Mọi câu hỏi đều gọi trực tiếp AI thời gian thực (có nhớ ngữ cảnh hội thoại).</span>
      `;
    } else {
      banner.innerHTML = `
        <div style="flex:1; min-width:220px;">
          <strong style="color:var(--amber);">Chưa nhập API Key AI:</strong> Dán <strong>Gemini API Key</strong> (lấy miễn phí tại <a href="https://aistudio.google.com/apikey" target="_blank" style="color:var(--blue);">aistudio.google.com</a>) ngay tại đây để Trợ lý AI trả lời trực tiếp:
        </div>
        <div style="display:flex; gap:6px; flex:1; min-width:240px;">
          <input type="password" id="inlineAiKeyInput" class="form-control" placeholder="Dán Gemini API Key (AIza...)..." style="padding:6px 10px; font-size:13px;" />
          <button class="btn btn-indigo btn-sm" onclick="window.__saveInlineAiKey()">Kết nối AI</button>
        </div>
      `;
    }
  }

  window.__saveInlineAiKey = async () => {
    const el = document.getElementById('inlineAiKeyInput');
    const k = (el?.value || '').trim();
    if (!k) { toast('Vui lòng dán Gemini API Key (hoặc OpenAI Key).', 'error'); return; }
    state.settings.aiApiKey = k;
    if (k.startsWith('sk-')) {
      state.settings.aiProvider = 'openai';
      state.settings.aiModel = 'gpt-4o-mini';
    } else {
      state.settings.aiProvider = 'gemini';
      state.settings.aiModel = 'gemini-2.5-flash';
    }
    window.WealthStorage.save(state);
    renderSettings();
    renderAIChatBanner();
    await testAIConnectionUI();
  };

  async function testAIConnectionUI() {
    const btn = document.getElementById('btnTestAIConnection');
    if (!state.settings.aiApiKey || !state.settings.aiApiKey.trim()) {
      toast('Chưa có API Key — hãy dán Gemini API Key vào khung phía trên hoặc tab Cài đặt.', 'warn');
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Đang kiểm tra...'; }
    try {
      const res = await window.WealthAI.testAIConnection(state);
      renderSettings();
      renderAIChatBanner();
      toast(`✓ Kết nối thành công ${res.provider} (${res.model})!`);
    } catch (err) {
      toast(`Kết nối AI thất bại: ${err.message}`, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Kiểm tra kết nối AI'; }
    }
  }

  function renderSettings() {
    const ds = state.settings.driveSync || {};
    const bm = state.settings.backupMirrors || {};
    document.getElementById('setDriveMode').value = ds.mode || 'apps_script';
    document.getElementById('setDriveFileId').value = ds.fileId || window.WEALTH_SEED.driveFileId;
    document.getElementById('setAppsScriptUrl').value = ds.appsScriptUrl || '';
    document.getElementById('setGoogleClientId').value = ds.googleClientId || '';
    document.getElementById('setDriveAutoSync').checked = !!ds.autoSync;
    toggleDriveModeFields();

    const isGas = window.WealthDriveSync.isGasEnv && window.WealthDriveSync.isGasEnv();
    const configured = isGas || (ds.mode === 'local') || (ds.mode === 'apps_script' && !!ds.appsScriptUrl) || (ds.mode === 'oauth' && !!ds.googleClientId);
    const badge = document.getElementById('driveSyncBadge');
    badge.textContent = isGas ? 'Google Web App Native' : configured ? (ds.autoSync ? 'Tự động Sync BẬT' : 'Sẵn sàng Sync') : 'Chưa cấu hình';
    badge.className = `badge ${configured ? 'badge-green' : 'badge-amber'}`;
    document.getElementById('driveLastSyncInfo').textContent = ds.lastSyncAt
      ? `Lần đồng bộ Drive gần nhất: ${ds.lastSyncAt} (${ds.lastSyncStatus || 'OK'})`
      : 'Chưa đồng bộ lên Google Drive từ phiên này.';

    document.getElementById('setBackupUrl1').value = bm.backupUrl1 || '';
    document.getElementById('setBackupUrl2').value = bm.backupUrl2 || '';

    document.getElementById('setAiProvider').value = state.settings.aiProvider || 'gemini';
    document.getElementById('setAiModel').value = state.settings.aiModel || 'gemini-2.5-flash';
    document.getElementById('setAiApiKey').value = state.settings.aiApiKey || '';
    document.getElementById('setInflation').value = state.settings.inflationRate ?? 3.8;
    document.getElementById('setBankRate').value = state.settings.bankDepositBenchmark ?? 5.5;
    document.getElementById('setIncludeKS').checked = state.settings.includeKSInNav !== false;
  }

  function toggleDriveModeFields() {
    const m = document.getElementById('setDriveMode').value;
    document.getElementById('grpAppsScriptUrl').style.display = m === 'apps_script' ? 'flex' : 'none';
    document.getElementById('grpGoogleClientId').style.display = m === 'oauth' ? 'flex' : 'none';
  }

  // ==================== GOOGLE DRIVE 2-WAY CLOUD SYNC ====================
  function mergeCloudState(cloudState) {
    const keepAiKey = state.settings.aiApiKey;
    const keepDriveSync = { ...state.settings.driveSync };
    state = {
      ...state,
      updatedAt: cloudState.updatedAt || new Date().toISOString(),
      investments: Array.isArray(cloudState.investments) ? cloudState.investments : state.investments,
      liabilities: Array.isArray(cloudState.liabilities) ? cloudState.liabilities : state.liabilities,
      closedDeals: Array.isArray(cloudState.closedDeals) ? cloudState.closedDeals : state.closedDeals,
      stocksWatchlist: Array.isArray(cloudState.stocksWatchlist) && cloudState.stocksWatchlist.length ? cloudState.stocksWatchlist : state.stocksWatchlist,
      settings: {
        ...state.settings,
        ...(cloudState.settings || {}),
        aiApiKey: keepAiKey,
        driveSync: keepDriveSync
      }
    };
    localStorage.setItem('wealthpro_vn_state_v1', JSON.stringify(state));
  }

  async function triggerDriveSync(silent = false, direction = 'both') {
    const ds = state.settings.driveSync || {};
    const btns = ['btnSyncDriveNow', 'btnTopSyncDrive', 'btnSidebarSyncDrive'];
    btns.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = true; });
    try {
      const isGas = window.WealthDriveSync.isGasEnv && window.WealthDriveSync.isGasEnv();
      // 1. Kéo kiểm tra Cloud trước (Google Web App Native hoặc Apps Script URL)
      if ((isGas || (ds.mode === 'apps_script' && ds.appsScriptUrl)) && (direction === 'both' || direction === 'pull')) {
        const pullRes = await window.WealthDriveSync.pullFromCloud(state);
        if (pullRes.ok && !pullRes.empty && pullRes.cloudState) {
          const cloudTime = Date.parse(pullRes.cloudState.updatedAt || 0) || 0;
          const localTime = Date.parse(state.updatedAt || 0) || 0;
          if (cloudTime > localTime + 1500) {
            mergeCloudState(pullRes.cloudState);
            state.settings.driveSync.lastSyncAt = new Date().toLocaleString('vi-VN');
            state.settings.driveSync.lastSyncStatus = 'Đã kéo bản mới nhất từ Cloud';
            localStorage.setItem('wealthpro_vn_state_v1', JSON.stringify(state));
            renderAll();
            toast('✓ Đã tự động đồng bộ dữ liệu mới nhất từ thiết bị khác!');
            return;
          }
          if (direction === 'pull') {
            state.settings.driveSync.lastSyncAt = new Date().toLocaleString('vi-VN');
            state.settings.driveSync.lastSyncStatus = 'Đang là bản mới nhất';
            renderSettings();
            if (!silent) toast('Dữ liệu trên thiết bị này đang là bản mới nhất.');
            return;
          }
        }
      }

      // 2. Đẩy bản mới nhất từ thiết bị này lên Google Drive (Cloud JSON + File Excel)
      const res = await window.WealthDriveSync.syncToDrive(state);
      state.settings.driveSync.lastSyncAt = new Date().toLocaleString('vi-VN');
      state.settings.driveSync.lastSyncStatus = res.mode;
      localStorage.setItem('wealthpro_vn_state_v1', JSON.stringify(state));
      renderSettings();
      if (!silent) toast(res.detail);
      else toast('☁️ Đã tự động đồng bộ lên Cloud & Excel Drive!');
    } catch (err) {
      if (!silent) {
        toast(err.message, 'error');
        if (err.message.includes('Chưa nhập')) switchTab('settings');
      } else if (direction === 'push') {
        toast('Đồng bộ Cloud chưa thành công: ' + err.message, 'warn');
      }
    } finally {
      btns.forEach(id => { const el = document.getElementById(id); if (el) el.disabled = false; });
    }
  }

  function applyMagicSyncHashIfPresent() {
    try {
      const h = location.hash || '';
      if (!h.startsWith('#sync=')) return false;
      const raw = decodeURIComponent(h.slice(6));
      const parsed = JSON.parse(decodeURIComponent(escape(atob(raw))));
      if (parsed && parsed.url && parsed.url.startsWith('https://script.google.com/')) {
        state.settings.driveSync = {
          ...(state.settings.driveSync || {}),
          mode: 'apps_script',
          appsScriptUrl: parsed.url,
          fileId: parsed.fileId || window.WEALTH_SEED.driveFileId,
          autoSync: true
        };
        // Đặt updatedAt về cũ để ưu tiên kéo bản mới nhất từ Cloud ngay lập tức
        state.updatedAt = '2000-01-01T00:00:00.000Z';
        localStorage.setItem('wealthpro_vn_state_v1', JSON.stringify(state));
        history.replaceState(null, '', location.pathname + location.search);
        toast('✓ Đã tự động cấu hình Đồng bộ 2 chiều! Đang tải dữ liệu từ Cloud...');
        return true;
      }
    } catch (_) {}
    return false;
  }

  // ==================== MASTER RENDER ====================
  function renderAll() {
    document.documentElement.setAttribute('data-theme', state.settings.theme || 'dark');
    document.querySelectorAll('#valuationToggle button, #valuationToggleMobile button').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === state.settings.valuationMode);
    });
    document.getElementById('topbarDate').textContent = `Hôm nay ${fmtDateVN(todayISO())} • Chống trùng lặp & Nợ nợ dài hạn`;

    const metrics = computeMetrics();
    renderDashboard(metrics);
    renderPortfolio();
    renderStocks();
    renderMacroAndNews();
    renderAI(metrics);
    renderSettings();
  }

  function switchTab(tabId) {
    activeTab = tabId;
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tabId}`));
    document.querySelectorAll('.nav-item[data-tab], .mobile-nav button[data-tab]').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === tabId);
    });
    const titles = {
      dashboard: 'Tổng quan & Ma trận Tài sản',
      portfolio: 'Danh mục & Chốt lãi/lỗ',
      stocks: 'Bảng giá Chứng khoán',
      macro: 'Vĩ mô & Tin tức',
      ai: 'AI Dự báo Xu hướng',
      settings: 'Drive Sync & Backup Dự phòng'
    };
    document.getElementById('topbarTitle').textContent = titles[tabId] || 'WealthPro VN';
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebarOverlay').classList.remove('open');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (tabId === 'dashboard') renderDashboard(computeMetrics());
  }

  // ==================== MODALS: INVESTMENT, LIABILITY, SETTLE, CLOSED, CASHFLOW ====================
  function openModal(id) { document.getElementById(id).classList.add('open'); }
  function closeModal(id) { document.getElementById(id).classList.remove('open'); }

  function populateCategorySelect() {
    document.getElementById('invCategory').innerHTML = window.WEALTH_SEED.categories
      .map(c => `<option value="${c.id}">${esc(c.label)}</option>`).join('');
  }

  function applyInvestmentTemplate(tpl) {
    document.querySelectorAll('#invTemplatePills .pill').forEach(p => p.classList.toggle('active', p.dataset.tpl === tpl));
    const unitPriceGrp = document.getElementById('invUnitPriceGroup');
    if (tpl === 'bond') {
      document.getElementById('invCategory').value = 'vndirect_duong';
      document.getElementById('invAccount').value = 'VNDirect Dương';
      document.getElementById('invType').value = 'DBond 12 tháng';
      document.getElementById('invUnit').value = 'HĐ';
      document.getElementById('invQuantity').value = 1;
      document.getElementById('invRate').value = '9.5';
      unitPriceGrp.style.display = 'none';
    } else if (tpl === 'stock') {
      document.getElementById('invCategory').value = 'stocks';
      document.getElementById('invAccount').value = 'VNDirect';
      document.getElementById('invType').value = 'Cổ phiếu niêm yết';
      document.getElementById('invUnit').value = 'CP';
      document.getElementById('invQuantity').value = 1000;
      document.getElementById('invRate').value = '';
      unitPriceGrp.style.display = 'flex';
    } else if (tpl === 'realestate') {
      document.getElementById('invCategory').value = 'real_estate';
      document.getElementById('invAccount').value = 'Sở hữu trực tiếp';
      document.getElementById('invType').value = 'Đất nền / Nhà ở';
      document.getElementById('invUnit').value = 'm²';
      document.getElementById('invRate').value = '';
      unitPriceGrp.style.display = 'none';
    } else if (tpl === 'gold') {
      document.getElementById('invCategory').value = 'other';
      document.getElementById('invAccount').value = 'Tài sản tích trữ';
      document.getElementById('invType').value = 'Vàng nhẫn 9999 / Tiền gửi';
      document.getElementById('invUnit').value = 'chỉ';
      document.getElementById('invRate').value = '';
      unitPriceGrp.style.display = 'flex';
    } else {
      document.getElementById('invCategory').value = 'business';
      document.getElementById('invAccount').value = 'Góp vốn / Khác';
      document.getElementById('invType').value = 'Đầu tư linh hoạt';
      document.getElementById('invUnit').value = 'khoản';
      unitPriceGrp.style.display = 'none';
    }
    updateInvLivePreview();
  }

  function updateInvLivePreview() {
    const qty = Number(document.getElementById('invQuantity').value || 0);
    const unitPrice = Number(document.getElementById('invUnitPrice').value || 0);
    if (document.getElementById('invUnitPriceGroup').style.display !== 'none' && qty > 0 && unitPrice > 0) {
      document.getElementById('invPrincipal').value = Math.round(qty * unitPrice);
    }
    const p = Number(document.getElementById('invPrincipal').value || 0);
    const rate = Number(document.getElementById('invRate').value || 0);
    const d1 = document.getElementById('invDate').value;
    const d2 = document.getElementById('invMaturity').value;
    const box = document.getElementById('invLivePreview');

    if (p > 0 && rate > 0 && d1 && d2 && d2 > d1) {
      const days = Math.max(1, Math.round((new Date(d2) - new Date(d1)) / 86400000));
      const profit = Math.round(p * (rate / 100) * (days / 365));
      box.style.display = 'block';
      box.innerHTML = `<div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px; font-size:12.5px;">
        <span>Kỳ hạn: <strong class="num">${days} ngày</strong></span>
        <span>Lãi dự kiến: <strong class="num" style="color:var(--accent);">+${fmtVND(profit)}</strong></span>
        <span>Tổng thu đáo hạn: <strong class="num">${fmtVND(p + profit)}</strong></span>
      </div>`;
    } else {
      box.style.display = 'none';
    }
  }

  function openAddInvestmentModal(prefillPrincipal = null) {
    document.getElementById('modalInvTitle').textContent = 'Thêm khoản đầu tư mới';
    document.getElementById('invId').value = '';
    document.getElementById('invTemplatePills').style.display = 'flex';
    document.getElementById('invName').value = '';
    document.getElementById('invCode').value = '';
    document.getElementById('invUnitPrice').value = '';
    document.getElementById('invInitialPrincipal').value = '';
    document.getElementById('invRecoveredPrincipal').value = 0;
    document.getElementById('invPrincipal').value = prefillPrincipal ? Math.round(prefillPrincipal) : '';
    document.getElementById('invMarketValue').value = '';
    document.getElementById('invDate').value = todayISO();
    const nextYear = new Date(); nextYear.setFullYear(nextYear.getFullYear() + 1);
    document.getElementById('invMaturity').value = nextYear.toISOString().slice(0, 10);
    document.getElementById('invExpectedProfit').value = '';
    document.getElementById('invStatus').value = 'active';
    document.getElementById('invReceivedInterest').value = 0;
    document.getElementById('invIncludeInTotal').checked = true;
    document.getElementById('invNote').value = prefillPrincipal ? 'Tái đầu tư từ nguồn tiền vừa chốt' : '';
    applyInvestmentTemplate('bond');
    if (prefillPrincipal) document.getElementById('invPrincipal').value = Math.round(prefillPrincipal);
    updateInvLivePreview();
    openModal('modalInvestment');
  }

  window.__editInv = (id) => {
    const inv = state.investments.find(i => i.id === id);
    if (!inv) return;
    document.getElementById('modalInvTitle').textContent = `Chỉnh sửa: ${inv.name}`;
    document.getElementById('invTemplatePills').style.display = 'none';
    document.getElementById('invUnitPriceGroup').style.display = 'none';
    document.getElementById('invId').value = inv.id;
    document.getElementById('invCategory').value = inv.category;
    document.getElementById('invAccount').value = inv.account || '';
    document.getElementById('invName').value = inv.name || '';
    document.getElementById('invCode').value = inv.code || '';
    document.getElementById('invType').value = inv.type || '';
    document.getElementById('invQuantity').value = inv.quantity ?? 1;
    document.getElementById('invUnit').value = inv.unit || '';
    document.getElementById('invInitialPrincipal').value = inv.initialPrincipal ?? inv.principal ?? 0;
    document.getElementById('invRecoveredPrincipal').value = inv.recoveredPrincipal ?? 0;
    document.getElementById('invPrincipal').value = inv.principal ?? 0;
    document.getElementById('invMarketValue').value = inv.marketValue ?? inv.principal ?? 0;
    document.getElementById('invDate').value = inv.investDate || '';
    document.getElementById('invMaturity').value = inv.maturityDate || '';
    document.getElementById('invRate').value = inv.interestRate ?? 0;
    document.getElementById('invExpectedProfit').value = inv.expectedProfit ?? 0;
    document.getElementById('invStatus').value = inv.status || 'active';
    document.getElementById('invReceivedInterest').value = inv.receivedInterest ?? 0;
    document.getElementById('invIncludeInTotal').checked = inv.includeInTotal !== false;
    document.getElementById('invNote').value = inv.note || '';
    updateInvLivePreview();
    openModal('modalInvestment');
  };

  window.__deleteInv = (id) => {
    const inv = state.investments.find(i => i.id === id);
    if (!inv) return;
    if (!confirm(`Xóa khoản "${inv.name}"? (Nếu khoản đã hoàn tất/chốt, nên bấm "Chốt" để lưu vào Sổ đã chốt)`)) return;
    state.investments = state.investments.filter(i => i.id !== id);
    persistState(true);
    renderAll();
    toast('Đã xóa khoản đầu tư.');
  };

  function saveInvestmentFromModal() {
    const id = document.getElementById('invId').value;
    const name = document.getElementById('invName').value.trim();
    const principal = Number(document.getElementById('invPrincipal').value || 0);
    if (!name || principal < 0) { toast('Nhập Tên khoản đầu tư và Vốn hợp lệ.', 'error'); return; }

    const initRaw = document.getElementById('invInitialPrincipal').value;
    const initialPrincipal = initRaw !== '' ? Number(initRaw) : principal;
    const recoveredPrincipal = Number(document.getElementById('invRecoveredPrincipal').value || 0);
    const mvRaw = document.getElementById('invMarketValue').value;
    const marketValue = mvRaw !== '' ? Number(mvRaw) : principal;
    const rate = Number(document.getElementById('invRate').value || 0);
    const invDate = document.getElementById('invDate').value;
    const maturityDate = document.getElementById('invMaturity').value;
    let expProfit = document.getElementById('invExpectedProfit').value !== '' ? Number(document.getElementById('invExpectedProfit').value) : 0;

    if (!expProfit && rate > 0 && invDate && maturityDate && maturityDate > invDate) {
      const days = Math.max(1, Math.round((new Date(maturityDate) - new Date(invDate)) / 86400000));
      expProfit = Math.round(principal * (rate / 100) * (days / 365));
    }

    const category = document.getElementById('invCategory').value;
    const code = document.getElementById('invCode').value.trim().toUpperCase();
    const quantity = Number(document.getElementById('invQuantity').value || 1);

    const payload = {
      id: id || `inv-${Date.now()}`,
      category,
      account: document.getElementById('invAccount').value.trim(),
      name,
      code,
      type: document.getElementById('invType').value.trim(),
      quantity,
      unit: document.getElementById('invUnit').value.trim(),
      initialPrincipal,
      recoveredPrincipal,
      principal,
      marketValue,
      currentPrice: category === 'stocks' && quantity > 0 ? Math.round(marketValue / quantity) : undefined,
      investDate,
      maturityDate,
      interestRate: rate,
      interestLabel: rate > 0 ? `${rate}%/năm` : '',
      expectedTotal: principal + expProfit,
      expectedProfit: expProfit,
      status: document.getElementById('invStatus').value,
      receivedInterest: Number(document.getElementById('invReceivedInterest').value || 0),
      includeInTotal: document.getElementById('invIncludeInTotal').checked,
      note: document.getElementById('invNote').value.trim()
    };

    if (category === 'stocks' && code && !state.stocksWatchlist.some(s => s.symbol === code)) {
      const p0 = payload.currentPrice || 20000;
      const band = window.WealthMarket.calcBand('HOSE', p0);
      state.stocksWatchlist.unshift({
        symbol: code, name, exchange: 'HOSE', sector: 'Danh mục',
        ref: p0, ceil: band.ceil, floor: band.floor, price: p0, high: p0, low: p0, vol: 0
      });
    }

    if (id) {
      const idx = state.investments.findIndex(i => i.id === id);
      if (idx >= 0) state.investments[idx] = { ...state.investments[idx], ...payload };
      toast('Đã cập nhật khoản đầu tư.');
    } else {
      state.investments.unshift(payload);
      toast('Đã thêm khoản đầu tư mới!');
    }

    persistState(true);
    closeModal('modalInvestment');
    renderAll();
  }

  // ==================== LIABILITIES CRUD ====================
  function openAddLiabilityModal() {
    document.getElementById('modalLiabTitle').textContent = 'Thêm Nghĩa vụ Nợ mới';
    document.getElementById('liabId').value = '';
    document.getElementById('liabName').value = '';
    document.getElementById('liabCreditor').value = '';
    document.getElementById('liabAmount').value = '';
    document.getElementById('liabDueTerm').value = '';
    document.getElementById('liabRate').value = 0;
    document.getElementById('liabNote').value = '';
    openModal('modalLiability');
  }

  window.__editLiability = (id) => {
    const l = (state.liabilities || []).find(x => x.id === id);
    if (!l) return;
    document.getElementById('modalLiabTitle').textContent = 'Chỉnh sửa Nghĩa vụ Nợ';
    document.getElementById('liabId').value = l.id;
    document.getElementById('liabName').value = l.name || '';
    document.getElementById('liabCreditor').value = l.creditor || '';
    document.getElementById('liabAmount').value = l.amount ?? 0;
    document.getElementById('liabDueTerm').value = l.dueTerm || '';
    document.getElementById('liabRate').value = l.interestRate ?? 0;
    document.getElementById('liabNote').value = l.note || '';
    openModal('modalLiability');
  };

  window.__deleteLiability = (id) => {
    if (!confirm('Xóa nghĩa vụ nợ này?')) return;
    state.liabilities = (state.liabilities || []).filter(x => x.id !== id);
    persistState(true);
    renderAll();
    toast('Đã xóa khoản nợ.');
  };

  function saveLiabilityFromModal() {
    const id = document.getElementById('liabId').value;
    const name = document.getElementById('liabName').value.trim();
    const amount = Number(document.getElementById('liabAmount').value || 0);
    if (!name || amount <= 0) { toast('Vui lòng nhập Tên khoản nợ và Số tiền > 0.', 'error'); return; }
    const obj = {
      id: id || `liab-${Date.now()}`,
      name,
      creditor: document.getElementById('liabCreditor').value.trim(),
      amount,
      dueTerm: document.getElementById('liabDueTerm').value.trim(),
      interestRate: Number(document.getElementById('liabRate').value || 0),
      note: document.getElementById('liabNote').value.trim()
    };
    if (!Array.isArray(state.liabilities)) state.liabilities = [];
    if (id) {
      const idx = state.liabilities.findIndex(x => x.id === id);
      if (idx >= 0) state.liabilities[idx] = obj;
    } else {
      state.liabilities.push(obj);
    }
    persistState(true);
    closeModal('modalLiability');
    renderAll();
    toast('Đã lưu nghĩa vụ nợ.');
  }

  // ==================== SETTLE / CHỐT LÃI - LỖ ====================
  function populateSettleDropdown(preselectId) {
    const sel = document.getElementById('settleInvSelect');
    sel.innerHTML = state.investments.map(i => `<option value="${i.id}">${esc(i.name)} (${fmtShort(i.principal)})</option>`).join('');
    if (preselectId && state.investments.some(i => i.id === preselectId)) sel.value = preselectId;
  }

  function syncSettleFieldsForSelected() {
    const id = document.getElementById('settleInvSelect').value;
    const inv = state.investments.find(i => i.id === id);
    if (!inv) return;
    const isStock = inv.category === 'stocks';
    const isPartial = settleMode === 'partial';

    document.getElementById('settlePartialQtyGroup').style.display = isPartial && isStock ? 'flex' : 'none';
    document.getElementById('settlePartialCostGroup').style.display = isPartial && !isStock ? 'flex' : 'none';
    document.getElementById('settleUnitPriceGroup').style.display = isStock ? 'flex' : 'none';

    if (isStock) {
      const defaultQty = isPartial ? Math.round((inv.quantity || 0) / 2) : (inv.quantity || 0);
      document.getElementById('settlePartialQtyLabel').textContent = `Số lượng bán (Tối đa ${Number(inv.quantity || 0).toLocaleString('vi-VN')})`;
      document.getElementById('settlePartialQty').value = defaultQty;
      const curP = inv.currentPrice || Math.round((inv.marketValue || inv.principal) / (inv.quantity || 1));
      document.getElementById('settleSellPrice').value = curP;
      const gross = Math.round(defaultQty * curP);
      document.getElementById('settleProceeds').value = gross;
      document.getElementById('settleFee').value = Math.round(gross * 0.0025);
    } else {
      const partCost = isPartial ? Math.round(inv.principal / 2) : inv.principal;
      document.getElementById('settlePartialCost').value = partCost;
      const defaultProceeds = isPartial
        ? Math.round(partCost + (inv.expectedProfit || 0) * (partCost / (inv.principal || 1)))
        : Math.round(inv.expectedTotal || (inv.principal + (inv.expectedProfit || 0)));
      document.getElementById('settleProceeds').value = defaultProceeds;
      document.getElementById('settleFee').value = 0;
    }
    updateSettlePnlPreview();
  }

  function updateSettlePnlPreview() {
    const id = document.getElementById('settleInvSelect').value;
    const inv = state.investments.find(i => i.id === id);
    const box = document.getElementById('settlePnlPreview');
    if (!inv) { box.innerHTML = ''; return; }

    const isStock = inv.category === 'stocks';
    const isPartial = settleMode === 'partial';
    let costBasis = inv.principal;
    if (isPartial) {
      if (isStock) {
        const sellQty = Math.min(inv.quantity || 0, Math.max(0, Number(document.getElementById('settlePartialQty').value || 0)));
        costBasis = inv.quantity > 0 ? Math.round(inv.principal * (sellQty / inv.quantity)) : 0;
      } else {
        costBasis = Math.min(inv.principal, Math.max(0, Number(document.getElementById('settlePartialCost').value || 0)));
      }
    }

    const gross = Number(document.getElementById('settleProceeds').value || 0);
    const fee = Number(document.getElementById('settleFee').value || 0);
    const netProceeds = Math.max(0, gross - fee);
    const profit = netProceeds - costBasis;
    const roi = costBasis > 0 ? (profit / costBasis) * 100 : 0;

    const closeDate = document.getElementById('settleDate').value || todayISO();
    let annText = '';
    if (inv.investDate && closeDate > inv.investDate) {
      const holdDays = Math.max(1, Math.round((new Date(closeDate) - new Date(inv.investDate)) / 86400000));
      const annRoi = (roi / holdDays) * 365;
      annText = ` • Nắm giữ ${holdDays} ngày (~${annRoi >= 0 ? '+' : ''}${annRoi.toFixed(1)}%/năm)`;
    }

    const isWin = profit >= 0;
    box.className = `pnl-preview-box ${isWin ? 'profit' : 'loss'}`;
    box.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;">
        <span style="font-size:12px; font-weight:700; color:${isWin ? 'var(--accent)' : 'var(--danger)'};">${isWin ? 'DỰ KIẾN CHỐT LÃI' : 'DỰ KIẾN CẮT LỖ'}</span>
        <span class="badge ${isWin ? 'badge-green' : 'badge-red'}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}% ROI</span>
      </div>
      <div class="num" style="font-size:20px; font-weight:800; color:${isWin ? 'var(--accent)' : 'var(--danger)'};">${profit >= 0 ? '+' : ''}${fmtVND(profit)}</div>
      <div style="font-size:12px; color:var(--text-secondary); margin-top:4px;">Vốn chốt: <strong class="num">${fmtVND(costBasis)}</strong> → Thực thu ròng: <strong class="num">${fmtVND(netProceeds)}</strong>${annText}</div>
    `;
  }

  window.__openSettle = (preselectId = null) => {
    if (!state.investments.length) { toast('Không có khoản đầu tư nào đang hoạt động.', 'warn'); return; }
    settleMode = 'full';
    document.querySelectorAll('#settleModeToggle button').forEach(b => b.classList.toggle('active', b.dataset.smode === 'full'));
    populateSettleDropdown(preselectId);
    document.getElementById('settleDate').value = todayISO();
    document.getElementById('settleNote').value = '';
    document.getElementById('settleReinvestCheck').checked = false;
    syncSettleFieldsForSelected();
    openModal('modalSettle');
  };

  function confirmSettle() {
    const id = document.getElementById('settleInvSelect').value;
    const inv = state.investments.find(i => i.id === id);
    if (!inv) return;

    const isStock = inv.category === 'stocks';
    const isPartial = settleMode === 'partial';
    const closeDate = document.getElementById('settleDate').value || todayISO();
    const gross = Number(document.getElementById('settleProceeds').value || 0);
    const fee = Number(document.getElementById('settleFee').value || 0);
    const netProceeds = Math.max(0, gross - fee);
    const note = document.getElementById('settleNote').value.trim();
    const reinvest = document.getElementById('settleReinvestCheck').checked;

    let costBasis = inv.principal;
    let dealLabel = inv.name;

    if (isPartial) {
      if (isStock) {
        const sellQty = Number(document.getElementById('settlePartialQty').value || 0);
        if (sellQty <= 0 || sellQty >= inv.quantity) { toast('Số lượng chốt 1 phần không hợp lệ.', 'error'); return; }
        const ratio = sellQty / inv.quantity;
        costBasis = Math.round(inv.principal * ratio);
        dealLabel = `${inv.name} (Chốt ${sellQty.toLocaleString('vi-VN')} ${inv.unit || 'CP'})`;
        inv.quantity -= sellQty;
        inv.principal = Math.max(0, inv.principal - costBasis);
        inv.marketValue = Math.round(inv.quantity * (inv.currentPrice || 0));
      } else {
        const partCost = Number(document.getElementById('settlePartialCost').value || 0);
        if (partCost <= 0 || partCost >= inv.principal) { toast('Vốn chốt 1 phần phải > 0 và nhỏ hơn vốn hiện tại.', 'error'); return; }
        const remainRatio = (inv.principal - partCost) / inv.principal;
        costBasis = partCost;
        dealLabel = `${inv.name} (Chốt 1 phần ${fmtShort(partCost)})`;
        inv.recoveredPrincipal = Number(inv.recoveredPrincipal || 0) + partCost;
        inv.principal = Math.max(0, inv.principal - partCost);
        inv.marketValue = Math.max(0, Math.round((inv.marketValue || inv.principal) * remainRatio));
        inv.expectedProfit = Math.round((inv.expectedProfit || 0) * remainRatio);
        inv.expectedTotal = inv.principal + inv.expectedProfit;
      }
    } else {
      state.investments = state.investments.filter(i => i.id !== id);
    }

    const profit = netProceeds - costBasis;
    const roi = costBasis > 0 ? (profit / costBasis) * 100 : 0;

    state.closedDeals.unshift({
      id: `closed-${Date.now()}`,
      account: inv.account || CAT_MAP[inv.category]?.short || '',
      name: dealLabel,
      code: inv.code || '',
      principal: costBasis,
      investDate: inv.investDate,
      closeDate,
      proceeds: netProceeds,
      profit,
      roi,
      note: note || inv.note || ''
    });

    persistState(true);
    closeModal('modalSettle');
    renderAll();
    toast(`Đã chốt "${dealLabel}": ${profit >= 0 ? 'LÃI +' : 'LỖ '}${fmtShort(profit)} (${roi.toFixed(1)}%)!`);
    if (reinvest && netProceeds > 0) setTimeout(() => openAddInvestmentModal(netProceeds), 220);
  }

  window.__editClosed = (id) => {
    const d = state.closedDeals.find(x => x.id === id);
    if (!d) return;
    document.getElementById('modalMcTitle').textContent = 'Chỉnh sửa giao dịch Đã chốt';
    document.getElementById('mcId').value = d.id;
    document.getElementById('mcAccount').value = d.account || '';
    document.getElementById('mcName').value = d.name || '';
    document.getElementById('mcInvestDate').value = d.investDate || '';
    document.getElementById('mcCloseDate').value = d.closeDate || '';
    document.getElementById('mcPrincipal').value = d.principal ?? 0;
    document.getElementById('mcProceeds').value = d.proceeds ?? 0;
    document.getElementById('mcNote').value = d.note || '';
    openModal('modalManualClosed');
  };

  window.__deleteClosed = (id) => {
    if (!confirm('Xóa bản ghi này khỏi Sổ Chốt Lãi / Lỗ?')) return;
    state.closedDeals = state.closedDeals.filter(d => d.id !== id);
    persistState(true);
    renderAll();
    toast('Đã xóa bản ghi.');
  };

  function saveManualClosed() {
    const id = document.getElementById('mcId').value;
    const name = document.getElementById('mcName').value.trim();
    const principal = Number(document.getElementById('mcPrincipal').value || 0);
    const proceeds = Number(document.getElementById('mcProceeds').value || 0);
    if (!name || principal <= 0) { toast('Nhập Tên và Vốn gốc > 0.', 'error'); return; }
    const profit = proceeds - principal;
    const roi = (profit / principal) * 100;
    const obj = {
      id: id || `closed-${Date.now()}`,
      account: document.getElementById('mcAccount').value.trim() || 'Tự ghi nhận',
      name,
      principal,
      investDate: document.getElementById('mcInvestDate').value || '',
      closeDate: document.getElementById('mcCloseDate').value || todayISO(),
      proceeds,
      profit,
      roi,
      note: document.getElementById('mcNote').value.trim()
    };
    if (id) {
      const idx = state.closedDeals.findIndex(x => x.id === id);
      if (idx >= 0) state.closedDeals[idx] = { ...state.closedDeals[idx], ...obj };
    } else {
      state.closedDeals.unshift(obj);
    }
    persistState(true);
    closeModal('modalManualClosed');
    renderAll();
    toast('Đã lưu giao dịch Đã chốt!');
  }

  // ==================== CASHFLOW MODAL ====================
  window.__openCashflow = (id) => {
    const inv = state.investments.find(i => i.id === id);
    if (!inv) return;
    document.getElementById('cfInvId').value = id;
    document.getElementById('modalCfTitle').textContent = `Dòng tiền: ${inv.name}`;
    document.getElementById('cfDate').value = todayISO();
    document.getElementById('cfType').value = inv.category === 'retirement' ? 'contribution' : inv.category === 'ks_bonds' ? 'principal_return' : 'interest';
    document.getElementById('cfAmount').value = inv.category === 'retirement' ? 2000000 : '';
    document.getElementById('cfNote').value = '';
    renderCashflowModalContent(inv);
    openModal('modalCashflow');
  };

  function renderCashflowModalContent(inv) {
    const list = [...(inv.cashflows || [])].sort((a, b) => b.date.localeCompare(a.date));
    const totalContrib = list.filter(x => x.type === 'contribution').reduce((s, x) => s + x.amount, 0);
    const totalReturn = list.filter(x => x.type === 'principal_return').reduce((s, x) => s + x.amount, 0);
    const totalInt = list.filter(x => x.type === 'interest').reduce((s, x) => s + x.amount, 0);
    document.getElementById('cfSummaryBox').innerHTML = `
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <span class="badge badge-blue">${list.length} kỳ</span>
        ${totalContrib > 0 ? `<span class="badge badge-green">Góp: ${fmtShort(totalContrib)}</span>` : ''}
        ${totalReturn > 0 ? `<span class="badge badge-amber">Đã thu hồi gốc: ${fmtShort(totalReturn)}</span>` : ''}
        ${totalInt > 0 ? `<span class="badge badge-green">Lãi nhận: ${fmtShort(totalInt)}</span>` : ''}
        <span class="badge badge-muted">Gốc còn: ${fmtShort(inv.principal)}</span>
      </div>
    `;
    const typeLabel = { contribution: 'Góp', principal_return: 'Thu gốc', interest: 'Lãi' };
    document.getElementById('cfTableBody').innerHTML = list.map((cf, i) => `
      <tr>
        <td class="num">${list.length - i}</td>
        <td class="num">${fmtDateVN(cf.date)}</td>
        <td><span class="badge ${cf.type === 'principal_return' ? 'badge-amber' : 'badge-green'}">${typeLabel[cf.type] || cf.type}</span></td>
        <td class="text-right num"><strong>${fmtVND(cf.amount)}</strong></td>
        <td>${esc(cf.note || '')}</td>
        <td class="text-center"><button class="btn btn-sm btn-danger" onclick="window.__delCashflow('${inv.id}','${cf.id}')">✕</button></td>
      </tr>
    `).join('');
  }

  function addCashflowEntry() {
    const invId = document.getElementById('cfInvId').value;
    const inv = state.investments.find(i => i.id === invId);
    const amount = Number(document.getElementById('cfAmount').value || 0);
    const date = document.getElementById('cfDate').value || todayISO();
    const type = document.getElementById('cfType').value;
    const note = document.getElementById('cfNote').value.trim();

    if (!inv || amount <= 0) { toast('Nhập số tiền hợp lệ.', 'error'); return; }
    if (!Array.isArray(inv.cashflows)) inv.cashflows = [];
    inv.cashflows.push({ id: `cf-${Date.now()}`, date, type, amount, note });

    if (type === 'contribution') {
      inv.principal = Number(inv.principal || 0) + amount;
      inv.initialPrincipal = Number(inv.initialPrincipal || 0) + amount;
      inv.marketValue = Number(inv.marketValue || 0) + amount;
      inv.quantity = inv.cashflows.length;
    } else if (type === 'principal_return') {
      inv.principal = Math.max(0, Number(inv.principal || 0) - amount);
      inv.marketValue = Math.max(0, Number(inv.marketValue || 0) - amount);
      inv.recoveredPrincipal = Number(inv.recoveredPrincipal || 0) + amount;
    } else if (type === 'interest') {
      inv.receivedInterest = Number(inv.receivedInterest || 0) + amount;
    }
    persistState(true);
    renderCashflowModalContent(inv);
    renderAll();
    document.getElementById('cfAmount').value = inv.category === 'retirement' ? 2000000 : '';
    document.getElementById('cfNote').value = '';
    toast('Đã ghi nhận giao dịch!');
  }

  window.__delCashflow = (invId, cfId) => {
    const inv = state.investments.find(i => i.id === invId);
    if (!inv || !inv.cashflows) return;
    const target = inv.cashflows.find(c => c.id === cfId);
    if (!target) return;
    inv.cashflows = inv.cashflows.filter(c => c.id !== cfId);
    if (target.type === 'contribution') {
      inv.principal = Math.max(0, inv.principal - target.amount);
      inv.marketValue = Math.max(0, inv.marketValue - target.amount);
      inv.quantity = inv.cashflows.length;
    } else if (target.type === 'principal_return') {
      inv.principal += target.amount;
      inv.marketValue += target.amount;
      inv.recoveredPrincipal = Math.max(0, Number(inv.recoveredPrincipal || 0) - target.amount);
    } else if (target.type === 'interest') {
      inv.receivedInterest = Math.max(0, (inv.receivedInterest || 0) - target.amount);
    }
    persistState(true);
    renderCashflowModalContent(inv);
    renderAll();
    toast('Đã xóa giao dịch.');
  };

  // ==================== COMPOUND CALCULATOR & SYNC CODE ====================
  function updateCalc() {
    const P = Number(document.getElementById('calcPrincipal').value || 0);
    const M = Number(document.getElementById('calcMonthly').value || 0);
    const r = Number(document.getElementById('calcRate').value || 0) / 100;
    const years = Math.max(1, Math.min(40, Number(document.getElementById('calcYears').value || 1)));
    const monthlyR = r / 12;

    let balance = P;
    let totalContributed = P;
    const yearlyRows = [];
    for (let y = 1; y <= years; y++) {
      for (let m = 0; m < 12; m++) { balance = (balance + M) * (1 + monthlyR); totalContributed += M; }
      yearlyRows.push({ y, balance, totalContributed, interest: balance - totalContributed });
    }
    const final = yearlyRows[yearlyRows.length - 1];
    document.getElementById('calcResultBox').innerHTML = `
      <div class="pnl-stats-strip" style="margin-bottom:12px;">
        <div class="pnl-stat-box"><div class="lbl">Sau ${years} năm</div><div class="val num" style="color:var(--accent);">${fmtShort(final.balance)}</div></div>
        <div class="pnl-stat-box"><div class="lbl">Vốn gốc bỏ ra</div><div class="val num">${fmtShort(final.totalContributed)}</div></div>
        <div class="pnl-stat-box"><div class="lbl">Tiền lãi kép</div><div class="val num" style="color:var(--blue);">+${fmtShort(final.interest)}</div></div>
      </div>
      <div class="table-wrap" style="max-height:190px; overflow-y:auto;">
        <table>
          <thead><tr><th>Năm</th><th class="text-right">Vốn góp</th><th class="text-right">Lãi kép</th><th class="text-right">Tổng</th></tr></thead>
          <tbody>${yearlyRows.map(rw => `<tr><td>Năm ${rw.y}</td><td class="text-right num">${fmtShort(rw.totalContributed)}</td><td class="text-right num" style="color:var(--accent);">+${fmtShort(rw.interest)}</td><td class="text-right num"><strong>${fmtShort(rw.balance)}</strong></td></tr>`).join('')}</tbody>
        </table>
      </div>
    `;
  }

  function copySyncCode() {
    try {
      const payload = {
        investments: state.investments,
        liabilities: state.liabilities,
        closedDeals: state.closedDeals,
        stocksWatchlist: state.stocksWatchlist,
        settings: { ...state.settings, aiApiKey: '' }
      };
      const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
      navigator.clipboard.writeText('WP3:' + b64)
        .then(() => toast('Đã sao chép Mã đồng bộ! Dán sang thiết bị kia để đồng bộ 100%.'))
        .catch(() => prompt('Sao chép mã đồng bộ:', 'WP3:' + b64));
    } catch (err) { toast('Lỗi tạo mã đồng bộ: ' + err.message, 'error'); }
  }

  function pasteSyncCode() {
    const raw = prompt('Dán Mã đồng bộ (WP3:... hoặc WP1:...) từ thiết bị kia:');
    if (!raw || !raw.trim()) return;
    try {
      const clean = raw.trim().replace(/^WP[13]:/, '');
      const parsed = JSON.parse(decodeURIComponent(escape(atob(clean))));
      if (!Array.isArray(parsed.investments)) throw new Error('Mã không hợp lệ');
      const keepKey = state.settings.aiApiKey;
      state = {
        ...state,
        investments: parsed.investments,
        liabilities: parsed.liabilities || state.liabilities,
        closedDeals: parsed.closedDeals || state.closedDeals,
        stocksWatchlist: parsed.stocksWatchlist || state.stocksWatchlist,
        settings: { ...state.settings, ...(parsed.settings || {}), aiApiKey: keepKey }
      };
      window.WealthStorage.save(state);
      renderAll();
      toast(`Đồng bộ thành công (${state.investments.length} khoản đầu tư)!`);
    } catch (err) { toast('Mã đồng bộ không hợp lệ.', 'error'); }
  }

  // ==================== LIVE MARKET & AI ====================
  async function refreshStocksLive(silent = false) {
    const btn = document.getElementById('btnRefreshStocks');
    btn.disabled = true; btn.textContent = 'Đang tải...';
    try {
      const res = await window.WealthMarket.fetchStocksLive(state.stocksWatchlist);
      if (res.updated > 0) {
        window.WealthMarket.applyQuotesToState(state, res);
        window.WealthStorage.save(state);
        document.getElementById('stockSourceSubtitle').textContent = `Cập nhật ${new Date().toLocaleTimeString('vi-VN')} • ${res.source} (${res.updated} mã)`;
        renderAll();
        if (!silent) toast(`Đã cập nhật giá Live ${res.updated} mã!`);
      } else if (!silent) toast('Đang hiển thị giá tham chiếu mới nhất.', 'warn');
    } finally { btn.disabled = false; btn.textContent = 'Cập nhật Live'; }
  }

  async function refreshNewsLive(silent = false) {
    const btn = document.getElementById('btnRefreshNews');
    btn.disabled = true; btn.textContent = 'Đang tải...';
    try {
      const res = await window.WealthMarket.fetchNewsLive();
      if (res.items && res.items.length) {
        state.newsItems = [...res.items, ...window.WEALTH_SEED.newsBaseline.slice(0, 3)];
        window.WealthStorage.save(state);
        document.getElementById('newsSourceSubtitle').textContent = `Cập nhật ${new Date().toLocaleTimeString('vi-VN')} • ${res.source}`;
        renderMacroAndNews();
        if (!silent) toast(`Đã tải ${res.items.length} bản tin mới!`);
      } else if (!silent) toast('Đang hiển thị bộ tin vĩ mô T12/2026.', 'warn');
    } finally { btn.disabled = false; btn.textContent = 'Tải tin mới'; }
  }

  window.__editStockPrice = (sym) => {
    const st = state.stocksWatchlist.find(s => s.symbol === sym);
    if (!st) return;
    const val = Number(prompt(`Nhập giá thị trường mới cho ${sym} (VNĐ/cp):`, st.price));
    if (!val || val <= 0) return;
    st.price = val;
    window.WealthMarket.applyQuotesToState(state, { quotes: { [sym]: { price: val, ref: st.ref } } });
    window.WealthStorage.save(state);
    renderAll();
    toast(`Đã cập nhật ${sym} = ${fmtVND(val)}`);
  };

  window.__removeStock = (sym) => {
    state.stocksWatchlist = state.stocksWatchlist.filter(s => s.symbol !== sym);
    window.WealthStorage.save(state);
    renderStocks();
  };

  async function runLiveAIForecast() {
    const btn = document.getElementById('btnRunLiveAI');
    const card = document.getElementById('aiLiveReportCard');
    const content = document.getElementById('aiLiveReportContent');
    const metrics = computeMetrics();

    if (!state.settings.aiApiKey || !state.settings.aiApiKey.trim()) {
      const q = window.WealthAI.computeQuantAnalysis(state, metrics);
      const md = `## Báo cáo Chiến lược & Cân đối Tài sản (Nội bộ)\n\n### 1. Cân đối Tài sản Thực tế (Chống trùng lặp)\n- **Tổng Tài sản Gộp**: **${fmtVND(metrics.grossAssets)}** (0đ cổ phiếu; KSFinance đã trừ 1,138 tỷ thu hồi chuyển vào DBond).\n- **Nghĩa vụ nợ dài hạn (nghĩa vụ nợ dài hạn – 15–20 năm)**: **-${fmtVND(metrics.totalLiabilities)}**.\n- **Tài sản Ròng (Net Worth)**: **${fmtVND(metrics.netWorth)}** (đạt **${fmtVND(metrics.netWorth + metrics.totalExpectedProfit)}** khi cộng lãi DBond dự kiến).\n\n### 2. Hiệu suất Khối DBond\n- Hiệu suất bình quân gia quyền đạt **${q.weightedRate.toFixed(2)}%/năm**, vượt gửi tiết kiệm 12T **+${q.spreadVsBank.toFixed(2)}%/năm** (lời thêm **+${fmtShort(metrics.extraAnnualVsBank)}/năm**) và dương **+${q.realYield.toFixed(2)}%** so với CPI.\n\n### 3. Khuyến nghị Hành động 2027\n- **T12/2026 – T01/2027** (~1,025 tỷ đáo hạn): Tái tục 65% DBond lãi suất ≥9,5% (khác IPA), trích 20% tích lũy dần ETF cổ phiếu (do hiện tại đang 0% cổ phiếu), giữ 15% tiền mặt.\n- **T04/2027** (IPA 17 ~3,658 tỷ): Phân bổ thành 3–4 kênh độc lập để hạ rủi ro tập trung.\n- **Quỹ đối ứng nợ dài hạn nghĩa vụ nợ dài hạn**: Tận dụng kỳ hạn dài 15–20 năm để lãi kép tự trang trải toàn bộ nghĩa vụ nợ mà không cần bán BĐS Bất động sản.`;
      card.style.display = 'block';
      document.getElementById('aiLiveReportMeta').textContent = `Tạo lúc ${new Date().toLocaleTimeString('vi-VN')} • Bộ máy Định lượng Nội bộ`;
      content.innerHTML = window.WealthAI.renderMarkdownSafe(md);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    btn.disabled = true; btn.textContent = 'Đang phân tích...';
    card.style.display = 'block';
    content.innerHTML = '<p style="color:var(--text-secondary);">Đang gửi Ma trận Tài sản + Nợ nợ dài hạn + Tin tức mới nhất tới AI...</p>';
    try {
      const res = await window.WealthAI.callLLM(state, window.WealthAI.buildContextPrompt(state, metrics));
      document.getElementById('aiLiveReportMeta').textContent = `${new Date().toLocaleTimeString('vi-VN')} • ✨ ${res.provider} (${res.model})`;
      content.innerHTML = window.WealthAI.renderMarkdownSafe(res.text);
      renderSettings();
      renderAIChatBanner();
      toast(`AI (${res.model}) đã hoàn tất báo cáo!`);
    } catch (err) {
      content.innerHTML = `<div class="chat-error-box"><strong>Không thể gọi AI:</strong> ${esc(err.message)}</div>`;
    } finally { btn.disabled = false; btn.textContent = 'Chạy AI Dự báo'; }
  }

  async function sendAIChat(questionText) {
    const input = document.getElementById('aiChatInput');
    const sendBtn = document.getElementById('btnSendAIChat');
    const q = (questionText || input.value || '').trim();
    if (!q) return;

    if (!state.settings.aiApiKey || !state.settings.aiApiKey.trim()) {
      toast('Vui lòng dán Gemini API Key (hoặc OpenAI Key) vào khung phía trên để AI trả lời trực tiếp!', 'warn');
      document.getElementById('inlineAiKeyInput')?.focus();
      return;
    }

    input.value = '';
    const box = document.getElementById('aiChatMessages');
    const uDiv = document.createElement('div');
    uDiv.className = 'chat-msg user';
    uDiv.textContent = q;
    box.appendChild(uDiv);

    const aDiv = document.createElement('div');
    aDiv.className = 'chat-msg assistant ai-markdown';
    aDiv.innerHTML = `<span style="color:var(--text-muted);">✨ Đang gửi câu hỏi tới ${esc((state.settings.aiProvider || 'gemini').toUpperCase())} (${esc(state.settings.aiModel || 'gemini-2.5-flash')})...</span>`;
    box.appendChild(aDiv);
    box.scrollTop = box.scrollHeight;

    if (sendBtn) sendBtn.disabled = true;
    const metrics = computeMetrics();
    try {
      const res = await window.WealthAI.callChatLLM(state, metrics, chatHistory, q);
      chatHistory.push({ role: 'user', content: q });
      chatHistory.push({ role: 'assistant', content: res.text });
      if (chatHistory.length > 20) chatHistory = chatHistory.slice(-20);

      aDiv.innerHTML = `
        <div class="chat-source-badge">✨ ${esc(res.provider)} • ${esc(res.model)}</div>
        ${window.WealthAI.renderMarkdownSafe(res.text)}
      `;
      renderSettings();
      renderAIChatBanner();
    } catch (err) {
      aDiv.innerHTML = `
        <div class="chat-error-box">
          <strong>Lỗi kết nối AI thật (không dùng văn bản soạn sẵn):</strong><br/>
          ${esc(err.message)}
          <div style="margin-top:8px; display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-sm btn-indigo" onclick="window.__retryAIChat(${JSON.stringify(q).replace(/"/g, '&quot;')})">Thử gửi lại</button>
            <button class="btn btn-sm" onclick="document.querySelector('[data-tab=settings]').click()">Kiểm tra API Key</button>
          </div>
        </div>
      `;
      toast('Lỗi gọi AI — xem chi tiết trong khung chat.', 'error');
    } finally {
      if (sendBtn) sendBtn.disabled = false;
      box.scrollTop = box.scrollHeight;
    }
  }

  window.__retryAIChat = (q) => sendAIChat(q);

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    document.querySelectorAll('.nav-item[data-tab], .mobile-nav button[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    document.getElementById('btnMobileSettings').addEventListener('click', () => switchTab('settings'));
    document.getElementById('menuToggle').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('open');
      document.getElementById('sidebarOverlay').classList.toggle('open');
    });
    document.getElementById('sidebarOverlay').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('open');
      document.getElementById('sidebarOverlay').classList.remove('open');
    });

    const onValToggle = (e) => {
      const btn = e.target.closest('button[data-mode]');
      if (!btn) return;
      state.settings.valuationMode = btn.dataset.mode;
      window.WealthStorage.save(state);
      renderAll();
    };
    document.getElementById('valuationToggle').addEventListener('click', onValToggle);
    document.getElementById('valuationToggleMobile').addEventListener('click', onValToggle);

    document.getElementById('toggleDeductDebt').addEventListener('change', (e) => {
      state.settings.deductLiabilities = e.target.checked;
      window.WealthStorage.save(state);
      renderAll();
    });

    document.getElementById('matrixViewToggle').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-mview]');
      if (!btn) return;
      matrixViewMode = btn.dataset.mview;
      renderAssetMatrix(computeMetrics());
    });

    document.getElementById('btnThemeToggle').addEventListener('click', () => {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      window.WealthStorage.save(state);
      renderAll();
    });

    document.querySelectorAll('[data-close-modal]').forEach(btn => btn.addEventListener('click', () => closeModal(btn.dataset.closeModal)));
    document.querySelectorAll('.modal-backdrop').forEach(bd => bd.addEventListener('click', (e) => { if (e.target === bd) bd.classList.remove('open'); }));

    // Primary Actions
    document.getElementById('btnAddInvestment').addEventListener('click', () => openAddInvestmentModal());
    document.getElementById('btnMobileAddInv').addEventListener('click', () => openAddInvestmentModal());
    document.getElementById('btnPortfolioAdd').addEventListener('click', () => openAddInvestmentModal());
    document.getElementById('btnTopSettle').addEventListener('click', () => window.__openSettle());
    document.getElementById('btnMobileSettle').addEventListener('click', () => window.__openSettle());
    document.getElementById('btnPortfolioSettle').addEventListener('click', () => window.__openSettle());
    document.getElementById('btnSidebarQuickSettle').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('open');
      document.getElementById('sidebarOverlay').classList.remove('open');
      window.__openSettle();
    });

    // Drive Sync Triggers
    document.getElementById('btnTopSyncDrive').addEventListener('click', () => triggerDriveSync(false));
    document.getElementById('btnSidebarSyncDrive').addEventListener('click', () => triggerDriveSync(false));
    document.getElementById('btnMobileSyncDrive').addEventListener('click', () => triggerDriveSync(false));
    document.getElementById('btnSyncDriveNow').addEventListener('click', () => triggerDriveSync(false));

    // FAB Quick Sheet
    document.getElementById('fabQuickBtn').addEventListener('click', () => openModal('modalQuickSheet'));
    document.getElementById('qsAddInv').addEventListener('click', () => { closeModal('modalQuickSheet'); openAddInvestmentModal(); });
    document.getElementById('qsSettle').addEventListener('click', () => { closeModal('modalQuickSheet'); window.__openSettle(); });
    document.getElementById('qsSyncDrive').addEventListener('click', () => { closeModal('modalQuickSheet'); triggerDriveSync(false); });
    document.getElementById('qsRetirement').addEventListener('click', () => {
      closeModal('modalQuickSheet');
      const ret = state.investments.find(i => i.category === 'retirement');
      if (ret) window.__openCashflow(ret.id);
    });
    document.getElementById('qsCalc').addEventListener('click', () => { closeModal('modalQuickSheet'); updateCalc(); openModal('modalCalc'); });

    // Investment & Liability Modals
    document.getElementById('invTemplatePills').addEventListener('click', (e) => {
      const p = e.target.closest('.pill[data-tpl]');
      if (p) applyInvestmentTemplate(p.dataset.tpl);
    });
    ['invQuantity', 'invUnitPrice', 'invPrincipal', 'invRate', 'invDate', 'invMaturity'].forEach(id => {
      document.getElementById(id).addEventListener('input', updateInvLivePreview);
    });
    document.getElementById('btnSaveInvestment').addEventListener('click', saveInvestmentFromModal);
    document.getElementById('btnAddLiability').addEventListener('click', openAddLiabilityModal);
    document.getElementById('btnSaveLiability').addEventListener('click', saveLiabilityFromModal);

    // Settlement Modal
    document.getElementById('settleInvSelect').addEventListener('change', syncSettleFieldsForSelected);
    document.getElementById('settleModeToggle').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-smode]');
      if (!btn) return;
      settleMode = btn.dataset.smode;
      document.querySelectorAll('#settleModeToggle button').forEach(b => b.classList.toggle('active', b === btn));
      syncSettleFieldsForSelected();
    });
    document.getElementById('settlePartialQty').addEventListener('input', () => {
      const qty = Number(document.getElementById('settlePartialQty').value || 0);
      const price = Number(document.getElementById('settleSellPrice').value || 0);
      if (price > 0) {
        const gross = Math.round(qty * price);
        document.getElementById('settleProceeds').value = gross;
        document.getElementById('settleFee').value = Math.round(gross * 0.0025);
      }
      updateSettlePnlPreview();
    });
    document.getElementById('settleSellPrice').addEventListener('input', () => {
      const inv = state.investments.find(i => i.id === document.getElementById('settleInvSelect').value);
      if (!inv) return;
      const qty = settleMode === 'partial' ? Number(document.getElementById('settlePartialQty').value || 0) : (inv.quantity || 0);
      const gross = Math.round(qty * Number(document.getElementById('settleSellPrice').value || 0));
      document.getElementById('settleProceeds').value = gross;
      document.getElementById('settleFee').value = Math.round(gross * 0.0025);
      updateSettlePnlPreview();
    });
    ['settlePartialCost', 'settleProceeds', 'settleFee', 'settleDate'].forEach(id => {
      document.getElementById(id).addEventListener('input', updateSettlePnlPreview);
    });
    document.getElementById('btnConfirmSettle').addEventListener('click', confirmSettle);

    // Manual Closed
    document.getElementById('btnAddManualClosed').addEventListener('click', () => {
      document.getElementById('modalMcTitle').textContent = 'Ghi nhận giao dịch Đã chốt';
      document.getElementById('mcId').value = '';
      document.getElementById('mcAccount').value = '';
      document.getElementById('mcName').value = '';
      document.getElementById('mcInvestDate').value = '';
      document.getElementById('mcCloseDate').value = todayISO();
      document.getElementById('mcPrincipal').value = '';
      document.getElementById('mcProceeds').value = '';
      document.getElementById('mcNote').value = '';
      openModal('modalManualClosed');
    });
    document.getElementById('btnSaveManualClosed').addEventListener('click', saveManualClosed);

    // Cashflow
    document.getElementById('btnAddCashflow').addEventListener('click', addCashflowEntry);
    document.getElementById('btnQuickAddRetirement').addEventListener('click', () => {
      const ret = state.investments.find(i => i.category === 'retirement');
      if (ret) window.__openCashflow(ret.id);
    });

    // Portfolio Filters
    document.getElementById('categoryPills').addEventListener('click', (e) => {
      const p = e.target.closest('.pill[data-cat]');
      if (!p) return;
      activeCategoryFilter = p.dataset.cat;
      renderPortfolio();
    });
    document.getElementById('portfolioSearch').addEventListener('input', renderPortfolio);
    document.getElementById('portfolioSort').addEventListener('change', renderPortfolio);

    // Stocks & Macro
    document.getElementById('stockExchangePills').addEventListener('click', (e) => {
      const p = e.target.closest('.pill[data-ex]');
      if (!p) return;
      activeExchangeFilter = p.dataset.ex;
      document.querySelectorAll('#stockExchangePills .pill').forEach(x => x.classList.toggle('active', x === p));
      renderStocks();
    });
    document.getElementById('btnRefreshStocks').addEventListener('click', () => refreshStocksLive(false));
    document.getElementById('btnAddStock').addEventListener('click', () => {
      const sym = (document.getElementById('newStockSymbol').value || '').trim().toUpperCase();
      const ex = document.getElementById('newStockExchange').value;
      if (!sym || sym.length < 2) { toast('Nhập mã hợp lệ.', 'error'); return; }
      if (state.stocksWatchlist.some(s => s.symbol === sym)) { toast(`Mã ${sym} đã có.`, 'warn'); return; }
      const band = window.WealthMarket.calcBand(ex, 20000);
      state.stocksWatchlist.unshift({ symbol: sym, name: `Cổ phiếu ${sym}`, exchange: ex, sector: 'Tự thêm', ref: 20000, ceil: band.ceil, floor: band.floor, price: 20000, high: 20000, low: 20000, vol: 0 });
      document.getElementById('newStockSymbol').value = '';
      window.WealthStorage.save(state);
      renderStocks();
      refreshStocksLive(true);
    });

    document.getElementById('newsRegionFilter').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-region]');
      if (!b) return;
      activeNewsRegion = b.dataset.region;
      document.querySelectorAll('#newsRegionFilter button').forEach(x => x.classList.toggle('active', x === b));
      renderMacroAndNews();
    });
    document.getElementById('btnRefreshNews').addEventListener('click', () => refreshNewsLive(false));

    // AI
    document.getElementById('btnRunLiveAI').addEventListener('click', runLiveAIForecast);
    document.getElementById('btnGoAISettings').addEventListener('click', () => switchTab('settings'));
    document.getElementById('btnTestAIConnection').addEventListener('click', testAIConnectionUI);
    document.getElementById('btnClearAIChat').addEventListener('click', () => {
      chatHistory = [];
      document.getElementById('aiChatMessages').innerHTML = `<div class="chat-msg assistant">Đã làm mới cuộc trò chuyện. Hãy đặt câu hỏi mới để trao đổi trực tiếp với AI!</div>`;
      toast('Đã xóa lịch sử hội thoại AI.');
    });
    document.getElementById('btnSendAIChat').addEventListener('click', () => sendAIChat());
    document.getElementById('aiChatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendAIChat(); });
    document.getElementById('aiQuickQuestions').addEventListener('click', (e) => { const p = e.target.closest('.pill[data-q]'); if (p) sendAIChat(p.dataset.q); });
    document.getElementById('btnCopyAIReport').addEventListener('click', () => {
      navigator.clipboard?.writeText(document.getElementById('aiLiveReportContent').innerText).then(() => toast('Đã sao chép báo cáo!'));
    });

    // Calculator
    document.getElementById('btnOpenCalc').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('open');
      document.getElementById('sidebarOverlay').classList.remove('open');
      updateCalc(); openModal('modalCalc');
    });
    ['calcPrincipal', 'calcMonthly', 'calcRate', 'calcYears'].forEach(id => document.getElementById(id).addEventListener('input', updateCalc));

    // Settings: Drive Sync & Mirrors
    document.getElementById('setDriveMode').addEventListener('change', toggleDriveModeFields);
    document.getElementById('btnSaveDriveSettings').addEventListener('click', () => {
      state.settings.driveSync = {
        ...(state.settings.driveSync || {}),
        mode: document.getElementById('setDriveMode').value,
        fileId: document.getElementById('setDriveFileId').value.trim() || window.WEALTH_SEED.driveFileId,
        appsScriptUrl: document.getElementById('setAppsScriptUrl').value.trim(),
        googleClientId: document.getElementById('setGoogleClientId').value.trim(),
        autoSync: document.getElementById('setDriveAutoSync').checked
      };
      state.settings.backupMirrors = {
        ...(state.settings.backupMirrors || {}),
        backupUrl1: document.getElementById('setBackupUrl1').value.trim(),
        backupUrl2: document.getElementById('setBackupUrl2').value.trim()
      };
      window.WealthStorage.save(state);
      renderSettings();
      toast('Đã lưu cấu hình Đồng bộ Google Drive & Link dự phòng!');
    });

    document.getElementById('btnCopyAppsScript').addEventListener('click', () => {
      toast('Mở file google-webapp/Code.gs (và google-webapp/Index.html) trong thư mục dự án để dán vào https://script.google.com!', 'warn');
    });

    document.getElementById('btnCopyPhoneMagicLink').addEventListener('click', () => {
      const url = (document.getElementById('setAppsScriptUrl').value || state.settings.driveSync?.appsScriptUrl || '').trim();
      if (!url || !url.startsWith('https://script.google.com/')) {
        toast('Hãy dán Google Apps Script URL vào ô phía trên trước rồi bấm tạo link!', 'warn');
        return;
      }
      const fileId = (document.getElementById('setDriveFileId').value || window.WEALTH_SEED.driveFileId).trim();
      const b64 = btoa(unescape(encodeURIComponent(JSON.stringify({ url, fileId }))));
      const base = location.protocol.startsWith('http') ? (location.origin + location.pathname) : 'https://YOUR-SITE.pages.dev/';
      const magicLink = `${base}#sync=${encodeURIComponent(b64)}`;
      navigator.clipboard?.writeText(magicLink)
        .then(() => toast('✓ Đã copy Link kết nối Điện thoại! Gửi link qua Zalo, mở trên điện thoại là tự đồng bộ 2 chiều ngay!'))
        .catch(() => prompt('Gửi link này sang điện thoại:', magicLink));
    });

    const saveMirrors = () => {
      state.settings.backupMirrors = {
        ...(state.settings.backupMirrors || {}),
        backupUrl1: document.getElementById('setBackupUrl1').value.trim(),
        backupUrl2: document.getElementById('setBackupUrl2').value.trim()
      };
      window.WealthStorage.save(state);
    };
    document.getElementById('setBackupUrl1').addEventListener('change', saveMirrors);
    document.getElementById('setBackupUrl2').addEventListener('change', saveMirrors);
    document.getElementById('btnOpenBackup1').addEventListener('click', () => {
      const u = document.getElementById('setBackupUrl1').value.trim();
      if (u) window.open(u, '_blank'); else toast('Nhập URL Dự phòng 1 (VD: Netlify Drop) trước nhé.', 'warn');
    });
    document.getElementById('btnOpenBackup2').addEventListener('click', () => {
      const u = document.getElementById('setBackupUrl2').value.trim();
      if (u) window.open(u, '_blank'); else toast('Nhập URL Dự phòng 2 trước nhé.', 'warn');
    });

    document.getElementById('btnSaveSettings').addEventListener('click', () => {
      state.settings.aiProvider = document.getElementById('setAiProvider').value;
      state.settings.aiModel = document.getElementById('setAiModel').value.trim() || 'gemini-2.5-flash';
      state.settings.aiApiKey = document.getElementById('setAiApiKey').value.trim();
      state.settings.inflationRate = Number(document.getElementById('setInflation').value || 3.8);
      state.settings.bankDepositBenchmark = Number(document.getElementById('setBankRate').value || 5.5);
      state.settings.includeKSInNav = document.getElementById('setIncludeKS').checked;
      window.WealthStorage.save(state);
      renderAll();
      toast('Đã lưu cấu hình AI & Chỉ số!');
    });

    const doExcel = () => { const fmt = window.WealthStorage.exportExcel(state); toast(`Đã xuất file Excel (.${fmt})!`); };
    document.getElementById('btnExportExcel').addEventListener('click', doExcel);
    document.getElementById('btnExportExcelQuick').addEventListener('click', doExcel);
    document.getElementById('btnCopySyncCode').addEventListener('click', copySyncCode);
    document.getElementById('btnPasteSyncCode').addEventListener('click', pasteSyncCode);
    document.getElementById('btnExportJSON').addEventListener('click', () => { window.WealthStorage.exportJSON(state); toast('Đã tải Backup JSON.'); });
    document.getElementById('inputImportJSON').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!Array.isArray(parsed.investments)) throw new Error('File không hợp lệ');
          state = { ...window.WealthStorage.getInitialState(), ...parsed };
          window.WealthStorage.save(state);
          renderAll();
          toast('Khôi phục dữ liệu Backup JSON thành công!');
        } catch (err) { toast('Lỗi đọc JSON: ' + err.message, 'error'); }
      };
      reader.readAsText(file);
    });
    document.getElementById('btnResetSeed').addEventListener('click', () => {
      if (!confirm('Khôi phục toàn bộ dữ liệu về bản chuẩn v3 (không trùng lặp, 0đ CK, nợ nợ dài hạn nghĩa vụ nợ dài hạn)?')) return;
      state = window.WealthStorage.resetToExcelSeed();
      renderAll();
      toast('Đã khôi phục dữ liệu chuẩn v3!');
    });

    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (activeTab === 'dashboard') renderDashboard(computeMetrics()); }, 200);
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      document.getElementById('btnInstallPWA').style.display = 'inline-flex';
    });
    document.getElementById('btnInstallPWA').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') toast('Đã cài đặt WealthPro VN!');
      deferredInstallPrompt = null;
      document.getElementById('btnInstallPWA').style.display = 'none';
    });
  }

  function init() {
    const importedFromMagicLink = applyMagicSyncHashIfPresent();
    populateCategorySelect();
    bindEvents();
    renderAll();

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // Tự động kéo dữ liệu Cloud mới nhất khi mở app (Google Web App Native hoặc đã cấu hình URL)
    const ds = state.settings.driveSync || {};
    const isGas = window.WealthDriveSync.isGasEnv && window.WealthDriveSync.isGasEnv();
    if (isGas || (ds.mode === 'apps_script' && ds.appsScriptUrl && (ds.autoSync || importedFromMagicLink))) {
      setTimeout(() => triggerDriveSync(true, importedFromMagicLink ? 'pull' : 'both'), 350);
    }

    // Khi chuyển tab / mở lại app trên PC hoặc Điện thoại -> tự kiểm tra bản mới hơn trên Cloud
    document.addEventListener('visibilitychange', () => {
      const curDs = state.settings.driveSync || {};
      if (!document.hidden && (isGas || (curDs.mode === 'apps_script' && curDs.appsScriptUrl && curDs.autoSync))) {
        triggerDriveSync(true, 'pull');
      }
    });

    if (location.protocol.startsWith('http')) {
      setTimeout(() => { refreshStocksLive(true); refreshNewsLive(true); }, 700);
    }
  }

  window.addEventListener('DOMContentLoaded', init);
})();
