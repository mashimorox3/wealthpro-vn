/**
 * Biểu đồ phân tích đầu tư nâng cao (Chart.js):
 * - Phân bổ tài sản (Donut)
 * - Dòng tiền DBond chi tiết TỪNG KHOẢN theo tháng + Line Tổng tài sản tích lũy tại mỗi mốc đáo hạn
 * - So sánh Hiệu suất lãi suất DBond (BQ gia quyền + từng khoản) với Tiết kiệm, NHNN, US10Y, CPI
 * - Tăng trưởng Tích sản Hưu trí
 */
window.WealthCharts = (() => {
  const instances = {};

  function getColors() {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    return {
      text: isLight ? '#334155' : '#94a3b8',
      textStrong: isLight ? '#0f172a' : '#f1f5f9',
      grid: isLight ? 'rgba(15,23,42,0.08)' : 'rgba(148,163,184,0.12)',
      tooltipBg: isLight ? '#0f172a' : '#0f172a'
    };
  }

  function destroy(key) {
    if (instances[key]) {
      try { instances[key].destroy(); } catch (_) {}
      delete instances[key];
    }
  }

  function fmtShort(val) {
    const abs = Math.abs(val);
    if (abs >= 1e9) return (val / 1e9).toFixed(2) + ' tỷ';
    if (abs >= 1e6) return (val / 1e6).toFixed(1) + ' tr';
    return Math.round(val).toLocaleString('vi-VN');
  }

  function renderAllocation(canvasId, items, onSelect) {
    const el = document.getElementById(canvasId);
    if (!el) return;
    destroy(canvasId);
    if (typeof Chart === 'undefined') return;

    const c = getColors();
    instances[canvasId] = new Chart(el, {
      type: 'doughnut',
      data: {
        labels: items.map(i => i.label),
        datasets: [{
          data: items.map(i => Math.round(i.value)),
          backgroundColor: items.map(i => i.color),
          borderWidth: 2,
          borderColor: document.documentElement.getAttribute('data-theme') === 'light' ? '#ffffff' : '#111a2e',
          hoverOffset: 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        onHover: (evt, elements) => {
          if (evt?.native?.target) {
            evt.native.target.style.cursor = elements.length ? 'pointer' : 'default';
          }
        },
        onClick: (_, elements) => {
          if (elements.length && typeof onSelect === 'function') {
            const idx = elements[0].index;
            if (items[idx]) onSelect(items[idx].id);
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: c.tooltipBg,
            padding: 10,
            callbacks: {
              label: (ctx) => {
                const total = ctx.dataset.data.reduce((a, b) => a + b, 0) || 1;
                const pct = ((ctx.parsed / total) * 100).toFixed(1);
                return ` ${ctx.label}: ${fmtShort(ctx.parsed)} (${pct}%) — Bấm để xem chi tiết`;
              }
            }
          }
        }
      }
    });
  }

  /**
   * Biểu đồ Combo: Cột chồng chi tiết TỪNG KHOẢN DBond đáo hạn theo tháng
   * + Đường Line "Tổng tài sản tương ứng tại từng mốc đáo hạn" (trục Y phải)
   */
  function renderMaturityCashflow(canvasId, monthlyData, baseAssets, lineLabel) {
    const el = document.getElementById(canvasId);
    if (!el) return;
    destroy(canvasId);
    if (typeof Chart === 'undefined') return;

    const c = getColors();
    const palette = ['#38bdf8', '#10b981', '#818cf8', '#f59e0b', '#ec4899', '#14b8a6', '#a855f7', '#fb7185', '#22d3ee', '#84cc16'];
    const labels = monthlyData.map(m => m.label);

    // Tạo 1 dataset riêng cho từng khoản DBond (tổng thu gốc+lãi của khoản đó ở đúng tháng đáo hạn)
    const allItems = [];
    monthlyData.forEach((m, mIdx) => {
      (m.items || []).forEach(it => allItems.push({ item: it, monthIdx: mIdx }));
    });

    const barDatasets = allItems.map((entry, idx) => {
      const dataArr = new Array(monthlyData.length).fill(0);
      const totalFlow = Number(entry.item.principal || 0) + Number(entry.item.expectedProfit || 0);
      dataArr[entry.monthIdx] = Math.round(totalFlow / 1e6 * 10) / 10; // triệu VND
      return {
        type: 'bar',
        label: entry.item.code ? `${entry.item.code} (${entry.item.interestRate}%)` : entry.item.name.slice(0, 16),
        _metaItem: entry.item,
        data: dataArr,
        backgroundColor: palette[idx % palette.length],
        borderRadius: 5,
        stack: 'dbond',
        yAxisID: 'y'
      };
    });

    // Đường Line Tổng tài sản tích lũy tại mỗi mốc đáo hạn (tỷ VND)
    let cumProfit = 0;
    const totalWealthLine = monthlyData.map(m => {
      cumProfit += Number(m.profit || 0);
      return Math.round(((baseAssets + cumProfit) / 1e9) * 1000) / 1000;
    });

    const minWealth = totalWealthLine.length ? Math.floor((Math.min(...totalWealthLine) - 0.3) * 10) / 10 : 0;
    const maxWealth = totalWealthLine.length ? Math.ceil((Math.max(...totalWealthLine) + 0.3) * 10) / 10 : 12;

    const datasets = [
      ...barDatasets,
      {
        type: 'line',
        label: lineLabel || 'Tổng tài sản tại mốc đáo hạn (tỷ ₫)',
        data: totalWealthLine,
        borderColor: '#facc15',
        backgroundColor: 'rgba(250, 204, 21, 0.18)',
        borderWidth: 2.8,
        pointRadius: 5,
        pointHoverRadius: 7,
        pointBackgroundColor: '#facc15',
        pointBorderColor: '#090e1a',
        pointBorderWidth: 1.5,
        tension: 0.25,
        yAxisID: 'y1',
        order: 0
      }
    ];

    instances[canvasId] = new Chart(el, {
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            ticks: { color: c.text, font: { size: 11 } }
          },
          y: {
            stacked: true,
            position: 'left',
            title: { display: true, text: 'Dòng tiền đáo hạn (triệu ₫)', color: c.text, font: { size: 10.5 } },
            grid: { color: c.grid },
            ticks: {
              color: c.text,
              font: { size: 11 },
              callback: (v) => v >= 1000 ? (v / 1000).toFixed(1) + ' tỷ' : v + ' tr'
            }
          },
          y1: {
            position: 'right',
            suggestedMin: minWealth,
            suggestedMax: maxWealth,
            title: { display: true, text: 'Tổng tài sản (tỷ ₫)', color: '#facc15', font: { size: 10.5 } },
            grid: { drawOnChartArea: false },
            ticks: {
              color: '#facc15',
              font: { size: 11, weight: '600' },
              callback: (v) => Number(v).toFixed(2) + ' tỷ'
            }
          }
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: c.text, boxWidth: 10, padding: 8, font: { size: 10.5 } }
          },
          tooltip: {
            backgroundColor: c.tooltipBg,
            padding: 11,
            callbacks: {
              label: (ctx) => {
                if (ctx.dataset.type === 'line') {
                  return ` ★ ${ctx.dataset.label}: ${Number(ctx.parsed.y).toFixed(2)} tỷ ₫`;
                }
                if (!ctx.parsed.y) return null;
                const it = ctx.dataset._metaItem;
                if (it) {
                  return ` • ${it.name}: Gốc ${fmtShort(it.principal)} + Lãi ${fmtShort(it.expectedProfit)} = ${fmtShort(it.principal + it.expectedProfit)} (${it.maturityDate.slice(8)}/${it.maturityDate.slice(5, 7)})`;
                }
                return ` ${ctx.dataset.label}: ${ctx.parsed.y.toLocaleString('vi-VN')} tr`;
              },
              afterBody: (items) => {
                const idx = items[0]?.dataIndex;
                const m = monthlyData[idx];
                if (!m) return '';
                return `\nTổng thu tháng ${m.label}: ${fmtShort(m.principal + m.profit)} (Gốc ${fmtShort(m.principal)} | Lãi +${fmtShort(m.profit)})`;
              }
            }
          }
        }
      }
    });
  }

  /**
   * Biểu đồ So sánh Hiệu suất Lãi suất DBond (BQ gia quyền + từng khoản) vs Các chỉ số tham chiếu
   */
  function renderYieldComparison(canvasId, bondItems, weightedAvgRate, bankBenchmark, sbvRate, us10y, inflationRate) {
    const el = document.getElementById(canvasId);
    if (!el) return;
    destroy(canvasId);
    if (typeof Chart === 'undefined') return;

    const sorted = [...bondItems]
      .filter(b => (b.category === 'vndirect_duong' || b.category === 'vndirect_melien') && b.interestRate > 0 && b.status === 'active')
      .sort((a, b) => b.interestRate - a.interestRate);

    const rows = [
      { label: `★ Hiệu suất BQ DBond (${weightedAvgRate.toFixed(2)}%)`, val: Number(weightedAvgRate.toFixed(2)), color: '#10b981', border: '#facc15', bw: 2, isAvg: true },
      ...sorted.map(b => ({
        label: `${b.code || b.name.slice(0, 14)} (${b.interestRate}%)`,
        val: Number(b.interestRate),
        color: b.interestRate >= weightedAvgRate ? '#34d399' : '#38bdf8',
        border: 'transparent',
        bw: 0
      })),
      { label: `Gửi Tiết kiệm 12T (${bankBenchmark}%)`, val: Number(bankBenchmark), color: '#f59e0b', border: 'transparent', bw: 0, isBench: true },
      { label: `LS điều hành NHNN (${sbvRate}%)`, val: Number(sbvRate), color: '#a855f7', border: 'transparent', bw: 0, isBench: true },
      { label: `TPCP Mỹ 10 năm (${us10y}%)`, val: Number(us10y), color: '#64748b', border: 'transparent', bw: 0, isBench: true },
      { label: `Lạm phát CPI VN (${inflationRate}%)`, val: Number(inflationRate), color: '#ef4444', border: 'transparent', bw: 0, isBench: true }
    ];

    const c = getColors();
    instances[canvasId] = new Chart(el, {
      type: 'bar',
      data: {
        labels: rows.map(r => r.label),
        datasets: [{
          label: 'Lãi suất / Hiệu suất (%/năm)',
          data: rows.map(r => r.val),
          backgroundColor: rows.map(r => r.color),
          borderColor: rows.map(r => r.border),
          borderWidth: rows.map(r => r.bw),
          borderRadius: 6
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: {
            grid: { color: c.grid },
            ticks: { color: c.text, callback: (v) => v + '%' },
            suggestedMax: 12
          },
          y: {
            grid: { display: false },
            ticks: {
              color: (ctx) => ctx.index === 0 ? '#10b981' : c.text,
              font: (ctx) => ({ size: 11, weight: ctx.index === 0 ? '700' : '500' })
            }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: c.tooltipBg,
            padding: 10,
            callbacks: {
              label: (ctx) => {
                const v = ctx.parsed.x;
                const diffBank = v - bankBenchmark;
                const diffCpi = v - inflationRate;
                return [
                  ` Hiệu suất: ${v.toFixed(2)}%/năm`,
                  ` Chênh lệch vs TK 12T (${bankBenchmark}%): ${diffBank >= 0 ? '+' : ''}${diffBank.toFixed(2)}%`,
                  ` Lãi thực sau CPI (${inflationRate}%): ${diffCpi >= 0 ? '+' : ''}${diffCpi.toFixed(2)}%`
                ];
              }
            }
          }
        }
      }
    });
  }

  function renderRetirementGrowth(canvasId, cashflows) {
    const el = document.getElementById(canvasId);
    if (!el) return;
    destroy(canvasId);
    if (typeof Chart === 'undefined') return;

    const sorted = [...(cashflows || [])].sort((a, b) => a.date.localeCompare(b.date));
    let running = 0;
    const byMonth = new Map();
    sorted.forEach(cf => {
      running += Number(cf.amount || 0);
      byMonth.set(cf.date.slice(0, 7), running);
    });
    const labels = Array.from(byMonth.keys()).filter((_, idx, arr) => idx % 3 === 0 || idx === arr.length - 1);
    const values = labels.map(k => Math.round((byMonth.get(k) || 0) / 1e6 * 10) / 10);

    const c = getColors();
    instances[canvasId] = new Chart(el, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Lũy kế Tích sản Hưu trí (triệu ₫)',
          data: values,
          borderColor: '#14b8a6',
          backgroundColor: 'rgba(20, 184, 166, 0.16)',
          fill: true,
          tension: 0.3,
          pointRadius: 2.5,
          pointHoverRadius: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { grid: { display: false }, ticks: { color: c.text, maxTicksLimit: 8, font: { size: 11 } } },
          y: { grid: { color: c.grid }, ticks: { color: c.text, callback: (v) => v + ' tr' } }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: c.tooltipBg,
            callbacks: { label: (ctx) => ` Lũy kế: ${ctx.parsed.y} triệu ₫` }
          }
        }
      }
    });
  }

  return { renderAllocation, renderMaturityCashflow, renderRetirementGrowth, renderYieldComparison };
})();
